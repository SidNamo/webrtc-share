import { socket } from './socket';
import { isSecureBrowserContext } from './browser';

const turnUrls = (import.meta.env.VITE_TURN_URL ?? '')
  .split(',')
  .map((url: string) => url.trim())
  .filter(Boolean);

const iceServers: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

if (turnUrls.length > 0) {
  iceServers.push({
    urls: turnUrls,
    username: import.meta.env.VITE_TURN_USERNAME || undefined,
    credential: import.meta.env.VITE_TURN_CREDENTIAL || undefined,
  });
}

export const ICE_SERVERS: RTCConfiguration = { iceServers };

export function configureIceServers(servers: RTCIceServer[]): void {
  if (servers.length > 0) ICE_SERVERS.iceServers = servers;
}

export interface DataChannelChatMessage {
  id: string;
  message: string;
  timestamp: number;
}

export interface ScreenShareSettings {
  width: 640 | 1280 | 1920 | 3840 | null;
  height: 360 | 720 | 1080 | 2160 | null;
  frameRate: 15 | 30 | 60 | 120 | null;
}

export interface ScreenShareNetworkStats {
  uploadBitrate: number;
  downloadBitrate: number;
  frameWidth?: number;
  frameHeight?: number;
  framesPerSecond?: number;
  qualityLimitationReason?: string;
}

interface RtpStatsSample {
  bytes: number;
  timestamp: number;
  lastSeenAt: number;
}

type PeerStatsKind = 'screen-send' | 'screen-receive' | 'voice';

interface PeerState {
  pc: RTCPeerConnection;
  pendingCandidates: RTCIceCandidateInit[];
  dataChannel: RTCDataChannel | null;
  screenVideoSender: RTCRtpSender | null;
  screenAudioSender: RTCRtpSender | null;
  meshAudioSender: RTCRtpSender | null;
  remoteAudioStream: MediaStream | null;
}

export interface ChatDeliveryResult {
  deliveredCount: number;
  expectedCount: number;
  complete: boolean;
}

class ScreenShareSelectionCancelledError extends Error {
  public constructor() {
    super('화면 공유 선택이 취소되었습니다.');
    this.name = 'ScreenShareSelectionCancelledError';
  }
}

export function isScreenShareSelectionCancelled(error: unknown): boolean {
  return error instanceof ScreenShareSelectionCancelledError;
}

interface WebRTCCallbacks {
  onRemoteScreenStream: (sharerParticipantId: string, stream: MediaStream | null) => void;
  onRemoteAudioStream: (participantId: string, stream: MediaStream) => void;
  onAudioStreamRemoved: (participantId: string) => void;
  onLocalScreenEnded: () => void;
  onLocalAudioEnded: () => void;
  onChatMessage: (participantId: string, message: DataChannelChatMessage) => void;
}

function getMediaDevices(
  method: 'getUserMedia' | 'getDisplayMedia',
): MediaDevices {
  if (!isSecureBrowserContext()) {
    throw new Error(
      '마이크와 화면 공유는 HTTPS 또는 localhost 접속에서만 사용할 수 있습니다. 현재 주소를 HTTPS로 열어 주세요.',
    );
  }
  const mediaDevices = navigator.mediaDevices;
  if (!mediaDevices || typeof mediaDevices[method] !== 'function') {
    const feature = method === 'getUserMedia' ? '마이크' : '화면 공유';
    throw new Error(
      `현재 브라우저는 ${feature} 기능을 지원하지 않습니다. 최신 Chrome, Edge 또는 Firefox를 사용해 주세요.`,
    );
  }
  return mediaDevices;
}

function normalizeMediaError(error: unknown, feature: string): Error {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
      return new Error(
        `${feature} 권한이 거부되었습니다. 주소창의 사이트 권한에서 허용한 뒤 다시 시도해 주세요.`,
      );
    }
    if (error.name === 'NotFoundError') {
      return new Error(`${feature}에 사용할 장치를 찾을 수 없습니다.`);
    }
    if (error.name === 'NotReadableError') {
      return new Error(`${feature} 장치를 다른 프로그램이 사용 중입니다.`);
    }
  }
  return error instanceof Error
    ? error
    : new Error(`${feature}를 시작할 수 없습니다.`);
}

export class WebRTCManager {
  private readonly outgoingScreenPeers = new Map<string, PeerState>();
  private readonly incomingScreenPeers = new Map<string, PeerState>();
  private readonly meshPeers = new Map<string, PeerState>();
  private readonly orphanOutgoingScreenCandidates = new Map<string, RTCIceCandidateInit[]>();
  private readonly orphanIncomingScreenCandidates = new Map<string, RTCIceCandidateInit[]>();
  private readonly orphanMeshCandidates = new Map<string, RTCIceCandidateInit[]>();
  private localScreenStream: MediaStream | null = null;
  private localScreenSharerId: string | null = null;
  private screenShareSettings: ScreenShareSettings | null = null;
  private readonly screenStatsSamples = new Map<string, RtpStatsSample>();
  private readonly outgoingScreenReconnectTimers = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();
  private readonly meshReconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private screenStatsPollSequence = 0;
  private serverChatUploadedBytes = 0;
  private serverChatDownloadedBytes = 0;
  private localAudioStream: MediaStream | null = null;
  private audioAcquisitionPromise: Promise<MediaStream> | null = null;
  private generation = 0;
  private callbacks: Partial<WebRTCCallbacks> = {};

  public setCallbacks(callbacks: Partial<WebRTCCallbacks>): void {
    this.callbacks = callbacks;
  }

  public hasActiveScreenShare(): boolean {
    return Boolean(
      this.localScreenStream?.getVideoTracks().some((track) => track.readyState === 'live'),
    );
  }

  public hasUsableScreenPeer(viewerParticipantId: string): boolean {
    return this.outgoingScreenPeers.get(viewerParticipantId)?.pc.connectionState === 'connected';
  }

