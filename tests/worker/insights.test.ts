/**
 * AI 分析（接し方のヒント）の結合テスト（Firestore エミュレータ使用）
 * AI 呼び出しは差し替え、渡される入力と保存・返却内容を検証する。
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { FirestoreClient } from '../../worker/src/firestore';
import { getInsight, sanitizeMemo, setConsent, type Generate } from '../../worker/src/insights';
import { handleRequest, type Env } from '../../worker/src/index';

const PROJECT = 'demo-futari';
const HOST = process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080';
const OWNER = 'owner1';
const PARTNER = 'partner1';
const NOW = Date.UTC(2026, 11, 14, 3, 0); // 2026-12-14 12:00 JST
const db = new FirestoreClient(PROJECT, async () => 'owner', fetch, HOST);

let inputs: string[];
let fail = false;
const generate: Generate = async (input) => {
  inputs.push(input);
  if (fail) throw new Error('boom');
  return { self: { summary: '本人向け', tips: ['温かくして休む'] }, partner: { summary: '相手向け', tips: ['家事を代わる'] } };
};
const deps = () => ({ db, generate, now: () => NOW });

async function seed(scopes: Record<string, boolean> = { periods: true, symptoms: true, mood: false, memo: true }, status = 'active') {
  await db.set(`users/${OWNER}`, { role: 'recorder', displayName: 'みさき' });
  await db.set(`users/${PARTNER}`, { role: 'partner', displayName: 'ゆうと' });
  await db.set(`shares/${OWNER}`, { ownerUid: OWNER, partnerUid: PARTNER, ownerName: 'みさき', partnerName: 'ゆうと', status, scopes });
  await db.set(`users/${OWNER}/periods/p1`, { start: '2026-12-10', end: null });
  await db.set(`users/${OWNER}/body/2026-12-13`, { date: '2026-12-13', flow: 'heavy', symptoms: { cramps: 2 } });
  await db.set(`users/${OWNER}/mood/2026-12-13`, { date: '2026-12-13', moods: ['irritable'], appetite: 'high' });
  await db.set(`users/${OWNER}/memo/2026-12-13`, { date: '2026-12-13', text: 'ひみつのメモ' });
}

beforeEach(async () => {
  await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  inputs = [];
  fail = false;
});

describe('getInsight', () => {
  it('同意がなければ分析しない', async () => {
    await seed();
    expect(await getInsight(deps(), OWNER)).toEqual({ status: 'disabled' });
    expect(await getInsight(deps(), PARTNER)).toEqual({ status: 'disabled' });
    expect(inputs).toHaveLength(0);
  });

  it('共有中の項目だけを送り、名前・メモ・日付は含めない', async () => {
    await seed();
    await setConsent(db, OWNER, true, NOW);
    const r = await getInsight(deps(), PARTNER);
    expect(r).toEqual({ status: 'ok', audience: 'partner', date: '2026-12-14', advice: { summary: '相手向け', tips: ['家事を代わる'] } });
    const input = inputs[0];
    expect(input).toContain('腹痛');
    expect(input).toContain('1日前');
    expect(input).toContain('生理5日目');
    expect(input).not.toContain('イライラ'); // 気分は共有していない
    expect(input).not.toContain('ひみつ');
    expect(input).not.toContain('みさき');
    expect(input).not.toContain('2026');
  });

  it('1日1回だけ生成し、本人と相手で使い回す', async () => {
    await seed();
    await setConsent(db, OWNER, true, NOW);
    expect((await getInsight(deps(), OWNER)) as { advice: unknown }).toMatchObject({ audience: 'self', advice: { summary: '本人向け' } });
    expect(await getInsight(deps(), PARTNER)).toMatchObject({ audience: 'partner' });
    expect(inputs).toHaveLength(1);
    // 翌日は作り直す
    await getInsight({ db, generate, now: () => NOW + 86_400_000 }, OWNER);
    expect(inputs).toHaveLength(2);
  });

  it('共有範囲が変わったら作り直す', async () => {
    await seed();
    await setConsent(db, OWNER, true, NOW);
    await getInsight(deps(), PARTNER);
    await db.set(`shares/${OWNER}`, { ownerUid: OWNER, partnerUid: PARTNER, status: 'active', scopes: { periods: true, symptoms: false, mood: true, memo: false } });
    await getInsight(deps(), PARTNER);
    expect(inputs).toHaveLength(2);
    expect(inputs[1]).not.toContain('腹痛');
    expect(inputs[1]).toContain('イライラ');
  });

  it('連携していない・承認待ちのパートナーには返さない', async () => {
    await seed(undefined, 'pending');
    await setConsent(db, OWNER, true, NOW);
    expect(await getInsight(deps(), PARTNER)).toEqual({ status: 'noshare' });
    expect(await getInsight(deps(), 'stranger')).toEqual({ status: 'noshare' });
  });

  it('失敗は1日3回まで再試行', async () => {
    await seed();
    await setConsent(db, OWNER, true, NOW);
    fail = true;
    for (let i = 0; i < 5; i++) expect(await getInsight(deps(), OWNER)).toEqual({ status: 'error' });
    expect(inputs).toHaveLength(3);
  });

  it('オフにすると結果も削除', async () => {
    await seed();
    await setConsent(db, OWNER, true, NOW);
    await getInsight(deps(), OWNER);
    await setConsent(db, OWNER, false, NOW);
    expect(await db.get(`aiInsights/${OWNER}`)).toBeNull();
    expect(await db.get(`aiConsent/${OWNER}`)).toBeNull();
  });

  it('メモは本人がメモの利用もオンにし、パートナーに共有している場合だけ使う', async () => {
    await seed();
    await setConsent(db, OWNER, true, NOW, true);
    await getInsight(deps(), PARTNER);
    expect(inputs[0]).toContain('本人のメモ:「ひみつのメモ」');
    // メモの共有をやめたら、メモ抜きで作り直す
    await db.set(`shares/${OWNER}`, { ownerUid: OWNER, partnerUid: PARTNER, status: 'active', scopes: { periods: true, symptoms: true, mood: false, memo: false } });
    await getInsight(deps(), PARTNER);
    expect(inputs).toHaveLength(2);
    expect(inputs[1]).not.toContain('ひみつ');
  });

  it('メモの連絡先は伏せ字・200文字まで', () => {
    const out = sanitizeMemo('a.b@example.com に連絡\n090-1234-5678 https://x.example/y 「かっこ」' + 'あ'.repeat(300));
    expect(out).not.toMatch(/example|1234|「/);
    expect(out).toContain('［メール］');
    expect(out).toContain('［番号］');
    expect(out).toContain('［URL］');
    expect(out.length).toBe(200);
  });

  it('API キー未設定なら unavailable', async () => {
    await seed();
    await setConsent(db, OWNER, true, NOW);
    expect(await getInsight({ db, now: () => NOW }, OWNER)).toEqual({ status: 'unavailable' });
  });
});

describe('HTTP /ai', () => {
  const env: Env = {
    FIREBASE_PROJECT_ID: PROJECT,
    ALLOWED_ORIGINS: 'https://app.example.com',
    VAPID_PUBLIC_KEY: 'x'.repeat(87),
    VAPID_PRIVATE_KEY: 'k',
    VAPID_SUBJECT: 'mailto:t@example.com',
    GOOGLE_SERVICE_ACCOUNT: '{}',
    FIRESTORE_EMULATOR_HOST: HOST,
  };
  const verify = async (t: string) => t;
  const req = (method: string, path: string, uid: string, body?: unknown) =>
    new Request(`https://x.workers.dev${path}`, {
      method,
      headers: { Origin: 'https://app.example.com', Authorization: `Bearer ${uid}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const opts = { verify, generate, deps: { db, vapid: { publicKey: '', privateKey: '', subject: '' }, now: () => NOW } };

  it('同意の変更は記録する人だけ', async () => {
    await seed();
    expect((await handleRequest(req('POST', '/ai/consent', PARTNER, { enabled: true }), env, opts)).status).toBe(403);
    expect((await handleRequest(req('POST', '/ai/consent', OWNER, { enabled: 'yes' }), env, opts)).status).toBe(400);
    expect((await handleRequest(req('POST', '/ai/consent', OWNER, { enabled: true }), env, opts)).status).toBe(200);
    const got = await handleRequest(req('GET', '/ai/consent', OWNER), env, opts);
    expect(await got.json()).toEqual({ enabled: true, memo: false, available: true });
    expect((await handleRequest(req('POST', '/ai/consent', OWNER, { enabled: true, memo: 1 }), env, opts)).status).toBe(400);
    const ins = await handleRequest(req('GET', '/ai/insight', PARTNER), env, opts);
    expect(ins.headers.get('Access-Control-Allow-Origin')).toBe('https://app.example.com');
    expect(await ins.json()).toMatchObject({ status: 'ok', audience: 'partner' });
  });

  it('トークンなしは 401、未知のパスは 404', async () => {
    const r = new Request('https://x.workers.dev/ai/insight', { headers: { Origin: 'https://app.example.com' } });
    expect((await handleRequest(r, env, opts)).status).toBe(401);
    expect((await handleRequest(req('GET', '/ai/other', OWNER), env, opts)).status).toBe(404);
  });
});

describe('Workers の fetch の呼び出し方', () => {
  it('fetch をメソッドとして呼ばない（Workers では Illegal invocation になる）', async () => {
    const strictFetch = function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
      if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
      return fetch(input, init);
    } as typeof fetch;
    const strictDb = new FirestoreClient(PROJECT, async () => 'owner', strictFetch, HOST);
    await strictDb.set('aiConsent/x', { enabled: true });
    expect((await strictDb.get('aiConsent/x'))?.data.enabled).toBe(true);
  });
});
