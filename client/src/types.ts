export interface Participant {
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

export interface RoomSummary {
  roomCode: string;
  title: string;
  hostNickname: string;
  currentParticipants: number;
  maxParticipants: number;
  hasPassword: boolean;
  isPublic: boolean;
}

export interface RoomDetails {
  roomCode: string;
  title: string;
  isPublic: boolean;
  hasPassword: boolean;
  maxParticipants: number;
  hostId: string;
  inviteTokenId: string;
  participants: Participant[];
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
