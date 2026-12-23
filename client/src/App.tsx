import React, { useEffect, useRef, useState } from 'react';
import { LoaderCircle, ShieldAlert } from 'lucide-react';
import { emitRequest, socket } from './services/socket';
import {
  clearActiveSession,
  getActiveSession,
  getStoredNickname,
  getStoredNotificationVolume,
  setActiveSession,
  setStoredNickname,
  setStoredNotificationVolume,
} from './services/storage';
import { RoomDetails } from './types';
import { configureIceServers } from './services/webrtc';
import { isSecureBrowserContext } from './services/browser';
import { unlockNotificationAudio } from './services/notifications';
import { Lobby } from './components/Lobby';
import { Room } from './components/Room';
import { CreateRoomModal } from './components/CreateRoomModal';
import { PasswordModal } from './components/PasswordModal';
import { NicknameModal } from './components/NicknameModal';

type ConnectionStatus = 'connected' | 'reconnecting' | 'restoring' | 'p2p-only';

export const App: React.FC = () => {
  const secureBrowserContext = isSecureBrowserContext();
  const inviteMatch = window.location.pathname.match(/^\/invite\/([A-Za-z0-9_-]+)$/);
  const [nickname, setNickname] = useState(getStoredNickname);
  const [notificationVolume, setNotificationVolume] = useState(getStoredNotificationVolume);
  const [currentRoom, setCurrentRoom] = useState<RoomDetails | null>(null);
  const [connectionVersion, setConnectionVersion] = useState(0);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>(
    getActiveSession() && !inviteMatch ? 'restoring' : 'connected',
  );
  const [serviceMaxParticipants, setServiceMaxParticipants] = useState(10);
  const roomRef = useRef<RoomDetails | null>(null);
  const restoreGenerationRef = useRef(0);
  const joinLookupVersionRef = useRef(0);
  const submittingRef = useRef(false);
  const [socketError, setSocketError] = useState<string>();
  const [isSocketConnected, setIsSocketConnected] = useState(socket.connected);

  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [pendingJoinRoomCode, setPendingJoinRoomCode] = useState<string | null>(null);
  const [pendingJoinRoomTitle, setPendingJoinRoomTitle] = useState<string>('');
  const [passwordModalError, setPasswordModalError] = useState<string>();
  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState(false);
  const [pendingInviteToken, setPendingInviteToken] = useState<string | null>(null);
  const [isInviteNicknameModalOpen, setIsInviteNicknameModalOpen] = useState(false);
  const [inviteRoomTitle, setInviteRoomTitle] = useState('');

  const enterRoom = (room: RoomDetails, isReconnect = false) => {
    roomRef.current = room;
    setCurrentRoom(room);
    setActiveSession({ roomCode: room.roomCode, resumeToken: room.resumeToken });
    setConnectionStatus('connected');
    setConnectionVersion((version) => version + (isReconnect ? 1 : 0));
  };

  const exitRoom = (message?: string) => {
    clearActiveSession();
    roomRef.current = null;
    setCurrentRoom(null);
    setConnectionStatus('connected');
    if (message) alert(message);
  };

  useEffect(() => {
    const unlock = () => void unlockNotificationAudio();
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const loadConfig = () => {
      void fetch('/api/config', { signal: controller.signal })
        .then((response) => response.json())
        .then((data: { maxParticipants?: unknown; iceServers?: unknown }) => {
          if (typeof data.maxParticipants === 'number') {
            setServiceMaxParticipants(data.maxParticipants);
          }
          if (Array.isArray(data.iceServers)) {
            configureIceServers(data.iceServers as RTCIceServer[]);
          }
        })
        .catch(() => undefined);
    };
    loadConfig();
    const refreshTimer = window.setInterval(loadConfig, 30 * 60 * 1000);
    return () => {
      controller.abort();
      window.clearInterval(refreshTimer);
    };
  }, []);

  useEffect(() => {
    if (!inviteMatch) return;
    const token = inviteMatch[1];
    clearActiveSession();
    roomRef.current = null;
    setCurrentRoom(null);

    const controller = new AbortController();
    void fetch(`/api/invite/${encodeURIComponent(token)}`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? '유효하지 않은 초대 링크입니다.');
        return data as { roomCode: string; title: string };
      })
      .then((data) => {
        setPendingJoinRoomCode(data.roomCode);
        setPendingInviteToken(token);
        setInviteRoomTitle(data.title);
        setIsInviteNicknameModalOpen(true);
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        alert(error instanceof Error ? error.message : '초대 링크를 처리할 수 없습니다.');
        window.history.replaceState({}, '', '/');
      });

    return () => controller.abort();
  }, []);

  useEffect(() => {
    const restoreSession = async (generation: number) => {
      if (inviteMatch) return;
      const session = getActiveSession();
      if (!session) {
        setConnectionStatus('connected');
        return;
      }

      setConnectionStatus(roomRef.current ? 'reconnecting' : 'restoring');
      let lastError: unknown;
      const maxAttempts = roomRef.current ? 10 : 3;
      const retryDelayMs = roomRef.current ? 500 : 250;
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        if (generation !== restoreGenerationRef.current || !socket.connected) return;
        try {
          const room = await emitRequest<RoomDetails>('resume-session', session);
          if (generation === restoreGenerationRef.current) enterRoom(room, true);
          return;
        } catch (error) {
          lastError = error;
          if (attempt < maxAttempts - 1) {
            await new Promise((resolve) => window.setTimeout(resolve, retryDelayMs));
          }
        }
      }
      if (generation !== restoreGenerationRef.current) return;
      const hadRoom = Boolean(roomRef.current);
      if (hadRoom) {
        setConnectionStatus('p2p-only');
        alert(
          `${lastError instanceof Error ? lastError.message : '방 연결을 복구할 수 없습니다.'}\n기존 P2P 연결은 유지되며 새 참가자 연결과 서버 기능만 제한됩니다.`,
        );
      } else {
        exitRoom();
      }
    };

    const onConnect = () => {
      setIsSocketConnected(true);
      setSocketError(undefined);
      const generation = ++restoreGenerationRef.current;
      void restoreSession(generation);
    };
    const onDisconnect = () => {
      setIsSocketConnected(false);
      restoreGenerationRef.current += 1;
      if (roomRef.current) setConnectionStatus('reconnecting');
    };
    const onConnectError = () => {
      setIsSocketConnected(false);
      setSocketError('서버에 연결할 수 없습니다. 잠시 후 자동으로 다시 시도합니다.');
      if (!roomRef.current) setConnectionStatus('connected');
    };
    const onErrorMessage = (data: { message?: string }) => {
      if (data.message) alert(data.message);
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('connect_error', onConnectError);
    socket.on('error-message', onErrorMessage);
    if (socket.connected) onConnect();

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('connect_error', onConnectError);
      socket.off('error-message', onErrorMessage);
    };
  }, []);

  const handleUpdateNickname = (value: string) => {
    setNickname(value);
    setStoredNickname(value);
  };

  const handleNotificationVolumeChange = (volume: number) => {
    const nextVolume = Math.min(100, Math.max(0, Math.round(volume)));
    setNotificationVolume(nextVolume);
    setStoredNotificationVolume(nextVolume);
  };

  const handleCreateRoom = async (options: {
    title: string;
    isPublic: boolean;
    password?: string;
    maxParticipants: number;
  }) => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      const room = await emitRequest<RoomDetails>('create-room', {
        ...options,
        nickname,
      });
      enterRoom(room);
      setIsCreateModalOpen(false);
    } catch (error) {
      alert(error instanceof Error ? error.message : '방 생성에 실패했습니다.');
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const joinRoom = async (payload: {
    roomCode: string;
    password?: string;
    inviteToken?: string;
    nickname: string;
  }) => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      const room = await emitRequest<RoomDetails>('join-room', payload);
      enterRoom(room);
      setIsPasswordModalOpen(false);
      setIsInviteNicknameModalOpen(false);
      setPendingJoinRoomCode(null);
      setPendingInviteToken(null);
      setPasswordModalError(undefined);
      if (window.location.pathname.startsWith('/invite/')) {
        window.history.replaceState({}, '', '/');
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : '방 입장에 실패했습니다.';
      if (isPasswordModalOpen) setPasswordModalError(message);
      else alert(message);
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleJoinRoomInit = async (roomCode: string) => {
    const lookupVersion = ++joinLookupVersionRef.current;
    try {
      const response = await fetch(`/api/rooms/${encodeURIComponent(roomCode)}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? '방을 찾을 수 없습니다.');
      if (lookupVersion !== joinLookupVersionRef.current) return;
      setPendingJoinRoomCode(data.roomCode);
      setPendingJoinRoomTitle(data.title);
      if (data.hasPassword) {
        setPasswordModalError(undefined);
        setIsPasswordModalOpen(true);
      } else {
        await joinRoom({ roomCode: data.roomCode, nickname });
      }
    } catch (error) {
      alert(error instanceof Error ? error.message : '방 정보를 가져올 수 없습니다.');
    }
  };

  const handleConfirmPasswordJoin = (password: string) => {
    if (!pendingJoinRoomCode) return;
    void joinRoom({ roomCode: pendingJoinRoomCode, password, nickname });
  };

  const handleConfirmInviteJoin = (chosenNickname: string) => {
    if (!pendingJoinRoomCode || !pendingInviteToken) return;
    handleUpdateNickname(chosenNickname);
    void joinRoom({
      roomCode: pendingJoinRoomCode,
      inviteToken: pendingInviteToken,
      nickname: chosenNickname,
    });
  };

  if (!currentRoom && connectionStatus === 'restoring') {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-200 flex items-center justify-center">
        <div className="flex flex-col items-center gap-3 text-sm">
          <LoaderCircle className="w-8 h-8 text-indigo-400 animate-spin" />
          <span>이전 방 연결을 복구하고 있습니다...</span>
        </div>
      </div>
    );
  }

  return (
    <div>
      {!secureBrowserContext && (
        <div className="fixed inset-x-4 bottom-4 z-[80] mx-auto flex max-w-2xl items-start gap-2 rounded-xl border border-amber-400/40 bg-amber-500 px-4 py-3 text-sm font-semibold text-slate-950 shadow-2xl">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" />
          <span>
            현재 HTTP 주소에서는 마이크와 화면 공유를 사용할 수 없습니다. HTTPS 주소 또는 이 컴퓨터의 localhost로 접속해 주세요.
          </span>
        </div>
      )}
      {socketError && !currentRoom && (
        <div className="fixed inset-x-0 top-0 z-[70] bg-red-500 px-4 py-2 text-center text-xs font-bold text-white shadow-lg">
          {socketError}
        </div>
      )}
      {currentRoom ? (
        <Room
          key={currentRoom.roomCode}
          initialRoom={currentRoom}
          connectionVersion={connectionVersion}
          connectionStatus={connectionStatus}
          notificationVolume={notificationVolume}
          onNotificationVolumeChange={handleNotificationVolumeChange}
          onLeaveRoom={exitRoom}
        />
      ) : (
        <Lobby
          nickname={nickname}
          serverConnected={isSocketConnected}
          notificationVolume={notificationVolume}
          onNotificationVolumeChange={handleNotificationVolumeChange}
          onUpdateNickname={handleUpdateNickname}
          onCreateRoomClick={() => setIsCreateModalOpen(true)}
          onJoinRoom={handleJoinRoomInit}
        />
      )}

      <CreateRoomModal
        isOpen={isCreateModalOpen}
        maxParticipantsLimit={serviceMaxParticipants}
        isSubmitting={isSubmitting}
        serverConnected={isSocketConnected}
        onClose={() => setIsCreateModalOpen(false)}
        onCreate={handleCreateRoom}
      />
      <PasswordModal
        isOpen={isPasswordModalOpen}
        isSubmitting={isSubmitting}
        roomTitle={pendingJoinRoomTitle || pendingJoinRoomCode || undefined}
        error={passwordModalError}
        onConfirm={handleConfirmPasswordJoin}
        onCancel={() => {
          joinLookupVersionRef.current += 1;
          setIsPasswordModalOpen(false);
          setPendingJoinRoomCode(null);
          setPasswordModalError(undefined);
        }}
      />
      <NicknameModal
        isOpen={isInviteNicknameModalOpen}
        isSubmitting={isSubmitting}
        initialNickname={nickname}
        title="초대받은 방 입장"
        subtitle={`'${inviteRoomTitle}' 방에 입장하기 전 닉네임을 설정해 주세요.`}
        onConfirm={handleConfirmInviteJoin}
        onCancel={() => {
          joinLookupVersionRef.current += 1;
          setIsInviteNicknameModalOpen(false);
          setPendingJoinRoomCode(null);
          setPendingInviteToken(null);
          window.history.replaceState({}, '', '/');
        }}
      />
    </div>
  );
};
