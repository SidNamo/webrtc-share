import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import cors from 'cors';
import { createHmac, randomUUID } from 'crypto';
import { Server, Socket } from 'socket.io';
import {
  DEFAULT_MAX_PARTICIPANTS,
  RECONNECT_GRACE_PERIOD_MS,
  RoomManager,
} from './roomManager';
import {
  ChatMessage,
  Participant,
  PublicParticipant,
  Room,
  RoomSession,
} from './types';

type Success<T> = { ok: true; data: T };
type Failure = { ok: false; error: string };
type Ack<T> = (response: Success<T> | Failure) => void;
type SessionDescription = { type: 'offer' | 'answer'; sdp: string };
type IceCandidateData = {
  candidate: string;
  sdpMid: string | null;
  sdpMLineIndex: number | null;
  usernameFragment?: string;
};

const configuredMax = Number.parseInt(process.env.MAX_PARTICIPANTS ?? '', 10);
const serviceMaxParticipants = Number.isInteger(configuredMax)
  ? Math.max(2, Math.min(50, configuredMax))
  : DEFAULT_MAX_PARTICIPANTS;
const configuredOrigins = (process.env.CLIENT_ORIGIN ?? '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
const developmentOrigins = new Set([
  'http://localhost:3000',
  'http://127.0.0.1:3000',
]);

function isAllowedOrigin(origin?: string, host?: string): boolean {
  if (!origin) return true;
  if (configuredOrigins.includes(origin)) return true;
  if (developmentOrigins.has(origin)) return true;
  try {
    return Boolean(host && new URL(origin).host === host);
  } catch {
    return false;
  }
}

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  maxHttpBufferSize: 512_000,
  cors: {
    origin: true,
    methods: ['GET', 'POST'],
  },
  allowRequest(request, callback) {
    callback(null, isAllowedOrigin(request.headers.origin, request.headers.host));
  },
});
const roomManager = new RoomManager(serviceMaxParticipants);

app.disable('x-powered-by');
app.use((req, res, next) => {
  if (!isAllowedOrigin(req.headers.origin, req.headers.host)) {
    return res.status(403).json({ error: '허용되지 않은 Origin입니다.' });
  }
  return next();
});
app.use(
  cors({
    origin: true,
  }),
);
app.use(express.json({ limit: '32kb' }));
app.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

app.get('/api/config', (_req, res) => {
  const iceServers: Array<{
    urls: string | string[];
    username?: string;
    credential?: string;
  }> = [
    {
      urls: (process.env.STUN_URL ?? 'stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302')
        .split(',')
        .map((url) => url.trim())
        .filter(Boolean),
    },
  ];
  const turnUrls = (process.env.TURN_URL ?? '')
    .split(',')
    .map((url) => url.trim())
    .filter(Boolean);
  if (turnUrls.length > 0) {
    let username = process.env.TURN_USERNAME;
    let credential = process.env.TURN_CREDENTIAL;
    if (process.env.TURN_SECRET) {
      username = `${Math.floor(Date.now() / 1000) + 3600}:${randomUUID()}`;
      credential = createHmac('sha1', process.env.TURN_SECRET)
        .update(username)
        .digest('base64');
    }
    iceServers.push({ urls: turnUrls, username, credential });
  }
  res.json({ maxParticipants: serviceMaxParticipants, iceServers });
});

app.get('/api/rooms', (req, res) => {
  const rawSearch = req.query.search;
  if (rawSearch !== undefined && typeof rawSearch !== 'string') {
    return res.status(400).json({ error: '검색어 형식이 올바르지 않습니다.' });
  }
  const search = rawSearch?.trim() ?? '';
  if (search.length > 80) {
    return res.status(400).json({ error: '검색어는 80자 이하여야 합니다.' });
  }
  return res.json({ rooms: roomManager.getPublicRooms(search) });
});

app.get('/api/rooms/:code', (req, res) => {
  const roomCode = req.params.code.toUpperCase();
  if (!/^[A-Z0-9]{8}$/.test(roomCode)) {
    return res.status(400).json({ error: '방 코드는 영문 대문자와 숫자 8자리입니다.' });
  }
  const room = roomManager.getRoom(roomCode);
  if (!room) return res.status(404).json({ error: '방을 찾을 수 없습니다.' });
  if (room.status !== 'active') {
    return res.status(409).json({ error: '방장 재연결을 기다리는 중입니다.' });
  }
  return res.json({
    roomCode: room.roomCode,
    title: room.title,
    hasPassword: room.hasPassword,
    currentParticipants: room.participants.size,
    maxParticipants: room.maxParticipants,
    isPublic: room.isPublic,
  });
});

