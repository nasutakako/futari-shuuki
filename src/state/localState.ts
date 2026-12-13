/**
 * 端末内に保存するアプリ状態（通知履歴・既読位置など）。
 * サインアウト・アカウント削除時に消去する。
 */
const PREFIX = 'futari:';

export function localKey(uid: string, name: string): string {
  return `${PREFIX}${uid}:${name}`;
}

export function readLocal<T>(uid: string, name: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(localKey(uid, name));
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function writeLocal(uid: string, name: string, value: unknown): void {
  try {
    localStorage.setItem(localKey(uid, name), JSON.stringify(value));
  } catch {
    // 容量不足などは無視（通知履歴は失われても致命的でない）
  }
}

export function clearAppLocalState(uid: string): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(`${PREFIX}${uid}:`)) keys.push(k);
    }
    keys.forEach((k) => localStorage.removeItem(k));
  } catch {
    // noop
  }
}
