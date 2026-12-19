/**
 * プッシュ通知サーバーの結合テスト（Firestore エミュレータ使用）
 * Push サービスへの送信は差し替え、届いた暗号文を独立実装（http_ece）で復号して内容を検証する。
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { createECDH, randomBytes } from 'node:crypto';
import * as eceMod from 'http_ece';
import { FirestoreClient } from '../../worker/src/firestore';
import { cleanupState, notifyEvent, runReminders, type Deps } from '../../worker/src/logic';
import { handleRequest, type Env } from '../../worker/src/index';
import { b64urlEncode } from '../../worker/src/encoding';

const ece = ((eceMod as unknown as { default?: unknown }).default ?? eceMod) as {
  decrypt: (b: Buffer, o: unknown) => Buffer;
};

const PROJECT = 'demo-futari';
const HOST = process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080';
const OWNER = 'owner1';
const PARTNER = 'partner1';

const vapidEcdh = createECDH('prime256v1');
vapidEcdh.generateKeys();
const vapid = { publicKey: b64urlEncode(vapidEcdh.getPublicKey()), privateKey: b64urlEncode(vapidEcdh.getPrivateKey()), subject: 'mailto:t@example.com' };

interface Device {
  endpoint: string;
  ecdh: ReturnType<typeof createECDH>;
  auth: Buffer;
}
let devices: Map<string, Device>;
let received: { endpoint: string; message: { title: string; body: string; tag: string } }[];
let goneEndpoints: Set<string>;

const fakeFetch: typeof fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (url.startsWith('https://push.test/')) {
    if (goneEndpoints.has(url)) return new Response(null, { status: 410 });
    const dev = devices.get(url)!;
    const plain = ece.decrypt(Buffer.from(init!.body as Uint8Array), { version: 'aes128gcm', privateKey: dev.ecdh, authSecret: dev.auth });
    received.push({ endpoint: url, message: JSON.parse(plain.toString('utf8')) });
    return new Response(null, { status: 201 });
  }
  return fetch(input, init);
};

const db = new FirestoreClient(PROJECT, async () => 'owner', fakeFetch, HOST);
const deps = (now?: number): Deps => ({ db, vapid, fetchImpl: fakeFetch, now: now ? () => now : undefined });

async function addDevice(uid: string, name: string, tz = 'Asia/Tokyo') {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = randomBytes(16);
  const endpoint = `https://push.test/${name}`;
  devices.set(endpoint, { endpoint, ecdh, auth });
  await db.set(`users/${uid}/push/${name}`, { endpoint, p256dh: b64urlEncode(ecdh.getPublicKey()), auth: b64urlEncode(auth), tz });
  return endpoint;
}

async function seedUsers(opts: { status?: string; scopes?: Record<string, boolean>; partnerPrefs?: Record<string, unknown> } = {}) {
  await db.set(`users/${OWNER}`, { role: 'recorder', displayName: 'みさき', privacyMode: true, notify: {} });
  await db.set(`users/${PARTNER}`, { role: 'partner', displayName: 'ゆうと', privacyMode: true, notify: {}, ...(opts.partnerPrefs ?? {}) });
  await db.set(`shares/${OWNER}`, {
    ownerUid: OWNER,
    partnerUid: PARTNER,
    ownerName: 'みさき',
    partnerName: 'ゆうと',
    status: opts.status ?? 'active',
    scopes: opts.scopes ?? { periods: true, symptoms: true, mood: true, memo: false },
  });
}

beforeEach(async () => {
  await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  devices = new Map();
  received = [];
  goneEndpoints = new Set();
});

describe('notifyEvent', () => {
  it('承認済みパートナーの全端末に届く（プライバシーモードでは汎用文言）', async () => {
    await seedUsers();
    await addDevice(PARTNER, 'p1');
    await addDevice(PARTNER, 'p2');
    await addDevice(OWNER, 'o1');
    const r = await notifyEvent(deps(), OWNER, 'start', ['periods']);
    expect(r.sent).toBe(2);
    expect(received.map((x) => x.endpoint).sort()).toEqual(['https://push.test/p1', 'https://push.test/p2']);
    expect(received[0].message).toEqual({ title: 'ルナリズム', body: '新しいお知らせがあります', tag: 'futari' });
  });

  it('プライバシーモード OFF では内容がわかる文言', async () => {
    await seedUsers({ partnerPrefs: { privacyMode: false } });
    await addDevice(PARTNER, 'p1');
    await notifyEvent(deps(), OWNER, 'end', ['periods']);
    expect(received[0].message.title).toBe('みさきさんの生理が終わりました');
  });

  it('更新通知は何を更新したかがわかる（共有している項目のみ）', async () => {
    await seedUsers({ partnerPrefs: { privacyMode: false }, scopes: { periods: true, symptoms: true, mood: false, memo: true } });
    await addDevice(PARTNER, 'p1');
    await notifyEvent(deps(), OWNER, 'update', ['symptoms', 'mood', 'memo']);
    expect(received[0].message.title).toBe('みさきさんが体調・メモを更新しました');
  });

  it('共有がない・承認待ちなら送らない', async () => {
    await addDevice(PARTNER, 'p1');
    expect(await notifyEvent(deps(), OWNER, 'start', ['periods'])).toEqual({ sent: 0, skipped: 'no-share' });
    await seedUsers({ status: 'pending' });
    expect(await notifyEvent(deps(), OWNER, 'start', ['periods'])).toEqual({ sent: 0, skipped: 'no-share' });
    expect(received).toHaveLength(0);
  });

  it('共有していない項目の更新は通知しない', async () => {
    await seedUsers({ scopes: { periods: false, symptoms: false, mood: true, memo: false } });
    await addDevice(PARTNER, 'p1');
    expect((await notifyEvent(deps(), OWNER, 'update', ['memo'])).skipped).toBe('scope');
    expect((await notifyEvent(deps(), OWNER, 'start', ['periods'])).skipped).toBe('scope');
    expect((await notifyEvent(deps(), OWNER, 'update', ['mood'])).sent).toBe(1);
  });

  it('相手が通知を OFF にしていれば送らない', async () => {
    await seedUsers({ partnerPrefs: { notify: { partnerUpdate: false } } });
    await addDevice(PARTNER, 'p1');
    expect((await notifyEvent(deps(), OWNER, 'update', ['symptoms'])).skipped).toBe('pref');
  });

  it('短時間の連続送信を抑制する', async () => {
    await seedUsers();
    await addDevice(PARTNER, 'p1');
    const t = Date.now();
    expect((await notifyEvent(deps(t), OWNER, 'update', ['symptoms'])).sent).toBe(1);
    expect((await notifyEvent(deps(t + 60_000), OWNER, 'update', ['symptoms'])).skipped).toBe('throttled');
    expect((await notifyEvent(deps(t + 11 * 60_000), OWNER, 'update', ['symptoms'])).sent).toBe(1);
  });

  it('無効になった購読（410）は削除される', async () => {
    await seedUsers();
    const ep = await addDevice(PARTNER, 'p1');
    goneEndpoints.add(ep);
    await notifyEvent(deps(), OWNER, 'start', ['periods']);
    expect(await db.get(`users/${PARTNER}/push/p1`)).toBeNull();
  });
});

describe('runReminders', () => {
  // 2026-12-14 09:00 JST
  const NOW = Date.UTC(2026, 11, 14, 0, 0);

  it('予定日の3日前に、記録者とパートナー双方へ届く（1日1回）', async () => {
    await seedUsers({ partnerPrefs: { privacyMode: false } });
    await db.set(`users/${OWNER}/meta/cycle`, { cycleLength: 28, periodLength: 5 });
    // 次回予定日 = 11/19 + 28日 = 12/17（3日後）
    await db.set(`users/${OWNER}/periods/a`, { start: '2026-11-19', end: '2026-11-23' });
    await addDevice(OWNER, 'o1');
    await addDevice(PARTNER, 'p1');

    const r = await runReminders(deps(NOW), 9);
    expect(r.sent).toBe(2);
    const p = received.find((x) => x.endpoint.endsWith('p1'))!;
    expect(p.message.title).toBe('みさきさんの生理予定日の3日前です');
    const o = received.find((x) => x.endpoint.endsWith('o1'))!;
    expect(o.message.title).toBe('ルナリズム'); // 記録者はプライバシーモード（既定）

    received = [];
    expect((await runReminders(deps(NOW + 60_000), 9)).sent).toBe(0);
  });

  it('現地時刻が指定時刻でなければ送らない・生理日を共有していない相手には送らない', async () => {
    await seedUsers({ scopes: { periods: false, symptoms: true, mood: true, memo: false } });
    await db.set(`users/${OWNER}/periods/a`, { start: '2026-11-19', end: '2026-11-23' });
    await addDevice(OWNER, 'o1', 'America/New_York');
    await addDevice(PARTNER, 'p1');
    expect((await runReminders(deps(NOW), 9)).sent).toBe(0);
  });

  it('排卵予測日の3日前・当日は ON にした人にだけ届く（既定は OFF）', async () => {
    await seedUsers({ partnerPrefs: { privacyMode: false, notify: { ovulation3: true } } });
    await db.set(`users/${OWNER}/meta/cycle`, { cycleLength: 28, periodLength: 5 });
    // 次回予定日 = 12/3 + 28日 = 12/31、排卵予測日 = 12/17（3日後）
    await db.set(`users/${OWNER}/periods/a`, { start: '2026-12-03', end: '2026-12-07' });
    await addDevice(OWNER, 'o1');
    await addDevice(PARTNER, 'p1');
    expect((await runReminders(deps(NOW), 9)).sent).toBe(1);
    expect(received[0].endpoint).toMatch(/p1$/);
    expect(received[0].message.title).toBe('みさきさんの排卵予測日の3日前です');
    expect(received[0].message.body).toContain('避妊・妊娠の判断には使えません');
  });

  it('排卵予測日の当日に届く', async () => {
    await seedUsers({ partnerPrefs: { privacyMode: false, notify: { ovulation: true } } });
    await db.set(`users/${OWNER}/meta/cycle`, { cycleLength: 28, periodLength: 5 });
    // 次回予定日 = 11/30 + 28日 = 12/28、排卵予測日 = 12/14（今日）
    await db.set(`users/${OWNER}/periods/a`, { start: '2026-11-30', end: '2026-12-04' });
    await addDevice(PARTNER, 'p1');
    expect((await runReminders(deps(NOW), 9)).sent).toBe(1);
    expect(received[0].message.title).toBe('今日はみさきさんの排卵予測日です');
  });
});

describe('cleanupState', () => {
  it('2日以上前の送信記録を削除し、新しいものは残す', async () => {
    const now = Date.now();
    await db.set('pushState/old', { last_start: now - 3 * 86_400_000, updatedAt: now - 3 * 86_400_000 });
    await db.set('pushState/new', { last_update: now - 1000, updatedAt: now - 1000 });
    expect(await cleanupState(deps(now))).toBe(1);
    expect(await db.get('pushState/old')).toBeNull();
    expect(await db.get('pushState/new')).not.toBeNull();
  });
});

describe('HTTP', () => {
  const env: Env = {
    FIREBASE_PROJECT_ID: PROJECT,
    ALLOWED_ORIGINS: 'https://app.example.com',
    VAPID_PUBLIC_KEY: vapid.publicKey,
    VAPID_PRIVATE_KEY: vapid.privateKey,
    VAPID_SUBJECT: vapid.subject,
    GOOGLE_SERVICE_ACCOUNT: '{}',
    FIRESTORE_EMULATOR_HOST: HOST,
  };
  const verify = async (t: string) => {
    if (t !== 'valid-token') throw new (await import('../../worker/src/google')).AuthError('bad');
    return OWNER;
  };
  const post = (headers: Record<string, string>, body: unknown = { kind: 'start', scopes: ['periods'] }) =>
    new Request('https://push.example.workers.dev/notify', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

  it('/health で設定漏れがわかる（値は返さない）', async () => {
    const ok = await handleRequest(new Request('https://x.workers.dev/health'), env);
    expect(await ok.json()).toEqual({ ok: true, missing: [], ai: false });
    const bad = await handleRequest(new Request('https://x.workers.dev/health'), { ...env, VAPID_PRIVATE_KEY: '', FIRESTORE_EMULATOR_HOST: undefined });
    expect(await bad.json()).toEqual({ ok: false, missing: ['VAPID_PRIVATE_KEY', 'GOOGLE_SERVICE_ACCOUNT'], ai: false });
    // 変数が未登録（undefined）でも例外にならない
    const none = await handleRequest(new Request('https://x.workers.dev/health'), { ...env, ALLOWED_ORIGINS: undefined as unknown as string });
    expect(await none.json()).toEqual({ ok: false, missing: ['ALLOWED_ORIGINS'], ai: false });
  });

  it('トークンなし・不正トークンは 401', async () => {
    expect((await handleRequest(post({ Origin: 'https://app.example.com' }), env, { verify })).status).toBe(401);
    expect((await handleRequest(post({ Origin: 'https://app.example.com', Authorization: 'Bearer x' }), env, { verify })).status).toBe(401);
  });

  it('許可していない Origin は 403', async () => {
    const res = await handleRequest(post({ Origin: 'https://evil.example.com', Authorization: 'Bearer valid-token' }), env, { verify });
    expect(res.status).toBe(403);
  });

  it('不正な種類は 400、正常なら送信', async () => {
    await seedUsers();
    await addDevice(PARTNER, 'p1');
    const d = deps();
    expect((await handleRequest(post({ Origin: 'https://app.example.com', Authorization: 'Bearer valid-token' }, { kind: 'hack' }), env, { verify, deps: d })).status).toBe(400);
    const res = await handleRequest(post({ Origin: 'https://app.example.com', Authorization: 'Bearer valid-token' }), env, { verify, deps: d });
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://app.example.com');
    expect(await res.json()).toEqual({ sent: 1 });
  });
});
