import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { ChildProcess, spawn } from 'node:child_process';
import path from 'node:path';
import { io, Socket } from 'socket.io-client';

type Ack<T> = { ok: true; data: T } | { ok: false; error: string };

const port = 4187;
const baseUrl = `http://127.0.0.1:${port}`;
let serverProcess: ChildProcess;
const sockets: Socket[] = [];

async function waitForServer(): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const response = await fetch(`${baseUrl}/api/config`);
      if (response.ok) return;
    } catch {
      // Server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('통합 테스트 서버가 시작되지 않았습니다.');
}

async function connectClient(): Promise<Socket> {
  const socket = io(baseUrl, {
    transports: ['websocket'],
    forceNew: true,
    reconnection: false,
    extraHeaders: { Origin: baseUrl },
  });
  sockets.push(socket);
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', reject);
  });
  return socket;
}

function request<T>(socket: Socket, event: string, payload: unknown = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    socket.timeout(3000).emit(
      event,
      payload,
      (timeoutError: Error | null, response?: Ack<T>) => {
        if (timeoutError) return reject(timeoutError);
        if (!response) return reject(new Error('응답 없음'));
        if (!response.ok) return reject(new Error(response.error));
        return resolve(response.data);
      },
    );
  });
}

function eventOnce<T>(socket: Socket, event: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const onEvent = (data: T) => {
      clearTimeout(timer);
      resolve(data);
    };
    const timer = setTimeout(() => {
      socket.off(event, onEvent);
      reject(new Error(`${event} 이벤트를 기다리는 중 시간이 초과되었습니다.`));
    }, 3000);
    socket.once(event, onEvent);
  });
}

function expectNoEvent(socket: Socket, event: string, durationMs = 100): Promise<void> {
  return new Promise((resolve, reject) => {
    const onEvent = () => {
      clearTimeout(timer);
      reject(new Error(`예상하지 않은 ${event} 이벤트를 받았습니다.`));
    };
    const timer = setTimeout(() => {
      socket.off(event, onEvent);
      resolve();
    }, durationMs);
    socket.once(event, onEvent);
  });
}

