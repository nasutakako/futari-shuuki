/**
 * ルナリズム プッシュ通知サーバー（Cloudflare Workers 無料プラン）
 *
 * POST /notify  … アプリが記録した直後に呼ぶ。Firebase ID トークンで本人確認し、パートナーへ通知
 * GET  /health  … 動作確認
 * GET/POST /ai/consent … AI 分析の利用設定（記録する人のみ変更可）
 * GET  /ai/insight  … AI による今日のヒント（1日1回生成して使い回す）
 * Cron（毎時）  … 生理予定日の3日前・前日のリマインド
 *
 * ログには uid・記録内容・トークンを出さない。
 */
import { FirestoreClient } from './firestore';
import { AuthError, getAccessToken, verifyIdToken, type ServiceAccount } from './google';
import { cleanupState, notifyEvent, runReminders, type Deps, type EventKind, type Scope } from './logic';
import { getConsent, getInsight, makeClaudeGenerate, setConsent, type Generate } from './insights';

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
  /** secret（任意）: AI 分析に使う Anthropic API キー。未設定なら AI 分析は利用不可 */
  ANTHROPIC_API_KEY?: string;
  /** テスト用: Firestore エミュレータ */
  FIRESTORE_EMULATOR_HOST?: string;
}

// Workers の fetch は this が違うと TypeError（Illegal invocation）になるため、関数で包んで渡す
const globalFetch: typeof fetch = (input, init) => fetch(input, init);

export function makeDeps(env: Env, fetchImpl: typeof fetch = globalFetch): Deps {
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
  const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

/** 原因の切り分け用（状態コード程度で、記録内容や秘密情報は含まない） */
function errorDetail(e: unknown): string {
  const msg = e instanceof Error ? e.message : '';
  const detail = /^(firestore \w+ \d{3}|token exchange failed: \d{3}|failed to fetch JWKS)$/.test(msg) ? msg : `unknown ${e instanceof Error ? e.name : typeof e}`;
  console.error('request failed:', detail);
  return detail;
}

function json(body: unknown, status: number, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });
}

/** 未設定・形式誤りの設定名を返す */
export function missingSettings(env: Env): string[] {
  const missing: string[] = [];
  if (!env.FIREBASE_PROJECT_ID) missing.push('FIREBASE_PROJECT_ID');
  if (!env.ALLOWED_ORIGINS || !/^https:\/\/[^/]+$/.test(env.ALLOWED_ORIGINS.split(',')[0].trim())) missing.push('ALLOWED_ORIGINS');
  if (!env.VAPID_PUBLIC_KEY || env.VAPID_PUBLIC_KEY.length < 80) missing.push('VAPID_PUBLIC_KEY');
  if (!env.VAPID_SUBJECT || !/^(mailto:|https:)/.test(env.VAPID_SUBJECT)) missing.push('VAPID_SUBJECT');
  if (!env.VAPID_PRIVATE_KEY) missing.push('VAPID_PRIVATE_KEY');
  if (!env.FIRESTORE_EMULATOR_HOST) {
    try {
      const sa = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT ?? '') as { client_email?: string; private_key?: string };
      if (!sa.client_email || !sa.private_key) missing.push('GOOGLE_SERVICE_ACCOUNT');
    } catch {
      missing.push('GOOGLE_SERVICE_ACCOUNT');
    }
  }
  return missing;
}

const KINDS: EventKind[] = ['start', 'end', 'update'];
const SCOPES: Scope[] = ['periods', 'symptoms', 'mood', 'memo'];

