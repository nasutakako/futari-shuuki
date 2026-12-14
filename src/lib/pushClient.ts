/**
 * プッシュ通知（アプリを閉じていても届く通知）のクライアント側処理
 *
 * - 端末の購読情報を Firestore（users/{uid}/push/{sha256(endpoint)}）に保存
 * - 記録したときに、送信サーバー（Cloudflare Workers）へ「パートナーに知らせて」と依頼
 *   送るのは種類（開始/終了/更新）と項目名だけ。記録内容そのものは送らない
 */
import { getFirebase, isPushConfigured, pushConfig } from '../config/firebase';
import { getRepository } from '../data';
import { AppError } from '../data/repository';
import { setRecordEventHandler, type RecordEvent } from '../data/firestoreRepository';
import { diffDays, today } from './date';

export type PushState = 'unsupported' | 'not-installed' | 'denied' | 'off' | 'on';

function isIOS(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function isStandalone(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
}

export function pushSupported(): boolean {
  return isPushConfigured && typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

function b64urlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const norm = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(norm + '='.repeat((4 - (norm.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  const reg = await Promise.race([navigator.serviceWorker.ready, new Promise<null>((r) => setTimeout(() => r(null), 5000))]);
  return reg;
}

export async function getPushState(): Promise<PushState> {
  if (!isPushConfigured) return 'unsupported';
  // iPhone はホーム画面に追加したアプリでのみ Web Push を利用できる
  if (isIOS() && !isStandalone()) return 'not-installed';
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

export async function enablePush(uid: string): Promise<void> {
  if (!pushSupported()) throw new AppError('この端末ではプッシュ通知を利用できません。', 'unsupported');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new AppError('通知が許可されませんでした。端末の設定から許可してください。', 'denied');
  const reg = await registration();
  if (!reg) throw new AppError('通知の準備ができませんでした。ページを再読み込みしてください。', 'sw');
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlToBytes(pushConfig.vapidPublicKey) });
  }
  const json = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) throw new AppError('通知の登録に失敗しました。', 'subscribe');
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Tokyo';
  await getRepository().savePushSubscription(uid, await sha256Hex(json.endpoint), {
    endpoint: json.endpoint,
    p256dh: json.keys.p256dh,
    auth: json.keys.auth,
    tz: tz.slice(0, 64),
  });
}

/** この端末の購読を解除し、サーバー上の登録も削除する */
export async function disablePush(uid: string): Promise<void> {
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  const id = await sha256Hex(sub.endpoint);
  await getRepository()
    .deletePushSubscription(uid, id)
    .catch(() => undefined);
  await sub.unsubscribe().catch(() => undefined);
}

// ---------------- 記録イベント → 通知依頼 ----------------

type Kind = 'start' | 'end' | 'update';
const UPDATE_DEBOUNCE_MS = 20_000;
let pendingScopes = new Set<'symptoms' | 'mood' | 'memo'>();
let timer: number | undefined;

async function post(kind: Kind, scopes: string[], keepalive = false) {
  const user = getFirebase().auth.currentUser;
  if (!user || !navigator.onLine) return;
  try {
    const token = await user.getIdToken();
    await fetch(`${pushConfig.apiUrl}/notify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ kind, scopes }),
      keepalive,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
  } catch {
    // 通知依頼に失敗しても、相手はアプリを開けば最新の記録を確認できる
  }
}

function flushUpdates(keepalive = false) {
  window.clearTimeout(timer);
  timer = undefined;
  if (!pendingScopes.size) return;
  const scopes = [...pendingScopes];
  pendingScopes = new Set();
  void post('update', scopes, keepalive);
}

function onRecordEvent(e: RecordEvent) {
  // 過去の日付の追加入力・修正は通知しない
  if (Math.abs(diffDays(e.date, today())) > 2) return;
  if (e.kind === 'update') {
    // 連続タップをまとめて 1 回にする
    pendingScopes.add(e.scope);
    window.clearTimeout(timer);
    timer = window.setTimeout(() => flushUpdates(), UPDATE_DEBOUNCE_MS);
  } else {
    void post(e.kind, ['periods']);
  }
}

let installed = false;
/** 記録者として利用しているときに呼ぶ（送信サーバー未設定なら何もしない） */
export function installPartnerNotifier(): () => void {
  if (!isPushConfigured || installed) return () => {};
  installed = true;
  setRecordEventHandler(onRecordEvent);
  const onHide = () => {
    if (document.visibilityState === 'hidden') flushUpdates(true);
  };
  document.addEventListener('visibilitychange', onHide);
  return () => {
    installed = false;
    setRecordEventHandler(() => {});
    document.removeEventListener('visibilitychange', onHide);
    flushUpdates(true);
  };
}
