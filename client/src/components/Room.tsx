import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Eye,
  EyeOff,
  Link2,
  LoaderCircle,
  Lock,
  LogOut,
  MessageSquare,
  Settings,
  Users,
} from 'lucide-react';
import { ChatMessage, Participant, RoomDetails } from '../types';
import { emitRequest, socket } from '../services/socket';
import { createClientId } from '../services/browser';
import {
  DataChannelChatMessage,
  isScreenShareSelectionCancelled,
  ScreenShareNetworkStats,
  ScreenShareSettings,
  WebRTCManager,
} from '../services/webrtc';
import { ScreenShareArea } from './ScreenShareArea';
import { ParticipantList } from './ParticipantList';
import { ChatArea } from './ChatArea';
import { VoiceControls } from './VoiceControls';
import { HostSettingsModal } from './HostSettingsModal';
import { InviteModal } from './InviteModal';
import { NotificationVolumeControl } from './NotificationVolumeControl';
import { playNotificationSound } from '../services/notifications';

interface Props {
  initialRoom: RoomDetails;
  connectionVersion: number;
  connectionStatus: 'connected' | 'reconnecting' | 'restoring' | 'p2p-only';
  notificationVolume: number;
  onNotificationVolumeChange: (volume: number) => void;
  onLeaveRoom: (message?: string) => void;
}

interface PeerReadyEvent {
  participant: Participant;
  reconnected: boolean;
}

interface RemoteScreenState {
  sharerParticipantId: string;
  stream: MediaStream;
}

function formatBitrate(bitsPerSecond: number): string {
  if (bitsPerSecond < 1_000) return `${Math.round(bitsPerSecond)} bps`;
  if (bitsPerSecond < 1_000_000) return `${(bitsPerSecond / 1_000).toFixed(1)} Kbps`;
  return `${(bitsPerSecond / 1_000_000).toFixed(2)} Mbps`;
}

