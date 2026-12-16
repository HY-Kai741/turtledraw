// Browser storage helpers: identity for room reconnect (sessionStorage) and a
// stable daily-question client id (localStorage).

export interface RoomIdentity {
  code: string;
  playerId: string;
  token: string;
  nickname: string;
}

const ROOM_KEY_PREFIX = "turtledraw:room:";
const CLIENT_ID_KEY = "turtledraw:clientId";

function safeGet(store: Storage, key: string): string | null {
  try {
    return store.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(store: Storage, key: string, value: string): void {
  try {
    store.setItem(key, value);
  } catch {
    /* quota / private mode — ignore */
  }
}

function safeRemove(store: Storage, key: string): void {
  try {
    store.removeItem(key);
  } catch {
    /* ignore */
  }
}

export function saveIdentity(identity: RoomIdentity): void {
  if (typeof window === "undefined") return;
  safeSet(window.sessionStorage, ROOM_KEY_PREFIX + identity.code, JSON.stringify(identity));
}

export function loadIdentity(code: string): RoomIdentity | null {
  if (typeof window === "undefined") return null;
  const raw = safeGet(window.sessionStorage, ROOM_KEY_PREFIX + code);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<RoomIdentity>;
    if (parsed.code && parsed.playerId && parsed.token && parsed.nickname) {
      return parsed as RoomIdentity;
    }
  } catch {
    /* fall through */
  }
  return null;
}

export function clearIdentity(code: string): void {
  if (typeof window === "undefined") return;
  safeRemove(window.sessionStorage, ROOM_KEY_PREFIX + code);
}

/** Find any saved room identity (used to recover when code is unknown). */
export function findAnyIdentity(): RoomIdentity | null {
  if (typeof window === "undefined") return null;
  try {
    for (let i = 0; i < window.sessionStorage.length; i++) {
      const key = window.sessionStorage.key(i);
      if (key && key.startsWith(ROOM_KEY_PREFIX)) {
        const raw = window.sessionStorage.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw) as Partial<RoomIdentity>;
        if (parsed.code && parsed.playerId && parsed.token && parsed.nickname) {
          return parsed as RoomIdentity;
        }
      }
    }
  } catch {
    /* ignore */
  }
  return null;
}

/** Stable per-browser id for daily-question persistence. */
export function getClientId(): string {
  if (typeof window === "undefined") return "c_server";
  let id = safeGet(window.localStorage, CLIENT_ID_KEY);
  if (!id) {
    const rand =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID().replace(/-/g, "").slice(0, 16)
        : Math.random().toString(36).slice(2, 18);
    id = `c_${rand}`;
    safeSet(window.localStorage, CLIENT_ID_KEY, id);
  }
  return id;
}

/** Persist draft source per context key (e.g. daily:2026-12-16 or room:CODE:playerId). */
export function saveDraft(key: string, source: string): void {
  if (typeof window === "undefined") return;
  safeSet(window.localStorage, `turtledraw:draft:${key}`, source);
}

export function loadDraft(key: string): string | null {
  if (typeof window === "undefined") return null;
  return safeGet(window.localStorage, `turtledraw:draft:${key}`);
}

export function clearDraft(key: string): void {
  if (typeof window === "undefined") return;
  safeRemove(window.localStorage, `turtledraw:draft:${key}`);
}