  public hasUsableMeshPeer(participantId: string): boolean {
    const state = this.meshPeers.get(participantId);
    return Boolean(
      state &&
      (state.pc.connectionState === 'connected' || state.dataChannel?.readyState === 'open'),
    );
  }

  public recordServerChatTransfer(
    direction: 'upload' | 'download',
    payload: unknown,
  ): void {
    try {
      const serialized = JSON.stringify(payload);
      if (!serialized) return;
      const bytes = new TextEncoder().encode(serialized).byteLength;
      if (direction === 'upload') this.serverChatUploadedBytes += bytes;
      else this.serverChatDownloadedBytes += bytes;
    } catch {
      // Ignore values that cannot be serialized.
    }
  }

  public async getScreenShareNetworkStats(
    selectedScreenSharerId?: string,
  ): Promise<ScreenShareNetworkStats> {
    const pollSequence = ++this.screenStatsPollSequence;
    const sampledAt = performance.now();
    let uploadBitrate = 0;
    let downloadBitrate = 0;
    let frameWidth: number | undefined;
    let frameHeight: number | undefined;
    let framesPerSecond: number | undefined;
    let qualityLimitationReason: string | undefined;
    let largestVideoPixelCount = 0;
    const measureBitrate = (
      sampleKey: string,
      bytes: number | undefined,
      timestamp: number,
    ): number => {
      if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return 0;
      const previous = this.screenStatsSamples.get(sampleKey);
      const transferredBytes = previous && bytes >= previous.bytes
        ? bytes - previous.bytes
        : 0;
      this.screenStatsSamples.set(sampleKey, { bytes, timestamp, lastSeenAt: sampledAt });
      if (!previous || bytes < previous.bytes || timestamp <= previous.timestamp) return 0;
      return transferredBytes * 8_000 / (timestamp - previous.timestamp);
    };

    const peerReports = await Promise.all(
      [
        ...Array.from(this.outgoingScreenPeers.entries()).map(async ([participantId, state]) => {
          try {
            return {
              participantId,
              kind: 'screen-send' as const,
              reports: await state.pc.getStats(),
            };
          } catch {
            return null;
          }
        }),
        ...Array.from(this.incomingScreenPeers.entries()).map(async ([participantId, state]) => {
          try {
            return {
              participantId,
              kind: 'screen-receive' as const,
              reports: await state.pc.getStats(),
            };
          } catch {
            return null;
          }
        }),
        ...Array.from(this.meshPeers.entries()).map(async ([participantId, state]) => {
          try {
            return { participantId, kind: 'voice' as const, reports: await state.pc.getStats() };
          } catch {
            return null;
          }
        }),
      ],
    );

    if (pollSequence !== this.screenStatsPollSequence) {
      return {
        uploadBitrate: 0,
        downloadBitrate: 0,
      };
    }

    for (const peerReport of peerReports) {
      if (!peerReport) continue;
      peerReport.reports.forEach((rawReport) => {
        const report = rawReport as RTCStats & {
          kind?: string;
          mediaType?: string;
          bytesSent?: number;
          bytesReceived?: number;
          frameWidth?: number;
          frameHeight?: number;
          framesPerSecond?: number;
          qualityLimitationReason?: string;
        };
        const kind = report.kind ?? report.mediaType;
        const timestamp = Number.isFinite(report.timestamp) ? report.timestamp : performance.now();

        if (peerReport.kind === 'voice' && report.type === 'data-channel') {
          uploadBitrate += measureBitrate(
            `voice:chat-upload:${peerReport.participantId}:${report.id}`,
            report.bytesSent,
            timestamp,
          );
          downloadBitrate += measureBitrate(
            `voice:chat-download:${peerReport.participantId}:${report.id}`,
            report.bytesReceived,
            timestamp,
          );
          return;
        }

        if (report.type !== 'outbound-rtp' && report.type !== 'inbound-rtp') return;
        if (
          peerReport.kind !== 'voice' &&
          kind !== 'video' &&
          kind !== 'audio'
        ) return;
        if (peerReport.kind === 'voice' && kind !== 'audio') return;

        const direction = report.type === 'outbound-rtp' ? 'upload' : 'download';
        const bytes = direction === 'upload' ? report.bytesSent : report.bytesReceived;
        const bitrate = measureBitrate(
          `${peerReport.kind}:${direction}:${peerReport.participantId}:${report.id}`,
          bytes,
          timestamp,
        );
        if (direction === 'upload') uploadBitrate += bitrate;
        else downloadBitrate += bitrate;

        if (peerReport.kind !== 'voice' && kind === 'video') {
          const matchesSelectedScreen = selectedScreenSharerId === undefined || (
            peerReport.kind === 'screen-send'
              ? selectedScreenSharerId === this.localScreenSharerId
              : peerReport.kind === 'screen-receive' &&
                peerReport.participantId === selectedScreenSharerId
          );
          if (!matchesSelectedScreen) return;
          const pixelCount =
            typeof report.frameWidth === 'number' && typeof report.frameHeight === 'number'
              ? report.frameWidth * report.frameHeight
              : 0;
          if (pixelCount > largestVideoPixelCount) {
            largestVideoPixelCount = pixelCount;
            frameWidth = report.frameWidth;
            frameHeight = report.frameHeight;
          }
          if (typeof report.framesPerSecond === 'number') {
            framesPerSecond = framesPerSecond === undefined
              ? report.framesPerSecond
              : Math.min(framesPerSecond, report.framesPerSecond);
          }
          if (
            typeof report.qualityLimitationReason === 'string' &&
            (
              qualityLimitationReason === undefined ||
              report.qualityLimitationReason !== 'none'
            )
          ) {
            qualityLimitationReason = report.qualityLimitationReason;
          }
        }
      });
    }

    uploadBitrate += measureBitrate(
      'server-chat:upload',
      this.serverChatUploadedBytes,
      sampledAt,
    );
    downloadBitrate += measureBitrate(
      'server-chat:download',
      this.serverChatDownloadedBytes,
      sampledAt,
    );

    for (const [sampleKey, sample] of this.screenStatsSamples.entries()) {
      if (sampledAt - sample.lastSeenAt > 30_000) {
        this.screenStatsSamples.delete(sampleKey);
      }
    }

    return {
      uploadBitrate,
      downloadBitrate,
      frameWidth,
      frameHeight,
      framesPerSecond,
      qualityLimitationReason,
    };
  }

