import React, { useEffect, useState } from 'react';
import { Settings, Eye, EyeOff, Lock, Users, AlertCircle } from 'lucide-react';
import { RoomDetails } from '../types';

interface Props {
  isOpen: boolean;
  room: RoomDetails;
  onClose: () => void;
  onSave: (updates: {
    title?: string;
    maxParticipants?: number;
    isPublic?: boolean;
    password?: string;
    changePassword?: boolean;
  }) => Promise<boolean>;
}

export const HostSettingsModal: React.FC<Props> = ({ isOpen, room, onClose, onSave }) => {
  const [title, setTitle] = useState(room.title);
  const [isPublic, setIsPublic] = useState(room.isPublic);
  const [passwordAction, setPasswordAction] = useState<'keep' | 'set' | 'remove'>(room.hasPassword ? 'keep' : 'remove');
  const [newPassword, setNewPassword] = useState('');
  const [maxParticipants, setMaxParticipants] = useState(room.maxParticipants);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setTitle(room.title);
    setIsPublic(room.isPublic);
    setPasswordAction('keep');
    setNewPassword('');
    setMaxParticipants(room.maxParticipants);
  }, [isOpen, room.title, room.isPublic, room.hasPassword, room.maxParticipants]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isSaving) onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isSaving, onClose]);

  if (!isOpen) return null;

  const currentCount = room.participants.length;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    let passwordPayload: string | undefined = undefined;
    let shouldChangePass = false;

    if (passwordAction === 'set') {
      shouldChangePass = true;
      passwordPayload = newPassword;
    } else if (passwordAction === 'remove') {
      shouldChangePass = true;
      passwordPayload = '';
    }

    setIsSaving(true);
    try {
      const saved = await onSave({
        title: title.trim() || room.title,
        isPublic,
        maxParticipants,
        password: passwordPayload,
        changePassword: shouldChangePass,
      });
      if (saved) onClose();
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget && !isSaving) onClose();
      }}
    >
      <div className="bg-slate-800 border border-slate-700 rounded-xl shadow-2xl max-w-lg w-full max-h-[calc(100dvh-2rem)] overflow-y-auto p-6 animate-in fade-in zoom-in duration-200">
        <div className="flex items-center space-x-3 mb-6 text-indigo-400">
          <div className="p-2 bg-indigo-500/10 rounded-lg">
            <Settings className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-white">방 설정 변경</h2>
            <p className="text-xs text-slate-400">방장 전용 설정입니다.</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          {/* Room Title */}
          <div>
            <label className="block text-sm font-medium text-slate-300 mb-1">방 제목</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="방 제목"
              maxLength={40}
              required
              className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2.5 text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 transition"
            />
          </div>

          {/* Public / Private */}
          <div className="flex items-center justify-between p-3.5 bg-slate-900/60 border border-slate-700/60 rounded-lg">
            <div className="flex items-center space-x-3">
              {isPublic ? <Eye className="w-5 h-5 text-emerald-400" /> : <EyeOff className="w-5 h-5 text-amber-400" />}
              <div>
                <p className="text-sm font-medium text-white">{isPublic ? '공개방' : '비공개방'}</p>
                <p className="text-xs text-slate-400">
                  {isPublic ? '로비 및 검색 목록에 표시됩니다.' : '목록에서 숨겨지며 방 코드/링크로만 입장 가능합니다.'}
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

          {/* Password Settings */}
          <div className="space-y-3 p-3.5 bg-slate-900/60 border border-slate-700/60 rounded-lg">
            <div className="flex items-center space-x-3">
              <Lock className="w-5 h-5 text-amber-400" />
              <div>
                <p className="text-sm font-medium text-white">비밀번호 관리</p>
                <p className="text-xs text-slate-400">현재 상태: {room.hasPassword ? '비밀번호 설정됨' : '비밀번호 없음'}</p>
              </div>
            </div>

            <div className="flex space-x-2 pt-1">
              <button
                type="button"
                onClick={() => setPasswordAction('keep')}
                className={`px-3 py-1.5 text-xs rounded-lg font-medium border transition ${
                  passwordAction === 'keep'
                    ? 'bg-indigo-600/20 border-indigo-500 text-indigo-300'
                    : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-white'
                }`}
              >
                유지
              </button>
              <button
                type="button"
                onClick={() => setPasswordAction('set')}
                className={`px-3 py-1.5 text-xs rounded-lg font-medium border transition ${
                  passwordAction === 'set'
                    ? 'bg-indigo-600/20 border-indigo-500 text-indigo-300'
                    : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-white'
                }`}
              >
                {room.hasPassword ? '비밀번호 변경' : '비밀번호 설정'}
              </button>
              {room.hasPassword && (
                <button
                  type="button"
                  onClick={() => setPasswordAction('remove')}
                  className={`px-3 py-1.5 text-xs rounded-lg font-medium border transition ${
                    passwordAction === 'remove'
                      ? 'bg-red-600/20 border-red-500 text-red-300'
                      : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-white'
                  }`}
                >
                  비밀번호 해제
                </button>
              )}
            </div>

            {passwordAction === 'set' && (
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="새 비밀번호 입력"
                maxLength={72}
                required
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2 text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 transition mt-2"
              />
            )}
          </div>

          {/* Max Capacity */}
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
              max={room.serviceMaxParticipants}
              value={maxParticipants}
              onChange={(e) => setMaxParticipants(parseInt(e.target.value, 10))}
              className="w-full h-2 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-indigo-500"
            />
            {maxParticipants < currentCount && (
              <div className="flex items-start space-x-2 mt-2 p-2.5 bg-amber-500/10 border border-amber-500/20 rounded-lg text-amber-300 text-xs">
                <AlertCircle className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />
                <span>
                  현재 인원({currentCount}명)보다 적은 수({maxParticipants}명)로 설정하면 기존 참가자는 유지되며, 현재 인원이 {maxParticipants}명 미만이 될 때까지 신규 입장이 제한됩니다.
                </span>
              </div>
            )}
          </div>

          {/* Actions */}
          <div className="flex justify-end space-x-3 pt-3">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="px-4 py-2 bg-slate-700 hover:bg-slate-600 text-slate-200 rounded-lg font-medium transition"
            >
              취소
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="px-5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg font-medium shadow-lg shadow-indigo-600/20 transition"
            >
              {isSaving ? '저장 중...' : '설정 저장'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
