import React, { useEffect, useRef, useState } from 'react';
import { BellRing, Volume2, VolumeX } from 'lucide-react';
import { unlockNotificationAudio } from '../services/notifications';

interface Props {
  volume: number;
  onChange: (volume: number) => void;
}

export const NotificationVolumeControl: React.FC<Props> = ({ volume, onChange }) => {
  const [isOpen, setIsOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (buttonRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setIsOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  return (
    <div className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => {
          void unlockNotificationAudio();
          setIsOpen((open) => !open);
        }}
        className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-300 transition hover:bg-slate-700 hover:text-white"
        title={`알림 음량 ${volume}%`}
        aria-expanded={isOpen}
      >
        {volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
        <span className="hidden sm:inline">알림 {volume}%</span>
      </button>

      {isOpen && (
        <div
          ref={panelRef}
          className="absolute right-0 top-full z-50 mt-2 w-64 rounded-xl border border-slate-700 bg-slate-900 p-4 shadow-2xl"
        >
          <div className="mb-3 flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 font-semibold text-slate-200">
              <BellRing className="h-4 w-4 text-indigo-400" />
              알림 음량
            </span>
            <span className="font-mono text-indigo-300">{volume}%</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onChange(volume === 0 ? 50 : 0)}
              className="rounded-lg bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700"
              title={volume === 0 ? '알림 켜기' : '알림 끄기'}
            >
              {volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
            <input
              type="range"
              min={0}
              max={100}
              value={volume}
              onChange={(event) => onChange(Number(event.target.value))}
              onPointerDown={() => void unlockNotificationAudio()}
              className="h-2 flex-1 cursor-pointer appearance-none rounded-lg bg-slate-700 accent-indigo-500"
              aria-label="알림 음량"
            />
          </div>
        </div>
      )}
    </div>
  );
};
