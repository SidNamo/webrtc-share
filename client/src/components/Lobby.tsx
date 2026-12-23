import React, { useDeferredValue, useEffect, useState } from 'react';
import {
  Monitor,
  Users,
  Lock,
  Search,
  PlusCircle,
  LogIn,
  Edit2,
  Globe,
  EyeOff,
  RefreshCw,
} from 'lucide-react';
import { RoomSummary } from '../types';
import { NotificationVolumeControl } from './NotificationVolumeControl';

interface Props {
  nickname: string;
  serverConnected: boolean;
  notificationVolume: number;
  onNotificationVolumeChange: (volume: number) => void;
  onUpdateNickname: (newNickname: string) => void;
  onCreateRoomClick: () => void;
  onJoinRoom: (roomCode: string, password?: string) => void;
}

export const Lobby: React.FC<Props> = ({
  nickname,
  serverConnected,
  notificationVolume,
  onNotificationVolumeChange,
  onUpdateNickname,
  onCreateRoomClick,
  onJoinRoom,
}) => {
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [directCode, setDirectCode] = useState('');
  const [isEditingNickname, setIsEditingNickname] = useState(false);
  const [tempNickname, setTempNickname] = useState(nickname);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string>();
  const [refreshVersion, setRefreshVersion] = useState(0);
  const deferredSearch = useDeferredValue(searchQuery);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setIsLoading(true);
      setLoadError(undefined);
      const query = deferredSearch.trim();
      const queryParam = query ? `?search=${encodeURIComponent(query)}` : '';
      void fetch(`/api/rooms${queryParam}`, { signal: controller.signal })
        .then(async (response) => {
          const data = await response.json();
          if (!response.ok) throw new Error(data.error ?? '공개방 목록을 불러올 수 없습니다.');
          setRooms(Array.isArray(data.rooms) ? data.rooms : []);
        })
        .catch((error: unknown) => {
          if (error instanceof DOMException && error.name === 'AbortError') return;
          setLoadError(error instanceof Error ? error.message : '공개방 목록을 불러올 수 없습니다.');
        })
        .finally(() => {
          if (!controller.signal.aborted) setIsLoading(false);
        });
    }, 200);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [deferredSearch, refreshVersion]);

  useEffect(() => {
    const timer = window.setInterval(
      () => setRefreshVersion((version) => version + 1),
      5000,
    );
    return () => window.clearInterval(timer);
  }, []);

  const handleSaveNickname = (e: React.FormEvent) => {
    e.preventDefault();
    if (tempNickname.trim()) {
      onUpdateNickname(tempNickname.trim());
      setIsEditingNickname(false);
    }
  };

  const handleDirectJoin = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = directCode.trim().toUpperCase();
    if (cleanCode.length === 8) {
      onJoinRoom(cleanCode);
    }
  };

  return (
    <div className="min-h-screen bg-slate-900 text-slate-100 flex flex-col">
      {/* Top Navbar */}
      <header className="border-b border-slate-800 bg-slate-950/80 backdrop-blur sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 min-h-16 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center space-x-3 min-w-0 max-w-full">
            <div className="p-2 bg-indigo-600/20 text-indigo-400 rounded-lg border border-indigo-500/30">
              <Monitor className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-lg font-bold bg-gradient-to-r from-indigo-400 to-cyan-400 bg-clip-text text-transparent">
                WebShare
              </h1>
              <p className="text-xs text-slate-400">P2P 화면공유 & 음성 대화</p>
            </div>
          </div>

          {/* User Nickname Bar */}
          <div className="flex items-center space-x-3">
            <NotificationVolumeControl
              volume={notificationVolume}
              onChange={onNotificationVolumeChange}
            />
            <span className={`hidden sm:inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
              serverConnected
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
            }`}>
              <span className={`h-1.5 w-1.5 rounded-full ${serverConnected ? 'bg-emerald-400' : 'bg-amber-400 animate-pulse'}`} />
              {serverConnected ? '서버 연결됨' : '서버 연결 중'}
            </span>
            {isEditingNickname ? (
              <form onSubmit={handleSaveNickname} className="flex items-center space-x-2">
                <input
                  type="text"
                  value={tempNickname}
                  onChange={(e) => setTempNickname(e.target.value)}
                  maxLength={20}
                  className="bg-slate-800 border border-slate-700 rounded-lg px-3 py-1.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  autoFocus
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold rounded-lg text-white transition"
                >
                  저장
                </button>
              </form>
            ) : (
              <div className="flex items-center space-x-2 bg-slate-800/80 border border-slate-700/60 rounded-lg px-3.5 py-1.5 min-w-0 max-w-[70vw] sm:max-w-none">
                <span className="text-xs text-slate-400 hidden sm:inline">내 닉네임:</span>
                <span className="text-sm font-semibold text-indigo-300 truncate">{nickname}</span>
                <button
                  onClick={() => {
                    setTempNickname(nickname);
                    setIsEditingNickname(true);
                  }}
                  className="p-1 hover:text-indigo-400 text-slate-400 transition"
                  title="닉네임 변경"
                >
                  <Edit2 className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Hero Action Section */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 flex-1 w-full space-y-8">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {/* Create Room Card */}
          <div className="md:col-span-2 bg-gradient-to-br from-indigo-900/40 via-slate-800/60 to-slate-900 border border-indigo-500/30 rounded-2xl p-6 shadow-xl relative overflow-hidden flex flex-col justify-between">
            <div className="absolute -right-8 -bottom-8 opacity-10 pointer-events-none">
              <Monitor className="w-64 h-64 text-indigo-400" />
            </div>
            <div>
              <div className="inline-flex items-center space-x-2 bg-indigo-500/10 text-indigo-300 border border-indigo-500/20 px-3 py-1 rounded-full text-xs font-medium mb-3">
                <Globe className="w-3.5 h-3.5" />
                <span>회원가입 없는 실시간 P2P 스트리밍</span>
              </div>
              <h2 className="text-2xl font-extrabold text-white mb-2">
                지금 방을 생성하고 화면을 공유하세요
              </h2>
              <p className="text-sm text-slate-300 max-w-xl mb-6">
                방장만 화면을 방송하고, 참가자들과 P2P 음성 및 실시간 채팅을 자유롭게 즐길 수 있습니다.
              </p>
            </div>
            <div>
              <button
                onClick={onCreateRoomClick}
                className="inline-flex items-center space-x-2 px-6 py-3 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-xl shadow-lg shadow-indigo-600/30 transition transform hover:-translate-y-0.5"
              >
                <PlusCircle className="w-5 h-5" />
                <span>방 생성하기</span>
              </button>
            </div>
          </div>

          {/* Join by Room Code Card */}
          <div className="bg-slate-800/80 border border-slate-700 rounded-2xl p-6 flex flex-col justify-between shadow-lg">
            <div>
              <h3 className="text-lg font-bold text-white mb-1 flex items-center space-x-2">
                <LogIn className="w-5 h-5 text-indigo-400" />
                <span>방 코드로 직접 입장</span>
              </h3>
              <p className="text-xs text-slate-400 mb-4">
                비공개방 또는 8자리 방 코드를 알고 계신가요?
              </p>

              <form onSubmit={handleDirectJoin} className="space-y-3">
                <div>
                  <input
                    type="text"
                    value={directCode}
                    onChange={(e) => setDirectCode(e.target.value.toUpperCase())}
                    placeholder="방 코드 8자리 (예: A7K3P9XZ)"
                    maxLength={8}
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-center font-mono uppercase tracking-widest text-lg text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <button
                    type="submit"
                  disabled={!serverConnected || directCode.trim().length !== 8}
                  className="w-full py-2.5 bg-slate-700 hover:bg-slate-600 disabled:opacity-50 text-white font-semibold rounded-xl transition"
                >
                  입장하기
                </button>
              </form>
            </div>
            <p className="text-xs text-slate-500 mt-4 text-center">
              초대 링크를 클릭해도 즉시 입장 가능합니다.
            </p>
          </div>
        </div>

        {/* Public Rooms Section */}
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center space-x-3">
              <h3 className="text-xl font-bold text-white">공개방 목록</h3>
              <button
                onClick={() => setRefreshVersion((version) => version + 1)}
                className="p-1.5 text-slate-400 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-lg transition"
                title="새로고침"
              >
                <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>

            {/* Search Input */}
            <div className="relative max-w-sm w-full">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                maxLength={80}
                placeholder="방 제목, 방장, 방 코드로 검색"
                className="w-full bg-slate-800 border border-slate-700 rounded-xl pl-10 pr-4 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
            </div>
          </div>

          {/* Rooms Grid */}
          {loadError ? (
            <div className="bg-red-500/10 border border-red-500/30 rounded-2xl p-8 text-center text-sm text-red-300">
              {loadError}
            </div>
          ) : rooms.length === 0 ? (
            <div className="bg-slate-800/40 border border-slate-800 rounded-2xl p-12 text-center text-slate-400 space-y-3">
              <EyeOff className="w-12 h-12 text-slate-600 mx-auto" />
              <p className="text-base font-medium">현재 열려있는 공개방이 없습니다.</p>
              <p className="text-xs text-slate-500">새로운 방을 만들어 첫 화면 공유를 시작해 보세요!</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {rooms.map((room) => (
                <div
                  key={room.roomCode}
                  className="bg-slate-800/90 border border-slate-700/80 hover:border-indigo-500/50 rounded-2xl p-5 shadow-md hover:shadow-indigo-500/10 transition group flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-start justify-between mb-2">
                      <h4 className="font-bold text-lg text-white group-hover:text-indigo-300 transition line-clamp-1">
                        {room.title}
                      </h4>
                      {room.hasPassword && (
                        <span className="p-1 bg-amber-500/10 text-amber-400 rounded-md border border-amber-500/20" title="비밀번호 설정됨">
                          <Lock className="w-4 h-4" />
                        </span>
                      )}
                    </div>

                    <div className="flex items-center space-x-2 text-xs text-slate-400 mb-4">
                      <span>방장: <strong className="text-slate-200">{room.hostNickname}</strong></span>
                      <span>•</span>
                      <span className="font-mono bg-slate-900 border border-slate-700 px-2 py-0.5 rounded text-indigo-400">
                        {room.roomCode}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-4 border-t border-slate-700/50">
                    <div className="flex items-center space-x-1.5 text-xs text-slate-300">
                      <Users className="w-4 h-4 text-indigo-400" />
                      <span className="font-bold text-white">{room.currentParticipants}</span>
                      <span className="text-slate-500">/</span>
                      <span>{room.maxParticipants}명</span>
                    </div>

                    <button
                      onClick={() => onJoinRoom(room.roomCode)}
                      disabled={!serverConnected}
                      className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold rounded-lg shadow transition"
                    >
                      입장
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