  public async startScreenShare(
    myParticipantId: string,
    settings: ScreenShareSettings,
  ): Promise<MediaStream> {
    const generation = this.generation;
    const stream = await this.captureScreenStream(settings);
    if (generation !== this.generation) {
      stream.getTracks().forEach((track) => track.stop());
      throw new Error('방 연결이 종료되어 화면 공유가 취소되었습니다.');
    }
    this.stopScreenShare();
    this.localScreenStream = stream;
    this.localScreenSharerId = myParticipantId;
    this.screenShareSettings = settings;
    return stream;
  }

  public async updateScreenShareSettings(
    settings: ScreenShareSettings,
  ): Promise<MediaStream> {
    const stream = this.localScreenStream;
    const videoTrack = stream?.getVideoTracks()[0];
    if (!stream || !videoTrack || videoTrack.readyState !== 'live') {
      throw new Error('변경할 화면 공유가 없습니다.');
    }

    await this.applyScreenTrackSettings(videoTrack, settings);
    this.screenShareSettings = settings;
    await Promise.all(
      Array.from(this.outgoingScreenPeers.values()).map(({ screenVideoSender }) =>
        screenVideoSender
          ? this.applyScreenSenderSettings(screenVideoSender, settings)
          : Promise.resolve(),
      ),
    );
    return stream;
  }

  public async changeScreenShareSource(
    settings: ScreenShareSettings,
  ): Promise<MediaStream> {
    const previousStream = this.localScreenStream;
    if (!previousStream || !this.hasActiveScreenShare()) {
      throw new Error('변경할 화면 공유가 없습니다.');
    }

    const generation = this.generation;
    const nextStream = await this.captureScreenStream(settings);
    const nextVideoTrack = nextStream.getVideoTracks()[0];
    const nextAudioTrack = nextStream.getAudioTracks()[0] ?? null;
    if (
      generation !== this.generation ||
      this.localScreenStream !== previousStream ||
      !nextVideoTrack ||
      nextVideoTrack.readyState !== 'live'
    ) {
      nextStream.getTracks().forEach((track) => track.stop());
      throw new Error('화면 공유 연결이 변경되어 소스 교체가 취소되었습니다.');
    }

    const replacedSenders: Array<{ sender: RTCRtpSender; previousTrack: MediaStreamTrack | null }> = [];
    try {
      for (const state of this.outgoingScreenPeers.values()) {
        if (state.screenVideoSender) {
          replacedSenders.push({
            sender: state.screenVideoSender,
            previousTrack: state.screenVideoSender.track,
          });
          await state.screenVideoSender.replaceTrack(nextVideoTrack);
        }
        if (state.screenAudioSender) {
          replacedSenders.push({
            sender: state.screenAudioSender,
            previousTrack: state.screenAudioSender.track,
          });
          await state.screenAudioSender.replaceTrack(nextAudioTrack);
        }
      }
      await Promise.all(
        Array.from(this.outgoingScreenPeers.values()).map(({ screenVideoSender }) =>
          screenVideoSender
            ? this.applyScreenSenderSettings(screenVideoSender, settings)
            : Promise.resolve(),
        ),
      );
      if (
        generation !== this.generation ||
        this.localScreenStream !== previousStream ||
        nextVideoTrack.readyState !== 'live'
      ) {
        throw new Error('화면 공유 소스가 변경 중에 종료되었습니다.');
      }
    } catch (error) {
      await Promise.allSettled(
        replacedSenders.map(({ sender, previousTrack }) => sender.replaceTrack(previousTrack)),
      );
      nextStream.getTracks().forEach((track) => track.stop());
      throw normalizeMediaError(error, '공유 화면 변경');
    }

    this.localScreenStream = nextStream;
    this.screenShareSettings = settings;
    for (const track of previousStream.getTracks()) {
      track.onended = null;
      track.stop();
    }
    return nextStream;
  }

  public stopScreenShare(): void {
    if (this.localScreenStream) {
      for (const track of this.localScreenStream.getTracks()) {
        track.onended = null;
        track.stop();
      }
      this.localScreenStream = null;
    }
    this.localScreenSharerId = null;
    this.screenShareSettings = null;
    for (const timer of this.outgoingScreenReconnectTimers.values()) clearTimeout(timer);
    this.outgoingScreenReconnectTimers.clear();
    for (const state of this.outgoingScreenPeers.values()) this.closePeerState(state);
    this.outgoingScreenPeers.clear();
    this.orphanOutgoingScreenCandidates.clear();
    this.clearNetworkStatsSamplesForKind('screen-send');
  }

  public async connectScreenToPeer(viewerParticipantId: string): Promise<void> {
    if (
      !this.hasActiveScreenShare() ||
      !this.localScreenStream ||
      !this.localScreenSharerId ||
      viewerParticipantId === this.localScreenSharerId
    ) return;
    const generation = this.generation;
    const stream = this.localScreenStream;
    const screenSharerId = this.localScreenSharerId;
    const videoTrack = stream.getVideoTracks()[0];
    if (!videoTrack) return;
    const state = this.createOutgoingScreenPeer(viewerParticipantId, screenSharerId);
    try {
      state.screenVideoSender = state.pc.addTrack(videoTrack, stream);
      const audioTrack = stream.getAudioTracks()[0];
      const audioTransceiver = audioTrack
        ? state.pc.addTransceiver(audioTrack, { direction: 'sendonly', streams: [stream] })
        : state.pc.addTransceiver('audio', { direction: 'sendonly', streams: [stream] });
      state.screenAudioSender = audioTransceiver.sender;
      if (this.screenShareSettings) {
        await this.applyScreenSenderSettings(
          state.screenVideoSender,
          this.screenShareSettings,
        );
      }
      if (!this.isCurrentOutgoingScreenPeer(viewerParticipantId, screenSharerId, stream, state)) {
        return;
      }
      const description = await state.pc.createOffer();
      if (
        generation !== this.generation ||
        !this.isCurrentOutgoingScreenPeer(viewerParticipantId, screenSharerId, stream, state)
      ) return;
      await state.pc.setLocalDescription(description);
      if (!this.isCurrentOutgoingScreenPeer(viewerParticipantId, screenSharerId, stream, state)) {
        return;
      }
      this.emitSignal('webrtc-offer', {
        targetParticipantId: viewerParticipantId,
        description: state.pc.localDescription,
        mediaType: 'screen',
        screenSharerId,
      });
    } catch (error) {
      if (this.outgoingScreenPeers.get(viewerParticipantId) !== state) return;
      this.removeOutgoingScreenPeer(viewerParticipantId);
      throw error;
    }
  }

