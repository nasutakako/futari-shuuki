/**
 * Firestore Security Rules のテスト
 * 実行: npm run test:rules （Firestore エミュレータを起動して実行する）
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';

const OWNER = 'owner_uid';
const PARTNER = 'partner_uid';
const STRANGER = 'stranger_uid';
const INVITE_ID = 'a'.repeat(64);

let env: RulesTestEnvironment;

beforeAll(async () => {
  const host = process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080';
  const [h, p] = host.split(':');
  env = await initializeTestEnvironment({
    projectId: 'demo-futari',
    firestore: { rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8'), host: h, port: Number(p) },
  });
});

afterAll(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
});

function db(uid: string | null): Firestore {
  return (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore() as unknown as Firestore;
}

/** ルールを無視して初期データを投入する */
async function seed(fn: (db: Firestore) => Promise<void>) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await fn(ctx.firestore() as unknown as Firestore);
  });
}

const now = () => Timestamp.now();
const hoursLater = (h: number) => Timestamp.fromMillis(Date.now() + h * 3600_000);

async function seedOwnerData() {
  await seed(async (d) => {
    await setDoc(doc(d, `users/${OWNER}`), { role: 'recorder', displayName: 'A', notify: {}, privacyMode: true, theme: 'system', createdAt: now(), updatedAt: now() });
    await setDoc(doc(d, `users/${OWNER}/meta/cycle`), { cycleLength: 28, periodLength: 5, updatedAt: now() });
    await setDoc(doc(d, `users/${OWNER}/periods/p1`), { start: '2026-11-01', end: '2026-11-05', createdAt: now(), updatedAt: now() });
    await setDoc(doc(d, `users/${OWNER}/body/2026-11-02`), { date: '2026-11-02', flow: 'medium', symptoms: { cramps: 2 }, updatedAt: now() });
    await setDoc(doc(d, `users/${OWNER}/mood/2026-11-02`), { date: '2026-11-02', moods: ['down'], appetite: null, updatedAt: now() });
    await setDoc(doc(d, `users/${OWNER}/memo/2026-11-02`), { date: '2026-11-02', text: 'secret', updatedAt: now() });
  });
}

async function seedShare(status: 'pending' | 'active', scopes = { periods: true, symptoms: true, mood: false, memo: false }) {
  await seed(async (d) => {
    await setDoc(doc(d, `shares/${OWNER}`), {
      ownerUid: OWNER, partnerUid: PARTNER, ownerName: 'A', partnerName: 'B', status,
      scopes, inviteId: INVITE_ID, createdAt: now(), approvedAt: status === 'active' ? now() : null,
    });
  });
}

async function seedInvite(opts: { expiresAt?: Timestamp; useCount?: number } = {}) {
  await seed(async (d) => {
    await setDoc(doc(d, `invites/${INVITE_ID}`), {
      ownerUid: OWNER, ownerName: 'A', createdAt: now(),
      expiresAt: opts.expiresAt ?? hoursLater(24), maxUses: 1, useCount: opts.useCount ?? 0,
    });
  });
}

/** パートナーが招待コードを使う正規の書き込み */
function redeem(d: Firestore, overrides: Record<string, unknown> = {}) {
  const b = writeBatch(d);
  b.update(doc(d, `invites/${INVITE_ID}`), { useCount: 1 });
  b.set(doc(d, `shares/${OWNER}`), {
    ownerUid: OWNER, partnerUid: PARTNER, ownerName: 'A', partnerName: 'B', status: 'pending',
    scopes: { periods: false, symptoms: false, mood: false, memo: false },
    inviteId: INVITE_ID, createdAt: serverTimestamp(), approvedAt: null,
    ...overrides,
  });
  return b.commit();
}

