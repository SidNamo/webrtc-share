import React, { useEffect, useState } from 'react';
import { PlusCircle, Eye, EyeOff, Lock, Users } from 'lucide-react';

interface Props {
  isOpen: boolean;
  maxParticipantsLimit: number;
  isSubmitting: boolean;
  serverConnected: boolean;
  onClose: () => void;
  onCreate: (options: {
    title: string;
    isPublic: boolean;
    password?: string;
    maxParticipants: number;
  }) => void;
}

export const CreateRoomModal: React.FC<Props> = ({
  isOpen,
  maxParticipantsLimit,
  isSubmitting,
  serverConnected,
  onClose,
  onCreate,
}) => {
  const [title, setTitle] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [hasPassword, setHasPassword] = useState(false);
  const [password, setPassword] = useState('');
  const [maxParticipants, setMaxParticipants] = useState(10);

  useEffect(() => {
    if (!isOpen) return;
    setTitle('');
    setIsPublic(true);
    setHasPassword(false);
    setPassword('');
    setMaxParticipants(Math.min(10, maxParticipantsLimit));
  }, [isOpen]);

  useEffect(() => {
    setMaxParticipants((current) => Math.min(current, maxParticipantsLimit));
  }, [maxParticipantsLimit]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onCreate({
      title: title.trim() || '화면 공유 방',
      isPublic,
      password: hasPassword ? password : undefined,
      maxParticipants,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="bg-slate-800 border border-slate-700 rounded-xl shadow-2xl max-w-lg w-full max-h-[calc(100dvh-2rem)] overflow-y-auto p-6 animate-in fade-in zoom-in duration-200">
        <div className="flex items-center space-x-3 mb-6 text-indigo-400">
          <div className="p-2 bg-indigo-500/10 rounded-lg">
            <PlusCircle className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-white">새 방 만들기</h2>
            <p className="text-xs text-slate-400">화면 공유 및 음성 대화를 진행할 방을 설정합니다.</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          {!serverConnected && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
              서버에 연결 중입니다. 연결이 완료되면 방을 생성할 수 있습니다.
            </div>
          )}
          {/* Room Title */}
          <div>
            <label className="block text-sm font-medium text-slate-300 mb-1">방 제목</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="예: 프로젝트 화면 공유 모임"
              maxLength={40}
              required
              autoFocus
              className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2.5 text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition"
            />
          </div>

          {/* Visibility Toggle */}
          <div className="flex items-center justify-between p-3.5 bg-slate-900/60 border border-slate-700/60 rounded-lg">
            <div className="flex items-center space-x-3">
              {isPublic ? <Eye className="w-5 h-5 text-emerald-400" /> : <EyeOff className="w-5 h-5 text-amber-400" />}
              <div>
                <p className="text-sm font-medium text-white">{isPublic ? '공개방' : '비공개방'}</p>
                <p className="text-xs text-slate-400">
                  {isPublic ? '로비 및 검색 목록에 표시됩니다.' : '목록에 노출되지 않으며 방 코드나 링크로만 입장 가능합니다.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsPublic(!isPublic)}
              className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                isPublic ? 'bg-indigo-600' : 'bg-slate-700'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                  isPublic ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          {/* Password Section */}
          <div className="space-y-3 p-3.5 bg-slate-900/60 border border-slate-700/60 rounded-lg">
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-3">
                <Lock className="w-5 h-5 text-amber-400" />
                <div>
                  <p className="text-sm font-medium text-white">비밀번호 설정</p>
                  <p className="text-xs text-slate-400">입장 시 비밀번호를 확인합니다.</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setHasPassword(!hasPassword)}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                  hasPassword ? 'bg-indigo-600' : 'bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    hasPassword ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {hasPassword && (
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="비밀번호 입력"
                maxLength={72}
                required={hasPassword}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2 text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 transition"
              />
            )}
          </div>

          {/* Max Participants */}
          <div>
            <div className="flex justify-between items-center mb-1">
              <label className="text-sm font-medium text-slate-300 flex items-center space-x-1.5">
                <Users className="w-4 h-4 text-indigo-400" />
                <span>최대 인원</span>
              </label>
              <span className="text-sm font-bold text-indigo-400">{maxParticipants}명</span>
            </div>
            <input
              type="range"
              min={2}
              max={maxParticipantsLimit}
              value={maxParticipants}
              onChange={(e) => setMaxParticipants(parseInt(e.target.value, 10))}
              className="w-full h-2 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-indigo-500"
            />
            <div className="flex justify-between text-xs text-slate-500 mt-1">
              <span>2명</span>
              <span>{Math.min(10, maxParticipantsLimit)}명 (권장)</span>
              <span>{maxParticipantsLimit}명</span>
            </div>
          </div>

          {/* Buttons */}
          <div className="flex justify-end space-x-3 pt-3">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 bg-slate-700 hover:bg-slate-600 text-slate-200 rounded-lg font-medium transition"
            >
              취소
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !serverConnected}
              className="px-5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg font-medium shadow-lg shadow-indigo-600/20 transition"
            >
              {isSubmitting ? '생성 중...' : '방 생성하기'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
