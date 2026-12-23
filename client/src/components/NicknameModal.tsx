import React, { useEffect, useState } from 'react';
import { User, Check } from 'lucide-react';

interface Props {
  isOpen: boolean;
  initialNickname: string;
  title?: string;
  subtitle?: string;
  isSubmitting: boolean;
  onConfirm: (nickname: string) => void;
  onCancel?: () => void;
}

export const NicknameModal: React.FC<Props> = ({
  isOpen,
  initialNickname,
  title = '닉네임 설정',
  subtitle = '방에 입장하기 전 사용할 닉네임을 설정해 주세요.',
  isSubmitting,
  onConfirm,
  onCancel,
}) => {
  const [nickname, setNickname] = useState(initialNickname);

  useEffect(() => {
    if (isOpen) setNickname(initialNickname);
  }, [initialNickname, isOpen]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (nickname.trim()) {
      onConfirm(nickname.trim());
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="bg-slate-800 border border-slate-700 rounded-xl shadow-2xl max-w-md w-full p-6 animate-in fade-in zoom-in duration-200">
        <div className="flex items-center space-x-3 mb-4 text-indigo-400">
          <div className="p-2 bg-indigo-500/10 rounded-lg">
            <User className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-white">{title}</h2>
            <p className="text-xs text-slate-400">{subtitle}</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-300 mb-1">닉네임</label>
            <input
              type="text"
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              placeholder="닉네임을 입력하세요"
              maxLength={20}
              required
              autoFocus
              className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2.5 text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition"
            />
          </div>

          <div className="flex justify-end space-x-3 pt-2">
            {onCancel && (
              <button
                type="button"
                onClick={onCancel}
                disabled={isSubmitting}
                className="px-4 py-2 bg-slate-700 hover:bg-slate-600 text-slate-200 rounded-lg font-medium transition"
              >
                취소
              </button>
            )}
            <button
              type="submit"
              disabled={!nickname.trim() || isSubmitting}
              className="flex items-center space-x-2 px-5 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white rounded-lg font-medium shadow-lg shadow-indigo-600/20 transition"
            >
              <Check className="w-4 h-4" />
              <span>{isSubmitting ? '입장 중...' : '확인'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
