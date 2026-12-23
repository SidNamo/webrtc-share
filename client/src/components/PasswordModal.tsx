import React, { useEffect, useState } from 'react';
import { Lock, KeyRound } from 'lucide-react';

interface Props {
  isOpen: boolean;
  roomTitle?: string;
  error?: string;
  isSubmitting: boolean;
  onConfirm: (password: string) => void;
  onCancel: () => void;
}

export const PasswordModal: React.FC<Props> = ({
  isOpen,
  roomTitle,
  error,
  isSubmitting,
  onConfirm,
  onCancel,
}) => {
  const [password, setPassword] = useState('');

  useEffect(() => {
    if (isOpen) setPassword('');
  }, [isOpen, roomTitle]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onConfirm(password);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="bg-slate-800 border border-slate-700 rounded-xl shadow-2xl max-w-md w-full p-6 animate-in fade-in zoom-in duration-200">
        <div className="flex items-center space-x-3 mb-4 text-amber-400">
          <div className="p-2 bg-amber-500/10 rounded-lg">
            <Lock className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-white">비밀번호 입력</h2>
            <p className="text-xs text-slate-400">
              {roomTitle ? `'${roomTitle}' 방은 비밀번호가 설정되어 있습니다.` : '방 비밀번호를 입력해 주세요.'}
            </p>
          </div>
        </div>

        {error && (
          <div className="mb-4 p-3 bg-red-500/10 border border-red-500/30 text-red-400 text-sm rounded-lg">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-300 mb-1">비밀번호</label>
            <div className="relative">
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="비밀번호 입력"
                maxLength={72}
                required
                autoFocus
                className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-10 pr-4 py-2.5 text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent transition"
              />
              <KeyRound className="w-5 h-5 text-slate-500 absolute left-3 top-3" />
            </div>
          </div>

          <div className="flex justify-end space-x-3 pt-2">
            <button
              type="button"
              onClick={onCancel}
              disabled={isSubmitting}
              className="px-4 py-2 bg-slate-700 hover:bg-slate-600 text-slate-200 rounded-lg font-medium transition"
            >
              취소
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-2 bg-amber-600 hover:bg-amber-500 text-white rounded-lg font-medium shadow-lg shadow-amber-600/20 transition"
            >
              {isSubmitting ? '입장 중...' : '입장하기'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
