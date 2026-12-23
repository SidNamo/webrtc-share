import React, { useEffect, useRef, useState } from 'react';
import {
  EyeOff,
  LoaderCircle,
  Monitor,
  MonitorOff,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Tv,
  X,
} from 'lucide-react';
import { Participant } from '../types';
import { ScreenShareNetworkStats, ScreenShareSettings } from '../services/webrtc';

type ResolutionOption = 'original' | '360' | '720' | '1080' | '2160';
type FrameRateOption = 'original' | '15' | '30' | '60' | '120';

const resolutions: Record<ResolutionOption, Pick<ScreenShareSettings, 'width' | 'height'>> = {
  original: { width: null, height: null },
  '360': { width: 640, height: 360 },
  '720': { width: 1280, height: 720 },
  '1080': { width: 1920, height: 1080 },
  '2160': { width: 3840, height: 2160 },
};

function getMaximumTrackFrameRate(track?: MediaStreamTrack): number | undefined {
  if (!track || typeof track.getCapabilities !== 'function') return undefined;
  try {
    const maximum = track.getCapabilities().frameRate?.max;
    return typeof maximum === 'number' && Number.isFinite(maximum) ? maximum : undefined;
  } catch {
    return undefined;
  }
}

interface Props {
  participants: Participant[];
  myParticipantId: string;
  selectedSharerId: string | null;
  localScreenStream: MediaStream | null;
  remoteScreenStream: MediaStream | null;
  screenBlockedByHost: boolean;
  onSelectSharer: (participantId: string | null) => void;
  onStartScreenShare: (settings: ScreenShareSettings) => void;
  onUpdateScreenShare: (settings: ScreenShareSettings) => void;
  onChangeScreenSource: (settings: ScreenShareSettings) => void;
  onStopScreenShare: () => void;
  startDisabled: boolean;
  isStarting: boolean;
  networkStats: ScreenShareNetworkStats | null;
}