describe('プロフィール', () => {
  const valid = () => ({
    role: 'recorder', displayName: 'A',
    notify: { before3: true, before1: true, ovulation3: false, ovulation: true, start: true, end: true, partnerUpdate: true },
    privacyMode: true, theme: 'system', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  });
  it('本人は作成・取得できる', async () => {
    await assertSucceeds(setDoc(doc(db(OWNER), `users/${OWNER}`), valid()));
    await assertSucceeds(getDoc(doc(db(OWNER), `users/${OWNER}`)));
  });
  it('未ログイン・他人は取得できない', async () => {
    await seedOwnerData();
    await assertFails(getDoc(doc(db(null), `users/${OWNER}`)));
    await assertFails(getDoc(doc(db(STRANGER), `users/${OWNER}`)));
  });
  it('承認済みパートナーでもプロフィールは取得できない', async () => {
    await seedOwnerData();
    await seedShare('active');
    await assertFails(getDoc(doc(db(PARTNER), `users/${OWNER}`)));
  });
  it('不正なフィールドは拒否される', async () => {
    await assertFails(setDoc(doc(db(OWNER), `users/${OWNER}`), { ...valid(), isAdmin: true }));
    await assertFails(setDoc(doc(db(OWNER), `users/${OWNER}`), { ...valid(), role: 'admin' }));
    await assertFails(setDoc(doc(db(OWNER), `users/${OWNER}`), { ...valid(), displayName: 'x'.repeat(41) }));
  });
  it('他人のプロフィールは作成できない', async () => {
    await assertFails(setDoc(doc(db(STRANGER), `users/${OWNER}`), valid()));
  });
});

describe('記録データの書き込み', () => {
  it('本人は妥当な生理記録を作成できる', async () => {
    await assertSucceeds(setDoc(doc(db(OWNER), `users/${OWNER}/periods/x`), { start: '2026-12-01', end: null, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }));
  });
  it('終了日が開始日より前の記録は拒否される', async () => {
    await assertFails(setDoc(doc(db(OWNER), `users/${OWNER}/periods/x`), { start: '2026-12-05', end: '2026-12-01', createdAt: serverTimestamp(), updatedAt: serverTimestamp() }));
  });
  it('日付形式が不正な記録は拒否される', async () => {
    await assertFails(setDoc(doc(db(OWNER), `users/${OWNER}/periods/x`), { start: '2026/12/01', end: null, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }));
  });
  it('クライアント時刻の updatedAt は拒否される', async () => {
    await assertFails(setDoc(doc(db(OWNER), `users/${OWNER}/periods/x`), { start: '2026-12-01', end: null, createdAt: now(), updatedAt: now() }));
  });
  it('体調記録の値を検証する', async () => {
    const ref = doc(db(OWNER), `users/${OWNER}/body/2026-12-01`);
    await assertSucceeds(setDoc(ref, { date: '2026-12-01', flow: 'light', symptoms: { cramps: 1, fatigue: 2 }, updatedAt: serverTimestamp() }));
    await assertFails(setDoc(ref, { date: '2026-12-01', flow: 'light', symptoms: { cramps: 5 }, updatedAt: serverTimestamp() }));
    await assertFails(setDoc(ref, { date: '2026-12-02', flow: 'light', symptoms: {}, updatedAt: serverTimestamp() }));
    await assertFails(setDoc(ref, { date: '2026-12-01', flow: 'lots', symptoms: {}, updatedAt: serverTimestamp() }));
  });
  it('気分は3つまで・既定の値のみ', async () => {
    const ref = doc(db(OWNER), `users/${OWNER}/mood/2026-12-01`);
    await assertSucceeds(setDoc(ref, { date: '2026-12-01', moods: ['good', 'calm'], appetite: 'high', updatedAt: serverTimestamp() }));
    await assertFails(setDoc(ref, { date: '2026-12-01', moods: ['good', 'calm', 'down', 'anxious'], appetite: null, updatedAt: serverTimestamp() }));
    await assertFails(setDoc(ref, { date: '2026-12-01', moods: ['happy'], appetite: null, updatedAt: serverTimestamp() }));
  });
  it('メモは500文字まで', async () => {
    const ref = doc(db(OWNER), `users/${OWNER}/memo/2026-12-01`);
    await assertSucceeds(setDoc(ref, { date: '2026-12-01', text: 'あ'.repeat(500), updatedAt: serverTimestamp() }));
    await assertFails(setDoc(ref, { date: '2026-12-01', text: 'あ'.repeat(501), updatedAt: serverTimestamp() }));
  });
  it('周期設定の範囲を検証する', async () => {
    const ref = doc(db(OWNER), `users/${OWNER}/meta/cycle`);
    await assertSucceeds(setDoc(ref, { cycleLength: 30, periodLength: 6, updatedAt: serverTimestamp() }));
    await assertFails(setDoc(ref, { cycleLength: 90, periodLength: 6, updatedAt: serverTimestamp() }));
    await assertFails(setDoc(doc(db(OWNER), `users/${OWNER}/meta/other`), { cycleLength: 30, periodLength: 6, updatedAt: serverTimestamp() }));
  });
  it('承認済みパートナーでも記録は書き込めない', async () => {
    await seedOwnerData();
    await seedShare('active', { periods: true, symptoms: true, mood: true, memo: true });
    await assertFails(setDoc(doc(db(PARTNER), `users/${OWNER}/periods/y`), { start: '2026-12-01', end: null, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }));
    await assertFails(deleteDoc(doc(db(PARTNER), `users/${OWNER}/periods/p1`)));
    await assertFails(setDoc(doc(db(PARTNER), `users/${OWNER}/memo/2026-12-01`), { date: '2026-12-01', text: 'x', updatedAt: serverTimestamp() }));
  });
});

