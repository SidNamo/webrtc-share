import React, { useLayoutEffect, useRef, useState } from 'react';
import { Send, MessageSquare, Ban } from 'lucide-react';
import { ChatMessage } from '../types';

const timeFormatter = new Intl.DateTimeFormat('ko-KR', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function formatMessageTime(timestamp: number): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '--:--';
  try {
    return timeFormatter.format(date);
  } catch {
    return '--:--';
  }
}

interface Props {
  messages: ChatMessage[];
  myParticipantId: string;
  isChatBlocked: boolean;
  disabled: boolean;
  localChatHidden: Record<string, boolean>;
  onSendMessage: (text: string) => void;
}

export const ChatArea: React.FC<Props> = ({
  messages,
  myParticipantId,
  isChatBlocked,
  disabled,
  localChatHidden,
  onSendMessage,
}) => {
  const [inputText, setInputText] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const isAtBottomRef = useRef(true);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (inputText.trim() && !isChatBlocked && !disabled) {
      onSendMessage(inputText.trim());
      setInputText('');
      window.requestAnimationFrame(() => inputRef.current?.focus());
    }
  };

  const visibleMessages = messages.filter((msg) => !localChatHidden[msg.senderId]);
  const latestVisibleMessageId = visibleMessages[visibleMessages.length - 1]?.id;

  useLayoutEffect(() => {
    const container = scrollContainerRef.current;
    if (container && isAtBottomRef.current) {
      container.scrollTop = container.scrollHeight;
    }
  }, [visibleMessages.length, latestVisibleMessageId]);

  return (
    <div className="bg-slate-800/90 border border-slate-700/80 rounded-2xl p-4 flex flex-col h-full min-h-0 overflow-hidden shadow-lg">
      <div className="flex items-center space-x-2 pb-3 border-b border-slate-700/60 mb-3 text-slate-200">
        <MessageSquare className="w-4 h-4 text-indigo-400" />
        <h3 className="font-bold text-sm">실시간 채팅</h3>
      </div>

      {/* Messages Scroll View */}
      <div
        ref={scrollContainerRef}
        onScroll={(event) => {
          const element = event.currentTarget;
          isAtBottomRef.current =
            element.scrollHeight - element.scrollTop - element.clientHeight <= 40;
        }}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-3 pr-1"
      >
        {visibleMessages.length === 0 ? (
          <div className="h-full flex items-center justify-center text-xs text-slate-500">
            대화가 없습니다. 첫 메시지를 남겨보세요!
          </div>
        ) : (
          visibleMessages.map((msg) => {
            const isMe = msg.senderId === myParticipantId;

            if (msg.isSystem) {
              return (
                <div key={msg.id} className="text-center my-2">
                  <span className="inline-block bg-slate-900/80 border border-slate-800 text-slate-400 text-[11px] px-3 py-1 rounded-full">
                    {msg.message} · {formatMessageTime(msg.timestamp)}
                  </span>
                </div>
              );
            }

            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
              >
                <span className="text-[10px] text-slate-400 mb-0.5 px-1">
                  {msg.senderNickname} · {formatMessageTime(msg.timestamp)}
                </span>
                <div
                  className={`max-w-[85%] px-3.5 py-2 rounded-2xl text-xs break-words shadow-sm ${
                    isMe
                      ? 'bg-indigo-600 text-white rounded-tr-none'
                      : 'bg-slate-900 border border-slate-700/60 text-slate-100 rounded-tl-none'
                  }`}
                >
                  {msg.message}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Input Field */}
      <form onSubmit={handleSubmit} className="mt-3 pt-3 border-t border-slate-700/60">
        {isChatBlocked || disabled ? (
          <div className="flex items-center justify-center space-x-2 p-2.5 bg-red-500/10 border border-red-500/20 rounded-xl text-red-400 text-xs">
            <Ban className="w-4 h-4" />
            <span>{isChatBlocked ? '방장에 의해 채팅이 금지되었습니다.' : '서버 재연결 후 채팅할 수 있습니다.'}</span>
          </div>
        ) : (
          <div className="flex items-center space-x-2">
            <input
              ref={inputRef}
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder="메시지를 입력하세요..."
              maxLength={1000}
              autoFocus
              className="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-4 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <button
              type="submit"
              disabled={!inputText.trim()}
              className="p-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white rounded-xl shadow transition"
            >
              <Send className="w-4 h-4" />
            </button>
          </div>
        )}
      </form>
    </div>
  );
};
