import React, { useEffect, useRef } from 'react';
import { Mic, MicOff, ShieldAlert } from 'lucide-react';
import { Participant } from '../types';

interface Props {
  micEnabled: boolean;
  micBlockedByHost: boolean;
  onToggleMic: () => void;
  disabled: boolean;
  remoteAudioStreams: Map<string, MediaStream>; // participantId -> MediaStream
  participants: Participant[];
  localVolumes: Record<string, number>;        // participantId -> volume (0-100)
  localMutes: Record<string, boolean>;         // participantId -> boolean
}

export const VoiceControls: React.FC<Props> = ({
  micEnabled,
  micBlockedByHost,
  onToggleMic,
  disabled,
  remoteAudioStreams,
  participants,
  localVolumes,
  localMutes,
}) => {
  const audioElementsRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const audioContainerRef = useRef<HTMLDivElement>(null);

  // Keep HTMLAudioElements in sync with remote audio streams
  useEffect(() => {
    const playbackAttempts: Promise<void>[] = [];
    // Attach stream and update volume for each participant stream
    for (const [pid, stream] of remoteAudioStreams.entries()) {
      let audio = audioElementsRef.current.get(pid);
      if (!audio) {
        audio = document.createElement('audio');
        audio.autoplay = true;
        audio.setAttribute('playsinline', '');
        audioContainerRef.current?.append(audio);
        audioElementsRef.current.set(pid, audio);
      }

      if (audio.srcObject !== stream) {
        audio.srcObject = stream;
      }

      const participant = participants.find((item) => item.participantId === pid);
      const isMuted =
        !!localMutes[pid] ||
        !!participant?.micBlockedByHost;
      const volumeLevel = (localVolumes[pid] ?? 100) / 100;
      audio.volume = isMuted ? 0 : volumeLevel;
      audio.muted = isMuted;
      if (!isMuted && audio.paused) {
        playbackAttempts.push(audio.play());
      }
    }

    // Clean up audio elements for disconnected participants
    for (const pid of audioElementsRef.current.keys()) {
      if (!remoteAudioStreams.has(pid)) {
        const audio = audioElementsRef.current.get(pid);
        if (audio) {
          audio.srcObject = null;
          audio.pause();
          audio.remove();
        }
        audioElementsRef.current.delete(pid);
      }
    }
    if (playbackAttempts.length > 0) {
      void Promise.all(playbackAttempts).catch(() => undefined);
    }
  }, [remoteAudioStreams, localVolumes, localMutes, participants]);

  useEffect(() => {
    return () => {
      for (const audio of audioElementsRef.current.values()) {
        audio.pause();
        audio.srcObject = null;
        audio.remove();
      }
      audioElementsRef.current.clear();
    };
  }, []);

  return (
    <div className="flex items-center space-x-3">
      <div ref={audioContainerRef} className="hidden" aria-hidden="true" />
      <button
        onClick={onToggleMic}
        disabled={micBlockedByHost || disabled}
        className={`flex items-center space-x-2 px-4 py-2 rounded-xl font-semibold text-xs transition shadow-lg ${
          micBlockedByHost
            ? 'bg-slate-800 text-slate-500 border border-slate-700 cursor-not-allowed'
            : micEnabled
            ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-600/20'
            : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700'
        }`}
        title={
          micBlockedByHost
            ? '방장에 의해 마이크가 차단되었습니다.'
            : micEnabled
            ? '마이크 끄기'
            : '마이크 켜기'
        }
      >
        {micBlockedByHost ? (
          <>
            <ShieldAlert className="w-4 h-4 text-red-400" />
            <span>마이크 차단됨</span>
          </>
        ) : micEnabled ? (
          <>
            <Mic className="w-4 h-4" />
            <span>마이크 켜짐</span>
          </>
        ) : (
          <>
            <MicOff className="w-4 h-4" />
            <span>마이크 켜기</span>
          </>
        )}
      </button>
    </div>
  );
};
