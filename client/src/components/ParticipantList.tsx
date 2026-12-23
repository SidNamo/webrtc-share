import React from 'react';
import {
  Crown,
  Eye,
  EyeOff,
  MessageSquareOff,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  ShieldAlert,
  UserX,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { Participant } from '../types';

interface Props {
  participants: Participant[];
  myParticipantId: string;
  isHost: boolean;
  localVolumes: Record<string, number>;
  localMutes: Record<string, boolean>;
  localChatHidden: Record<string, boolean>;
  selectedScreenSharerId: string | null;
  controlsDisabled: boolean;
  onVolumeChange: (participantId: string, volume: number) => void;
  onToggleLocalMute: (participantId: string) => void;
  onToggleLocalChatHide: (participantId: string) => void;
  onSelectScreenSharer: (participantId: string) => void;
  onHostBlockMic: (targetParticipantId: string, block: boolean) => void;
  onHostBlockScreen: (targetParticipantId: string, block: boolean) => void;
  onHostBlockChat: (targetParticipantId: string, block: boolean) => void;
  onHostKickParticipant: (targetParticipantId: string) => void;
}

export const ParticipantList: React.FC<Props> = ({
  participants,
  myParticipantId,
  isHost,
  localVolumes,
  localMutes,
  localChatHidden,
  selectedScreenSharerId,
  controlsDisabled,
  onVolumeChange,
  onToggleLocalMute,
  onToggleLocalChatHide,
  onSelectScreenSharer,
  onHostBlockMic,
  onHostBlockScreen,
  onHostBlockChat,
  onHostKickParticipant,
}) => {
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-800/90 p-4 shadow-lg">
      <div className="mb-3 flex items-center justify-between border-b border-slate-700/60 pb-3">
        <h3 className="flex items-center gap-2 text-sm font-bold text-white">
          <span>참가자 목록</span>
          <span className="rounded-full border border-indigo-500/30 bg-indigo-500/20 px-2 py-0.5 text-xs text-indigo-300">
            {participants.length}
          </span>
        </h3>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto pr-1">
        {participants.map((participant) => {
          const isMe = participant.participantId === myParticipantId;
          const volume = localVolumes[participant.participantId] ?? 100;
          const isMutedLocally = Boolean(localMutes[participant.participantId]);
          const isChatHiddenLocally = Boolean(localChatHidden[participant.participantId]);
          const canViewScreen = Boolean(
            participant.connected &&
            participant.screenSharing &&
            !participant.screenBlockedByHost,
          );
          const isViewingScreen = participant.participantId === selectedScreenSharerId;

          return (
            <div
              key={participant.participantId}
              className={`rounded-xl border p-3 transition ${!participant.connected ? 'opacity-60 ' : ''}${
                isMe
                  ? 'border-indigo-500/40 bg-indigo-950/40'
                  : 'border-slate-700/50 bg-slate-900/60 hover:border-slate-600'
              }`}
            >
              <div className="mb-2 flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  {participant.isHost && (
                    <span className="rounded-md bg-amber-500/20 p-1 text-amber-400" title="방장">
                      <Crown className="h-3.5 w-3.5" />
                    </span>
                  )}
                  <span className="truncate text-sm font-semibold text-white">
                    {participant.nickname}{' '}
                    {isMe && <span className="text-xs font-normal text-indigo-400">(나)</span>}
                  </span>
                  {!participant.connected && (
                    <span className="whitespace-nowrap text-[10px] text-amber-400">재연결 중</span>
                  )}
                </div>

                <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                  {participant.screenSharing && (
                    <span className="rounded-md bg-indigo-500/20 p-1 text-indigo-300" title="화면 공유 중">
                      <Monitor className="h-3.5 w-3.5" />
                    </span>
                  )}
                  {participant.screenBlockedByHost && (
                    <span className="rounded-md bg-red-500/20 p-1 text-red-400" title="방장에 의해 화면 공유 차단됨">
                      <MonitorOff className="h-3.5 w-3.5" />
                    </span>
                  )}
                  {participant.chatBlockedByHost && (
                    <span className="rounded-md bg-red-500/20 p-1 text-red-400" title="방장에 의해 채팅 차단됨">
                      <MessageSquareOff className="h-3.5 w-3.5" />
                    </span>
                  )}
                  {participant.micBlockedByHost ? (
                    <span className="rounded-md bg-red-500/20 p-1 text-red-400" title="방장에 의해 마이크 차단됨">
                      <ShieldAlert className="h-3.5 w-3.5" />
                    </span>
                  ) : participant.micEnabled ? (
                    <span className="rounded-md bg-emerald-500/20 p-1 text-emerald-400" title="마이크 켜짐">
                      <Mic className="h-3.5 w-3.5" />
                    </span>
                  ) : (
                    <span className="rounded-md bg-slate-700 p-1 text-slate-400" title="마이크 꺼짐">
                      <MicOff className="h-3.5 w-3.5" />
                    </span>
                  )}
                </div>
              </div>

              {canViewScreen && (
                <button
                  type="button"
                  onClick={() => onSelectScreenSharer(participant.participantId)}
                  className={`mb-2 flex w-full items-center justify-center gap-1.5 rounded-lg border px-2 py-1.5 text-[11px] font-semibold transition ${
                    isViewingScreen
                      ? 'border-indigo-400/50 bg-indigo-500/20 text-indigo-200'
                      : 'border-slate-700 bg-slate-800 text-slate-300 hover:border-indigo-500/40 hover:text-white'
                  }`}
                >
                  <Monitor className="h-3.5 w-3.5" />
                  <span>{isViewingScreen ? '화면 보는 중' : '화면 보기'}</span>
                </button>
              )}

              {!isMe && (
                <div className="space-y-2 border-t border-slate-800/80 pt-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onToggleLocalMute(participant.participantId)}
                      className={`rounded p-1 transition ${
                        isMutedLocally
                          ? 'bg-red-500/20 text-red-400 hover:bg-red-500/30'
                          : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                      }`}
                      title={isMutedLocally ? '음소거 해제 (로컬)' : '음소거 (로컬)'}
                    >
                      {isMutedLocally
                        ? <VolumeX className="h-3.5 w-3.5" />
                        : <Volume2 className="h-3.5 w-3.5" />}
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={isMutedLocally ? 0 : volume}
                      onChange={(event) => onVolumeChange(
                        participant.participantId,
                        Number.parseInt(event.target.value, 10),
                      )}
                      className="h-1.5 min-w-0 flex-1 cursor-pointer appearance-none rounded-lg bg-slate-700 accent-indigo-500"
                    />
                    <span className="w-7 text-right font-mono text-[10px] text-slate-400">
                      {isMutedLocally ? '0%' : `${volume}%`}
                    </span>
                    <button
                      type="button"
                      onClick={() => onToggleLocalChatHide(participant.participantId)}
                      className={`rounded p-1 transition ${
                        isChatHiddenLocally
                          ? 'bg-amber-500/20 text-amber-400 hover:bg-amber-500/30'
                          : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                      }`}
                      title={isChatHiddenLocally ? '채팅 표시 (로컬)' : '채팅 숨기기 (로컬)'}
                    >
                      {isChatHiddenLocally
                        ? <EyeOff className="h-3.5 w-3.5" />
                        : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>

                  {isHost && !participant.isHost && (
                    <div className="grid grid-cols-2 gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => onHostBlockMic(
                          participant.participantId,
                          !participant.micBlockedByHost,
                        )}
                        disabled={controlsDisabled || !participant.connected}
                        className={`flex min-w-0 items-center justify-center gap-1 rounded px-1.5 py-1.5 text-[10px] font-semibold transition disabled:opacity-50 ${
                          participant.micBlockedByHost
                            ? 'bg-slate-700 text-emerald-300 hover:bg-slate-600'
                            : 'border border-amber-500/30 bg-amber-600/20 text-amber-300 hover:bg-amber-600/30'
                        }`}
                      >
                        <ShieldAlert className="h-3 w-3 shrink-0" />
                        <span className="truncate">{participant.micBlockedByHost ? '마이크 해제' : '마이크 차단'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onHostBlockScreen(
                          participant.participantId,
                          !participant.screenBlockedByHost,
                        )}
                        disabled={controlsDisabled || !participant.connected}
                        className={`flex min-w-0 items-center justify-center gap-1 rounded px-1.5 py-1.5 text-[10px] font-semibold transition disabled:opacity-50 ${
                          participant.screenBlockedByHost
                            ? 'bg-slate-700 text-emerald-300 hover:bg-slate-600'
                            : 'border border-amber-500/30 bg-amber-600/20 text-amber-300 hover:bg-amber-600/30'
                        }`}
                      >
                        <MonitorOff className="h-3 w-3 shrink-0" />
                        <span className="truncate">{participant.screenBlockedByHost ? '화면 해제' : '화면 차단'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onHostBlockChat(
                          participant.participantId,
                          !participant.chatBlockedByHost,
                        )}
                        disabled={controlsDisabled || !participant.connected}
                        className={`flex min-w-0 items-center justify-center gap-1 rounded px-1.5 py-1.5 text-[10px] font-semibold transition disabled:opacity-50 ${
                          participant.chatBlockedByHost
                            ? 'bg-slate-700 text-emerald-300 hover:bg-slate-600'
                            : 'border border-amber-500/30 bg-amber-600/20 text-amber-300 hover:bg-amber-600/30'
                        }`}
                      >
                        <MessageSquareOff className="h-3 w-3 shrink-0" />
                        <span className="truncate">{participant.chatBlockedByHost ? '채팅 해제' : '채팅 금지'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onHostKickParticipant(participant.participantId)}
                        disabled={controlsDisabled}
                        className="flex min-w-0 items-center justify-center gap-1 rounded border border-red-500/30 bg-red-600/20 px-1.5 py-1.5 text-[10px] font-semibold text-red-300 transition hover:bg-red-600/30 disabled:opacity-50"
                        title="추방하기"
                      >
                        <UserX className="h-3 w-3 shrink-0" />
                        <span>추방</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
