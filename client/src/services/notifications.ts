export type NotificationSound = 'join' | 'leave' | 'chat';

let audioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (audioContext) return audioContext;
  const AudioContextClass = window.AudioContext ?? (
    window as typeof window & { webkitAudioContext?: typeof AudioContext }
  ).webkitAudioContext;
  if (!AudioContextClass) return null;
  audioContext = new AudioContextClass();
  return audioContext;
}

export async function unlockNotificationAudio(): Promise<void> {
  const context = getAudioContext();
  if (context?.state === 'suspended') {
    await context.resume().catch(() => undefined);
  }
}

export function playNotificationSound(
  sound: NotificationSound,
  volume: number,
): void {
  if (volume <= 0) return;
  const context = getAudioContext();
  if (!context) return;

  const play = () => {
    const patterns: Record<NotificationSound, Array<[number, number, number]>> = {
      join: [[520, 0, 0.09], [760, 0.1, 0.12]],
      leave: [[660, 0, 0.09], [420, 0.1, 0.13]],
      chat: [[880, 0, 0.08]],
    };
    const level = Math.min(1, Math.max(0, volume / 100)) * 0.16;
    const now = context.currentTime;

    for (const [frequency, delay, duration] of patterns[sound]) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const startsAt = now + delay;
      const endsAt = startsAt + duration;
      oscillator.type = sound === 'chat' ? 'sine' : 'triangle';
      oscillator.frequency.setValueAtTime(frequency, startsAt);
      gain.gain.setValueAtTime(0.0001, startsAt);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, level), startsAt + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, endsAt);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(startsAt);
      oscillator.stop(endsAt + 0.01);
    }
  };

  if (context.state === 'suspended') {
    void context.resume().then(play).catch(() => undefined);
  } else {
    play();
  }
}