describe('パートナーの閲覧権限', () => {
  it('第三者は一切読めない', async () => {
    await seedOwnerData();
    await seedShare('active', { periods: true, symptoms: true, mood: true, memo: true });
    await assertFails(getDoc(doc(db(STRANGER), `users/${OWNER}/periods/p1`)));
    await assertFails(getDocs(collection(db(STRANGER), `users/${OWNER}/body`)));
    await assertFails(getDoc(doc(db(null), `users/${OWNER}/periods/p1`)));
  });
  it('承認待ちのパートナーは読めない', async () => {
    await seedOwnerData();
    await seedShare('pending', { periods: true, symptoms: true, mood: true, memo: true });
    await assertFails(getDoc(doc(db(PARTNER), `users/${OWNER}/periods/p1`)));
    await assertFails(getDoc(doc(db(PARTNER), `users/${OWNER}/meta/cycle`)));
  });
  it('承認済みパートナーは許可された項目だけ読める', async () => {
    await seedOwnerData();
    await seedShare('active', { periods: true, symptoms: true, mood: false, memo: false });
    await assertSucceeds(getDocs(collection(db(PARTNER), `users/${OWNER}/periods`)));
    await assertSucceeds(getDoc(doc(db(PARTNER), `users/${OWNER}/meta/cycle`)));
    await assertSucceeds(getDocs(collection(db(PARTNER), `users/${OWNER}/body`)));
    await assertFails(getDocs(collection(db(PARTNER), `users/${OWNER}/mood`)));
    await assertFails(getDoc(doc(db(PARTNER), `users/${OWNER}/memo/2026-11-02`)));
  });
  it('生理記録の共有をOFFにすると周期設定も読めない', async () => {
    await seedOwnerData();
    await seedShare('active', { periods: false, symptoms: true, mood: true, memo: true });
    await assertFails(getDocs(collection(db(PARTNER), `users/${OWNER}/periods`)));
    await assertFails(getDoc(doc(db(PARTNER), `users/${OWNER}/meta/cycle`)));
  });
  it('連携解除後は読めなくなる', async () => {
    await seedOwnerData();
    await seedShare('active');
    await assertSucceeds(getDocs(collection(db(PARTNER), `users/${OWNER}/periods`)));
    await assertSucceeds(deleteDoc(doc(db(OWNER), `shares/${OWNER}`)));
    await assertFails(getDocs(collection(db(PARTNER), `users/${OWNER}/periods`)));
  });
  it('パートナー側から解除しても読めなくなる', async () => {
    await seedOwnerData();
    await seedShare('active');
    await assertSucceeds(deleteDoc(doc(db(PARTNER), `shares/${OWNER}`)));
    await assertFails(getDocs(collection(db(PARTNER), `users/${OWNER}/periods`)));
  });
});