  public async handleScreenOffer(
    sharerParticipantId: string,
    description: RTCSessionDescriptionInit,
  ): Promise<void> {
    const state = this.createIncomingScreenPeer(sharerParticipantId);
    try {
      await state.pc.setRemoteDescription(description);
      if (this.incomingScreenPeers.get(sharerParticipantId) !== state) return;
      await this.flushCandidates(state);
      const answer = await state.pc.createAnswer();
      if (this.incomingScreenPeers.get(sharerParticipantId) !== state) return;
      await state.pc.setLocalDescription(answer);
      if (this.incomingScreenPeers.get(sharerParticipantId) !== state) return;
      this.emitSignal('webrtc-answer', {
        targetParticipantId: sharerParticipantId,
        description: state.pc.localDescription,
        mediaType: 'screen',
        screenSharerId: sharerParticipantId,
      });
    } catch (error) {
      if (this.incomingScreenPeers.get(sharerParticipantId) !== state) return;
      this.removeIncomingScreenPeer(sharerParticipantId);
      throw error;
    }
  }

  public async handleScreenAnswer(
    viewerParticipantId: string,
    screenSharerId: string,
    description: RTCSessionDescriptionInit,
  ): Promise<void> {
    if (screenSharerId !== this.localScreenSharerId) return;
    const state = this.outgoingScreenPeers.get(viewerParticipantId);
    if (!state) return;
    await state.pc.setRemoteDescription(description);
    if (this.outgoingScreenPeers.get(viewerParticipantId) !== state) return;
    await this.flushCandidates(state);
    if (state.screenVideoSender && this.screenShareSettings) {
      await this.applyScreenSenderSettings(
        state.screenVideoSender,
        this.screenShareSettings,
      );
    }
  }

  public async handleScreenCandidate(
    senderParticipantId: string,
    screenSharerId: string,
    candidate: RTCIceCandidateInit,
  ): Promise<void> {
    if (screenSharerId === this.localScreenSharerId) {
      await this.addOrQueueCandidate(
        this.outgoingScreenPeers,
        this.orphanOutgoingScreenCandidates,
        senderParticipantId,
        candidate,
      );
      return;
    }
    await this.addOrQueueCandidate(
      this.incomingScreenPeers,
      this.orphanIncomingScreenCandidates,
      screenSharerId,
      candidate,
    );
  }

  public removeOutgoingScreenPeer(viewerParticipantId: string): void {
    this.clearOutgoingScreenReconnectTimer(viewerParticipantId);
    const state = this.outgoingScreenPeers.get(viewerParticipantId);
    if (state) {
      this.outgoingScreenPeers.delete(viewerParticipantId);
      this.closePeerState(state);
      this.clearNetworkStatsSamplesForPeer('screen-send', viewerParticipantId);
    }
    this.orphanOutgoingScreenCandidates.delete(viewerParticipantId);
  }

  public removeIncomingScreenPeer(sharerParticipantId: string): void {
    const state = this.incomingScreenPeers.get(sharerParticipantId);
    if (state) {
      this.incomingScreenPeers.delete(sharerParticipantId);
      this.closePeerState(state);
      this.clearNetworkStatsSamplesForPeer('screen-receive', sharerParticipantId);
    }
    this.orphanIncomingScreenCandidates.delete(sharerParticipantId);
    this.callbacks.onRemoteScreenStream?.(sharerParticipantId, null);
  }

  public resetOutgoingScreenPeers(): void {
    for (const viewerParticipantId of this.outgoingScreenPeers.keys()) {
      this.removeOutgoingScreenPeer(viewerParticipantId);
    }
  }

  public async connectMeshToPeer(targetParticipantId: string): Promise<void> {
    const generation = this.generation;
    const state = await this.createMeshPeer(targetParticipantId, true);
    if (generation !== this.generation) return;
    const offer = await state.pc.createOffer();
    await state.pc.setLocalDescription(offer);
    this.emitSignal('webrtc-offer', {
      targetParticipantId,
      description: state.pc.localDescription,
      mediaType: 'audio',
    });
  }

  public async handleAudioOffer(
    senderParticipantId: string,
    description: RTCSessionDescriptionInit,
  ): Promise<void> {
    const state = await this.createMeshPeer(senderParticipantId, false);
    await state.pc.setRemoteDescription(description);
    this.publishRemoteAudioReceiver(senderParticipantId, state);
    await this.flushCandidates(state);
    const answer = await state.pc.createAnswer();
    await state.pc.setLocalDescription(answer);
    this.emitSignal('webrtc-answer', {
      targetParticipantId: senderParticipantId,
      description: state.pc.localDescription,
      mediaType: 'audio',
    });
  }

  public async handleAudioAnswer(
    senderParticipantId: string,
    description: RTCSessionDescriptionInit,
  ): Promise<void> {
    const state = this.meshPeers.get(senderParticipantId);
    if (!state) return;
    await state.pc.setRemoteDescription(description);
    this.publishRemoteAudioReceiver(senderParticipantId, state);
    await this.flushCandidates(state);
  }