export async function handleRequest(
  req: Request,
  env: Env,
  opts: { deps?: Deps; verify?: (token: string) => Promise<string>; generate?: Generate } = {},
): Promise<Response> {
  const url = new URL(req.url);
  const origin = req.headers.get('Origin');
  const ch = cors(origin, env);

  if (req.method === 'OPTIONS') return new Response(null, { status: ch['Access-Control-Allow-Origin'] ? 204 : 403, headers: ch });
  if (url.pathname === '/health' && req.method === 'GET') {
    // 設定漏れの確認用（値そのものは返さない）
    const missing = missingSettings(env);
    return json({ ok: missing.length === 0, missing, ai: !!env.ANTHROPIC_API_KEY }, 200, ch);
  }
  const route = `${req.method} ${url.pathname}`;
  const ROUTES = ['POST /notify', 'GET /ai/consent', 'POST /ai/consent', 'GET /ai/insight'];
  if (!ROUTES.includes(route)) return json({ error: 'not found' }, 404, ch);
  // ブラウザからの呼び出しは許可した Origin のみ
  if (origin && !ch['Access-Control-Allow-Origin']) return json({ error: 'forbidden' }, 403, {});

  const auth = req.headers.get('Authorization') ?? '';
  const token = /^Bearer (.+)$/.exec(auth)?.[1];
  if (!token) return json({ error: 'unauthorized' }, 401, ch);

  if (missingSettings(env).length) return json({ error: 'not configured' }, 503, ch);

  let uid: string;
  try {
    uid = opts.verify ? await opts.verify(token) : await verifyIdToken(token, env.FIREBASE_PROJECT_ID);
  } catch (e) {
    return json({ error: e instanceof AuthError ? 'unauthorized' : 'auth unavailable' }, e instanceof AuthError ? 401 : 503, ch);
  }

  let body: Record<string, unknown> = {};
  if (req.method === 'POST') {
    try {
      const text = await req.text();
      if (text.length > 1024) return json({ error: 'too large' }, 413, ch);
      body = JSON.parse(text);
      if (!body || typeof body !== 'object') throw new Error();
    } catch {
      return json({ error: 'bad request' }, 400, ch);
    }
  }

  const deps = opts.deps ?? makeDeps(env);
  if (url.pathname.startsWith('/ai/')) {
    const generate = opts.generate ?? (env.ANTHROPIC_API_KEY ? makeClaudeGenerate(env.ANTHROPIC_API_KEY) : undefined);
    try {
      if (route === 'GET /ai/consent') {
        return json({ ...(await getConsent(deps.db, uid)), available: !!generate }, 200, ch);
      }
      if (route === 'POST /ai/consent') {
        if (typeof body.enabled !== 'boolean' || (body.memo !== undefined && typeof body.memo !== 'boolean')) {
          return json({ error: 'bad request' }, 400, ch);
        }
        // 変更できるのは記録する人本人だけ
        const me = await deps.db.get(`users/${uid}`);
        if (me?.data.role !== 'recorder') return json({ error: 'forbidden' }, 403, ch);
        const memo = body.enabled && body.memo === true;
        await setConsent(deps.db, uid, body.enabled, deps.now?.() ?? Date.now(), memo);
        return json({ enabled: body.enabled, memo }, 200, ch);
      }
      return json(await getInsight({ db: deps.db, generate, now: deps.now }, uid), 200, ch);
    } catch (e) {
      return json({ error: 'internal', detail: errorDetail(e) }, 500, ch);
    }
  }

  const kind = body.kind as EventKind;
  const scopes = Array.isArray(body.scopes) ? (body.scopes.filter((s) => SCOPES.includes(s as Scope)) as Scope[]) : [];
  if (!KINDS.includes(kind)) return json({ error: 'bad request' }, 400, ch);

  try {
    const result = await notifyEvent(deps, uid, kind, scopes);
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
    // 設定が足りないうちは何もしない（例外で止めない）
    if (missingSettings(env).length) return;
    const hour = Number(env.REMINDER_HOUR ?? '9');
    const deps = makeDeps(env);
    ctx.waitUntil(
      Promise.allSettled([runReminders(deps, Number.isFinite(hour) ? hour : 9), cleanupState(deps)]),
    );
  },
};
