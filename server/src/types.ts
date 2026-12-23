export interface Participant {
  participantId: string;
  socketId: string | null;
  nickname: string;
  isHost: boolean;
  micEnabled: boolean;
  micBlockedByHost: boolean;
  screenSharing: boolean;
  screenBlockedByHost: boolean;
  subscribedScreenSharerId: string | null;
  chatBlockedByHost: boolean;
  joinedAt: number;
  connected: boolean;
  ready: boolean;
  announced: boolean;
  reconnecting: boolean;
  resumeTokenHash: string;
  reconnectTimer: NodeJS.Timeout | null;
}

export interface PublicParticipant {
  participantId: string;
  nickname: string;
  isHost: boolean;
  micEnabled: boolean;
  micBlockedByHost: boolean;
  screenSharing: boolean;
  screenBlockedByHost: boolean;
  chatBlockedByHost: boolean;
  joinedAt: number;
  connected: boolean;
  ready: boolean;
}

export interface Room {
  roomCode: string;
  title: string;
  isPublic: boolean;
  hasPassword: boolean;
  passwordHash?: string;
  maxParticipants: number;
  hostId: string;
  inviteTokenId: string;
  createdAt: number;
  status: 'active' | 'host-disconnected';
  participants: Map<string, Participant>;
  hostDisconnectTimer: NodeJS.Timeout | null;
}

export interface RoomSummary {
  roomCode: string;
  title: string;
  hostNickname: string;
  currentParticipants: number;
  maxParticipants: number;
  hasPassword: boolean;
  isPublic: boolean;
}

export interface RoomSession {
  roomCode: string;
  title: string;
  isPublic: boolean;
  hasPassword: boolean;
  maxParticipants: number;
  hostId: string;
  inviteTokenId: string;
  participants: PublicParticipant[];
  myParticipantId: string;
  resumeToken: string;
  serviceMaxParticipants: number;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderNickname: string;
  message: string;
  timestamp: number;
  isSystem?: boolean;
}
