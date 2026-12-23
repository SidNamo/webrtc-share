const STORAGE_NICKNAME_KEY = 'webshare_nickname';
const STORAGE_SESSION_KEY = 'webshare_active_session';
const STORAGE_NOTIFICATION_VOLUME_KEY = 'webshare_notification_volume';

export interface ActiveSession {
  roomCode: string;
  resumeToken: string;
}

const ADJECTIVES = ['즐거운', '빛나는', '신나는', '푸른', '용감한', '고요한', '빠른', '멋진', '지혜로운'];
const NOUNS = ['독수리', '호랑이', '돌고래', '사자', '매', '여우', '부엉이', '곰', '늑대'];

export function generateRandomNickname(): string {
  const adj = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
  const noun = NOUNS[Math.floor(Math.random() * NOUNS.length)];
  const num = Math.floor(1000 + Math.random() * 9000);
  return `${adj}${noun}_${num}`;
}

export function getStoredNickname(): string {
  try {
    const stored = localStorage.getItem(STORAGE_NICKNAME_KEY);
    if (stored && stored.trim().length > 0) return stored.trim();
  } catch {
    return generateRandomNickname();
  }
  const random = generateRandomNickname();
  try {
    localStorage.setItem(STORAGE_NICKNAME_KEY, random);
  } catch {
    // Browsers can deny storage in private or restricted contexts.
  }
  return random;
}

export function setStoredNickname(nickname: string): void {
  const trimmed = nickname.trim();
  if (trimmed) {
    try {
      localStorage.setItem(STORAGE_NICKNAME_KEY, trimmed);
    } catch {
      // Keep the in-memory nickname when storage is unavailable.
    }
  }
}

export function getActiveSession(): ActiveSession | null {
  let stored: string | null = null;
  try {
    stored = sessionStorage.getItem(STORAGE_SESSION_KEY);
  } catch {
    return null;
  }
  if (!stored) return null;
  try {
    const parsed = JSON.parse(stored) as Partial<ActiveSession>;
    if (
      typeof parsed.roomCode === 'string' &&
      typeof parsed.resumeToken === 'string'
    ) {
      return { roomCode: parsed.roomCode, resumeToken: parsed.resumeToken };
    }
  } catch {
    // Invalid session data is discarded below.
  }
  try {
    sessionStorage.removeItem(STORAGE_SESSION_KEY);
  } catch {
    // Ignore unavailable storage.
  }
  return null;
}

export function setActiveSession(session: ActiveSession): void {
  try {
    sessionStorage.setItem(STORAGE_SESSION_KEY, JSON.stringify(session));
  } catch {
    // Reconnect persistence is unavailable, but the active page can continue.
  }
}

export function clearActiveSession(): void {
  try {
    sessionStorage.removeItem(STORAGE_SESSION_KEY);
  } catch {
    // Ignore unavailable storage.
  }
}

export function getStoredNotificationVolume(): number {
  try {
    const stored = localStorage.getItem(STORAGE_NOTIFICATION_VOLUME_KEY);
    if (stored === null) return 100;
    const value = Number(stored);
    if (Number.isFinite(value) && value >= 0 && value <= 100) return value;
  } catch {
    // Use the default below when storage is unavailable.
  }
  return 100;
}

export function setStoredNotificationVolume(volume: number): void {
  try {
    localStorage.setItem(
      STORAGE_NOTIFICATION_VOLUME_KEY,
      String(Math.min(100, Math.max(0, Math.round(volume)))),
    );
  } catch {
    // Keep the current in-memory value when storage is unavailable.
  }
}