  public async handleAudioCandidate(
    senderParticipantId: string,
    candidate: RTCIceCandidateInit,
  ): Promise<void> {
    await this.addOrQueueCandidate(
      this.meshPeers,
      this.orphanMeshCandidates,
      senderParticipantId,
      candidate,
    );
  }

  public async enableLocalAudio(): Promise<MediaStream> {
    let track = this.localAudioStream?.getAudioTracks()[0];
    if (!track || track.readyState !== 'live') {
      this.localAudioStream?.getTracks().forEach((item) => item.stop());
      this.localAudioStream = null;
      if (!this.audioAcquisitionPromise) {
        const generation = this.generation;
        try {
          this.audioAcquisitionPromise = getMediaDevices('getUserMedia').getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
            video: false,
          }).then((stream) => {
            if (generation !== this.generation) {
              stream.getTracks().forEach((item) => item.stop());
              throw new Error('연결이 변경되어 마이크 요청이 취소되었습니다.');
            }
            this.localAudioStream = stream;
            const acquiredTrack = stream.getAudioTracks()[0];
            if (acquiredTrack) {
              acquiredTrack.onended = () => {
                if (this.localAudioStream?.getAudioTracks().includes(acquiredTrack)) {
                  this.localAudioStream = null;
                  void this.disableLocalAudio();
                  this.callbacks.onLocalAudioEnded?.();
                }
              };
            }
            return stream;
          }).catch((error: unknown) => {
            throw normalizeMediaError(error, '마이크');
          }).finally(() => {
            this.audioAcquisitionPromise = null;
          });
        } catch (error) {
          throw normalizeMediaError(error, '마이크');
        }
      }
      const acquiredStream = await this.audioAcquisitionPromise;
      this.localAudioStream = acquiredStream;
      track = acquiredStream.getAudioTracks()[0];
    }
    if (!track) throw new Error('마이크 오디오 트랙을 가져올 수 없습니다.');
    track.enabled = true;

    await Promise.all(
      Array.from(this.meshPeers.values()).map(async (state) => {
        if (state.meshAudioSender) await state.meshAudioSender.replaceTrack(track);
      }),
    );
    const activeStream = this.localAudioStream;
    if (!activeStream) throw new Error('마이크 스트림을 가져올 수 없습니다.');
    return activeStream;
  }

  public async disableLocalAudio(): Promise<void> {
    this.localAudioStream?.getAudioTracks().forEach((track) => {
      track.enabled = false;
    });
    await Promise.allSettled(
      Array.from(this.meshPeers.values()).map(async (state) => {
        if (state.meshAudioSender) await state.meshAudioSender.replaceTrack(null);
      }),
    );
  }

  public broadcastChat(
    message: DataChannelChatMessage,
    expectedParticipantIds: string[],
    allowPartial = false,
  ): ChatDeliveryResult {
    if (expectedParticipantIds.length === 0) {
      return { deliveredCount: 0, expectedCount: 0, complete: true };
    }
    const channels = expectedParticipantIds
      .map((participantId) => this.meshPeers.get(participantId)?.dataChannel)
      .filter((channel): channel is RTCDataChannel => channel?.readyState === 'open');
    if (!allowPartial && channels.length !== expectedParticipantIds.length) {
      return {
        deliveredCount: 0,
        expectedCount: expectedParticipantIds.length,
        complete: false,
      };
    }

    const payload = JSON.stringify({ type: 'chat', message });
    let deliveredCount = 0;
    try {
      for (const channel of channels) {
        channel.send(payload);
        deliveredCount += 1;
      }
    } catch {
      // Return the partial result so callers do not duplicate already-sent messages.
    }
    return {
      deliveredCount,
      expectedCount: expectedParticipantIds.length,
      complete: deliveredCount === expectedParticipantIds.length,
    };
  }

  public removePeer(participantId: string): void {
    this.removeOutgoingScreenPeer(participantId);
    this.removeIncomingScreenPeer(participantId);
    this.clearMeshReconnectTimer(participantId);
    const meshState = this.meshPeers.get(participantId);
    if (meshState) {
      this.closePeerState(meshState);
      this.meshPeers.delete(participantId);
      this.clearNetworkStatsSamplesForPeer('voice', participantId);
    }
    this.orphanMeshCandidates.delete(participantId);
    this.callbacks.onAudioStreamRemoved?.(participantId);
  }

  public resetConnections(): void {
    this.generation += 1;
    for (const timer of this.outgoingScreenReconnectTimers.values()) clearTimeout(timer);
    this.outgoingScreenReconnectTimers.clear();
    for (const timer of this.meshReconnectTimers.values()) clearTimeout(timer);
    this.meshReconnectTimers.clear();
    for (const state of this.outgoingScreenPeers.values()) this.closePeerState(state);
    for (const [sharerParticipantId, state] of this.incomingScreenPeers.entries()) {
      this.closePeerState(state);
      this.callbacks.onRemoteScreenStream?.(sharerParticipantId, null);
    }
    for (const [participantId, state] of this.meshPeers.entries()) {
      this.closePeerState(state);
      this.callbacks.onAudioStreamRemoved?.(participantId);
    }
    this.outgoingScreenPeers.clear();
    this.incomingScreenPeers.clear();
    this.meshPeers.clear();
    this.orphanOutgoingScreenCandidates.clear();
    this.orphanIncomingScreenCandidates.clear();
    this.orphanMeshCandidates.clear();
    this.resetScreenNetworkStats();
  }

  public cleanup(): void {
    this.resetConnections();
    this.stopScreenShare();
    this.localAudioStream?.getTracks().forEach((track) => track.stop());
    this.localAudioStream = null;
    this.callbacks = {};
  }

  private createOutgoingScreenPeer(
    viewerParticipantId: string,
    screenSharerId: string,
  ): PeerState {
    this.clearOutgoingScreenReconnectTimer(viewerParticipantId);
    const existing = this.outgoingScreenPeers.get(viewerParticipantId);
    if (existing) {
      this.outgoingScreenPeers.delete(viewerParticipantId);
      this.closePeerState(existing);
    }
    this.clearNetworkStatsSamplesForPeer('screen-send', viewerParticipantId);
    const state = this.createPeerState();
    this.outgoingScreenPeers.set(viewerParticipantId, state);
    this.takeOrphanCandidates(
      this.orphanOutgoingScreenCandidates,
      viewerParticipantId,
      state,
    );

    state.pc.onicecandidate = (event) => {
      if (
        !event.candidate ||
        this.outgoingScreenPeers.get(viewerParticipantId) !== state
      ) return;
      this.emitSignal('webrtc-ice-candidate', {
        targetParticipantId: viewerParticipantId,
        candidate: event.candidate.toJSON(),
        mediaType: 'screen',
        screenSharerId,
      });
    };
    state.pc.onconnectionstatechange = () => {
      if (
        state.pc.connectionState !== 'failed' ||
        this.outgoingScreenPeers.get(viewerParticipantId) !== state
      ) {
        return;
      }
      this.outgoingScreenPeers.delete(viewerParticipantId);
      this.closePeerState(state);
      this.clearNetworkStatsSamplesForPeer('screen-send', viewerParticipantId);
      this.orphanOutgoingScreenCandidates.delete(viewerParticipantId);
      if (
        this.hasActiveScreenShare() &&
        this.localScreenSharerId === screenSharerId
      ) {
        const timer = setTimeout(() => {
          this.outgoingScreenReconnectTimers.delete(viewerParticipantId);
          if (
            !socket.connected ||
            !this.hasActiveScreenShare() ||
            this.localScreenSharerId !== screenSharerId ||
            this.outgoingScreenPeers.has(viewerParticipantId)
          ) {
            return;
          }
          void this.connectScreenToPeer(viewerParticipantId).catch((error) => {
            console.warn('화면 공유 연결을 복구하지 못했습니다.', error);
          });
        }, 1500);
        this.outgoingScreenReconnectTimers.set(viewerParticipantId, timer);
      }
    };
    return state;
  }

  private createIncomingScreenPeer(sharerParticipantId: string): PeerState {
    const existing = this.incomingScreenPeers.get(sharerParticipantId);
    if (existing) {
      this.incomingScreenPeers.delete(sharerParticipantId);
      this.closePeerState(existing);
      this.callbacks.onRemoteScreenStream?.(sharerParticipantId, null);
    }
    this.clearNetworkStatsSamplesForPeer('screen-receive', sharerParticipantId);
    const state = this.createPeerState();
    this.incomingScreenPeers.set(sharerParticipantId, state);
    this.takeOrphanCandidates(
      this.orphanIncomingScreenCandidates,
      sharerParticipantId,
      state,
    );

    state.pc.onicecandidate = (event) => {
      if (
        !event.candidate ||
        this.incomingScreenPeers.get(sharerParticipantId) !== state
      ) return;
      this.emitSignal('webrtc-ice-candidate', {
        targetParticipantId: sharerParticipantId,
        candidate: event.candidate.toJSON(),
        mediaType: 'screen',
        screenSharerId: sharerParticipantId,
      });
    };
    state.pc.ontrack = (event) => {
      if (this.incomingScreenPeers.get(sharerParticipantId) !== state) return;
      const stream = event.streams[0] ?? new MediaStream([event.track]);
      this.callbacks.onRemoteScreenStream?.(sharerParticipantId, stream);
      if (event.track.kind === 'video') {
        event.track.onended = () => {
          if (this.incomingScreenPeers.get(sharerParticipantId) === state) {
            this.callbacks.onRemoteScreenStream?.(sharerParticipantId, null);
          }
        };
      }
    };
    state.pc.onconnectionstatechange = () => {
      if (
        state.pc.connectionState !== 'failed' ||
        this.incomingScreenPeers.get(sharerParticipantId) !== state
      ) {
        return;
      }
      this.incomingScreenPeers.delete(sharerParticipantId);
      this.closePeerState(state);
      this.clearNetworkStatsSamplesForPeer('screen-receive', sharerParticipantId);
      this.orphanIncomingScreenCandidates.delete(sharerParticipantId);
      this.callbacks.onRemoteScreenStream?.(sharerParticipantId, null);
    };
    return state;
  }

  private async createMeshPeer(
    participantId: string,
    isInitiator: boolean,
  ): Promise<PeerState> {
    this.clearMeshReconnectTimer(participantId);
    const existing = this.meshPeers.get(participantId);
    if (existing) this.closePeerState(existing);
    const state = this.createPeerState();
    this.meshPeers.set(participantId, state);
    this.takeOrphanCandidates(this.orphanMeshCandidates, participantId, state);

    state.pc.onicecandidate = (event) => {
      if (!event.candidate) return;
      this.emitSignal('webrtc-ice-candidate', {
        targetParticipantId: participantId,
        candidate: event.candidate.toJSON(),
        mediaType: 'audio',
      });
    };
    state.pc.ontrack = (event) => {
      if (event.track.kind !== 'audio') return;
      this.publishRemoteAudioTrack(participantId, state, event.track, event.streams[0]);
    };
    state.pc.onconnectionstatechange = () => {
      if (
        state.pc.connectionState !== 'failed' ||
        this.meshPeers.get(participantId) !== state
      ) {
        return;
      }
      this.callbacks.onAudioStreamRemoved?.(participantId);
      if (!isInitiator || !socket.connected) return;

      this.closePeerState(state);
      this.meshPeers.delete(participantId);
      const timer = setTimeout(() => {
        this.meshReconnectTimers.delete(participantId);
        if (!socket.connected || this.meshPeers.has(participantId)) return;
        void this.connectMeshToPeer(participantId).catch((error) => {
          console.warn('음성 연결을 복구하지 못했습니다.', error);
        });
      }, 1500);
      this.meshReconnectTimers.set(participantId, timer);
    };

    const audioTransceiver = state.pc.addTransceiver('audio', {
      direction: 'sendrecv',
    });
    state.meshAudioSender = audioTransceiver.sender;
    const localTrack = this.localAudioStream?.getAudioTracks()[0];
    if (localTrack?.enabled) await state.meshAudioSender.replaceTrack(localTrack);

    if (isInitiator) {
      this.attachDataChannel(
        participantId,
        state,
        state.pc.createDataChannel('webshare-chat', { ordered: true }),
      );
    } else {
      state.pc.ondatachannel = (event) => {
        this.attachDataChannel(participantId, state, event.channel);
      };
    }
    return state;
  }

  private attachDataChannel(
    participantId: string,
    state: PeerState,
    channel: RTCDataChannel,
  ): void {
    state.dataChannel?.close();
    state.dataChannel = channel;
    channel.onmessage = (event) => {
      if (typeof event.data !== 'string' || event.data.length > 5000) return;
      try {
        const data = JSON.parse(event.data) as {
          type?: unknown;
          message?: Partial<DataChannelChatMessage>;
        };
        const message = data.message;
        if (
          data.type !== 'chat' ||
          typeof message?.id !== 'string' ||
          message.id.length > 64 ||
          typeof message.message !== 'string' ||
          message.message.length < 1 ||
          message.message.length > 1000 ||
          typeof message.timestamp !== 'number' ||
          !Number.isFinite(message.timestamp) ||
          message.timestamp < 0 ||
          message.timestamp > 8_640_000_000_000_000
        ) {
          return;
        }
        this.callbacks.onChatMessage?.(participantId, {
          id: message.id,
          message: message.message,
          timestamp: message.timestamp,
        });
      } catch {
        // Ignore malformed peer messages.
      }
    };
  }

  private publishRemoteAudioReceiver(participantId: string, state: PeerState): void {
    const track = state.pc.getReceivers()
      .map((receiver) => receiver.track)
      .find((candidate) => candidate.kind === 'audio' && candidate.readyState !== 'ended');
    if (track) this.publishRemoteAudioTrack(participantId, state, track);
  }

  private publishRemoteAudioTrack(
    participantId: string,
    state: PeerState,
    track: MediaStreamTrack,
    providedStream?: MediaStream,
  ): void {
    if (track.readyState === 'ended') return;
    const currentTrack = state.remoteAudioStream?.getAudioTracks()[0];
    if (currentTrack !== track) {
      state.remoteAudioStream = providedStream ?? new MediaStream([track]);
    }
    const stream = state.remoteAudioStream;
    if (!stream) return;
    this.callbacks.onRemoteAudioStream?.(participantId, stream);
    track.onunmute = () => {
      if (this.meshPeers.get(participantId) === state) {
        this.callbacks.onRemoteAudioStream?.(participantId, stream);
      }
    };
    track.onended = () => {
      if (this.meshPeers.get(participantId) !== state) return;
      state.remoteAudioStream = null;
      this.callbacks.onAudioStreamRemoved?.(participantId);
    };
  }

  private createPeerState(): PeerState {
    return {
      pc: new RTCPeerConnection(ICE_SERVERS),
      pendingCandidates: [],
      dataChannel: null,
      screenVideoSender: null,
      screenAudioSender: null,
      meshAudioSender: null,
      remoteAudioStream: null,
    };
  }

  private createScreenVideoConstraints(
    settings: ScreenShareSettings,
  ): MediaTrackConstraints {
    const constraints: MediaTrackConstraints = {};
    if (settings.width !== null && settings.height !== null) {
      constraints.width = { ideal: settings.width, max: settings.width };
      constraints.height = { ideal: settings.height, max: settings.height };
    }
    if (settings.frameRate !== null) {
      constraints.frameRate = {
        ideal: settings.frameRate,
        max: settings.frameRate,
      };
    }
    return constraints;
  }

  private async captureScreenStream(
    settings: ScreenShareSettings,
  ): Promise<MediaStream> {
    const videoConstraints = this.createScreenVideoConstraints(settings);
    const displayOptions: DisplayMediaStreamOptions & {
      windowAudio?: 'exclude' | 'window' | 'system';
      systemAudio?: 'include' | 'exclude';
      audioSelection?: 'preferred';
    } = {
      video: Object.keys(videoConstraints).length > 0 ? videoConstraints : true,
      audio: true,
      windowAudio: 'window',
      systemAudio: 'include',
      audioSelection: 'preferred',
    };
    let stream: MediaStream;
    try {
      stream = await getMediaDevices('getDisplayMedia').getDisplayMedia(displayOptions);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        throw new ScreenShareSelectionCancelledError();
      }
      throw normalizeMediaError(error, '화면 공유');
    }

    const videoTrack = stream.getVideoTracks()[0];
    if (!videoTrack) {
      stream.getTracks().forEach((track) => track.stop());
      throw new Error('선택한 공유 소스에서 영상 트랙을 가져올 수 없습니다.');
    }
    videoTrack.onended = () => {
      if (this.localScreenStream !== stream) return;
      this.stopScreenShare();
      this.callbacks.onLocalScreenEnded?.();
    };

    try {
      await this.applyScreenTrackSettings(videoTrack, settings);
    } catch (error) {
      videoTrack.onended = null;
      stream.getTracks().forEach((track) => track.stop());
      throw normalizeMediaError(error, '화면 공유 설정');
    }
    if (videoTrack.readyState !== 'live') {
      stream.getTracks().forEach((track) => track.stop());
      throw new Error('화면 공유 소스가 시작 중에 종료되었습니다.');
    }
    return stream;
  }

  private async applyScreenTrackSettings(
    videoTrack: MediaStreamTrack,
    settings: ScreenShareSettings,
  ): Promise<void> {
    videoTrack.contentHint = settings.frameRate === null || settings.frameRate > 30
      ? 'motion'
      : 'detail';
    const constraints = this.createScreenVideoConstraints(settings);
    if (settings.frameRate === null && typeof videoTrack.getCapabilities === 'function') {
      try {
        const maximumFrameRate = videoTrack.getCapabilities().frameRate?.max;
        if (
          typeof maximumFrameRate === 'number' &&
          Number.isFinite(maximumFrameRate) &&
          maximumFrameRate > 0
        ) {
          constraints.frameRate = { ideal: maximumFrameRate };
        }
      } catch {
        // Older browsers can expose getCapabilities without supporting display tracks.
      }
    }
    await videoTrack.applyConstraints(constraints);
  }

  private async applyScreenSenderSettings(
    sender: RTCRtpSender,
    settings: ScreenShareSettings,
  ): Promise<void> {
    type ExtendedSendParameters = Omit<RTCRtpSendParameters, 'degradationPreference'> & {
      degradationPreference?: RTCDegradationPreference | 'maintain-framerate-and-resolution';
    };
    const attempts: Array<{
      degradationPreference?: ExtendedSendParameters['degradationPreference'];
      includePriority: boolean;
      includeScale: boolean;
    }> = [
      {
        degradationPreference: 'maintain-framerate-and-resolution',
        includePriority: true,
        includeScale: true,
      },
      {
        degradationPreference: 'maintain-framerate-and-resolution',
        includePriority: false,
        includeScale: true,
      },
      {
        degradationPreference: 'maintain-framerate-and-resolution',
        includePriority: false,
        includeScale: false,
      },
      { degradationPreference: 'balanced', includePriority: true, includeScale: true },
      { degradationPreference: 'balanced', includePriority: false, includeScale: true },
      { degradationPreference: 'balanced', includePriority: false, includeScale: false },
      { includePriority: false, includeScale: true },
      { includePriority: false, includeScale: false },
    ];

    let lastError: unknown;
    for (const attempt of attempts) {
      const parameters = sender.getParameters() as ExtendedSendParameters;
      if (parameters.encodings.length === 0) parameters.encodings = [{}];
      const encoding = parameters.encodings[0];
      if (settings.frameRate === null) delete encoding.maxFramerate;
      else encoding.maxFramerate = settings.frameRate;
      if (attempt.includeScale) encoding.scaleResolutionDownBy = 1;
      if (attempt.includePriority) {
        encoding.priority = 'high';
        encoding.networkPriority = 'high';
      }
      if (attempt.degradationPreference) {
        parameters.degradationPreference = attempt.degradationPreference;
      }
      try {
        await sender.setParameters(parameters as RTCRtpSendParameters);
        return;
      } catch (error) {
        lastError = error;
      }
    }
    console.warn('화면 공유 송신 품질 설정을 적용하지 못했습니다.', lastError);
  }

  private async addOrQueueCandidate(
    peers: Map<string, PeerState>,
    orphanCandidates: Map<string, RTCIceCandidateInit[]>,
    participantId: string,
    candidate: RTCIceCandidateInit,
  ): Promise<void> {
    const state = peers.get(participantId);
    if (!state) {
      const pending = orphanCandidates.get(participantId) ?? [];
      if (pending.length < 100) pending.push(candidate);
      orphanCandidates.set(participantId, pending);
      return;
    }
    if (!state.pc.remoteDescription) {
      if (state.pendingCandidates.length < 100) state.pendingCandidates.push(candidate);
      return;
    }
    await state.pc.addIceCandidate(candidate);
  }

  private takeOrphanCandidates(
    source: Map<string, RTCIceCandidateInit[]>,
    participantId: string,
    state: PeerState,
  ): void {
    state.pendingCandidates.push(...(source.get(participantId) ?? []));
    source.delete(participantId);
  }

  private async flushCandidates(state: PeerState): Promise<void> {
    const candidates = state.pendingCandidates.splice(0);
    for (const candidate of candidates) {
      try {
        await state.pc.addIceCandidate(candidate);
      } catch {
        // Ignore candidates left over from an earlier ICE generation.
      }
    }
  }

  private closePeerState(state: PeerState): void {
    state.dataChannel?.close();
    state.pc.ontrack = null;
    state.pc.onicecandidate = null;
    state.pc.ondatachannel = null;
    state.pc.onconnectionstatechange = null;
    state.pc.close();
  }

  private isCurrentOutgoingScreenPeer(
    viewerParticipantId: string,
    screenSharerId: string,
    stream: MediaStream,
    state: PeerState,
  ): boolean {
    return (
      this.outgoingScreenPeers.get(viewerParticipantId) === state &&
      this.localScreenStream === stream &&
      this.localScreenSharerId === screenSharerId &&
      state.pc.signalingState !== 'closed'
    );
  }

  private clearNetworkStatsSamplesForPeer(
    peerKind: PeerStatsKind,
    participantId: string,
  ): void {
    this.screenStatsPollSequence += 1;
    const prefix = `${peerKind}:`;
    const marker = `:${participantId}:`;
    for (const sampleKey of this.screenStatsSamples.keys()) {
      if (sampleKey.startsWith(prefix) && sampleKey.includes(marker)) {
        this.screenStatsSamples.delete(sampleKey);
      }
    }
  }

  private clearNetworkStatsSamplesForKind(peerKind: PeerStatsKind): void {
    this.screenStatsPollSequence += 1;
    const prefix = `${peerKind}:`;
    for (const sampleKey of this.screenStatsSamples.keys()) {
      if (sampleKey.startsWith(prefix)) this.screenStatsSamples.delete(sampleKey);
    }
  }

  private clearOutgoingScreenReconnectTimer(participantId: string): void {
    const timer = this.outgoingScreenReconnectTimers.get(participantId);
    if (timer) clearTimeout(timer);
    this.outgoingScreenReconnectTimers.delete(participantId);
  }

  private clearMeshReconnectTimer(participantId: string): void {
    const timer = this.meshReconnectTimers.get(participantId);
    if (timer) clearTimeout(timer);
    this.meshReconnectTimers.delete(participantId);
  }

  private resetScreenNetworkStats(): void {
    this.screenStatsPollSequence += 1;
    this.screenStatsSamples.clear();
  }

  private emitSignal(event: string, payload: unknown): void {
    if (!socket.connected) return;
    socket.emit(event, payload, (_response: unknown) => undefined);
  }
}
