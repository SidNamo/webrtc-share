import React, { useEffect, useState } from 'react';
import { Link2, Copy, Check, RefreshCw, AlertCircle } from 'lucide-react';

interface Props {
  isOpen: boolean;
  inviteTokenId: string;
  isHost: boolean;
  onClose: () => void;
  onRegenerate: () => void;
}

export const InviteModal: React.FC<Props> = ({
  isOpen,
  inviteTokenId,
  isHost,
  onClose,
  onRegenerate,
}) => {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setCopied(false);
  }, [inviteTokenId]);

  if (!isOpen) return null;

  const inviteUrl = `${window.location.origin}/invite/${inviteTokenId}`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      alert('초대 링크를 클립보드에 복사할 수 없습니다.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="bg-slate-800 border border-slate-700 rounded-xl shadow-2xl max-w-lg w-full p-6 animate-in fade-in zoom-in duration-200">
        <div className="flex items-center space-x-3 mb-4 text-indigo-400">
          <div className="p-2 bg-indigo-500/10 rounded-lg">
            <Link2 className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-white">초대 링크</h2>
            <p className="text-xs text-slate-400">이 링크를 복사하여 친구들을 방에 초대하세요.</p>
          </div>
        </div>

        <div className="space-y-4">
          <div className="relative">
            <input
              type="text"
              readOnly
              value={inviteUrl}
              className="w-full bg-slate-900 border border-slate-700 rounded-xl pl-4 pr-24 py-3 text-xs font-mono text-indigo-300 focus:outline-none"
            />
            <button
              onClick={() => void handleCopy()}
              className="absolute right-2 top-2 bottom-2 px-3 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-semibold flex items-center space-x-1 transition"
            >
              {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              <span>{copied ? '복사됨' : '복사'}</span>
            </button>
          </div>

          <div className="p-3 bg-slate-900/60 border border-slate-700/60 rounded-xl text-xs text-slate-400 space-y-1">
            <p className="font-semibold text-slate-300">• 비밀번호 생략 입장</p>
            <p>초대 링크를 이용해 접속하면 비밀번호 입력 없이 닉네임 설정 후 바로 입장할 수 있습니다.</p>
          </div>

          {isHost && (
            <div className="p-3 bg-amber-500/10 border border-amber-500/20 rounded-xl space-y-2">
              <div className="flex items-center space-x-2 text-xs font-bold text-amber-300">
                <AlertCircle className="w-4 h-4" />
                <span>초대 링크 재발급 (방장 전용)</span>
              </div>
              <p className="text-[11px] text-amber-400/80">
                새로운 링크를 발급하면 기존 초대 링크는 즉시 무효화되며 더 이상 사용할 수 없습니다.
              </p>
              <button
                type="button"
                onClick={onRegenerate}
                className="mt-1 flex items-center space-x-1.5 px-3 py-1.5 bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold rounded-lg shadow transition"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>초대 링크 새로 발급하기</span>
              </button>
            </div>
          )}

          <div className="flex justify-end pt-2">
            <button
              onClick={onClose}
              className="px-4 py-2 bg-slate-700 hover:bg-slate-600 text-slate-200 rounded-lg text-xs font-medium transition"
            >
              닫기
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
