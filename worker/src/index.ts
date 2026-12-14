/**
 * ふたり周期 プッシュ通知サーバー（Cloudflare Workers 無料プラン）
 *
 * POST /notify  … アプリが記録した直後に呼ぶ。Firebase ID トークンで本人確認し、パートナーへ通知
 * GET  /health  … 動作確認
 * Cron（毎時）  … 生理予定日の3日前・前日のリマインド
 *
 * ログには uid・記録内容・トークンを出さない。
 */
import { FirestoreClient } from './firestore';
import { AuthError, getAccessToken, verifyIdToken, type ServiceAccount } from './google';
import { cleanupState, notifyEvent, runReminders, type Deps, type EventKind, type Scope } from './logic';

export interface Env {
  FIREBASE_PROJECT_ID: string;
  /** 許可するアプリの Origin（カンマ区切り）例: https://example.github.io */
  ALLOWED_ORIGINS: string;
  VAPID_PUBLIC_KEY: string;
  VAPID_SUBJECT: string;
  REMINDER_HOUR?: string;
  /** secret */
  VAPID_PRIVATE_KEY: string;
  /** secret: サービスアカウントの JSON */
  GOOGLE_SERVICE_ACCOUNT: string;
  /** テスト用: Firestore エミュレータ */
  FIRESTORE_EMULATOR_HOST?: string;
}

export function makeDeps(env: Env, fetchImpl: typeof fetch = fetch): Deps {
  const getToken = env.FIRESTORE_EMULATOR_HOST
    ? async () => 'owner'
    : async () => getAccessToken(JSON.parse(env.GOOGLE_SERVICE_ACCOUNT) as ServiceAccount, fetchImpl);
  return {
    db: new FirestoreClient(env.FIREBASE_PROJECT_ID, getToken, fetchImpl, env.FIRESTORE_EMULATOR_HOST),
    vapid: { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT },
    fetchImpl,
  };
}

function cors(origin: string | null, env: Env): Record<string, string> {
  const allowed = env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(body: unknown, status: number, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });
}

const KINDS: EventKind[] = ['start', 'end', 'update'];
const SCOPES: Scope[] = ['periods', 'symptoms', 'mood', 'memo'];

export async function handleRequest(
  req: Request,
  env: Env,
  opts: { deps?: Deps; verify?: (token: string) => Promise<string> } = {},
): Promise<Response> {
  const url = new URL(req.url);
  const origin = req.headers.get('Origin');
  const ch = cors(origin, env);

  if (req.method === 'OPTIONS') return new Response(null, { status: ch['Access-Control-Allow-Origin'] ? 204 : 403, headers: ch });
  if (url.pathname === '/health' && req.method === 'GET') return json({ ok: true }, 200, ch);
  if (url.pathname !== '/notify' || req.method !== 'POST') return json({ error: 'not found' }, 404, ch);
  // ブラウザからの呼び出しは許可した Origin のみ
  if (origin && !ch['Access-Control-Allow-Origin']) return json({ error: 'forbidden' }, 403, {});

  const auth = req.headers.get('Authorization') ?? '';
  const token = /^Bearer (.+)$/.exec(auth)?.[1];
  if (!token) return json({ error: 'unauthorized' }, 401, ch);

  let uid: string;
  try {
    uid = opts.verify ? await opts.verify(token) : await verifyIdToken(token, env.FIREBASE_PROJECT_ID);
  } catch (e) {
    return json({ error: e instanceof AuthError ? 'unauthorized' : 'auth unavailable' }, e instanceof AuthError ? 401 : 503, ch);
  }

  let body: { kind?: unknown; scopes?: unknown };
  try {
    const text = await req.text();
    if (text.length > 1024) return json({ error: 'too large' }, 413, ch);
    body = JSON.parse(text);
  } catch {
    return json({ error: 'bad request' }, 400, ch);
  }
  const kind = body.kind as EventKind;
  const scopes = Array.isArray(body.scopes) ? (body.scopes.filter((s) => SCOPES.includes(s as Scope)) as Scope[]) : [];
  if (!KINDS.includes(kind)) return json({ error: 'bad request' }, 400, ch);

  try {
    const result = await notifyEvent(opts.deps ?? makeDeps(env), uid, kind, scopes);
    return json(result, 200, ch);
  } catch {
    return json({ error: 'internal' }, 500, ch);
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    return handleRequest(req, env);
  },
  async scheduled(_event: unknown, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<void> {
    const hour = Number(env.REMINDER_HOUR ?? '9');
    const deps = makeDeps(env);
    ctx.waitUntil(
      Promise.allSettled([runReminders(deps, Number.isFinite(hour) ? hour : 9), cleanupState(deps)]),
    );
  },
};