app.get('/api/invite/:token', (req, res) => {
  const token = req.params.token;
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) {
    return res.status(400).json({ error: '초대 링크 형식이 올바르지 않습니다.' });
  }
  const roomCode = roomManager.getRoomCodeByInviteToken(token);
  const room = roomCode ? roomManager.getRoom(roomCode) : undefined;
  if (!room) {
    return res.status(404).json({ error: '유효하지 않거나 만료된 초대 링크입니다.' });
  }
  if (room.status !== 'active') {
    return res.status(409).json({ error: '방장 재연결을 기다리는 중입니다.' });
  }
  return res.json({
    roomCode: room.roomCode,
    title: room.title,
    currentParticipants: room.participants.size,
    maxParticipants: room.maxParticipants,
    isPublic: room.isPublic,
  });
});

const clientDistPath = path.join(__dirname, '../../client/dist');
app.use(express.static(clientDistPath));
app.get('/{*splat}', (req, res, next) => {
  if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) return next();
  return res.sendFile(path.join(clientDistPath, 'index.html'), (error) => {
    if (error && !res.headersSent) res.status(404).send('Not Found');
  });
});

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('요청 형식이 올바르지 않습니다.');
  }
  return value as Record<string, unknown>;
}

function requiredString(
  record: Record<string, unknown>,
  key: string,
  minLength: number,
  maxLength: number,
): string {
  const value = record[key];
  if (typeof value !== 'string') throw new Error(`${key} 값이 올바르지 않습니다.`);
  const trimmed = value.trim();
  if (trimmed.length < minLength || trimmed.length > maxLength) {
    throw new Error(`${key} 값은 ${minLength}~${maxLength}자여야 합니다.`);
  }
  return trimmed;
}

function optionalString(
  record: Record<string, unknown>,
  key: string,
  maxLength: number,
): string | undefined {
  const value = record[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' || value.length > maxLength) {
    throw new Error(`${key} 값이 올바르지 않습니다.`);
  }
  return value;
}

function requiredBoolean(record: Record<string, unknown>, key: string): boolean {
  const value = record[key];
  if (typeof value !== 'boolean') throw new Error(`${key} 값이 올바르지 않습니다.`);
  return value;
}

function requiredInteger(
  record: Record<string, unknown>,
  key: string,
  min: number,
  max: number,
): number {
  const value = record[key];
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) {
    throw new Error(`${key} 값은 ${min}~${max} 사이의 정수여야 합니다.`);
  }
  return value as number;
}

function roomCodeFrom(record: Record<string, unknown>): string {
  const roomCode = requiredString(record, 'roomCode', 8, 8).toUpperCase();
  if (!/^[A-Z0-9]{8}$/.test(roomCode)) {
    throw new Error('방 코드는 영문 대문자와 숫자 8자리입니다.');
  }
  return roomCode;
}

function participantIdFrom(record: Record<string, unknown>, key = 'targetParticipantId'): string {
  return requiredString(record, key, 10, 64);
}

function mediaTypeFrom(record: Record<string, unknown>): 'screen' | 'audio' {
  const value = record.mediaType;
  if (value !== 'screen' && value !== 'audio') {
    throw new Error('미디어 유형이 올바르지 않습니다.');
  }
  return value;
}

function descriptionFrom(
  record: Record<string, unknown>,
  expectedType: 'offer' | 'answer',
): SessionDescription {
  const description = asRecord(record.description);
  if (description.type !== expectedType || typeof description.sdp !== 'string') {
    throw new Error('WebRTC 세션 정보가 올바르지 않습니다.');
  }
  if (description.sdp.length > 250_000) throw new Error('WebRTC 세션 정보가 너무 큽니다.');
  return { type: expectedType, sdp: description.sdp };
}