export const Room: React.FC<Props> = ({
  initialRoom,
  connectionVersion,
  connectionStatus,
  notificationVolume,
  onNotificationVolumeChange,
  onLeaveRoom,
}) => {
  const [room, setRoom] = useState(initialRoom);
  const roomRef = useRef(initialRoom);
  const didInitializeConnection = useRef(false);
  const localMicEnabledRef = useRef(
    initialRoom.participants.find(
      (participant) => participant.participantId === initialRoom.myParticipantId,
    )?.micEnabled ?? false,
  );
  const messageIds = useRef(new Set<string>());
  const activeRightTabRef = useRef<'participants' | 'chat'>('participants');
  const notificationVolumeRef = useRef(notificationVolume);
  const localChatHiddenRef = useRef<Record<string, boolean>>({});
  const peerSendAttempts = useRef<number[]>([]);
  const peerReceiveAttempts = useRef(new Map<string, number[]>());
  const webrtcRef = useRef<WebRTCManager | null>(null);
  const selectedScreenSharerIdRef = useRef<string | null>(null);
  const localScreenStreamRef = useRef<MediaStream | null>(null);
  const screenSubscriberIdsRef = useRef(new Set<string>());
  const transientScreenSharerIdsRef = useRef(new Set<string>());
  const screenSubscriptionRequestRef = useRef(0);
  const screenStartPendingRef = useRef(false);
  const participantReadyRef = useRef(false);
  const connectionStatusRef = useRef(connectionStatus);
  const connectionVersionRef = useRef(connectionVersion);
  if (!webrtcRef.current) webrtcRef.current = new WebRTCManager();
  const rtc = webrtcRef.current;

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [copiedCode, setCopiedCode] = useState(false);
  const [isHostSettingsOpen, setIsHostSettingsOpen] = useState(false);
  const [isInviteOpen, setIsInviteOpen] = useState(false);
  const [activeRightTab, setActiveRightTab] = useState<'participants' | 'chat'>('participants');
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);
  const [isStartingScreen, setIsStartingScreen] = useState(false);
  const [isParticipantReady, setIsParticipantReady] = useState(false);
  const [selectedScreenSharerId, setSelectedScreenSharerId] = useState<string | null>(null);
  const [remoteScreen, setRemoteScreen] = useState<RemoteScreenState | null>(null);
  const [screenNetworkStats, setScreenNetworkStats] = useState<ScreenShareNetworkStats | null>(null);
  const [remoteAudioStreams, setRemoteAudioStreams] = useState<Map<string, MediaStream>>(
    new Map(),
  );
  const [localVolumes, setLocalVolumes] = useState<Record<string, number>>({});
  const [localMutes, setLocalMutes] = useState<Record<string, boolean>>({});
  const [localChatHidden, setLocalChatHidden] = useState<Record<string, boolean>>({});
  activeRightTabRef.current = activeRightTab;
  notificationVolumeRef.current = notificationVolume;
  localChatHiddenRef.current = localChatHidden;
  connectionStatusRef.current = connectionStatus;
  connectionVersionRef.current = connectionVersion;

  const me = room.participants.find(
    (participant) => participant.participantId === room.myParticipantId,
  );
  const isHost = room.hostId === room.myParticipantId;
  const hostNickname =
    room.participants.find((participant) => participant.participantId === room.hostId)
      ?.nickname ?? '방장';
  const remoteScreenStream =
    remoteScreen?.sharerParticipantId === selectedScreenSharerId
      ? remoteScreen.stream
      : null;

  const updateRoom = (updater: (current: RoomDetails) => RoomDetails) => {
    const next = updater(roomRef.current);
    roomRef.current = next;
    setRoom(next);
  };

  const updateParticipantScreenState = (participantId: string, sharing: boolean) => {
    updateRoom((current) => ({
      ...current,
      participants: current.participants.map((participant) =>
        participant.participantId === participantId
          ? { ...participant, screenSharing: sharing }
          : participant,
      ),
    }));
  };

  const setLocalScreen = (stream: MediaStream | null) => {
    localScreenStreamRef.current = stream;
    setLocalScreenStream(stream);
  };

  const setScreenSelection = (participantId: string | null) => {
    if (selectedScreenSharerIdRef.current !== participantId) {
      screenSubscriptionRequestRef.current += 1;
    }
    selectedScreenSharerIdRef.current = participantId;
    setSelectedScreenSharerId(participantId);
    setRemoteScreen((current) =>
      current?.sharerParticipantId === participantId ? current : null,
    );
  };

  const bestEffortUnsubscribeFromScreen = (sharerParticipantId: string) => {
    if (!socket.connected || sharerParticipantId === roomRef.current.myParticipantId) return;
    void emitRequest('screen-share-unsubscribe', { sharerParticipantId }).catch(() => undefined);
  };

  const requestScreenSubscription = (
    sharerParticipantId: string,
    rollbackOnFailure: boolean,
  ) => {
    const requestId = ++screenSubscriptionRequestRef.current;
    void emitRequest<{ subscribed: true }>('screen-share-subscribe', {
      sharerParticipantId,
    }).catch((error) => {
      if (
        requestId !== screenSubscriptionRequestRef.current ||
        selectedScreenSharerIdRef.current !== sharerParticipantId
      ) {
        return;
      }
      console.error('화면 공유 구독에 실패했습니다.', error);
      if (!rollbackOnFailure) return;
      setScreenSelection(null);
      rtc.removeIncomingScreenPeer(sharerParticipantId);
      alert(error instanceof Error ? error.message : '화면 공유 연결에 실패했습니다.');
    });
  };

  const suspendIncomingScreen = (sharerParticipantId: string) => {
    screenSubscriptionRequestRef.current += 1;
    setRemoteScreen((current) =>
      current?.sharerParticipantId === sharerParticipantId ? null : current,
    );
    rtc.removeIncomingScreenPeer(sharerParticipantId);
  };

  const cleanupIncomingScreen = (sharerParticipantId: string, unsubscribe: boolean) => {
    transientScreenSharerIdsRef.current.delete(sharerParticipantId);
    if (selectedScreenSharerIdRef.current === sharerParticipantId) {
      setScreenSelection(null);
    }
    if (unsubscribe) bestEffortUnsubscribeFromScreen(sharerParticipantId);
    rtc.removeIncomingScreenPeer(sharerParticipantId);
  };

  const stopLocalScreenPublication = (announce: boolean) => {
    const myParticipantId = roomRef.current.myParticipantId;
    rtc.stopScreenShare();
    screenSubscriberIdsRef.current.clear();
    setLocalScreen(null);
    updateParticipantScreenState(myParticipantId, false);
    if (selectedScreenSharerIdRef.current === myParticipantId) {
      setScreenSelection(null);
    }
    if (announce && socket.connected && connectionStatusRef.current === 'connected') {
      void emitRequest<{ sharing: boolean }>('screen-share-state', { sharing: false })
        .catch((error) => console.error('화면 공유 상태 동기화 실패:', error));
    }
  };

  const appendMessage = (message: ChatMessage) => {
    if (messageIds.current.has(message.id)) return;
    messageIds.current.add(message.id);
    const isIncomingVisibleChat =
      !message.isSystem &&
      message.senderId !== roomRef.current.myParticipantId &&
      !localChatHiddenRef.current[message.senderId];
    if (isIncomingVisibleChat && activeRightTabRef.current !== 'chat') {
      playNotificationSound('chat', notificationVolumeRef.current);
      setUnreadChatCount((count) => Math.min(999, count + 1));
    }
    setMessages((current) => {
      const next = [...current, message];
      if (next.length <= 1000) return next;
      const removed = next.splice(0, next.length - 1000);
      for (const item of removed) messageIds.current.delete(item.id);
      return next;
    });
  };

  const appendSystemMessage = (message: string) => {
    appendMessage({
      id: createClientId(),
      senderId: 'system',
      senderNickname: 'System',
      message,
      timestamp: Date.now(),
      isSystem: true,
    });
  };

  useEffect(() => {
    rtc.setCallbacks({
      onRemoteScreenStream: (sharerParticipantId, stream) => {
        const currentRoom = roomRef.current;
        const sharer = currentRoom.participants.find(
          (participant) => participant.participantId === sharerParticipantId,
        );
        if (
          selectedScreenSharerIdRef.current !== sharerParticipantId ||
          sharerParticipantId === currentRoom.myParticipantId ||
          !sharer?.screenSharing ||
          sharer.screenBlockedByHost
        ) {
          return;
        }
        setRemoteScreen((current) => {
          if (selectedScreenSharerIdRef.current !== sharerParticipantId) return current;
          if (!stream) {
            return current?.sharerParticipantId === sharerParticipantId ? null : current;
          }
          return { sharerParticipantId, stream };
        });
      },
      onRemoteAudioStream: (participantId, stream) => {
        setRemoteAudioStreams((current) => {
          const next = new Map(current);
          next.set(participantId, stream);
          return next;
        });
      },
      onAudioStreamRemoved: (participantId) => {
        setRemoteAudioStreams((current) => {
          const next = new Map(current);
          next.delete(participantId);
          return next;
        });
      },
      onLocalScreenEnded: () => {
        stopLocalScreenPublication(true);
      },
      onLocalAudioEnded: () => {
        localMicEnabledRef.current = false;
        updateRoom((current) => ({
          ...current,
          participants: current.participants.map((participant) =>
            participant.participantId === current.myParticipantId
              ? { ...participant, micEnabled: false }
              : participant,
          ),
        }));
        if (socket.connected) {
          void emitRequest<{ enabled: boolean }>('toggle-mic', { enabled: false })
            .catch(() => undefined);
        }
      },
      onChatMessage: (participantId, message) => {
        const participant = roomRef.current.participants.find(
          (item) => item.participantId === participantId,
        );
        if (!participant || participant.chatBlockedByHost) return;
        const now = Date.now();
        const attempts = peerReceiveAttempts.current.get(participantId) ?? [];
        const recent = attempts.filter((timestamp) => timestamp >= now - 5000);
        if (recent.length >= 12) return;
        recent.push(now);
        peerReceiveAttempts.current.set(participantId, recent);
        appendMessage({
          id: message.id,
          senderId: participant.participantId,
          senderNickname: participant.nickname,
          message: message.message,
          timestamp: message.timestamp,
        });
      },
    });

    const onPeerReady = (data: PeerReadyEvent) => {
      const existingParticipant = roomRef.current.participants.find(
        (participant) => participant.participantId === data.participant.participantId,
      );
      const hasUsableMeshPeer = rtc.hasUsableMeshPeer(data.participant.participantId);
      const participant = data.reconnected && existingParticipant && hasUsableMeshPeer
        ? { ...data.participant, micEnabled: existingParticipant.micEnabled }
        : data.participant;
      updateRoom((current) => ({
        ...current,
        participants: [
          ...current.participants.filter(
            (item) => item.participantId !== participant.participantId,
          ),
          participant,
        ],
      }));
      if (participant.screenSharing) {
        transientScreenSharerIdsRef.current.delete(participant.participantId);
        if (
          participant.participantId !== roomRef.current.myParticipantId &&
          selectedScreenSharerIdRef.current === participant.participantId
        ) {
          requestScreenSubscription(participant.participantId, false);
        }
      } else if (
        data.reconnected &&
        selectedScreenSharerIdRef.current === participant.participantId
      ) {
        cleanupIncomingScreen(participant.participantId, false);
      }
      if (participant.participantId === roomRef.current.myParticipantId) return;

      if (!hasUsableMeshPeer) {
        void rtc.connectMeshToPeer(participant.participantId).catch(console.error);
      }
      if (!existingParticipant) {
        appendSystemMessage(`${participant.nickname} 님이 입장했습니다.`);
        playNotificationSound('join', notificationVolumeRef.current);
      }
      else if (data.reconnected) {
        appendSystemMessage(`${participant.nickname} 님이 다시 연결되었습니다.`);
      }
    };

    const onParticipantDisconnected = (data: { participant: Participant }) => {
      updateRoom((current) => ({
        ...current,
        participants: current.participants.map((participant) =>
          participant.participantId === data.participant.participantId
            ? { ...data.participant, micEnabled: participant.micEnabled }
            : participant,
          ),
      }));
      if (
        !data.participant.screenSharing &&
        selectedScreenSharerIdRef.current === data.participant.participantId
      ) {
        transientScreenSharerIdsRef.current.add(data.participant.participantId);
        suspendIncomingScreen(data.participant.participantId);
      }
    };

    const onUserLeft = (data: { participantId: string; nickname: string }) => {
      updateRoom((current) => ({
        ...current,
        participants: current.participants.filter(
          (participant) => participant.participantId !== data.participantId,
        ),
      }));
      screenSubscriberIdsRef.current.delete(data.participantId);
      transientScreenSharerIdsRef.current.delete(data.participantId);
      if (selectedScreenSharerIdRef.current === data.participantId) {
        setScreenSelection(null);
      }
      rtc.removePeer(data.participantId);
      appendSystemMessage(`${data.nickname} 님이 퇴장했습니다.`);
      playNotificationSound('leave', notificationVolumeRef.current);
    };

    const onParticipantUpdated = (data: { participant: Participant }) => {
      updateRoom((current) => ({
        ...current,
        participants: current.participants.map((participant) =>
          participant.participantId === data.participant.participantId
            ? data.participant
            : participant,
        ),
      }));
      if (
        data.participant.participantId === roomRef.current.myParticipantId &&
        (data.participant.micBlockedByHost || !data.participant.micEnabled)
      ) {
        localMicEnabledRef.current = false;
        void rtc.disableLocalAudio();
      }
      if (data.participant.participantId === roomRef.current.myParticipantId) {
        if (
          data.participant.screenBlockedByHost ||
          (!data.participant.screenSharing && rtc.hasActiveScreenShare())
        ) {
          stopLocalScreenPublication(false);
        }
      } else if (
        !data.participant.screenSharing &&
        (
          data.participant.screenBlockedByHost ||
          !transientScreenSharerIdsRef.current.has(data.participant.participantId)
        )
      ) {
        cleanupIncomingScreen(
          data.participant.participantId,
          selectedScreenSharerIdRef.current === data.participant.participantId,
        );
      }
    };

    const onRoomSettingsUpdated = (data: {
      title: string;
      maxParticipants: number;
      isPublic: boolean;
      hasPassword: boolean;
    }) => {
      updateRoom((current) => ({ ...current, ...data }));
      appendSystemMessage('방 설정이 변경되었습니다.');
    };

    const onInviteLinkRegenerated = (data: { inviteTokenId: string }) => {
      updateRoom((current) => ({ ...current, inviteTokenId: data.inviteTokenId }));
      appendSystemMessage('초대 링크가 재발급되어 기존 링크가 무효화되었습니다.');
    };
    const onSocketChatMessage = (message: ChatMessage) => {
      rtc.recordServerChatTransfer('download', message);
      appendMessage(message);
    };

    const onWebrtcOffer = async (data: {
      senderParticipantId: string;
      description: RTCSessionDescriptionInit;
      mediaType: 'screen' | 'audio';
      screenSharerId?: string;
    }) => {
      try {
        if (data.mediaType === 'screen') {
          const sharerParticipantId = data.screenSharerId;
          const currentRoom = roomRef.current;
          const sharer = currentRoom.participants.find(
            (participant) => participant.participantId === sharerParticipantId,
          );
          if (
            !sharerParticipantId ||
            data.senderParticipantId !== sharerParticipantId ||
            selectedScreenSharerIdRef.current !== sharerParticipantId ||
            sharerParticipantId === currentRoom.myParticipantId ||
            !sharer?.connected ||
            !sharer.screenSharing ||
            sharer.screenBlockedByHost
          ) {
            return;
          }
          await rtc.handleScreenOffer(sharerParticipantId, data.description);
        } else {
          await rtc.handleAudioOffer(data.senderParticipantId, data.description);
        }
      } catch (error) {
        console.error('WebRTC offer 처리 실패:', error);
      }
    };

    const onWebrtcAnswer = async (data: {
      senderParticipantId: string;
      description: RTCSessionDescriptionInit;
      mediaType: 'screen' | 'audio';
      screenSharerId?: string;
    }) => {
      try {
        if (data.mediaType === 'screen') {
          const currentRoom = roomRef.current;
          const currentMe = currentRoom.participants.find(
            (participant) => participant.participantId === currentRoom.myParticipantId,
          );
          if (
            data.screenSharerId !== currentRoom.myParticipantId ||
            !currentMe?.screenSharing ||
            currentMe.screenBlockedByHost ||
            !rtc.hasActiveScreenShare() ||
            !screenSubscriberIdsRef.current.has(data.senderParticipantId)
          ) {
            return;
          }
          await rtc.handleScreenAnswer(
            data.senderParticipantId,
            data.screenSharerId,
            data.description,
          );
        } else {
          await rtc.handleAudioAnswer(data.senderParticipantId, data.description);
        }
      } catch (error) {
        console.error('WebRTC answer 처리 실패:', error);
      }
    };

    const onWebrtcCandidate = async (data: {
      senderParticipantId: string;
      candidate: RTCIceCandidateInit;
      mediaType: 'screen' | 'audio';
      screenSharerId?: string;
    }) => {
      try {
        if (data.mediaType === 'screen') {
          const screenSharerId = data.screenSharerId;
          if (!screenSharerId) return;
          const currentRoom = roomRef.current;
          const sharer = currentRoom.participants.find(
            (participant) => participant.participantId === screenSharerId,
          );
          if (
            !sharer?.connected ||
            !sharer.screenSharing ||
            sharer.screenBlockedByHost
          ) {
            return;
          }
          if (screenSharerId === currentRoom.myParticipantId) {
            if (
              !rtc.hasActiveScreenShare() ||
              !screenSubscriberIdsRef.current.has(data.senderParticipantId)
            ) {
              return;
            }
          } else if (
            data.senderParticipantId !== screenSharerId ||
            selectedScreenSharerIdRef.current !== screenSharerId
          ) {
            return;
          }
          await rtc.handleScreenCandidate(
            data.senderParticipantId,
            screenSharerId,
            data.candidate,
          );
        } else {
          await rtc.handleAudioCandidate(data.senderParticipantId, data.candidate);
        }
      } catch (error) {
        console.error('ICE candidate 처리 실패:', error);
      }
    };

    const onScreenShareState = (data: {
      participantId: string;
      sharing: boolean;
      reason?: 'stopped' | 'disconnected' | 'blocked' | 'left';
    }) => {
      const participant = roomRef.current.participants.find(
        (item) => item.participantId === data.participantId,
      );
      if (!participant) return;
      updateParticipantScreenState(data.participantId, data.sharing);
      if (data.sharing) {
        transientScreenSharerIdsRef.current.delete(data.participantId);
        if (
          data.participantId !== roomRef.current.myParticipantId &&
          selectedScreenSharerIdRef.current === data.participantId
        ) {
          requestScreenSubscription(data.participantId, false);
        }
        return;
      }
      if (data.participantId === roomRef.current.myParticipantId) {
        stopLocalScreenPublication(false);
      } else if (data.reason === 'disconnected') {
        transientScreenSharerIdsRef.current.add(data.participantId);
        if (selectedScreenSharerIdRef.current === data.participantId) {
          suspendIncomingScreen(data.participantId);
        }
      } else {
        cleanupIncomingScreen(data.participantId, false);
      }
    };
    const onScreenSubscriberAdded = (data: { participantId: string }) => {
      const currentRoom = roomRef.current;
      const currentMe = currentRoom.participants.find(
        (participant) => participant.participantId === currentRoom.myParticipantId,
      );
      const viewer = currentRoom.participants.find(
        (participant) => participant.participantId === data.participantId,
      );
      if (
        !currentMe?.connected ||
        !currentMe.screenSharing ||
        currentMe.screenBlockedByHost ||
        !viewer?.connected ||
        !rtc.hasActiveScreenShare()
      ) {
        return;
      }
      screenSubscriberIdsRef.current.add(data.participantId);
      void rtc.connectScreenToPeer(data.participantId).catch((error) => {
        console.error('화면 공유 구독자 연결 실패:', error);
      });
    };
    const onScreenSubscriberRemoved = (data: { participantId: string }) => {
      screenSubscriberIdsRef.current.delete(data.participantId);
      rtc.removeOutgoingScreenPeer(data.participantId);
    };
    const onKicked = (data: { message?: string }) => {
      onLeaveRoom(data.message ?? '방장에 의해 추방되었습니다.');
    };
    const onRoomClosed = (data: { message?: string }) => {
      onLeaveRoom(data.message ?? '방장이 방을 종료했습니다.');
    };
    const onHostDisconnect = (data: { message: string }) => {
      appendSystemMessage(data.message);
    };
    const onHostReconnected = (data: { hostNickname: string }) => {
      appendSystemMessage(`${data.hostNickname} 방장이 다시 연결되었습니다.`);
    };

    socket.on('peer-ready', onPeerReady);
    socket.on('participant-disconnected', onParticipantDisconnected);
    socket.on('user-left', onUserLeft);
    socket.on('participant-updated', onParticipantUpdated);
    socket.on('room-settings-updated', onRoomSettingsUpdated);
    socket.on('invite-link-regenerated', onInviteLinkRegenerated);
    socket.on('chat-message', onSocketChatMessage);
    socket.on('webrtc-offer', onWebrtcOffer);
    socket.on('webrtc-answer', onWebrtcAnswer);
    socket.on('webrtc-ice-candidate', onWebrtcCandidate);
    socket.on('screen-share-state', onScreenShareState);
    socket.on('screen-share-subscriber-added', onScreenSubscriberAdded);
    socket.on('screen-share-subscriber-removed', onScreenSubscriberRemoved);
    socket.on('kicked-by-host', onKicked);
    socket.on('room-closed', onRoomClosed);
    socket.on('host-disconnect-grace-period', onHostDisconnect);
    socket.on('host-reconnected', onHostReconnected);

    return () => {
      socket.off('peer-ready', onPeerReady);
      socket.off('participant-disconnected', onParticipantDisconnected);
      socket.off('user-left', onUserLeft);
      socket.off('participant-updated', onParticipantUpdated);
      socket.off('room-settings-updated', onRoomSettingsUpdated);
      socket.off('invite-link-regenerated', onInviteLinkRegenerated);
      socket.off('chat-message', onSocketChatMessage);
      socket.off('webrtc-offer', onWebrtcOffer);
      socket.off('webrtc-answer', onWebrtcAnswer);
      socket.off('webrtc-ice-candidate', onWebrtcCandidate);
      socket.off('screen-share-state', onScreenShareState);
      socket.off('screen-share-subscriber-added', onScreenSubscriberAdded);
      socket.off('screen-share-subscriber-removed', onScreenSubscriberRemoved);
      socket.off('kicked-by-host', onKicked);
      socket.off('room-closed', onRoomClosed);
      socket.off('host-disconnect-grace-period', onHostDisconnect);
      socket.off('host-reconnected', onHostReconnected);
      rtc.cleanup();
    };
  }, []);

  useEffect(() => {
    if (connectionStatus === 'connected') return;
    const selectedSharerId = selectedScreenSharerIdRef.current;
    if (selectedSharerId && selectedSharerId !== roomRef.current.myParticipantId) {
      transientScreenSharerIdsRef.current.add(selectedSharerId);
    }
  }, [connectionStatus]);

  useEffect(() => {
    participantReadyRef.current = false;
    setIsParticipantReady(false);
    const wasInitialized = didInitializeConnection.current;
    const previousParticipants = new Map(
      roomRef.current.participants.map((participant) => [participant.participantId, participant]),
    );
    const restoredMe = initialRoom.participants.find(
      (participant) => participant.participantId === initialRoom.myParticipantId,
    );
    if (!wasInitialized) {
      localMicEnabledRef.current = restoredMe?.micEnabled ?? false;
    } else {
      screenSubscriberIdsRef.current.clear();
      rtc.resetOutgoingScreenPeers();
    }
    if (restoredMe?.micBlockedByHost) {
      localMicEnabledRef.current = false;
      void rtc.disableLocalAudio();
    }
    if (restoredMe?.screenBlockedByHost && rtc.hasActiveScreenShare()) {
      rtc.stopScreenShare();
      screenSubscriberIdsRef.current.clear();
      setLocalScreen(null);
      if (selectedScreenSharerIdRef.current === initialRoom.myParticipantId) {
        setScreenSelection(null);
      }
    }
    const hasLiveLocalScreenNow = () => Boolean(
      !restoredMe?.screenBlockedByHost &&
      !roomRef.current.participants.find(
        (participant) => participant.participantId === roomRef.current.myParticipantId,
      )?.screenBlockedByHost &&
      rtc.hasActiveScreenShare() &&
      localScreenStreamRef.current?.getVideoTracks().some((track) => track.readyState === 'live')
    );
    const hasLiveLocalScreen = hasLiveLocalScreenNow();

    const mergedRoom: RoomDetails = {
      ...initialRoom,
      participants: initialRoom.participants.map((participant) => {
        const previous = previousParticipants.get(participant.participantId);
        if (participant.participantId === initialRoom.myParticipantId) {
          return {
            ...participant,
            micEnabled: !participant.micBlockedByHost && localMicEnabledRef.current,
            screenSharing: hasLiveLocalScreen,
          };
        }
        if (
          wasInitialized &&
          previous &&
          !participant.micBlockedByHost &&
          rtc.hasUsableMeshPeer(participant.participantId)
        ) {
          return { ...participant, micEnabled: previous.micEnabled };
        }
        return participant;
      }),
    };
    roomRef.current = mergedRoom;
    setRoom(mergedRoom);
    didInitializeConnection.current = true;

    const selectedSharerId = selectedScreenSharerIdRef.current;
    if (selectedSharerId === initialRoom.myParticipantId && !hasLiveLocalScreen) {
      setScreenSelection(null);
    } else if (selectedSharerId && selectedSharerId !== initialRoom.myParticipantId) {
      const selectedSharer = mergedRoom.participants.find(
        (participant) => participant.participantId === selectedSharerId,
      );
      if (!selectedSharer || selectedSharer.screenBlockedByHost) {
        cleanupIncomingScreen(selectedSharerId, false);
      } else if (!selectedSharer.connected || !selectedSharer.ready) {
        transientScreenSharerIdsRef.current.add(selectedSharerId);
        suspendIncomingScreen(selectedSharerId);
      } else if (!selectedSharer.screenSharing) {
        cleanupIncomingScreen(selectedSharerId, false);
      } else if (selectedSharer.screenSharing) {
        transientScreenSharerIdsRef.current.delete(selectedSharerId);
      }
    }

    let cancelled = false;
    const synchronizeAndMarkReady = async () => {
      if (
        restoredMe &&
        !restoredMe.micBlockedByHost &&
        restoredMe.micEnabled !== localMicEnabledRef.current
      ) {
        await emitRequest<{ enabled: boolean }>('toggle-mic', {
          enabled: localMicEnabledRef.current,
        }).catch((error) => {
          console.error('마이크 상태 동기화 실패:', error);
        });
      }
      const requestedScreenSharing = hasLiveLocalScreenNow();
      const response = await emitRequest<{
        ready: true;
        screenSharing: boolean;
        participants: Participant[];
      }>('participant-ready', { screenSharing: requestedScreenSharing });
      return { response, requestedScreenSharing };
    };
    void synchronizeAndMarkReady()
      .then(({ response, requestedScreenSharing }) => {
        if (cancelled) return;
        const liveScreenAfterReady = hasLiveLocalScreenNow();
        updateRoom((current) => ({
          ...current,
          participants: response.participants.map((participant) => {
            const previous = current.participants.find(
              (item) => item.participantId === participant.participantId,
            );
            if (participant.participantId === current.myParticipantId) {
              return {
                ...participant,
                micEnabled: !participant.micBlockedByHost && localMicEnabledRef.current,
                screenSharing: response.screenSharing && liveScreenAfterReady,
              };
            }
            if (
              previous &&
              !participant.micBlockedByHost &&
              rtc.hasUsableMeshPeer(participant.participantId)
            ) {
              return { ...participant, micEnabled: previous.micEnabled };
            }
            return participant;
          }),
        }));
        participantReadyRef.current = true;
        setIsParticipantReady(true);

        if (!response.screenSharing && liveScreenAfterReady) {
          stopLocalScreenPublication(false);
        } else if (response.screenSharing && !liveScreenAfterReady) {
          updateParticipantScreenState(roomRef.current.myParticipantId, false);
          void emitRequest<{ sharing: boolean }>('screen-share-state', { sharing: false })
            .catch((error) => console.error('화면 공유 중단 상태 동기화 실패:', error));
        } else if (requestedScreenSharing !== response.screenSharing) {
          updateParticipantScreenState(
            roomRef.current.myParticipantId,
            response.screenSharing,
          );
        }

        const selectedRemoteId = selectedScreenSharerIdRef.current;
        const latestRoom = roomRef.current;
        const selectedRemote = latestRoom.participants.find(
          (participant) => participant.participantId === selectedRemoteId,
        );
        if (
          selectedRemoteId &&
          selectedRemoteId !== latestRoom.myParticipantId &&
          selectedRemote?.connected &&
          selectedRemote.ready &&
          selectedRemote.screenSharing &&
          !selectedRemote.screenBlockedByHost
        ) {
          transientScreenSharerIdsRef.current.delete(selectedRemoteId);
          requestScreenSubscription(selectedRemoteId, false);
        } else if (
          selectedRemoteId &&
          selectedRemoteId !== latestRoom.myParticipantId &&
          (
            !selectedRemote ||
            selectedRemote.screenBlockedByHost ||
            (selectedRemote.connected && selectedRemote.ready && !selectedRemote.screenSharing)
          )
        ) {
          cleanupIncomingScreen(selectedRemoteId, false);
        }
      })
      .catch((error) => {
        console.error('참가자 준비 처리 실패:', error);
        participantReadyRef.current = false;
        setIsParticipantReady(false);
        if (hasLiveLocalScreen) stopLocalScreenPublication(false);
      });

    return () => {
      cancelled = true;
    };
  }, [initialRoom, connectionVersion]);

  useEffect(() => {
    let cancelled = false;
    let polling = false;
    const updateStats = async () => {
      if (polling) return;
      polling = true;
      try {
        const stats = await rtc.getScreenShareNetworkStats(
          selectedScreenSharerIdRef.current ?? undefined,
        );
        if (!cancelled) setScreenNetworkStats(stats);
      } finally {
        polling = false;
      }
    };

    void updateStats();
    const intervalId = window.setInterval(() => void updateStats(), 1000);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, []);

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(room.roomCode);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      alert('방 코드를 클립보드에 복사할 수 없습니다.');
    }
  };

  const handleSelectScreenSharer = (sharerParticipantId: string | null) => {
    const currentRoom = roomRef.current;
    if (sharerParticipantId && !participantReadyRef.current) return;
    if (sharerParticipantId) {
      const sharer = currentRoom.participants.find(
        (participant) => participant.participantId === sharerParticipantId,
      );
      if (
        !sharer?.connected ||
        !sharer.screenSharing ||
        sharer.screenBlockedByHost
      ) {
        return;
      }
    }

    const previousSharerId = selectedScreenSharerIdRef.current;
    if (previousSharerId === sharerParticipantId) {
      if (
        sharerParticipantId &&
        sharerParticipantId !== currentRoom.myParticipantId &&
        socket.connected &&
        connectionStatusRef.current === 'connected'
      ) {
        requestScreenSubscription(sharerParticipantId, false);
      }
      return;
    }
    if (previousSharerId) {
      transientScreenSharerIdsRef.current.delete(previousSharerId);
    }
    if (sharerParticipantId) {
      transientScreenSharerIdsRef.current.delete(sharerParticipantId);
    }
    setScreenSelection(sharerParticipantId);

    if (previousSharerId && previousSharerId !== currentRoom.myParticipantId) {
      bestEffortUnsubscribeFromScreen(previousSharerId);
      rtc.removeIncomingScreenPeer(previousSharerId);
    }
    if (
      sharerParticipantId &&
      sharerParticipantId !== currentRoom.myParticipantId &&
      socket.connected &&
      connectionStatusRef.current === 'connected'
    ) {
      requestScreenSubscription(sharerParticipantId, true);
    }
  };

  const handleStartScreenShare = async (settings: ScreenShareSettings) => {
    const currentRoom = roomRef.current;
    const currentMe = currentRoom.participants.find(
      (participant) => participant.participantId === currentRoom.myParticipantId,
    );
    if (
      !currentMe?.connected ||
      currentMe.screenBlockedByHost ||
      connectionStatusRef.current !== 'connected' ||
      !socket.connected ||
      rtc.hasActiveScreenShare() ||
      isStartingScreen ||
      screenStartPendingRef.current ||
      !participantReadyRef.current
    ) {
      return;
    }
    const startingConnectionVersion = connectionVersionRef.current;
    let capturedScreen = false;
    screenStartPendingRef.current = true;
    setIsStartingScreen(true);
    try {
      const stream = await rtc.startScreenShare(
        currentRoom.myParticipantId,
        settings,
      );
      capturedScreen = true;
      const latestRoom = roomRef.current;
      const latestMe = latestRoom.participants.find(
        (participant) => participant.participantId === latestRoom.myParticipantId,
      );
      if (
        !latestMe?.connected ||
        latestMe.screenBlockedByHost ||
        connectionStatusRef.current !== 'connected' ||
        connectionVersionRef.current !== startingConnectionVersion ||
        !socket.connected
      ) {
        rtc.stopScreenShare();
        setLocalScreen(null);
        return;
      }

      setLocalScreen(stream);
      updateParticipantScreenState(latestRoom.myParticipantId, true);
      if (!selectedScreenSharerIdRef.current) {
        setScreenSelection(latestRoom.myParticipantId);
      }
      await emitRequest<{ sharing: boolean }>('screen-share-state', { sharing: true });
    } catch (error) {
      stopLocalScreenPublication(capturedScreen);
      if (!isScreenShareSelectionCancelled(error)) {
        alert(error instanceof Error ? error.message : '화면 공유를 시작할 수 없습니다.');
      }
    } finally {
      screenStartPendingRef.current = false;
      setIsStartingScreen(false);
    }
  };

  const handleUpdateScreenShare = async (settings: ScreenShareSettings) => {
    const currentMe = roomRef.current.participants.find(
      (participant) => participant.participantId === roomRef.current.myParticipantId,
    );
    if (
      currentMe?.screenBlockedByHost ||
      !rtc.hasActiveScreenShare() ||
      isStartingScreen ||
      screenStartPendingRef.current ||
      !participantReadyRef.current
    ) {
      return;
    }
    screenStartPendingRef.current = true;
    setIsStartingScreen(true);
    try {
      await rtc.updateScreenShareSettings(settings);
    } catch (error) {
      alert(error instanceof Error ? error.message : '화면 공유 설정을 변경할 수 없습니다.');
    } finally {
      screenStartPendingRef.current = false;
      setIsStartingScreen(false);
    }
  };

  const handleChangeScreenSource = async (settings: ScreenShareSettings) => {
    const currentMe = roomRef.current.participants.find(
      (participant) => participant.participantId === roomRef.current.myParticipantId,
    );
    if (
      currentMe?.screenBlockedByHost ||
      !rtc.hasActiveScreenShare() ||
      isStartingScreen ||
      screenStartPendingRef.current ||
      !participantReadyRef.current
    ) {
      return;
    }
    screenStartPendingRef.current = true;
    setIsStartingScreen(true);
    try {
      const stream = await rtc.changeScreenShareSource(settings);
      const latestMe = roomRef.current.participants.find(
        (participant) => participant.participantId === roomRef.current.myParticipantId,
      );
      if (latestMe?.screenBlockedByHost) {
        stopLocalScreenPublication(false);
        return;
      }
      setLocalScreen(stream);
    } catch (error) {
      if (!isScreenShareSelectionCancelled(error)) {
        alert(error instanceof Error ? error.message : '공유 화면을 변경할 수 없습니다.');
      }
    } finally {
      screenStartPendingRef.current = false;
      setIsStartingScreen(false);
    }
  };

  const handleStopScreenShare = () => {
    stopLocalScreenPublication(true);
  };

  const handleToggleMic = async () => {
    if (!me || me.micBlockedByHost) return;
    const enabled = !localMicEnabledRef.current;
    try {
      if (enabled) await rtc.enableLocalAudio();
      else await rtc.disableLocalAudio();
      localMicEnabledRef.current = enabled;
      updateRoom((current) => ({
        ...current,
        participants: current.participants.map((participant) =>
          participant.participantId === current.myParticipantId
            ? { ...participant, micEnabled: enabled }
            : participant,
        ),
      }));
      if (connectionStatus === 'connected' && socket.connected) {
        await emitRequest<{ enabled: boolean }>('toggle-mic', { enabled }).catch((error) => {
          alert(
            `${error instanceof Error ? error.message : '마이크 상태를 서버와 동기화할 수 없습니다.'}\n기존 P2P 음성에는 로컬 변경이 적용되었습니다.`,
          );
        });
      }
    } catch (error) {
      alert(error instanceof Error ? error.message : '마이크 상태를 변경할 수 없습니다.');
    }
  };

  const handleSendMessage = async (text: string) => {
    if (text.length > 1000) return;
    const currentMe = roomRef.current.participants.find(
      (participant) => participant.participantId === roomRef.current.myParticipantId,
    );
    if (!currentMe || currentMe.chatBlockedByHost) return;

    const now = Date.now();
    peerSendAttempts.current = peerSendAttempts.current.filter(
      (timestamp) => timestamp >= now - 5000,
    );
    if (peerSendAttempts.current.length >= 12) {
      alert('채팅 전송이 너무 빠릅니다. 잠시 후 다시 시도해 주세요.');
      return;
    }
    peerSendAttempts.current.push(now);

    const peerMessage: DataChannelChatMessage = {
      id: createClientId(),
      message: text,
      timestamp: Date.now(),
    };
    const expectedPeerIds = roomRef.current.participants
      .filter((participant) => participant.participantId !== currentMe.participantId)
      .map((participant) => participant.participantId);

    const signalingAvailable = connectionStatus === 'connected' && socket.connected;
    const delivery = rtc.broadcastChat(
      peerMessage,
      expectedPeerIds,
      !signalingAvailable,
    );
    if (delivery.complete || delivery.deliveredCount > 0) {
      appendMessage({
        ...peerMessage,
        senderId: currentMe.participantId,
        senderNickname: currentMe.nickname,
      });
      if (!delivery.complete) {
        alert(`P2P 연결이 유지된 ${delivery.deliveredCount}명에게만 메시지를 전송했습니다.`);
      }
      return;
    }

    if (!signalingAvailable) {
      alert('현재 메시지를 전달할 수 있는 P2P 채팅 연결이 없습니다.');
      return;
    }

    try {
      const payload = {
        message: text,
        messageId: peerMessage.id,
      };
      rtc.recordServerChatTransfer('upload', payload);
      await emitRequest<ChatMessage>('send-chat', payload);
    } catch (error) {
      alert(error instanceof Error ? error.message : '메시지를 전송할 수 없습니다.');
    }
  };

  const handleSaveRoomSettings = async (updates: {
    title?: string;
    maxParticipants?: number;
    isPublic?: boolean;
    password?: string;
    changePassword?: boolean;
  }) => {
    if (connectionStatus !== 'connected') return false;
    try {
      await emitRequest('update-room-settings', updates);
      return true;
    } catch (error) {
      alert(error instanceof Error ? error.message : '방 설정을 변경할 수 없습니다.');
      return false;
    }
  };

  const handleRegenerateInviteLink = async () => {
    if (connectionStatus !== 'connected') return;
    try {
      await emitRequest('regenerate-invite-link');
    } catch (error) {
      alert(error instanceof Error ? error.message : '초대 링크를 재발급할 수 없습니다.');
    }
  };

  const handleHostAction = async (
    event: 'host-block-mic' | 'host-block-screen' | 'host-block-chat',
    targetParticipantId: string,
    block: boolean,
  ) => {
    if (connectionStatus !== 'connected') return;
    try {
      await emitRequest(event, { targetParticipantId, block });
    } catch (error) {
      alert(error instanceof Error ? error.message : '권한 설정을 변경할 수 없습니다.');
    }
  };

  const handleKick = async (targetParticipantId: string) => {
    if (connectionStatus !== 'connected') return;
    if (!window.confirm('이 참가자를 방에서 추방하시겠습니까?')) return;
    try {
      await emitRequest('host-kick-participant', { targetParticipantId });
    } catch (error) {
      alert(error instanceof Error ? error.message : '참가자를 추방할 수 없습니다.');
    }
  };

  const handleLeave = () => {
    if (socket.connected) void emitRequest('leave-room').catch(() => undefined);
    rtc.cleanup();
    onLeaveRoom();
  };

  return (
    <div className="h-dvh overflow-hidden bg-slate-900 text-slate-100 flex flex-col">
      {connectionStatus !== 'connected' && (
        <div className="shrink-0 bg-amber-500 text-slate-950 px-4 py-2 text-center text-xs font-bold flex items-center justify-center gap-2 shadow-lg">
          {connectionStatus !== 'p2p-only' && <LoaderCircle className="w-4 h-4 animate-spin" />}
          {connectionStatus === 'p2p-only'
            ? '서버 방 세션을 복구하지 못했습니다. 기존 P2P 화면·음성·채팅만 계속 사용할 수 있습니다.'
            : '시그널링 서버에 재접속 중입니다. 기존 P2P 화면·음성·채팅은 계속 유지됩니다.'}
        </div>
      )}

      <header className="shrink-0 border-b border-slate-800 bg-slate-950/90 backdrop-blur px-4 py-3 z-40">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <h1 className="text-lg font-bold text-white truncate max-w-full">{room.title}</h1>
            <button
              onClick={() => void handleCopyCode()}
              className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 px-2.5 py-1 rounded-lg text-xs font-mono text-indigo-300 transition"
              title="방 코드 복사"
            >
              <span>{room.roomCode}</span>
              {copiedCode ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-slate-400" />
              )}
            </button>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className={`px-2 py-0.5 rounded-md flex items-center gap-1 ${
                room.isPublic
                  ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                  : 'bg-amber-500/10 text-amber-400 border border-amber-500/20'
              }`}>
                {room.isPublic ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                <span>{room.isPublic ? '공개' : '비공개'}</span>
              </span>
              {room.hasPassword && (
                <span className="px-2 py-0.5 rounded-md bg-amber-500/10 text-amber-400 border border-amber-500/20 flex items-center gap-1">
                  <Lock className="w-3 h-3" />
                  <span>비밀번호</span>
                </span>
              )}
              <span className="px-2 py-0.5 rounded-md bg-indigo-500/10 text-indigo-300 border border-indigo-500/20 flex items-center gap-1">
                <Users className="w-3 h-3" />
                <span>{room.participants.length}/{room.maxParticipants}명</span>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <NotificationVolumeControl
              volume={notificationVolume}
              onChange={onNotificationVolumeChange}
            />
            <button
              onClick={() => setIsInviteOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-indigo-300 border border-indigo-500/30 rounded-xl text-xs font-semibold transition"
            >
              <Link2 className="w-4 h-4" />
              <span>초대 링크</span>
            </button>
            {isHost && (
              <button
              onClick={() => setIsHostSettingsOpen(true)}
                disabled={connectionStatus !== 'connected'}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-xl text-xs font-semibold transition"
              >
                <Settings className="w-4 h-4" />
                <span>방 설정</span>
              </button>
            )}
            <button
              onClick={handleLeave}
              className="flex items-center gap-1.5 px-3.5 py-1.5 bg-red-600/20 hover:bg-red-600 text-red-300 hover:text-white border border-red-500/30 rounded-xl text-xs font-semibold transition"
            >
              <LogOut className="w-4 h-4" />
              <span>나가기</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-4 flex-1 min-h-0 w-full grid grid-rows-[minmax(0,1.15fr)_minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-1 gap-4 overflow-hidden">
        <div className="flex flex-col h-full min-h-0 overflow-hidden">
          <ScreenShareArea
            participants={room.participants}
            myParticipantId={room.myParticipantId}
            selectedSharerId={selectedScreenSharerId}
            localScreenStream={localScreenStream}
            remoteScreenStream={remoteScreenStream}
            screenBlockedByHost={me?.screenBlockedByHost ?? false}
            onSelectSharer={handleSelectScreenSharer}
            onStartScreenShare={handleStartScreenShare}
            onUpdateScreenShare={handleUpdateScreenShare}
            onChangeScreenSource={handleChangeScreenSource}
            onStopScreenShare={handleStopScreenShare}
            startDisabled={
              connectionStatus !== 'connected' ||
              !me?.connected ||
              !isParticipantReady
            }
            isStarting={isStartingScreen}
            networkStats={screenNetworkStats}
          />
          <div className="shrink-0 mt-3 bg-slate-800/80 border border-slate-700/80 p-3 rounded-2xl flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-slate-400">
              방장: <strong className="text-white">{hostNickname}</strong>
            </div>
            <div className="flex min-w-0 flex-1 flex-wrap items-center justify-center gap-2">
              <div
                className="flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-slate-900/85 px-3 py-1 text-[11px] font-semibold text-emerald-300"
                title="화면 공유, 음성 채팅, 채팅의 업로드 합계입니다."
              >
                <ArrowUp className="h-3.5 w-3.5" />
                업로드 {formatBitrate(screenNetworkStats?.uploadBitrate ?? 0)}
              </div>
              <div
                className="flex items-center gap-1.5 rounded-full border border-sky-500/30 bg-slate-900/85 px-3 py-1 text-[11px] font-semibold text-sky-300"
                title="화면 공유, 음성 채팅, 채팅의 다운로드 합계입니다."
              >
                <ArrowDown className="h-3.5 w-3.5" />
                다운로드 {formatBitrate(screenNetworkStats?.downloadBitrate ?? 0)}
              </div>
            </div>
            <VoiceControls
              micEnabled={me?.micEnabled ?? false}
              micBlockedByHost={me?.micBlockedByHost ?? false}
              onToggleMic={handleToggleMic}
              disabled={false}
              remoteAudioStreams={remoteAudioStreams}
              participants={room.participants}
              localVolumes={localVolumes}
              localMutes={localMutes}
            />
          </div>
        </div>

        <div className="w-full flex flex-col h-full min-h-0 overflow-hidden">
          <div className="shrink-0 flex bg-slate-800/80 p-1 rounded-xl mb-3 border border-slate-700/60">
            <button
              onClick={() => setActiveRightTab('participants')}
              className={`flex-1 py-1.5 text-xs font-bold rounded-lg flex items-center justify-center gap-1.5 transition ${
                activeRightTab === 'participants'
                  ? 'bg-indigo-600 text-white shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>참가자 ({room.participants.length})</span>
            </button>
            <button
              onClick={() => {
                setActiveRightTab('chat');
                setUnreadChatCount(0);
              }}
              className={`flex-1 py-1.5 text-xs font-bold rounded-lg flex items-center justify-center gap-1.5 transition ${
                activeRightTab === 'chat'
                  ? 'bg-indigo-600 text-white shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>채팅</span>
              {unreadChatCount > 0 && activeRightTab !== 'chat' && (
                <span className="min-w-5 rounded-full bg-red-500 px-1.5 py-0.5 text-[10px] leading-none text-white">
                  {unreadChatCount > 99 ? '99+' : unreadChatCount}
                </span>
              )}
            </button>
          </div>
          <div className="flex-1 min-h-0 overflow-hidden">
            {activeRightTab === 'participants' ? (
              <ParticipantList
                participants={room.participants}
                myParticipantId={room.myParticipantId}
                isHost={isHost}
                localVolumes={localVolumes}
                localMutes={localMutes}
                localChatHidden={localChatHidden}
                selectedScreenSharerId={selectedScreenSharerId}
                controlsDisabled={connectionStatus !== 'connected' || !isParticipantReady}
                onVolumeChange={(participantId, volume) =>
                  setLocalVolumes((current) => ({ ...current, [participantId]: volume }))
                }
                onToggleLocalMute={(participantId) =>
                  setLocalMutes((current) => ({
                    ...current,
                    [participantId]: !current[participantId],
                  }))
                }
                onToggleLocalChatHide={(participantId) =>
                  setLocalChatHidden((current) => ({
                    ...current,
                    [participantId]: !current[participantId],
                  }))
                }
                onSelectScreenSharer={handleSelectScreenSharer}
                onHostBlockMic={(participantId, block) =>
                  void handleHostAction('host-block-mic', participantId, block)
                }
                onHostBlockScreen={(participantId, block) =>
                  void handleHostAction('host-block-screen', participantId, block)
                }
                onHostBlockChat={(participantId, block) =>
                  void handleHostAction('host-block-chat', participantId, block)
                }
                onHostKickParticipant={(participantId) => void handleKick(participantId)}
              />
            ) : (
              <ChatArea
                messages={messages}
                myParticipantId={room.myParticipantId}
                isChatBlocked={me?.chatBlockedByHost ?? false}
                disabled={false}
                localChatHidden={localChatHidden}
                onSendMessage={(text) => void handleSendMessage(text)}
              />
            )}
          </div>
        </div>
      </main>

      {isHost && (
        <HostSettingsModal
          isOpen={isHostSettingsOpen}
          room={room}
          onClose={() => setIsHostSettingsOpen(false)}
          onSave={handleSaveRoomSettings}
        />
      )}
      <InviteModal
        isOpen={isInviteOpen}
        inviteTokenId={room.inviteTokenId}
        isHost={isHost}
        onClose={() => setIsInviteOpen(false)}
        onRegenerate={() => void handleRegenerateInviteLink()}
      />
    </div>
  );
};