export const ScreenShareArea: React.FC<Props> = ({
  participants,
  myParticipantId,
  selectedSharerId,
  localScreenStream,
  remoteScreenStream,
  screenBlockedByHost,
  onSelectSharer,
  onStartScreenShare,
  onUpdateScreenShare,
  onChangeScreenSource,
  onStopScreenShare,
  startDisabled,
  isStarting,
  networkStats,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const settingsButtonRef = useRef<HTMLButtonElement>(null);
  const settingsPanelRef = useRef<HTMLDivElement>(null);
  const [playbackBlocked, setPlaybackBlocked] = useState(false);
  const [resolution, setResolution] = useState<ResolutionOption>('original');
  const [frameRate, setFrameRate] = useState<FrameRateOption>('original');
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  const activeSharers = participants.filter(
    (participant) =>
      participant.connected &&
      participant.screenSharing &&
      !participant.screenBlockedByHost,
  );
  const selectedSharer = participants.find(
    (participant) => participant.participantId === selectedSharerId,
  );
  const isLocalSelected = selectedSharerId === myParticipantId;
  const activeStream = selectedSharerId
    ? isLocalSelected
      ? localScreenStream
      : remoteScreenStream
    : null;
  const isStreamLive = Boolean(
    activeStream?.getVideoTracks().some((track) => track.readyState === 'live'),
  );
  const isLocalPublishing = Boolean(
    localScreenStream?.getVideoTracks().some((track) => track.readyState === 'live'),
  );
  const selectedShareIsActive = Boolean(
    selectedSharer?.connected &&
    selectedSharer.screenSharing &&
    !selectedSharer.screenBlockedByHost,
  );
  const videoSettings = activeStream?.getVideoTracks()[0]?.getSettings();
  const localMaximumFrameRate = getMaximumTrackFrameRate(
    localScreenStream?.getVideoTracks()[0],
  );
  const actualWidth = videoSettings?.width ?? networkStats?.frameWidth;
  const actualHeight = videoSettings?.height ?? networkStats?.frameHeight;
  const measuredRtpFrameRate = networkStats?.framesPerSecond;
  const actualFrameRate = measuredRtpFrameRate ?? videoSettings?.frameRate;
  const qualityLimitationLabel = {
    bandwidth: '대역폭 제한',
    cpu: '인코더 성능 제한',
    other: '브라우저 처리 제한',
  }[networkStats?.qualityLimitationReason ?? ''];
  const selectedSettings: ScreenShareSettings = {
    ...resolutions[resolution],
    frameRate: frameRate === 'original'
      ? null
      : Number(frameRate) as 15 | 30 | 60 | 120,
  };

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    video.srcObject = isStreamLive ? activeStream : null;
    setPlaybackBlocked(false);
    if (isStreamLive && activeStream) {
      void video.play().catch(() => setPlaybackBlocked(true));
    }
    return () => {
      video.srcObject = null;
    };
  }, [activeStream, isStreamLive]);

  useEffect(() => {
    if (screenBlockedByHost) setIsSettingsOpen(false);
  }, [screenBlockedByHost]);

  useEffect(() => {
    if (!isSettingsOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (
        settingsButtonRef.current?.contains(target) ||
        settingsPanelRef.current?.contains(target)
      ) {
        return;
      }
      setIsSettingsOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsSettingsOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isSettingsOpen]);

  return (
    <section className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-950 shadow-2xl">
      <div className="flex shrink-0 items-center gap-2 border-b border-slate-800 bg-slate-900/95 px-2.5 py-2">
        <div className="flex shrink-0 items-center gap-1.5 px-1 text-[11px] font-bold text-slate-300">
          <Monitor className="h-3.5 w-3.5 text-indigo-400" />
          <span>공유 화면</span>
          <span className="rounded-full bg-indigo-500/15 px-1.5 py-0.5 text-indigo-300">
            {activeSharers.length}
          </span>
        </div>
        <div className="min-w-0 flex-1 overflow-x-auto overscroll-x-contain">
          <div className="flex w-max min-w-full items-center gap-1.5">
            {activeSharers.length === 0 ? (
              <span className="px-1 text-[11px] text-slate-500">현재 공유 중인 참가자가 없습니다.</span>
            ) : (
              activeSharers.map((participant) => {
                const selected = participant.participantId === selectedSharerId;
                const isMe = participant.participantId === myParticipantId;
                return (
                  <button
                    key={participant.participantId}
                    type="button"
                    onClick={() => onSelectSharer(participant.participantId)}
                    aria-pressed={selected}
                    className={`flex max-w-44 shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                      selected
                        ? 'border-indigo-400/70 bg-indigo-500/25 text-white shadow-sm shadow-indigo-950'
                        : 'border-slate-700 bg-slate-800 text-slate-300 hover:border-indigo-500/50 hover:text-white'
                    }`}
                    title={`${participant.nickname} 화면 보기`}
                  >
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      selected ? 'bg-indigo-300' : 'bg-emerald-400'
                    }`} />
                    <span className="truncate">{participant.nickname}{isMe ? ' (나)' : ''}</span>
                    <span className={selected ? 'text-indigo-200' : 'text-slate-500'}>
                      {selected ? '보는 중' : '보기'}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
        {selectedSharerId && (
          <button
            type="button"
            onClick={() => onSelectSharer(null)}
            className="flex shrink-0 items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-[11px] font-semibold text-slate-300 transition hover:border-slate-600 hover:text-white"
            title="선택 해제"
          >
            <X className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">선택 해제</span>
          </button>
        )}
      </div>

      <div className="group relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[radial-gradient(circle_at_center,_rgb(30_41_59_/_0.42),_transparent_65%)]">
        {isStreamLive ? (
          <>
            <video
              ref={videoRef}
              autoPlay
              playsInline
              controls
              muted={isLocalSelected}
              className="peer/video h-full min-h-0 w-full object-contain"
            />
            {(actualWidth || actualHeight || actualFrameRate) && (
              <div className="pointer-events-none absolute left-3 top-3 z-10 flex items-center gap-2 rounded-lg border border-slate-700/70 bg-slate-950/85 px-3 py-1.5 text-[11px] font-semibold text-slate-200 opacity-0 shadow-lg backdrop-blur transition-opacity duration-150 peer-hover/video:opacity-100">
                {actualWidth && actualHeight && (
                  <span>해상도 {actualWidth}×{actualHeight}</span>
                )}
                {actualFrameRate !== undefined && (
                  <span className="text-slate-400">
                    {measuredRtpFrameRate !== undefined
                      ? `${isLocalSelected ? '최저 송신' : '수신'} ${Math.round(actualFrameRate)} fps`
                      : `캡처 설정 ${Math.round(actualFrameRate)} fps`}
                  </span>
                )}
                {measuredRtpFrameRate !== undefined && videoSettings?.frameRate !== undefined && (
                  <span className="text-slate-500">
                    캡처 설정 {Math.round(videoSettings.frameRate)} fps
                  </span>
                )}
                {isLocalSelected && localMaximumFrameRate !== undefined && (
                  <span className="text-slate-500">
                    브라우저 상한 {Math.round(localMaximumFrameRate)} fps
                  </span>
                )}
                {qualityLimitationLabel && (
                  <span className="text-amber-300">{qualityLimitationLabel}</span>
                )}
              </div>
            )}
            <div className="pointer-events-none absolute right-3 top-3 max-w-[60%] truncate rounded-lg border border-slate-700/70 bg-slate-950/80 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 backdrop-blur">
              {selectedSharer?.nickname ?? '공유 화면'}{isLocalSelected ? ' (내 미리보기)' : ''}
            </div>
            {playbackBlocked && !isLocalSelected && (
              <button
                type="button"
                onClick={() => {
                  const video = videoRef.current;
                  if (!video) return;
                  void video.play()
                    .then(() => setPlaybackBlocked(false))
                    .catch(() => setPlaybackBlocked(true));
                }}
                className="absolute inset-0 m-auto flex h-fit w-fit items-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-bold text-white shadow-xl transition hover:bg-indigo-500"
              >
                <Play className="h-5 w-5" />
                화면과 소리 재생
              </button>
            )}
          </>
        ) : (
          <div className="max-h-full w-full max-w-lg overflow-y-auto overscroll-contain px-5 py-6 text-center">
            {isStarting && !isLocalPublishing ? (
              <>
                <LoaderCircle className="mx-auto h-10 w-10 animate-spin text-indigo-400" />
                <h3 className="mt-4 text-base font-bold text-white">공유할 화면을 선택하는 중</h3>
                <p className="mt-1 text-xs text-slate-400">브라우저의 화면 선택 창에서 공유 소스를 선택해 주세요.</p>
              </>
            ) : selectedSharerId && selectedShareIsActive ? (
              <>
                <LoaderCircle className="mx-auto h-10 w-10 animate-spin text-indigo-400" />
                <h3 className="mt-4 text-base font-bold text-white">화면 스트림을 연결하는 중</h3>
                <p className="mt-1 text-xs text-slate-400">
                  {selectedSharer?.nickname ?? '선택한 참가자'}의 공유 응답을 기다리고 있습니다.
                </p>
              </>
            ) : selectedSharerId ? (
              <>
                <MonitorOff className="mx-auto h-10 w-10 text-amber-400" />
                <h3 className="mt-4 text-base font-bold text-white">선택한 화면을 기다리는 중</h3>
                <p className="mt-1 text-xs text-slate-400">공유가 종료되었거나 참가자가 다시 연결 중입니다.</p>
              </>
            ) : activeSharers.length > 0 ? (
              <>
                <EyeOff className="mx-auto h-10 w-10 text-indigo-400" />
                <h3 className="mt-4 text-base font-bold text-white">볼 화면을 선택해 주세요</h3>
                <p className="mt-1 text-xs text-slate-400">위 목록에서 공유자를 선택해야 화면 연결을 시작합니다.</p>
              </>
            ) : screenBlockedByHost ? (
              <>
                <MonitorOff className="mx-auto h-10 w-10 text-red-400" />
                <h3 className="mt-4 text-base font-bold text-white">화면 공유가 차단되었습니다</h3>
                <p className="mt-1 text-xs text-slate-400">다른 참가자가 공유를 시작하면 화면을 선택해 볼 수 있습니다.</p>
              </>
            ) : (
              <>
                <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl border border-slate-800 bg-slate-900 text-indigo-400 shadow-inner">
                  <Tv className="h-8 w-8 stroke-[1.5]" />
                </div>
                <h3 className="mt-4 text-base font-bold text-white">아직 공유 중인 화면이 없습니다</h3>
                <p className="mt-1 text-xs text-slate-400">내 화면을 공유하거나 다른 참가자의 공유를 기다려 주세요.</p>
              </>
            )}
          </div>
        )}
      </div>

      <div className="relative shrink-0 border-t border-slate-800 bg-slate-900/95 px-2.5 py-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2 px-1">
            <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
              screenBlockedByHost
                ? 'bg-red-500/15 text-red-400'
                : isLocalPublishing
                  ? 'bg-emerald-500/15 text-emerald-400'
                  : 'bg-slate-800 text-slate-400'
            }`}>
              {screenBlockedByHost
                ? <MonitorOff className="h-4 w-4" />
                : <Monitor className="h-4 w-4" />}
            </span>
            <div className="min-w-0">
              <p className="truncate text-[11px] font-bold text-slate-200">
                {screenBlockedByHost
                  ? '내 화면 공유 차단됨'
                  : isLocalPublishing
                    ? '내 화면을 공유 중입니다'
                    : '내 화면 공유'}
              </p>
              <p className="truncate text-[10px] text-slate-500">
                {screenBlockedByHost
                  ? '방장이 차단을 해제하면 다시 공유할 수 있습니다.'
                  : isLocalPublishing && !isLocalSelected
                    ? '다른 화면을 보는 동안에도 내 공유는 계속됩니다.'
                    : '전체 화면, 창 또는 브라우저 탭을 공유할 수 있습니다.'}
              </p>
            </div>
          </div>

          {!screenBlockedByHost && (
            <div className="flex items-center gap-1.5">
              <button
                ref={settingsButtonRef}
                type="button"
                onClick={() => setIsSettingsOpen((open) => !open)}
                disabled={isStarting || startDisabled}
                aria-label="화질 설정"
                title="화질 설정"
                className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 transition hover:bg-slate-700 disabled:opacity-50"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">화질</span>
              </button>
              {isLocalPublishing ? (
                <>
                  <button
                    type="button"
                    onClick={() => onChangeScreenSource(selectedSettings)}
                    disabled={isStarting || startDisabled}
                    className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-50"
                    title="공유 화면 변경"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isStarting ? 'animate-spin' : ''}`} />
                    <span className="hidden sm:inline">화면 변경</span>
                  </button>
                  <button
                    type="button"
                    onClick={onStopScreenShare}
                    disabled={isStarting}
                    className="flex items-center gap-1.5 rounded-lg bg-red-600/90 px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-red-500 disabled:opacity-50"
                    title="공유 중단"
                  >
                    <MonitorOff className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">공유 중단</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => onStartScreenShare(selectedSettings)}
                  disabled={startDisabled || isStarting}
                  className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[11px] font-bold text-white shadow shadow-indigo-950 transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isStarting
                    ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                    : <Monitor className="h-3.5 w-3.5" />}
                  <span>{isStarting ? '선택 중...' : '공유 시작'}</span>
                </button>
              )}
            </div>
          )}
        </div>

        {!screenBlockedByHost && isSettingsOpen && (
          <div
            ref={settingsPanelRef}
            className="absolute bottom-full right-2 z-20 mb-2 w-64 max-w-[calc(100%-1rem)] space-y-3 rounded-xl border border-slate-700 bg-slate-900/95 p-3 text-left shadow-2xl backdrop-blur"
          >
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1 text-[11px] text-slate-400">
                <span>화질</span>
                <select
                  value={resolution}
                  onChange={(event) => setResolution(event.target.value as ResolutionOption)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-2 text-xs text-white outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="original">원본 해상도</option>
                  <option value="360">360p</option>
                  <option value="720">720p</option>
                  <option value="1080">1080p</option>
                  <option value="2160">4K</option>
                </select>
              </label>
              <label className="space-y-1 text-[11px] text-slate-400">
                <span>최대 프레임</span>
                <select
                  value={frameRate}
                  onChange={(event) => setFrameRate(event.target.value as FrameRateOption)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-2 text-xs text-white outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="original">브라우저 최대</option>
                  <option value="15">최대 15 fps</option>
                  <option value="30">최대 30 fps</option>
                  <option value="60">최대 60 fps</option>
                  <option value="120">최대 120 fps</option>
                </select>
              </label>
            </div>
            {isLocalPublishing && (
              <button
                type="button"
                onClick={() => onUpdateScreenShare(selectedSettings)}
                disabled={isStarting || startDisabled}
                className="w-full rounded-lg bg-indigo-600 px-3 py-2 text-xs font-bold text-white transition hover:bg-indigo-500 disabled:opacity-50"
              >
                {isStarting ? '변경 중...' : '현재 공유에 적용'}
              </button>
            )}
            <p className="text-[10px] leading-relaxed text-slate-500">
              FPS는 브라우저에 요청하는 최대값입니다. 공유 소스와 모니터 주사율이 지원해야 하며,
              애니메이션 탭을 숨기거나 창을 최소화하면 원본 페이지의 FPS가 낮아질 수 있습니다.
              {isLocalPublishing && localMaximumFrameRate !== undefined && (
                <> 현재 소스가 보고한 상한은 {Math.round(localMaximumFrameRate)} fps입니다.</>
              )}
            </p>
          </div>
        )}
      </div>
    </section>
  );
};