describe('招待コード', () => {
  it('本人は有効な招待を作成できる', async () => {
    await assertSucceeds(setDoc(doc(db(OWNER), `invites/${INVITE_ID}`), {
      ownerUid: OWNER, ownerName: 'A', createdAt: serverTimestamp(), expiresAt: hoursLater(24), maxUses: 1, useCount: 0,
    }));
  });
  it('有効期限が長すぎる・使用回数が不正な招待は作成できない', async () => {
    const base = { ownerUid: OWNER, ownerName: 'A', createdAt: serverTimestamp(), maxUses: 1, useCount: 0 };
    await assertFails(setDoc(doc(db(OWNER), `invites/${INVITE_ID}`), { ...base, expiresAt: hoursLater(48) }));
    await assertFails(setDoc(doc(db(OWNER), `invites/${INVITE_ID}`), { ...base, expiresAt: hoursLater(24), maxUses: 100 }));
    await assertFails(setDoc(doc(db(OWNER), `invites/${INVITE_ID}`), { ...base, expiresAt: hoursLater(24), useCount: -5 }));
  });
  it('ハッシュ形式でない ID や他人名義では作成できない', async () => {
    const data = { ownerUid: OWNER, ownerName: 'A', createdAt: serverTimestamp(), expiresAt: hoursLater(24), maxUses: 1, useCount: 0 };
    await assertFails(setDoc(doc(db(OWNER), `invites/ABCD`), data));
    await assertFails(setDoc(doc(db(STRANGER), `invites/${INVITE_ID}`), data));
  });
  it('招待の一覧取得は他人には許可されない', async () => {
    await seedInvite();
    await assertFails(getDocs(collection(db(STRANGER), 'invites')));
    await assertSucceeds(getDocs(query(collection(db(OWNER), 'invites'), where('ownerUid', '==', OWNER))));
    await assertFails(getDocs(query(collection(db(STRANGER), 'invites'), where('ownerUid', '==', OWNER))));
  });
  it('期限切れの招待は取得できない', async () => {
    await seedInvite({ expiresAt: Timestamp.fromMillis(Date.now() - 1000) });
    await assertFails(getDoc(doc(db(PARTNER), `invites/${INVITE_ID}`)));
  });
  it('有効な招待で連携申請（承認待ち）を作成できる', async () => {
    await seedInvite();
    await assertSucceeds(getDoc(doc(db(PARTNER), `invites/${INVITE_ID}`)));
    await assertSucceeds(redeem(db(PARTNER)));
  });
  it('使用済みの招待は再利用できない', async () => {
    await seedInvite({ useCount: 1 });
    await assertFails(redeem(db(PARTNER)));
  });
  it('期限切れの招待では申請できない', async () => {
    await seedInvite({ expiresAt: Timestamp.fromMillis(Date.now() - 1000) });
    await assertFails(redeem(db(PARTNER)));
  });
  it('招待の使用回数を増やさずに申請はできない', async () => {
    await seedInvite();
    await assertFails(setDoc(doc(db(PARTNER), `shares/${OWNER}`), {
      ownerUid: OWNER, partnerUid: PARTNER, ownerName: 'A', partnerName: 'B', status: 'pending',
      scopes: { periods: false, symptoms: false, mood: false, memo: false },
      inviteId: INVITE_ID, createdAt: serverTimestamp(), approvedAt: null,
    }));
  });
  it('申請者が自分で承認済み・共有ONにすることはできない', async () => {
    await seedInvite();
    await assertFails(redeem(db(PARTNER), { status: 'active' }));
    await assertFails(redeem(db(PARTNER), { scopes: { periods: true, symptoms: true, mood: true, memo: true } }));
  });
  it('既存の共有を招待コードで上書きすることはできない', async () => {
    await seedShare('active');
    await seedInvite();
    await assertFails(redeem(db(STRANGER), { partnerUid: STRANGER }));
  });
  it('自分の招待コードは自分で使えない', async () => {
    await seedInvite();
    const d = db(OWNER);
    const b = writeBatch(d);
    b.update(doc(d, `invites/${INVITE_ID}`), { useCount: 1 });
    b.set(doc(d, `shares/${OWNER}`), {
      ownerUid: OWNER, partnerUid: OWNER, ownerName: 'A', partnerName: 'A', status: 'pending',
      scopes: { periods: false, symptoms: false, mood: false, memo: false },
      inviteId: INVITE_ID, createdAt: serverTimestamp(), approvedAt: null,
    });
    await assertFails(b.commit());
  });
});

