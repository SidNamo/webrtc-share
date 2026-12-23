import { createHash, randomBytes, randomInt, randomUUID } from 'crypto';
import bcrypt from 'bcryptjs';
import {
  Participant,
  PublicParticipant,
  Room,
  RoomSession,
  RoomSummary,
} from './types';

const ROOM_CODE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const ROOM_CODE_LENGTH = 8;

export const DEFAULT_MAX_PARTICIPANTS = 10;
export const RECONNECT_GRACE_PERIOD_MS = 8000;

type ParticipantMapping = { roomCode: string; participantId: string };

export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly inviteTokenToRoomCode = new Map<string, string>();
  private readonly socketToParticipant = new Map<string, ParticipantMapping>();

  public constructor(
    public readonly serviceMaxParticipants = DEFAULT_MAX_PARTICIPANTS,
  ) {}

  public generateRoomCode(): string {
    let code: string;
    do {
      code = Array.from(
        { length: ROOM_CODE_LENGTH },
        () => ROOM_CODE_CHARS[randomInt(ROOM_CODE_CHARS.length)],
      ).join('');
    } while (this.rooms.has(code));
    return code;
  }

  public generateInviteToken(): string {
    let token: string;
    do {
      token = randomBytes(24).toString('base64url');
    } while (this.inviteTokenToRoomCode.has(token));
    return token;
  }

  private generateResumeToken(): string {
    return randomBytes(32).toString('base64url');
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private createParticipant(
    socketId: string,
    nickname: string,
    isHost: boolean,
  ): { participant: Participant; resumeToken: string } {
    const resumeToken = this.generateResumeToken();
    return {
      participant: {
        participantId: randomUUID(),
        socketId,
        nickname,
        isHost,
        micEnabled: false,
        micBlockedByHost: false,
        screenSharing: false,
        screenBlockedByHost: false,
        subscribedScreenSharerId: null,
        chatBlockedByHost: false,
        joinedAt: Date.now(),
        connected: true,
        ready: false,
        announced: false,
        reconnecting: false,
        resumeTokenHash: this.hashToken(resumeToken),
        reconnectTimer: null,
      },
      resumeToken,
    };
  }

  public async createRoom(options: {
    title: string;
    isPublic: boolean;
    password?: string;
    maxParticipants: number;
    hostNickname: string;
    hostSocketId: string;
  }): Promise<{ room: Room; host: Participant; resumeToken: string }> {
    if (this.socketToParticipant.has(options.hostSocketId)) {
      throw new Error('이미 다른 방에 참가 중입니다.');
    }

    const roomCode = this.generateRoomCode();
    const inviteTokenId = this.generateInviteToken();
    const passwordHash = options.password
      ? await bcrypt.hash(options.password, 10)
      : undefined;
    const { participant: host, resumeToken } = this.createParticipant(
      options.hostSocketId,
      options.hostNickname,
      true,
    );

    const room: Room = {
      roomCode,
      title: options.title,
      isPublic: options.isPublic,
      hasPassword: Boolean(passwordHash),
      passwordHash,
      maxParticipants: options.maxParticipants,
      hostId: host.participantId,
      inviteTokenId,
      createdAt: Date.now(),
      status: 'active',
      participants: new Map([[host.participantId, host]]),
      hostDisconnectTimer: null,
    };

    this.rooms.set(roomCode, room);
    this.inviteTokenToRoomCode.set(inviteTokenId, roomCode);
    this.socketToParticipant.set(options.hostSocketId, {
      roomCode,
      participantId: host.participantId,
    });

    return { room, host, resumeToken };
  }

  public getRoom(roomCode: string): Room | undefined {
    return this.rooms.get(roomCode.toUpperCase());
  }

  public getRoomCodeByInviteToken(token: string): string | undefined {
    return this.inviteTokenToRoomCode.get(token);
  }

  public getPublicRooms(query = ''): RoomSummary[] {
    const search = query.toLowerCase().trim();
    const summaries: RoomSummary[] = [];

    for (const room of this.rooms.values()) {
      if (!room.isPublic || room.status !== 'active') continue;

      const hostNickname = room.participants.get(room.hostId)?.nickname ?? '방장';
      if (
        search &&
        !room.roomCode.toLowerCase().includes(search) &&
        !room.title.toLowerCase().includes(search) &&
        !hostNickname.toLowerCase().includes(search)
      ) {
        continue;
      }

      summaries.push({
        roomCode: room.roomCode,
        title: room.title,
        hostNickname,
        currentParticipants: room.participants.size,
        maxParticipants: room.maxParticipants,
        hasPassword: room.hasPassword,
        isPublic: room.isPublic,
      });
    }

    return summaries.sort((a, b) => a.title.localeCompare(b.title, 'ko'));
  }

  public async verifyAccessAndCapacity(
    roomCode: string,
    password?: string,
    inviteToken?: string,
  ): Promise<{ success: boolean; error?: string; room?: Room }> {
    const room = this.getRoom(roomCode);
    if (!room) return { success: false, error: '존재하지 않는 방입니다.' };
    if (room.status !== 'active') {
      return { success: false, error: '방장 재연결을 기다리는 중입니다.' };
    }
    if (room.participants.size >= room.maxParticipants) {
      return { success: false, error: '방 정원이 초과되었습니다.' };
    }
    if (inviteToken && inviteToken === room.inviteTokenId) {
      return { success: true, room };
    }
    if (room.hasPassword) {
      if (!password) return { success: false, error: '비밀번호가 필요합니다.' };
      if (!room.passwordHash || !(await bcrypt.compare(password, room.passwordHash))) {
        return { success: false, error: '비밀번호가 일치하지 않습니다.' };
      }
    }
    return { success: true, room };
  }

  public addParticipant(
    roomCode: string,
    socketId: string,
    nickname: string,
  ): { success: boolean; participant?: Participant; resumeToken?: string; error?: string } {
    if (this.socketToParticipant.has(socketId)) {
      return { success: false, error: '이미 다른 방에 참가 중입니다.' };
    }

    const room = this.getRoom(roomCode);
    if (!room || room.status !== 'active') {
      return { success: false, error: '입장할 수 없는 방입니다.' };
    }
    if (room.participants.size >= room.maxParticipants) {
      return { success: false, error: '방 정원이 초과되었습니다.' };
    }

    const { participant, resumeToken } = this.createParticipant(
      socketId,
      nickname,
      false,
    );
    room.participants.set(participant.participantId, participant);
    this.socketToParticipant.set(socketId, {
      roomCode: room.roomCode,
      participantId: participant.participantId,
    });

    return { success: true, participant, resumeToken };
  }

  public restoreParticipant(
    roomCode: string,
    resumeToken: string,
    socketId: string,
  ): { room: Room; participant: Participant; resumeToken: string } | undefined {
    const room = this.getRoom(roomCode);
    if (!room) return undefined;
    const tokenHash = this.hashToken(resumeToken);
    const participant = Array.from(room.participants.values()).find(
      (candidate) => candidate.resumeTokenHash === tokenHash,
    );
    if (!participant) return undefined;
    if (participant.connected) {
      if (participant.socketId !== socketId) return undefined;
      return { room, participant, resumeToken };
    }
    if (this.socketToParticipant.has(socketId)) return undefined;

    if (participant.reconnectTimer) {
      clearTimeout(participant.reconnectTimer);
      participant.reconnectTimer = null;
    }
    if (participant.isHost && room.hostDisconnectTimer) {
      clearTimeout(room.hostDisconnectTimer);
      room.hostDisconnectTimer = null;
      room.status = 'active';
    }

    participant.socketId = socketId;
    participant.connected = true;
    participant.ready = false;
    participant.reconnecting = true;
    this.socketToParticipant.set(socketId, {
      roomCode: room.roomCode,
      participantId: participant.participantId,
    });

    return { room, participant, resumeToken };
  }

  public markReady(socketId: string):
    | { room: Room; participant: Participant; reconnected: boolean; alreadyReady: boolean }
    | undefined {
    const context = this.getContextBySocket(socketId);
    if (!context) return undefined;

    const alreadyReady = context.participant.ready;
    const reconnected = context.participant.reconnecting;
    context.participant.ready = true;
    context.participant.announced = true;
    context.participant.reconnecting = false;
    return { ...context, reconnected, alreadyReady };
  }

  public disconnectParticipant(
    socketId: string,
    allowReconnect: boolean,
  ):
    | {
      room: Room;
      participant: Participant;
      reconnectable: boolean;
      wasScreenSharing: boolean;
      subscribedScreenSharerId: string | null;
    }
    | undefined {
    const context = this.getContextBySocket(socketId);
    if (!context) return undefined;
    const { room, participant } = context;

    this.deleteSocketMapping(socketId, room.roomCode, participant.participantId);
    const wasScreenSharing = participant.screenSharing;
    const subscribedScreenSharerId = this.clearScreenSubscriptionForViewer(
      room,
      participant.participantId,
    );
    this.clearSubscriptionsToScreenSharer(
      room,
      participant.participantId,
    );
    participant.socketId = null;
    participant.connected = false;
    participant.ready = false;
    participant.micEnabled = false;
    participant.screenSharing = false;

    const reconnectable = allowReconnect && (participant.isHost || participant.announced);
    if (!reconnectable && !participant.isHost) {
      room.participants.delete(participant.participantId);
    }
    if (allowReconnect && participant.isHost) {
      room.status = 'host-disconnected';
    }

    return {
      room,
      participant,
      reconnectable,
      wasScreenSharing,
      subscribedScreenSharerId,
    };
  }

  public removeDisconnectedParticipant(
    roomCode: string,
    participantId: string,
  ): Participant | undefined {
    const room = this.getRoom(roomCode);
    const participant = room?.participants.get(participantId);
    if (!room || !participant || participant.connected || participant.isHost) return undefined;

    if (participant.reconnectTimer) clearTimeout(participant.reconnectTimer);
    participant.screenSharing = false;
    room.participants.delete(participantId);
    return participant;
  }

  public removeParticipantById(roomCode: string, participantId: string): Participant | undefined {
    const room = this.getRoom(roomCode);
    const participant = room?.participants.get(participantId);
    if (!room || !participant || participant.isHost) return undefined;

    if (participant.reconnectTimer) clearTimeout(participant.reconnectTimer);
    this.clearScreenSubscriptionForViewer(room, participantId);
    this.clearSubscriptionsToScreenSharer(room, participantId);
    if (participant.socketId) {
      this.deleteSocketMapping(participant.socketId, room.roomCode, participantId);
    }
    room.participants.delete(participantId);
    participant.connected = false;
    participant.ready = false;
    participant.screenSharing = false;
    participant.socketId = null;
    return participant;
  }

  public regenerateInviteToken(
    roomCode: string,
    requesterParticipantId: string,
  ): string | null {
    const room = this.getRoom(roomCode);
    if (!room || room.hostId !== requesterParticipantId) return null;

    this.inviteTokenToRoomCode.delete(room.inviteTokenId);
    const token = this.generateInviteToken();
    room.inviteTokenId = token;
    this.inviteTokenToRoomCode.set(token, room.roomCode);
    return token;
  }

  public async updateRoomSettings(
    roomCode: string,
    requesterParticipantId: string,
    updates: {
      title?: string;
      maxParticipants?: number;
      isPublic?: boolean;
      password?: string;
      changePassword?: boolean;
    },
  ): Promise<{ success: boolean; room?: Room; error?: string }> {
    const room = this.getRoom(roomCode);
    if (!room) return { success: false, error: '방을 찾을 수 없습니다.' };
    if (room.hostId !== requesterParticipantId) {
      return { success: false, error: '방장만 설정을 변경할 수 있습니다.' };
    }

    if (updates.title !== undefined) room.title = updates.title;
    if (updates.maxParticipants !== undefined) {
      room.maxParticipants = updates.maxParticipants;
    }
    if (updates.isPublic !== undefined) room.isPublic = updates.isPublic;
    if (updates.changePassword) {
      if (updates.password) {
        room.passwordHash = await bcrypt.hash(updates.password, 10);
        room.hasPassword = true;
      } else {
        room.passwordHash = undefined;
        room.hasPassword = false;
      }
    }

    return { success: true, room };
  }

  public destroyRoom(roomCode: string): Room | undefined {
    const room = this.getRoom(roomCode);
    if (!room) return undefined;

    if (room.hostDisconnectTimer) clearTimeout(room.hostDisconnectTimer);
    this.inviteTokenToRoomCode.delete(room.inviteTokenId);
    for (const participant of room.participants.values()) {
      if (participant.reconnectTimer) clearTimeout(participant.reconnectTimer);
      if (participant.socketId) {
        this.deleteSocketMapping(
          participant.socketId,
          room.roomCode,
          participant.participantId,
        );
      }
    }
    this.rooms.delete(room.roomCode);
    return room;
  }

  public getContextBySocket(
    socketId: string,
  ): { room: Room; participant: Participant } | undefined {
    const mapping = this.socketToParticipant.get(socketId);
    if (!mapping) return undefined;
    const room = this.getRoom(mapping.roomCode);
    const participant = room?.participants.get(mapping.participantId);
    if (
      !room ||
      !participant ||
      participant.socketId !== socketId ||
      !participant.connected
    ) {
      return undefined;
    }
    return { room, participant };
  }

  public getTargetInSameRoom(
    sourceSocketId: string,
    targetParticipantId: string,
  ):
    | { room: Room; source: Participant; target: Participant }
    | undefined {
    const context = this.getContextBySocket(sourceSocketId);
    const target = context?.room.participants.get(targetParticipantId);
    if (
      !context ||
      !context.participant.ready ||
      !target ||
      !target.connected ||
      !target.socketId ||
      !target.ready
    ) {
      return undefined;
    }
    return { room: context.room, source: context.participant, target };
  }

  public selectScreenSharer(
    viewerSocketId: string,
    sharerParticipantId: string,
  ):
    | {
      room: Room;
      viewer: Participant;
      sharer: Participant;
      previousSharer: Participant | undefined;
      changed: boolean;
    }
    | undefined {
    const context = this.getContextBySocket(viewerSocketId);
    const sharer = context?.room.participants.get(sharerParticipantId);
    if (
      !context ||
      !context.participant.ready ||
      !sharer ||
      sharer.participantId === context.participant.participantId ||
      !sharer.connected ||
      !sharer.ready ||
      !sharer.socketId ||
      !sharer.screenSharing ||
      sharer.screenBlockedByHost
    ) {
      return undefined;
    }

    const previousSharerId = context.participant.subscribedScreenSharerId;
    const previousSharer = previousSharerId
      ? context.room.participants.get(previousSharerId)
      : undefined;
    if (previousSharerId === sharerParticipantId) {
      return {
        room: context.room,
        viewer: context.participant,
        sharer,
        previousSharer,
        changed: false,
      };
    }

    context.participant.subscribedScreenSharerId = sharerParticipantId;
    return {
      room: context.room,
      viewer: context.participant,
      sharer,
      previousSharer,
      changed: true,
    };
  }

  public clearScreenSubscription(
    viewerSocketId: string,
    sharerParticipantId: string,
  ):
    | {
      room: Room;
      viewer: Participant;
      sharer: Participant;
      removed: boolean;
    }
    | undefined {
    const context = this.getContextBySocket(viewerSocketId);
    const sharer = context?.room.participants.get(sharerParticipantId);
    if (
      !context ||
      !context.participant.ready ||
      !sharer ||
      sharer.participantId === context.participant.participantId
    ) {
      return undefined;
    }

    const removed = context.participant.subscribedScreenSharerId === sharerParticipantId;
    if (removed) context.participant.subscribedScreenSharerId = null;
    return { room: context.room, viewer: context.participant, sharer, removed };
  }

  public clearScreenSubscriptionForViewer(
    room: Room,
    viewerParticipantId: string,
  ): string | null {
    const viewer = room.participants.get(viewerParticipantId);
    if (!viewer) return null;
    const sharerParticipantId = viewer.subscribedScreenSharerId;
    viewer.subscribedScreenSharerId = null;
    return sharerParticipantId;
  }

  public clearSubscriptionsToScreenSharer(
    room: Room,
    sharerParticipantId: string,
  ): string[] {
    const subscriberIds: string[] = [];
    for (const participant of room.participants.values()) {
      if (participant.subscribedScreenSharerId !== sharerParticipantId) continue;
      participant.subscribedScreenSharerId = null;
      subscriberIds.push(participant.participantId);
    }
    return subscriberIds;
  }

  public toPublicParticipant(participant: Participant): PublicParticipant {
    return {
      participantId: participant.participantId,
      nickname: participant.nickname,
      isHost: participant.isHost,
      micEnabled: participant.micEnabled,
      micBlockedByHost: participant.micBlockedByHost,
      screenSharing: participant.screenSharing,
      screenBlockedByHost: participant.screenBlockedByHost,
      chatBlockedByHost: participant.chatBlockedByHost,
      joinedAt: participant.joinedAt,
      connected: participant.connected,
      ready: participant.ready,
    };
  }

  public toRoomSession(
    room: Room,
    participant: Participant,
    resumeToken: string,
  ): RoomSession {
    return {
      roomCode: room.roomCode,
      title: room.title,
      isPublic: room.isPublic,
      hasPassword: room.hasPassword,
      maxParticipants: room.maxParticipants,
      hostId: room.hostId,
      inviteTokenId: room.inviteTokenId,
      participants: Array.from(room.participants.values()).map((item) =>
        this.toPublicParticipant(item),
      ),
      myParticipantId: participant.participantId,
      resumeToken,
      serviceMaxParticipants: this.serviceMaxParticipants,
    };
  }

  private deleteSocketMapping(
    socketId: string,
    roomCode: string,
    participantId: string,
  ): void {
    const mapping = this.socketToParticipant.get(socketId);
    if (mapping?.roomCode === roomCode && mapping.participantId === participantId) {
      this.socketToParticipant.delete(socketId);
    }
  }
}
