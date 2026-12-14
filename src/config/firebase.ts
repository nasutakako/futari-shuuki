/**
 * Firebase の初期化とモード判定。
 *
 * - VITE_FIREBASE_* がすべて設定されていれば「本番モード」
 * - 未設定なら「デモモード」（端末内保存のみ。ログイン・共有・同期は利用不可）
 *
 * Firebase の Web 用設定値（apiKey 等）は公開前提の識別子であり秘密情報ではないが、
 * アクセス制御は必ず Firestore Security Rules で行う。
 */
import { initializeApp, type FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, type Auth } from 'firebase/auth';
import {
  connectFirestoreEmulator,
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentMultipleTabManager,
  setLogLevel,
  type Firestore,
} from 'firebase/firestore';

const env = import.meta.env;

export const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY as string | undefined,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined,
  projectId: env.VITE_FIREBASE_PROJECT_ID as string | undefined,
  appId: env.VITE_FIREBASE_APP_ID as string | undefined,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined,
};

const useEmulators = env.VITE_USE_FIREBASE_EMULATORS === 'true';

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey && firebaseConfig.authDomain && firebaseConfig.projectId && firebaseConfig.appId,
);

export const appMode: 'firebase' | 'demo' = isFirebaseConfigured ? 'firebase' : 'demo';

/** プッシュ通知サーバー（Cloudflare Workers）の設定。未設定ならアプリを閉じている間の通知は無効 */
export const pushConfig = {
  apiUrl: (env.VITE_PUSH_API_URL as string | undefined)?.replace(/\/+$/, '') ?? '',
  vapidPublicKey: (env.VITE_VAPID_PUBLIC_KEY as string | undefined) ?? '',
};
export const isPushConfigured = isFirebaseConfigured && /^https:\/\//.test(pushConfig.apiUrl) && pushConfig.vapidPublicKey.length > 80;

let app: FirebaseApp | null = null;
let auth: Auth | null = null;
let db: Firestore | null = null;

export function getFirebase(): { app: FirebaseApp; auth: Auth; db: Firestore } {
  if (!isFirebaseConfigured) throw new Error('Firebase is not configured');
  if (!app) {
    app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    auth.languageCode = 'ja';
    let cache;
    try {
      // オフライン対応のため IndexedDB に保存（サインアウト時に消去する）
      cache = persistentLocalCache({ tabManager: persistentMultipleTabManager() });
    } catch {
      cache = memoryLocalCache();
    }
    db = initializeFirestore(app, { localCache: cache });
    // 本番ではリクエスト内容を含む詳細ログをコンソールに出さない
    if (!env.DEV) setLogLevel('silent');
    if (useEmulators) {
      connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
      connectFirestoreEmulator(db, '127.0.0.1', 8080);
    }
  }
  return { app: app!, auth: auth!, db: db! };
}