before(async () => {
  const tsxPath = path.resolve('node_modules/.bin/tsx');
  serverProcess = spawn(tsxPath, ['server/src/index.ts'], {
    cwd: path.resolve('.'),
    env: {
      ...process.env,
      PORT: String(port),
      MAX_PARTICIPANTS: '10',
      TURN_URL: 'turn:127.0.0.1:3478',
      TURN_SECRET: 'integration-test-secret',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await waitForServer();
});

after(() => {
  for (const socket of sockets) socket.close();
  serverProcess.kill('SIGTERM');
});

test('room lifecycle, access control, signaling, moderation, and reconnect', async () => {
  const config = await (await fetch(`${baseUrl}/api/config`)).json() as {
    iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }>;
  };
  assert.equal(config.iceServers.length, 2);
  assert.match(config.iceServers[1].username ?? '', /^\d+:/);
  assert.ok(config.iceServers[1].credential);

  const host = await connectClient();
  const hostSession = await request<any>(host, 'create-room', {
    title: '통합 테스트 방',
    isPublic: true,
    password: 'correct-password',
    maxParticipants: 4,
    nickname: '방장',
  });

  assert.match(hostSession.roomCode, /^[A-Z0-9]{8}$/);
  assert.equal(hostSession.participants.length, 1);
  assert.equal(hostSession.participants[0].isHost, true);
  assert.equal(hostSession.participants[0].screenSharing, false);
  assert.equal(hostSession.participants[0].screenBlockedByHost, false);
  assert.equal(typeof hostSession.resumeToken, 'string');
  await request(host, 'participant-ready');

  const listResponse = await fetch(`${baseUrl}/api/rooms?search=${hostSession.roomCode}`);
  const list = await listResponse.json() as { rooms: Array<{ roomCode: string }> };
  assert.equal(list.rooms[0].roomCode, hostSession.roomCode);

  const wrongPasswordClient = await connectClient();
  await assert.rejects(
    request(wrongPasswordClient, 'join-room', {
      roomCode: hostSession.roomCode,
      password: 'wrong-password',
      nickname: '실패 사용자',
    }),
    /비밀번호가 일치하지 않습니다/,
  );
  wrongPasswordClient.close();

  const guest = await connectClient();
  const guestSession = await request<any>(guest, 'join-room', {
    roomCode: hostSession.roomCode,
    inviteToken: hostSession.inviteTokenId,
    nickname: '참가자',
  });
  const peerReady = eventOnce<any>(host, 'peer-ready');
  await request(guest, 'participant-ready');
  assert.equal((await peerReady).participant.participantId, guestSession.myParticipantId);

  const screenStarted = eventOnce<any>(guest, 'screen-share-state');
  assert.deepEqual(
    await request(host, 'screen-share-state', { sharing: true }),
    { sharing: true },
  );
  assert.deepEqual(await screenStarted, {
    participantId: hostSession.myParticipantId,
    sharing: true,
  });

  const subscriberAdded = eventOnce<any>(host, 'screen-share-subscriber-added');
  await request(guest, 'screen-share-subscribe', {
    sharerParticipantId: hostSession.myParticipantId,
  });
  assert.deepEqual(await subscriberAdded, {
    participantId: guestSession.myParticipantId,
  });

  const offerReceived = eventOnce<any>(guest, 'webrtc-offer');
  await request(host, 'webrtc-offer', {
    targetParticipantId: guestSession.myParticipantId,
    mediaType: 'screen',
    screenSharerId: hostSession.myParticipantId,
    description: { type: 'offer', sdp: 'test-sdp' },
  });
  const offer = await offerReceived;
  assert.equal(offer.senderParticipantId, hostSession.myParticipantId);
  assert.equal(offer.mediaType, 'screen');
  assert.equal(offer.screenSharerId, hostSession.myParticipantId);

  await assert.rejects(
    request(guest, 'webrtc-offer', {
      targetParticipantId: hostSession.myParticipantId,
      mediaType: 'screen',
      screenSharerId: guestSession.myParticipantId,
      description: { type: 'offer', sdp: 'forbidden' },
    }),
    /활성 상태인 화면 공유자/,
  );

  const screenStopped = eventOnce<any>(guest, 'screen-share-state');
  await request(host, 'screen-share-state', { sharing: false });
  assert.deepEqual(await screenStopped, {
    participantId: hostSession.myParticipantId,
    sharing: false,
    reason: 'stopped',
  });

  await request(host, 'host-block-chat', {
    targetParticipantId: guestSession.myParticipantId,
    block: true,
  });
  await assert.rejects(
    request(guest, 'send-chat', { message: '차단된 메시지' }),
    /채팅이 금지/,
  );

  await request(host, 'update-room-settings', { maxParticipants: 2 });
  const fullRoomClient = await connectClient();
  await assert.rejects(
    request(fullRoomClient, 'join-room', {
      roomCode: hostSession.roomCode,
      inviteToken: hostSession.inviteTokenId,
      nickname: '정원 초과',
    }),
    /정원이 초과/,
  );
  fullRoomClient.close();

  const oldInviteToken = hostSession.inviteTokenId;
  const rotated = await request<{ inviteTokenId: string }>(host, 'regenerate-invite-link');
  assert.notEqual(rotated.inviteTokenId, oldInviteToken);
  assert.equal((await fetch(`${baseUrl}/api/invite/${oldInviteToken}`)).status, 404);
  assert.equal((await fetch(`${baseUrl}/api/invite/${rotated.inviteTokenId}`)).status, 200);

  const privateHost = await connectClient();
  const privateSession = await request<any>(privateHost, 'create-room', {
    title: '비공개 방',
    isPublic: false,
    maxParticipants: 2,
    nickname: '다른 방장',
  });
  await request(privateHost, 'participant-ready');
  const publicRooms = await (await fetch(`${baseUrl}/api/rooms`)).json() as {
    rooms: Array<{ roomCode: string }>;
  };
  assert.equal(
    publicRooms.rooms.some((room) => room.roomCode === privateSession.roomCode),
    false,
  );
  await assert.rejects(
    request(host, 'webrtc-offer', {
      targetParticipantId: privateSession.myParticipantId,
      mediaType: 'audio',
      description: { type: 'offer', sdp: 'cross-room' },
    }),
    /시그널링 대상을 찾을 수 없습니다/,
  );

  const hostWarning = eventOnce<any>(guest, 'host-disconnect-grace-period');
  host.close();
  await hostWarning;
  assert.equal((await fetch(`${baseUrl}/api/rooms/${hostSession.roomCode}`)).status, 409);

  const restoredHost = await connectClient();
  const restoredSession = await request<any>(restoredHost, 'resume-session', {
    roomCode: hostSession.roomCode,
    resumeToken: hostSession.resumeToken,
  });
  assert.equal(restoredSession.myParticipantId, hostSession.myParticipantId);
  assert.equal(restoredSession.resumeToken, hostSession.resumeToken);
  const retriedSession = await request<any>(restoredHost, 'resume-session', {
    roomCode: hostSession.roomCode,
    resumeToken: hostSession.resumeToken,
  });
  assert.equal(retriedSession.myParticipantId, hostSession.myParticipantId);
  const hostReconnected = eventOnce<any>(guest, 'host-reconnected');
  await request(restoredHost, 'participant-ready');
  await hostReconnected;

  const roomClosed = eventOnce<any>(guest, 'room-closed');
  await request(restoredHost, 'leave-room');
  assert.match((await roomClosed).message, /방장이 방을 종료/);
  assert.equal((await fetch(`${baseUrl}/api/rooms/${hostSession.roomCode}`)).status, 404);

  await request(privateHost, 'leave-room');
});

test('participant screen shares are concurrent, routed, moderated, and reset', async () => {
  const host = await connectClient();
  const hostSession = await request<any>(host, 'create-room', {
    title: '동시 화면 공유 방',
    isPublic: false,
    maxParticipants: 4,
    nickname: '화면 공유 방장',
  });
  await request(host, 'participant-ready');

  const sharerA = await connectClient();
  const sharerASession = await request<any>(sharerA, 'join-room', {
    roomCode: hostSession.roomCode,
    inviteToken: hostSession.inviteTokenId,
    nickname: '공유자 A',
  });
  assert.equal(
    sharerASession.participants.find(
      (participant: any) => participant.participantId === sharerASession.myParticipantId,
    ).screenSharing,
    false,
  );
  await request(sharerA, 'participant-ready');

  const sharerB = await connectClient();
  const sharerBSession = await request<any>(sharerB, 'join-room', {
    roomCode: hostSession.roomCode,
    inviteToken: hostSession.inviteTokenId,
    nickname: '공유자 B',
  });
  await request(sharerB, 'participant-ready');

  await assert.rejects(
    request(sharerA, 'webrtc-offer', {
      targetParticipantId: hostSession.myParticipantId,
      mediaType: 'screen',
      screenSharerId: sharerASession.myParticipantId,
      description: { type: 'offer', sdp: 'inactive-share' },
    }),
    /활성 상태인 화면 공유자/,
  );

  const shareAAtHost = eventOnce<any>(host, 'screen-share-state');
  const shareAAtB = eventOnce<any>(sharerB, 'screen-share-state');
  assert.deepEqual(
    await request(sharerA, 'screen-share-state', { sharing: true }),
    { sharing: true },
  );
  for (const event of await Promise.all([shareAAtHost, shareAAtB])) {
    assert.deepEqual(event, {
      participantId: sharerASession.myParticipantId,
      sharing: true,
    });
  }

  const shareBAtHost = eventOnce<any>(host, 'screen-share-state');
  const shareBAtA = eventOnce<any>(sharerA, 'screen-share-state');
  assert.deepEqual(
    await request(sharerB, 'screen-share-state', { sharing: true }),
    { sharing: true },
  );
  for (const event of await Promise.all([shareBAtHost, shareBAtA])) {
    assert.deepEqual(event, {
      participantId: sharerBSession.myParticipantId,
      sharing: true,
    });
  }

  const addRouteA = Promise.all([
    eventOnce<any>(sharerA, 'screen-share-subscriber-added'),
    expectNoEvent(sharerB, 'screen-share-subscriber-added'),
  ]);
  assert.deepEqual(
    await request(host, 'screen-share-subscribe', {
      sharerParticipantId: sharerASession.myParticipantId,
    }),
    { subscribed: true },
  );
  const [subscriberAddedToA] = await addRouteA;
  assert.deepEqual(subscriberAddedToA, { participantId: hostSession.myParticipantId });

  const switchRouteToB = Promise.all([
    eventOnce<any>(sharerB, 'screen-share-subscriber-added'),
    eventOnce<any>(sharerA, 'screen-share-subscriber-removed'),
  ]);
  await request(host, 'screen-share-subscribe', {
    sharerParticipantId: sharerBSession.myParticipantId,
  });
  const [subscriberAddedToB, subscriberRemovedFromA] = await switchRouteToB;
  assert.deepEqual(subscriberAddedToB, { participantId: hostSession.myParticipantId });
  assert.deepEqual(subscriberRemovedFromA, { participantId: hostSession.myParticipantId });

  const noDuplicateSubscription = expectNoEvent(
    sharerB,
    'screen-share-subscriber-added',
  );
  await request(host, 'screen-share-subscribe', {
    sharerParticipantId: sharerBSession.myParticipantId,
  });
  await noDuplicateSubscription;

  const noStaleRemoval = expectNoEvent(sharerA, 'screen-share-subscriber-removed');
  assert.deepEqual(
    await request(host, 'screen-share-unsubscribe', {
      sharerParticipantId: sharerASession.myParticipantId,
    }),
    { unsubscribed: true },
  );
  await noStaleRemoval;

  await assert.rejects(
    request(sharerA, 'screen-share-subscribe', {
      sharerParticipantId: sharerASession.myParticipantId,
    }),
    /구독할 수 없습니다/,
  );

  const audioOfferAtA = eventOnce<any>(sharerA, 'webrtc-offer');
  await request(sharerB, 'webrtc-offer', {
    targetParticipantId: sharerASession.myParticipantId,
    mediaType: 'audio',
    description: { type: 'offer', sdp: 'audio-without-screen-sharer' },
  });
  const audioOffer = await audioOfferAtA;
  assert.equal(audioOffer.mediaType, 'audio');
  assert.equal('screenSharerId' in audioOffer, false);

  await assert.rejects(
    request(sharerA, 'webrtc-offer', {
      targetParticipantId: hostSession.myParticipantId,
      mediaType: 'screen',
      description: { type: 'offer', sdp: 'missing-sharer-id' },
    }),
    /screenSharerId/,
  );

  await assert.rejects(
    request(sharerA, 'webrtc-offer', {
      targetParticipantId: hostSession.myParticipantId,
      mediaType: 'screen',
      screenSharerId: sharerASession.myParticipantId,
      description: { type: 'offer', sdp: 'stale-screen-a' },
    }),
    /활성 상태인 화면 공유자/,
  );

  const offerBAtHost = eventOnce<any>(host, 'webrtc-offer');
  await request(sharerB, 'webrtc-offer', {
    targetParticipantId: hostSession.myParticipantId,
    mediaType: 'screen',
    screenSharerId: sharerBSession.myParticipantId,
    description: { type: 'offer', sdp: 'screen-b' },
  });
  assert.equal((await offerBAtHost).screenSharerId, sharerBSession.myParticipantId);

  const addBAsViewerOfA = eventOnce<any>(sharerA, 'screen-share-subscriber-added');
  await request(sharerB, 'screen-share-subscribe', {
    sharerParticipantId: sharerASession.myParticipantId,
  });
  assert.deepEqual(await addBAsViewerOfA, {
    participantId: sharerBSession.myParticipantId,
  });

  const addAAsViewerOfB = eventOnce<any>(sharerB, 'screen-share-subscriber-added');
  await request(sharerA, 'screen-share-subscribe', {
    sharerParticipantId: sharerBSession.myParticipantId,
  });
  assert.deepEqual(await addAAsViewerOfB, {
    participantId: sharerASession.myParticipantId,
  });

  const offerAAtB = eventOnce<any>(sharerB, 'webrtc-offer');
  await request(sharerA, 'webrtc-offer', {
    targetParticipantId: sharerBSession.myParticipantId,
    mediaType: 'screen',
    screenSharerId: sharerASession.myParticipantId,
    description: { type: 'offer', sdp: 'screen-a-to-b' },
  });
  assert.equal((await offerAAtB).screenSharerId, sharerASession.myParticipantId);

  const offerBAtA = eventOnce<any>(sharerA, 'webrtc-offer');
  await request(sharerB, 'webrtc-offer', {
    targetParticipantId: sharerASession.myParticipantId,
    mediaType: 'screen',
    screenSharerId: sharerBSession.myParticipantId,
    description: { type: 'offer', sdp: 'screen-b-to-a' },
  });
  assert.equal((await offerBAtA).screenSharerId, sharerBSession.myParticipantId);

  await assert.rejects(
    request(sharerA, 'webrtc-offer', {
      targetParticipantId: hostSession.myParticipantId,
      mediaType: 'screen',
      screenSharerId: sharerBSession.myParticipantId,
      description: { type: 'offer', sdp: 'wrong-sharer' },
    }),
    /활성 상태인 화면 공유자/,
  );

  const answerAtA = eventOnce<any>(sharerA, 'webrtc-answer');
  await request(sharerB, 'webrtc-answer', {
    targetParticipantId: sharerASession.myParticipantId,
    mediaType: 'screen',
    screenSharerId: sharerASession.myParticipantId,
    description: { type: 'answer', sdp: 'screen-answer-a' },
  });
  const answer = await answerAtA;
  assert.equal(answer.senderParticipantId, sharerBSession.myParticipantId);
  assert.equal(answer.screenSharerId, sharerASession.myParticipantId);

  await assert.rejects(
    request(host, 'webrtc-answer', {
      targetParticipantId: sharerASession.myParticipantId,
      mediaType: 'screen',
      screenSharerId: sharerBSession.myParticipantId,
      description: { type: 'answer', sdp: 'wrong-answer-target' },
    }),
    /응답 대상이 활성 화면 공유자/,
  );

  const candidate = {
    candidate: 'candidate:1 1 UDP 2122260223 127.0.0.1 5000 typ host',
    sdpMid: '0',
    sdpMLineIndex: 0,
  };
  const candidateAtB = eventOnce<any>(sharerB, 'webrtc-ice-candidate');
  await request(sharerA, 'webrtc-ice-candidate', {
    targetParticipantId: sharerBSession.myParticipantId,
    mediaType: 'screen',
    screenSharerId: sharerASession.myParticipantId,
    candidate,
  });
  assert.equal((await candidateAtB).screenSharerId, sharerASession.myParticipantId);

  const candidateAtA = eventOnce<any>(sharerA, 'webrtc-ice-candidate');
  await request(sharerB, 'webrtc-ice-candidate', {
    targetParticipantId: sharerASession.myParticipantId,
    mediaType: 'screen',
    screenSharerId: sharerASession.myParticipantId,
    candidate,
  });
  assert.equal((await candidateAtA).senderParticipantId, sharerBSession.myParticipantId);

  await assert.rejects(
    request(host, 'webrtc-ice-candidate', {
      targetParticipantId: sharerASession.myParticipantId,
      mediaType: 'screen',
      screenSharerId: sharerBSession.myParticipantId,
      candidate,
    }),
    /화면 공유 시그널링 권한/,
  );

  const stoppedAtB = eventOnce<any>(sharerB, 'screen-share-state');
  const blockedUpdateAtA = eventOnce<any>(sharerA, 'participant-updated');
  assert.deepEqual(
    await request(host, 'host-block-screen', {
      targetParticipantId: sharerASession.myParticipantId,
      block: true,
    }),
    { blocked: true },
  );
  assert.deepEqual(await stoppedAtB, {
    participantId: sharerASession.myParticipantId,
    sharing: false,
    reason: 'blocked',
  });
  const blockedParticipant = (await blockedUpdateAtA).participant;
  assert.equal(blockedParticipant.screenSharing, false);
  assert.equal(blockedParticipant.screenBlockedByHost, true);

  await assert.rejects(
    request(host, 'host-block-screen', {
      targetParticipantId: hostSession.myParticipantId,
      block: true,
    }),
    /대상 참가자를 찾을 수 없습니다/,
  );
  await assert.rejects(
    request(sharerA, 'screen-share-state', { sharing: true }),
    /화면 공유가 차단/,
  );
  await assert.rejects(
    request(host, 'screen-share-subscribe', {
      sharerParticipantId: sharerASession.myParticipantId,
    }),
    /공유하고 있지 않거나/,
  );
  await assert.rejects(
    request(sharerA, 'webrtc-offer', {
      targetParticipantId: hostSession.myParticipantId,
      mediaType: 'screen',
      screenSharerId: sharerASession.myParticipantId,
      description: { type: 'offer', sdp: 'blocked-offer' },
    }),
    /활성 상태인 화면 공유자/,
  );

  const offerBAfterBlockAtHost = eventOnce<any>(host, 'webrtc-offer');
  await request(sharerB, 'webrtc-offer', {
    targetParticipantId: hostSession.myParticipantId,
    mediaType: 'screen',
    screenSharerId: sharerBSession.myParticipantId,
    description: { type: 'offer', sdp: 'screen-b-still-active' },
  });
  assert.equal(
    (await offerBAfterBlockAtHost).screenSharerId,
    sharerBSession.myParticipantId,
  );

  assert.deepEqual(
    await request(host, 'host-block-screen', {
      targetParticipantId: sharerASession.myParticipantId,
      block: false,
    }),
    { blocked: false },
  );
  const restartedAtB = eventOnce<any>(sharerB, 'screen-share-state');
  await request(sharerA, 'screen-share-state', { sharing: true });
  assert.deepEqual(await restartedAtB, {
    participantId: sharerASession.myParticipantId,
    sharing: true,
  });

  await assert.rejects(
    request(sharerA, 'webrtc-offer', {
      targetParticipantId: sharerBSession.myParticipantId,
      mediaType: 'screen',
      screenSharerId: sharerASession.myParticipantId,
      description: { type: 'offer', sdp: 'subscription-cleared-by-block' },
    }),
    /활성 상태인 화면 공유자/,
  );

  const resubscribedBAtA = eventOnce<any>(sharerA, 'screen-share-subscriber-added');
  await request(sharerB, 'screen-share-subscribe', {
    sharerParticipantId: sharerASession.myParticipantId,
  });
  assert.deepEqual(await resubscribedBAtA, {
    participantId: sharerBSession.myParticipantId,
  });

  const disconnectedStateAtB = eventOnce<any>(sharerB, 'screen-share-state');
  const disconnectedParticipantAtB = eventOnce<any>(sharerB, 'participant-disconnected');
  const disconnectedViewerRemovedAtB = eventOnce<any>(
    sharerB,
    'screen-share-subscriber-removed',
  );
  sharerA.close();
  const [disconnectedState, disconnectedParticipant, disconnectedViewerRemoved] = await Promise.all([
    disconnectedStateAtB,
    disconnectedParticipantAtB,
    disconnectedViewerRemovedAtB,
  ]);
  assert.deepEqual(disconnectedState, {
    participantId: sharerASession.myParticipantId,
    sharing: false,
    reason: 'disconnected',
  });
  assert.equal(disconnectedParticipant.participant.screenSharing, false);
  assert.deepEqual(disconnectedViewerRemoved, {
    participantId: sharerASession.myParticipantId,
  });

  const restoredSharerA = await connectClient();
  const restoredSession = await request<any>(restoredSharerA, 'resume-session', {
    roomCode: hostSession.roomCode,
    resumeToken: sharerASession.resumeToken,
  });
  const restoredA = restoredSession.participants.find(
    (participant: any) => participant.participantId === sharerASession.myParticipantId,
  );
  const stillSharingB = restoredSession.participants.find(
    (participant: any) => participant.participantId === sharerBSession.myParticipantId,
  );
  assert.equal(restoredA.screenSharing, false);
  assert.equal(restoredA.ready, false);
  assert.equal(restoredA.screenBlockedByHost, false);
  assert.equal(stillSharingB.screenSharing, true);

  const lateViewer = await connectClient();
  const lateViewerSession = await request<any>(lateViewer, 'join-room', {
    roomCode: hostSession.roomCode,
    inviteToken: hostSession.inviteTokenId,
    nickname: '늦은 시청자',
  });
  const unreadyA = lateViewerSession.participants.find(
    (participant: any) => participant.participantId === sharerASession.myParticipantId,
  );
  assert.equal(unreadyA.ready, false);
  assert.equal(unreadyA.screenSharing, false);

  const restoredReadyAtB = eventOnce<any>(sharerB, 'peer-ready');
  const noPeerReadyAtUnreadyViewer = expectNoEvent(lateViewer, 'peer-ready');
  const noSeparateRepublishState = expectNoEvent(sharerB, 'screen-share-state');
  const readyResponse = await request<any>(
    restoredSharerA,
    'participant-ready',
    { screenSharing: true },
  );
  assert.equal(readyResponse.ready, true);
  assert.equal(readyResponse.screenSharing, true);
  assert.equal(
    readyResponse.participants.find(
      (participant: any) => participant.participantId === sharerASession.myParticipantId,
    ).screenSharing,
    true,
  );
  const restoredReady = await restoredReadyAtB;
  assert.equal(restoredReady.reconnected, true);
  assert.equal(restoredReady.participant.screenSharing, true);
  assert.equal(restoredReady.participant.ready, true);
  await noPeerReadyAtUnreadyViewer;
  await noSeparateRepublishState;

  const lateReadyResponse = await request<any>(lateViewer, 'participant-ready', {
    screenSharing: false,
  });
  assert.equal(
    lateReadyResponse.participants.find(
      (participant: any) => participant.participantId === sharerASession.myParticipantId,
    ).screenSharing,
    true,
  );
  await assert.rejects(
    request(restoredSharerA, 'webrtc-offer', {
      targetParticipantId: sharerBSession.myParticipantId,
      mediaType: 'screen',
      screenSharerId: sharerASession.myParticipantId,
      description: { type: 'offer', sdp: 'requires-fresh-subscription' },
    }),
    /활성 상태인 화면 공유자/,
  );

  const freshSubscriberAtA = eventOnce<any>(restoredSharerA, 'screen-share-subscriber-added');
  await request(sharerB, 'screen-share-subscribe', {
    sharerParticipantId: sharerASession.myParticipantId,
  });
  assert.deepEqual(await freshSubscriberAtA, {
    participantId: sharerBSession.myParticipantId,
  });
  const freshOfferAtB = eventOnce<any>(sharerB, 'webrtc-offer');
  await request(restoredSharerA, 'webrtc-offer', {
    targetParticipantId: sharerBSession.myParticipantId,
    mediaType: 'screen',
    screenSharerId: sharerASession.myParticipantId,
    description: { type: 'offer', sdp: 'freshly-authorized' },
  });
  assert.equal((await freshOfferAtB).screenSharerId, sharerASession.myParticipantId);

  await request(host, 'leave-room');
});

test('concurrent and disconnected admissions do not leave ghost state', async () => {
  const concurrentClient = await connectClient();
  const concurrentResults = await Promise.allSettled(
    Array.from({ length: 4 }, (_, index) =>
      request<any>(concurrentClient, 'create-room', {
        title: `동시 생성 ${index}`,
        isPublic: true,
        password: 'slow-password',
        maxParticipants: 2,
        nickname: '동시 사용자',
      }),
    ),
  );
  const successfulCreates = concurrentResults.filter(
    (result): result is PromiseFulfilledResult<any> => result.status === 'fulfilled',
  );
  assert.equal(successfulCreates.length, 1);
  await request(concurrentClient, 'leave-room');

  const disconnectingHost = await connectClient();
  const orphanTitle = `orphan-${Date.now()}`;
  disconnectingHost.emit('create-room', {
    title: orphanTitle,
    isPublic: true,
    password: 'slow-password',
    maxParticipants: 2,
    nickname: '종료 방장',
  }, () => undefined);
  await new Promise((resolve) => setTimeout(resolve, 10));
  disconnectingHost.close();
  await new Promise((resolve) => setTimeout(resolve, 400));
  const orphanRooms = await (
    await fetch(`${baseUrl}/api/rooms?search=${encodeURIComponent(orphanTitle)}`)
  ).json() as { rooms: unknown[] };
  assert.equal(orphanRooms.rooms.length, 0);

  const capacityHost = await connectClient();
  const capacityRoom = await request<any>(capacityHost, 'create-room', {
    title: '입장 취소 검증',
    isPublic: true,
    password: 'join-password',
    maxParticipants: 2,
    nickname: '정원 방장',
  });
  await request(capacityHost, 'participant-ready');

  const disconnectingGuest = await connectClient();
  disconnectingGuest.emit('join-room', {
    roomCode: capacityRoom.roomCode,
    password: 'join-password',
    nickname: '중간 종료 참가자',
  }, () => undefined);
  await new Promise((resolve) => setTimeout(resolve, 10));
  disconnectingGuest.close();
  await new Promise((resolve) => setTimeout(resolve, 400));

  const roomInfo = await (
    await fetch(`${baseUrl}/api/rooms/${capacityRoom.roomCode}`)
  ).json() as { currentParticipants: number };
  assert.equal(roomInfo.currentParticipants, 1);
  await request(capacityHost, 'leave-room');
});