describe('共有の承認・変更', () => {
  it('記録者本人は承認できる', async () => {
    await seedShare('pending', { periods: false, symptoms: false, mood: false, memo: false });
    await assertSucceeds(updateDoc(doc(db(OWNER), `shares/${OWNER}`), {
      status: 'active', scopes: { periods: true, symptoms: true, mood: true, memo: false }, approvedAt: serverTimestamp(),
    }));
  });
  it('パートナーは自分で承認・共有項目変更できない', async () => {
    await seedShare('pending', { periods: false, symptoms: false, mood: false, memo: false });
    await assertFails(updateDoc(doc(db(PARTNER), `shares/${OWNER}`), {
      status: 'active', scopes: { periods: true, symptoms: true, mood: true, memo: true }, approvedAt: serverTimestamp(),
    }));
    await seedShare('active');
    await assertFails(updateDoc(doc(db(PARTNER), `shares/${OWNER}`), { scopes: { periods: true, symptoms: true, mood: true, memo: true } }));
  });
  it('記録者でもパートナーを差し替えることはできない', async () => {
    await seedShare('active');
    await assertFails(updateDoc(doc(db(OWNER), `shares/${OWNER}`), { partnerUid: STRANGER }));
  });
  it('第三者は共有情報を読めない', async () => {
    await seedShare('active');
    await assertFails(getDoc(doc(db(STRANGER), `shares/${OWNER}`)));
    await assertFails(getDocs(collection(db(STRANGER), 'shares')));
  });
  it('パートナーは自分宛の共有をクエリで取得できる', async () => {
    await seedShare('active');
    await assertSucceeds(getDocs(query(collection(db(PARTNER), 'shares'), where('partnerUid', '==', PARTNER))));
  });
  it('第三者は共有を削除できない', async () => {
    await seedShare('active');
    await assertFails(deleteDoc(doc(db(STRANGER), `shares/${OWNER}`)));
  });
});

describe('プッシュ通知の購読', () => {
  const sub = () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/x', p256dh: 'k'.repeat(87), auth: 'a'.repeat(22), tz: 'Asia/Tokyo', updatedAt: serverTimestamp() });
  const id = 'b'.repeat(64);
  it('本人は購読を登録・削除できる', async () => {
    await assertSucceeds(setDoc(doc(db(OWNER), `users/${OWNER}/push/${id}`), sub()));
    await assertSucceeds(deleteDoc(doc(db(OWNER), `users/${OWNER}/push/${id}`)));
  });
  it('https 以外の送信先・不正な ID は拒否', async () => {
    await assertFails(setDoc(doc(db(OWNER), `users/${OWNER}/push/${id}`), { ...sub(), endpoint: 'http://evil.example.com/' }));
    await assertFails(setDoc(doc(db(OWNER), `users/${OWNER}/push/abc`), sub()));
  });
  it('パートナー・第三者は購読情報を読み書きできない', async () => {
    await seedShare('active', { periods: true, symptoms: true, mood: true, memo: true });
    await seed(async (d) => {
      await setDoc(doc(d, `users/${OWNER}/push/${id}`), { ...sub(), updatedAt: now() });
    });
    await assertFails(getDoc(doc(db(PARTNER), `users/${OWNER}/push/${id}`)));
    await assertFails(getDocs(collection(db(STRANGER), `users/${OWNER}/push`)));
    await assertFails(setDoc(doc(db(PARTNER), `users/${OWNER}/push/${id}`), sub()));
  });
  it('送信サーバー専用の pushState はクライアントから読み書き不可', async () => {
    await assertFails(getDoc(doc(db(OWNER), `pushState/${OWNER}`)));
    await assertFails(setDoc(doc(db(OWNER), `pushState/${OWNER}`), { last_update: 0 }));
  });
});

describe('データ削除', () => {
  it('本人は自分の記録を削除できる', async () => {
    await seedOwnerData();
    await assertSucceeds(deleteDoc(doc(db(OWNER), `users/${OWNER}/periods/p1`)));
    await assertSucceeds(deleteDoc(doc(db(OWNER), `users/${OWNER}/body/2026-11-02`)));
    await assertSucceeds(deleteDoc(doc(db(OWNER), `users/${OWNER}/mood/2026-11-02`)));
    await assertSucceeds(deleteDoc(doc(db(OWNER), `users/${OWNER}/memo/2026-11-02`)));
    await assertSucceeds(deleteDoc(doc(db(OWNER), `users/${OWNER}/meta/cycle`)));
    await assertSucceeds(deleteDoc(doc(db(OWNER), `users/${OWNER}`)));
  });
  it('他人は記録を削除できない', async () => {
    await seedOwnerData();
    await assertFails(deleteDoc(doc(db(STRANGER), `users/${OWNER}/periods/p1`)));
    await assertFails(deleteDoc(doc(db(STRANGER), `users/${OWNER}`)));
  });
});