function candidateFrom(record: Record<string, unknown>): IceCandidateData {
  const candidate = asRecord(record.candidate);
  if (typeof candidate.candidate !== 'string' || candidate.candidate.length > 8192) {
    throw new Error('ICE candidate가 올바르지 않습니다.');
  }
  return {
    candidate: candidate.candidate,
    sdpMid: typeof candidate.sdpMid === 'string' ? candidate.sdpMid : null,
    sdpMLineIndex:
      typeof candidate.sdpMLineIndex === 'number' ? candidate.sdpMLineIndex : null,
    usernameFragment:
      typeof candidate.usernameFragment === 'string'
        ? candidate.usernameFragment
        : undefined,
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : '요청 처리 중 오류가 발생했습니다.';
}

function handleRequest<T>(
  socket: Socket,
  ack: Ack<T> | undefined,
  operation: () => Promise<T> | T,
): void {
  void Promise.resolve()
    .then(operation)
    .then((data) => {
      if (ack) ack({ ok: true, data });
    })
    .catch((error) => {
      const message = errorMessage(error);
      if (ack) ack({ ok: false, error: message });
      else socket.emit('error-message', { message });
    });
}

function emitToReadyParticipants(
  room: Room,
  event: string,
  data: unknown,
  excludeParticipantId?: string,
): void {
  for (const participant of room.participants.values()) {
    if (
      participant.participantId === excludeParticipantId ||
      !participant.connected ||
      !participant.ready ||
      !participant.socketId
    ) {
      continue;
    }
    io.sockets.sockets.get(participant.socketId)?.emit(event, data);
  }
}

function emitScreenSubscriberRemoved(
  room: Room,
  sharerParticipantId: string | null,
  subscriberParticipantId: string,
): void {
  if (!sharerParticipantId) return;
  const sharer = room.participants.get(sharerParticipantId);
  if (!sharer?.connected || !sharer.ready || !sharer.socketId) return;
  io.sockets.sockets.get(sharer.socketId)?.emit('screen-share-subscriber-removed', {
    participantId: subscriberParticipantId,
  });
}

function requireHost(socketId: string): { room: Room; participant: Participant } {
  const context = roomManager.getContextBySocket(socketId);
  if (!context || !context.participant.isHost || context.room.hostId !== context.participant.participantId) {
    throw new Error('방장만 사용할 수 있는 기능입니다.');
  }
  return context;
}

function closeRoom(roomCode: string): void {
  const room = roomManager.getRoom(roomCode);
  if (!room) return;
  io.to(room.roomCode).emit('room-closed', { message: '방장이 방을 종료했습니다.' });
  io.in(room.roomCode).socketsLeave(room.roomCode);
  roomManager.destroyRoom(room.roomCode);
}

function handleDisconnectedSocket(socketId: string): void {
  const result = roomManager.disconnectParticipant(socketId, true);
  if (!result) return;
  const { room, participant } = result;

  emitScreenSubscriberRemoved(
    room,
    result.subscribedScreenSharerId,
    participant.participantId,
  );

  if (result.wasScreenSharing) {
    emitToReadyParticipants(room, 'screen-share-state', {
      participantId: participant.participantId,
      sharing: false,
      reason: 'disconnected',
    });
  }
  emitToReadyParticipants(
    room,
    'participant-disconnected',
    { participant: roomManager.toPublicParticipant(participant) },
    participant.participantId,
  );

  if (participant.isHost) {
    emitToReadyParticipants(
      room,
      'host-disconnect-grace-period',
      { message: '방장의 연결이 일시적으로 끊겼습니다. 재연결을 기다립니다.' },
      participant.participantId,
    );
    room.hostDisconnectTimer = setTimeout(
      () => closeRoom(room.roomCode),
      RECONNECT_GRACE_PERIOD_MS,
    );
    return;
  }

  if (!result.reconnectable) return;

  participant.reconnectTimer = setTimeout(() => {
    const removed = roomManager.removeDisconnectedParticipant(
      room.roomCode,
      participant.participantId,
    );
    if (removed) {
      emitToReadyParticipants(room, 'user-left', {
        participantId: removed.participantId,
        nickname: removed.nickname,
      });
    }
  }, RECONNECT_GRACE_PERIOD_MS);
}

io.on('connection', (socket: Socket) => {
  const joinAttempts: number[] = [];
  const chatAttempts: number[] = [];
  let admissionPending = false;
  let admissionCancelled = false;

  const ensureAdmissionActive = () => {
    if (admissionCancelled || !socket.connected) {
      throw new Error('연결이 종료되어 요청이 취소되었습니다.');
    }
  };

  const handleAdmissionRequest = <T>(
    ack: Ack<T> | undefined,
    operation: () => Promise<T>,
  ) => {
    if (admissionPending) {
      const message = '다른 방 입장 요청을 처리 중입니다.';
      if (ack) ack({ ok: false, error: message });
      else socket.emit('error-message', { message });
      return;
    }
    admissionPending = true;
    admissionCancelled = false;
    handleRequest(socket, ack, async () => {
      try {
        return await operation();
      } finally {
        admissionPending = false;
      }
    });
  };

  const consumeRateLimit = (
    timestamps: number[],
    maxAttempts: number,
    windowMs: number,
    message: string,
  ) => {
    const now = Date.now();
    while (timestamps.length && timestamps[0] < now - windowMs) timestamps.shift();
    if (timestamps.length >= maxAttempts) throw new Error(message);
    timestamps.push(now);
  };

  socket.on('create-room', (payload: unknown, ack?: Ack<RoomSession>) => {
    handleAdmissionRequest(ack, async () => {
      const record = asRecord(payload);
      const title = requiredString(record, 'title', 1, 60);
      const nickname = requiredString(record, 'nickname', 1, 20);
      const isPublic = requiredBoolean(record, 'isPublic');
      const maxParticipants = requiredInteger(
        record,
        'maxParticipants',
        2,
        serviceMaxParticipants,
      );
      const rawPassword = optionalString(record, 'password', 72);
      const password = rawPassword && rawPassword.length > 0 ? rawPassword : undefined;
      ensureAdmissionActive();
      let createdRoom: Room | undefined;
      try {
        const { room, host, resumeToken } = await roomManager.createRoom({
          title,
          isPublic,
          password,
          maxParticipants,
          hostNickname: nickname,
          hostSocketId: socket.id,
        });
        createdRoom = room;
        ensureAdmissionActive();
        await socket.join(room.roomCode);
        ensureAdmissionActive();
        return roomManager.toRoomSession(room, host, resumeToken);
      } catch (error) {
        if (createdRoom) {
          socket.leave(createdRoom.roomCode);
          roomManager.destroyRoom(createdRoom.roomCode);
        }
        throw error;
      }
    });
  });

  socket.on('join-room', (payload: unknown, ack?: Ack<RoomSession>) => {
    handleAdmissionRequest(ack, async () => {
      consumeRateLimit(joinAttempts, 10, 60_000, '입장 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.');
      const record = asRecord(payload);
      const roomCode = roomCodeFrom(record);
      const nickname = requiredString(record, 'nickname', 1, 20);
      const password = optionalString(record, 'password', 72);
      const inviteToken = optionalString(record, 'inviteToken', 100);
      const access = await roomManager.verifyAccessAndCapacity(
        roomCode,
        password,
        inviteToken,
      );
      if (!access.success || !access.room) {
        throw new Error(access.error ?? '입장에 실패했습니다.');
      }
      ensureAdmissionActive();
      const result = roomManager.addParticipant(roomCode, socket.id, nickname);
      if (!result.success || !result.participant || !result.resumeToken) {
        throw new Error(result.error ?? '입장에 실패했습니다.');
      }
      try {
        await socket.join(access.room.roomCode);
        ensureAdmissionActive();
        return roomManager.toRoomSession(
          access.room,
          result.participant,
          result.resumeToken,
        );
      } catch (error) {
        socket.leave(access.room.roomCode);
        roomManager.removeParticipantById(
          access.room.roomCode,
          result.participant.participantId,
        );
        throw error;
      }
    });
  });

  socket.on('resume-session', (payload: unknown, ack?: Ack<RoomSession>) => {
    handleAdmissionRequest(ack, async () => {
      const record = asRecord(payload);
      const roomCode = roomCodeFrom(record);
      const resumeToken = requiredString(record, 'resumeToken', 20, 100);
      ensureAdmissionActive();
      const restored = roomManager.restoreParticipant(roomCode, resumeToken, socket.id);
      if (!restored) throw new Error('세션을 복구할 수 없습니다.');
      try {
        await socket.join(restored.room.roomCode);
        ensureAdmissionActive();
        return roomManager.toRoomSession(
          restored.room,
          restored.participant,
          restored.resumeToken,
        );
      } catch (error) {
        handleDisconnectedSocket(socket.id);
        throw error;
      }
    });
  });

  socket.on('participant-ready', (payload: unknown, ack?: Ack<{
    ready: true;
    screenSharing: boolean;
    participants: PublicParticipant[];
  }>) => {
    handleRequest(socket, ack, () => {
      const record = asRecord(payload);
      const requestedScreenSharing = record.screenSharing === undefined
        ? undefined
        : requiredBoolean(record, 'screenSharing');
      const result = roomManager.markReady(socket.id);
      if (!result) throw new Error('참가자 세션을 찾을 수 없습니다.');
      if (!result.alreadyReady && requestedScreenSharing !== undefined) {
        result.participant.screenSharing =
          requestedScreenSharing && !result.participant.screenBlockedByHost;
      }
      const participant = roomManager.toPublicParticipant(result.participant);
      if (!result.alreadyReady) {
        emitToReadyParticipants(
          result.room,
          'peer-ready',
          { participant, reconnected: result.reconnected },
          result.participant.participantId,
        );
        if (result.reconnected && result.participant.isHost) {
          emitToReadyParticipants(
            result.room,
            'host-reconnected',
            { hostNickname: result.participant.nickname },
            result.participant.participantId,
          );
        }
      }
      return {
        ready: true as const,
        screenSharing: result.participant.screenSharing,
        participants: Array.from(result.room.participants.values()).map((item) =>
          roomManager.toPublicParticipant(item)
        ),
      };
    });
  });

  socket.on('webrtc-offer', (payload: unknown, ack?: Ack<{ delivered: true }>) => {
    handleRequest(socket, ack, () => {
      const record = asRecord(payload);
      const targetParticipantId = participantIdFrom(record);
      const mediaType = mediaTypeFrom(record);
      const screenSharerId = mediaType === 'screen'
        ? participantIdFrom(record, 'screenSharerId')
        : undefined;
      const description = descriptionFrom(record, 'offer');
      const signal = roomManager.getTargetInSameRoom(socket.id, targetParticipantId);
      if (!signal) throw new Error('시그널링 대상을 찾을 수 없습니다.');
      if (
        mediaType === 'screen' &&
        (
          signal.source.participantId !== screenSharerId ||
          !signal.source.screenSharing ||
          signal.source.screenBlockedByHost ||
          signal.target.subscribedScreenSharerId !== screenSharerId
        )
      ) {
        throw new Error('활성 상태인 화면 공유자만 화면 공유 제안을 보낼 수 있습니다.');
      }
      io.sockets.sockets.get(signal.target.socketId!)?.emit('webrtc-offer', {
        senderParticipantId: signal.source.participantId,
        description,
        mediaType,
        ...(screenSharerId ? { screenSharerId } : {}),
      });
      return { delivered: true as const };
    });
  });

  socket.on('webrtc-answer', (payload: unknown, ack?: Ack<{ delivered: true }>) => {
    handleRequest(socket, ack, () => {
      const record = asRecord(payload);
      const targetParticipantId = participantIdFrom(record);
      const mediaType = mediaTypeFrom(record);
      const screenSharerId = mediaType === 'screen'
        ? participantIdFrom(record, 'screenSharerId')
        : undefined;
      const description = descriptionFrom(record, 'answer');
      const signal = roomManager.getTargetInSameRoom(socket.id, targetParticipantId);
      if (!signal) throw new Error('시그널링 대상을 찾을 수 없습니다.');
      if (
        mediaType === 'screen' &&
        (
          signal.target.participantId !== screenSharerId ||
          !signal.target.screenSharing ||
          signal.target.screenBlockedByHost ||
          signal.source.subscribedScreenSharerId !== screenSharerId
        )
      ) {
        throw new Error('화면 공유 응답 대상이 활성 화면 공유자가 아닙니다.');
      }
      io.sockets.sockets.get(signal.target.socketId!)?.emit('webrtc-answer', {
        senderParticipantId: signal.source.participantId,
        description,
        mediaType,
        ...(screenSharerId ? { screenSharerId } : {}),
      });
      return { delivered: true as const };
    });
  });

  socket.on('webrtc-ice-candidate', (payload: unknown, ack?: Ack<{ delivered: true }>) => {
    handleRequest(socket, ack, () => {
      const record = asRecord(payload);
      const targetParticipantId = participantIdFrom(record);
      const mediaType = mediaTypeFrom(record);
      const screenSharerId = mediaType === 'screen'
        ? participantIdFrom(record, 'screenSharerId')
        : undefined;
      const candidate = candidateFrom(record);
      const signal = roomManager.getTargetInSameRoom(socket.id, targetParticipantId);
      if (!signal) throw new Error('시그널링 대상을 찾을 수 없습니다.');
      if (mediaType === 'screen') {
        const sharer = signal.room.participants.get(screenSharerId!);
        const sourceIsSharer = signal.source.participantId === screenSharerId;
        const targetIsSharer = signal.target.participantId === screenSharerId;
        const viewer = sourceIsSharer ? signal.target : signal.source;
        if (
          !sharer ||
          !sharer.screenSharing ||
          sharer.screenBlockedByHost ||
          sourceIsSharer === targetIsSharer ||
          viewer.subscribedScreenSharerId !== screenSharerId
        ) {
          throw new Error('화면 공유 시그널링 권한이 없습니다.');
        }
      }
      io.sockets.sockets.get(signal.target.socketId!)?.emit('webrtc-ice-candidate', {
        senderParticipantId: signal.source.participantId,
        candidate,
        mediaType,
        ...(screenSharerId ? { screenSharerId } : {}),
      });
      return { delivered: true as const };
    });
  });

  socket.on('screen-share-state', (payload: unknown, ack?: Ack<{ sharing: boolean }>) => {
    handleRequest(socket, ack, () => {
      const sharing = requiredBoolean(asRecord(payload), 'sharing');
      const context = roomManager.getContextBySocket(socket.id);
      if (!context || !context.participant.ready) {
        throw new Error('참가자 세션을 찾을 수 없습니다.');
      }
      if (sharing && context.participant.screenBlockedByHost) {
        throw new Error('방장에 의해 화면 공유가 차단되어 있습니다.');
      }
      context.participant.screenSharing = sharing;
      if (!sharing) {
        roomManager.clearSubscriptionsToScreenSharer(
          context.room,
          context.participant.participantId,
        );
      }
      emitToReadyParticipants(
        context.room,
        'screen-share-state',
        {
          participantId: context.participant.participantId,
          sharing,
          ...(!sharing ? { reason: 'stopped' } : {}),
        },
        context.participant.participantId,
      );
      return { sharing };
    });
  });

  socket.on(
    'screen-share-subscribe',
    (payload: unknown, ack?: Ack<{ subscribed: true }>) => {
      handleRequest(socket, ack, () => {
        const sharerParticipantId = participantIdFrom(
          asRecord(payload),
          'sharerParticipantId',
        );
        const subscription = roomManager.selectScreenSharer(
          socket.id,
          sharerParticipantId,
        );
        if (!subscription) {
          throw new Error('대상 참가자가 화면을 공유하고 있지 않거나 구독할 수 없습니다.');
        }
        if (subscription.changed) {
          emitScreenSubscriberRemoved(
            subscription.room,
            subscription.previousSharer?.participantId ?? null,
            subscription.viewer.participantId,
          );
          io.sockets.sockets.get(subscription.sharer.socketId!)?.emit(
            'screen-share-subscriber-added',
            { participantId: subscription.viewer.participantId },
          );
        }
        return { subscribed: true as const };
      });
    },
  );

  socket.on(
    'screen-share-unsubscribe',
    (payload: unknown, ack?: Ack<{ unsubscribed: true }>) => {
      handleRequest(socket, ack, () => {
        const sharerParticipantId = participantIdFrom(
          asRecord(payload),
          'sharerParticipantId',
        );
        const subscription = roomManager.clearScreenSubscription(
          socket.id,
          sharerParticipantId,
        );
        if (!subscription) {
          throw new Error('화면 공유 참가자를 찾을 수 없습니다.');
        }
        if (subscription.removed) {
          emitScreenSubscriberRemoved(
            subscription.room,
            subscription.sharer.participantId,
            subscription.viewer.participantId,
          );
        }
        return { unsubscribed: true as const };
      });
    },
  );

  socket.on('toggle-mic', (payload: unknown, ack?: Ack<{ enabled: boolean }>) => {
    handleRequest(socket, ack, () => {
      const enabled = requiredBoolean(asRecord(payload), 'enabled');
      const context = roomManager.getContextBySocket(socket.id);
      if (!context) throw new Error('참가자 세션을 찾을 수 없습니다.');
      if (context.participant.micBlockedByHost && enabled) {
        throw new Error('방장에 의해 마이크 사용이 차단되어 있습니다.');
      }
      context.participant.micEnabled = enabled;
      emitToReadyParticipants(context.room, 'participant-updated', {
        participant: roomManager.toPublicParticipant(context.participant),
      });
      return { enabled };
    });
  });

  socket.on('send-chat', (payload: unknown, ack?: Ack<ChatMessage>) => {
    handleRequest(socket, ack, () => {
      consumeRateLimit(chatAttempts, 12, 5_000, '채팅 전송이 너무 빠릅니다.');
      const record = asRecord(payload);
      const message = requiredString(record, 'message', 1, 1000);
      const requestedId = optionalString(record, 'messageId', 64);
      if (requestedId && !/^[0-9a-f-]{36}$/i.test(requestedId)) {
        throw new Error('메시지 ID가 올바르지 않습니다.');
      }
      const context = roomManager.getContextBySocket(socket.id);
      if (!context) throw new Error('참가자 세션을 찾을 수 없습니다.');
      if (context.participant.chatBlockedByHost) {
        throw new Error('방장에 의해 채팅이 금지되어 있습니다.');
      }
      const chatMessage: ChatMessage = {
        id: requestedId ?? randomUUID(),
        senderId: context.participant.participantId,
        senderNickname: context.participant.nickname,
        message,
        timestamp: Date.now(),
      };
      emitToReadyParticipants(context.room, 'chat-message', chatMessage);
      return chatMessage;
    });
  });

  socket.on('update-room-settings', (payload: unknown, ack?: Ack<{
    title: string;
    maxParticipants: number;
    isPublic: boolean;
    hasPassword: boolean;
  }>) => {
    handleRequest(socket, ack, async () => {
      const { room, participant } = requireHost(socket.id);
      const record = asRecord(payload);
      const title = record.title === undefined
        ? undefined
        : requiredString(record, 'title', 1, 60);
      const maxParticipants = record.maxParticipants === undefined
        ? undefined
        : requiredInteger(record, 'maxParticipants', 2, serviceMaxParticipants);
      const isPublic = record.isPublic === undefined
        ? undefined
        : requiredBoolean(record, 'isPublic');
      const changePassword = record.changePassword === undefined
        ? false
        : requiredBoolean(record, 'changePassword');
      const password = changePassword
        ? optionalString(record, 'password', 72) ?? ''
        : undefined;
      const result = await roomManager.updateRoomSettings(
        room.roomCode,
        participant.participantId,
        { title, maxParticipants, isPublic, changePassword, password },
      );
      if (!result.success || !result.room) {
        throw new Error(result.error ?? '설정 변경에 실패했습니다.');
      }
      const settings = {
        title: result.room.title,
        maxParticipants: result.room.maxParticipants,
        isPublic: result.room.isPublic,
        hasPassword: result.room.hasPassword,
      };
      emitToReadyParticipants(result.room, 'room-settings-updated', settings);
      return settings;
    });
  });

  socket.on('regenerate-invite-link', (_payload: unknown, ack?: Ack<{ inviteTokenId: string }>) => {
    handleRequest(socket, ack, () => {
      const { room, participant } = requireHost(socket.id);
      const token = roomManager.regenerateInviteToken(
        room.roomCode,
        participant.participantId,
      );
      if (!token) throw new Error('초대 링크를 재발급할 수 없습니다.');
      const data = { inviteTokenId: token };
      emitToReadyParticipants(room, 'invite-link-regenerated', data);
      return data;
    });
  });

  socket.on('host-block-mic', (payload: unknown, ack?: Ack<{ blocked: boolean }>) => {
    handleRequest(socket, ack, () => {
      const { room } = requireHost(socket.id);
      const record = asRecord(payload);
      const targetId = participantIdFrom(record);
      const blocked = requiredBoolean(record, 'block');
      const target = room.participants.get(targetId);
      if (!target || target.isHost) throw new Error('대상 참가자를 찾을 수 없습니다.');
      target.micBlockedByHost = blocked;
      if (blocked) target.micEnabled = false;
      emitToReadyParticipants(room, 'participant-updated', {
        participant: roomManager.toPublicParticipant(target),
      });
      return { blocked };
    });
  });

  socket.on('host-block-screen', (payload: unknown, ack?: Ack<{ blocked: boolean }>) => {
    handleRequest(socket, ack, () => {
      const { room } = requireHost(socket.id);
      const record = asRecord(payload);
      const targetId = participantIdFrom(record);
      const blocked = requiredBoolean(record, 'block');
      const target = room.participants.get(targetId);
      if (!target || target.isHost) throw new Error('대상 참가자를 찾을 수 없습니다.');
      target.screenBlockedByHost = blocked;
      if (blocked && target.screenSharing) {
        target.screenSharing = false;
        roomManager.clearSubscriptionsToScreenSharer(room, target.participantId);
        emitToReadyParticipants(room, 'screen-share-state', {
          participantId: target.participantId,
          sharing: false,
          reason: 'blocked',
        });
      }
      emitToReadyParticipants(room, 'participant-updated', {
        participant: roomManager.toPublicParticipant(target),
      });
      return { blocked };
    });
  });

  socket.on('host-block-chat', (payload: unknown, ack?: Ack<{ blocked: boolean }>) => {
    handleRequest(socket, ack, () => {
      const { room } = requireHost(socket.id);
      const record = asRecord(payload);
      const targetId = participantIdFrom(record);
      const blocked = requiredBoolean(record, 'block');
      const target = room.participants.get(targetId);
      if (!target || target.isHost) throw new Error('대상 참가자를 찾을 수 없습니다.');
      target.chatBlockedByHost = blocked;
      emitToReadyParticipants(room, 'participant-updated', {
        participant: roomManager.toPublicParticipant(target),
      });
      return { blocked };
    });
  });

  socket.on('host-kick-participant', (payload: unknown, ack?: Ack<{ kicked: true }>) => {
    handleRequest(socket, ack, () => {
      const { room } = requireHost(socket.id);
      const targetId = participantIdFrom(asRecord(payload));
      const target = room.participants.get(targetId);
      if (!target || target.isHost) throw new Error('대상 참가자를 찾을 수 없습니다.');
      const targetSocket = target.socketId
        ? io.sockets.sockets.get(target.socketId)
        : undefined;
      const subscribedScreenSharerId = roomManager.clearScreenSubscriptionForViewer(
        room,
        target.participantId,
      );
      emitScreenSubscriberRemoved(room, subscribedScreenSharerId, target.participantId);
      if (target.screenSharing) {
        target.screenSharing = false;
        roomManager.clearSubscriptionsToScreenSharer(room, target.participantId);
        emitToReadyParticipants(room, 'screen-share-state', {
          participantId: target.participantId,
          sharing: false,
          reason: 'left',
        });
      }
      targetSocket?.emit('kicked-by-host', { message: '방장에 의해 추방되었습니다.' });
      targetSocket?.leave(room.roomCode);
      const removed = roomManager.removeParticipantById(room.roomCode, targetId);
      if (removed) {
        emitToReadyParticipants(room, 'user-left', {
          participantId: removed.participantId,
          nickname: removed.nickname,
        });
      }
      return { kicked: true as const };
    });
  });

  socket.on('leave-room', (_payload: unknown, ack?: Ack<{ left: true }>) => {
    admissionCancelled = true;
    handleRequest(socket, ack, () => {
      const result = roomManager.disconnectParticipant(socket.id, false);
      if (!result) return { left: true as const };
      emitScreenSubscriberRemoved(
        result.room,
        result.subscribedScreenSharerId,
        result.participant.participantId,
      );
      if (result.wasScreenSharing) {
        emitToReadyParticipants(result.room, 'screen-share-state', {
          participantId: result.participant.participantId,
          sharing: false,
          reason: 'left',
        });
      }
      socket.leave(result.room.roomCode);
      if (result.participant.isHost) {
        closeRoom(result.room.roomCode);
      } else {
        emitToReadyParticipants(result.room, 'user-left', {
          participantId: result.participant.participantId,
          nickname: result.participant.nickname,
        });
      }
      return { left: true as const };
    });
  });

  socket.on('disconnect', () => {
    admissionCancelled = true;
    handleDisconnectedSocket(socket.id);
  });
});

const PORT = Number.parseInt(process.env.PORT ?? '4000', 10);
server.listen(PORT, () => {
  console.log(`WebShare server listening on http://localhost:${PORT}`);
});
