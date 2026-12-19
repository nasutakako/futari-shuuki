/**
 * 通知の判定ロジック
 * - notifyEvent: 記録者の操作（生理開始・終了・体調更新）を承認済みパートナーへ通知
 * - runReminders: 生理予定日の3日前・前日、排卵予測日の3日前・当日のリマインド（定期実行）
 *
 * 共有設定（scopes）・相手の通知設定・プライバシーモードをサーバー側で確認してから送る。
 * 通知本文には具体的な記録内容（症状・メモ等）を含めない。
 */
import { computeStatus, clampSettings, DEFAULT_SETTINGS, type PeriodRecord } from '../../src/lib/cycle';
import { diffDays } from '../../src/lib/date';
import { DEFAULT_NOTIFY } from '../../src/data/types';
import type { FirestoreClient, Doc } from './firestore';
import { sendPush, type PushMessage, type VapidKeys } from './webpush';

export type EventKind = 'start' | 'end' | 'update';
export type Scope = 'periods' | 'symptoms' | 'mood' | 'memo';

export interface Deps {
  db: FirestoreClient;
  vapid: VapidKeys;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

const GENERIC: Omit<PushMessage, 'tag'> = { title: 'ルナリズム', body: '新しいお知らせがあります' };
/** 同じ種類の通知の最短間隔 */
const THROTTLE_MS: Record<EventKind, number> = { start: 10 * 60_000, end: 10 * 60_000, update: 10 * 60_000 };
const PREF_KEY: Record<EventKind, keyof typeof DEFAULT_NOTIFY> = { start: 'start', end: 'end', update: 'partnerUpdate' };

function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

function prefs(user: Doc | null) {
  const notify = (user?.data.notify ?? {}) as Record<string, unknown>;
  return {
    role: user?.data.role,
    privacyMode: bool(user?.data.privacyMode, true),
    notify: (k: keyof typeof DEFAULT_NOTIFY) => bool(notify[k], DEFAULT_NOTIFY[k]),
  };
}

/** uid の全端末に送信し、無効になった購読は削除する */
async function sendToUser(deps: Deps, uid: string, message: PushMessage): Promise<number> {
  const subs = await deps.db.list(`users/${uid}/push`);
  let sent = 0;
  await Promise.all(
    subs.map(async (s) => {
      const { endpoint, p256dh, auth } = s.data as Record<string, string>;
      if (typeof endpoint !== 'string' || typeof p256dh !== 'string' || typeof auth !== 'string') return;
      try {
        const r = await sendPush({ endpoint, p256dh, auth }, message, deps.vapid, deps.fetchImpl);
        if (r === 'gone') await deps.db.delete(s.path);
        if (r === 'ok') sent++;
      } catch {
        // 個別の端末への送信失敗は他の端末に影響させない
      }
    }),
  );
  return sent;
}

export interface NotifyResult {
  sent: number;
  skipped?: 'no-share' | 'scope' | 'pref' | 'throttled';
}

const SCOPE_LABEL: Record<Scope, string> = { periods: '生理日', symptoms: '体調', mood: '気分', memo: 'メモ' };
function updatedLabel(scopes: Scope[]): string {
  return scopes.length ? scopes.map((x) => SCOPE_LABEL[x]).join('・') : '記録';
}

export async function notifyEvent(deps: Deps, ownerUid: string, kind: EventKind, scopes: Scope[]): Promise<NotifyResult> {
  const now = deps.now?.() ?? Date.now();
  const share = await deps.db.get(`shares/${ownerUid}`);
  if (!share || share.data.status !== 'active' || typeof share.data.partnerUid !== 'string') return { sent: 0, skipped: 'no-share' };

  // 共有されていない項目の更新は通知しない（更新があった事実も伝えない）
  const shared = (share.data.scopes ?? {}) as Record<string, unknown>;
  const required: Scope[] = kind === 'update' ? scopes.filter((s) => s !== 'periods') : ['periods'];
  if (!required.length || !required.some((s) => shared[s] === true)) return { sent: 0, skipped: 'scope' };

  const partnerUid = share.data.partnerUid;
  const partner = prefs(await deps.db.get(`users/${partnerUid}`));
  if (!partner.notify(PREF_KEY[kind])) return { sent: 0, skipped: 'pref' };

  // 連続送信の抑制（クライアントには読み書きできないサーバー専用ドキュメント）
  const statePath = `pushState/${ownerUid}`;
  const state = (await deps.db.get(statePath))?.data ?? {};
  const last = Number(state[`last_${kind}`] ?? 0);
  if (now - last < THROTTLE_MS[kind]) return { sent: 0, skipped: 'throttled' };
  await deps.db.set(statePath, { ...state, [`last_${kind}`]: now, updatedAt: now });

  const name = typeof share.data.ownerName === 'string' && share.data.ownerName ? share.data.ownerName : 'パートナー';
  const detailed: Record<EventKind, Omit<PushMessage, 'tag'>> = {
    start: { title: `${name}さんの生理が始まりました`, body: 'アプリで確認できます。' },
    end: { title: `${name}さんの生理が終わりました`, body: 'アプリで確認できます。' },
    update: { title: `${name}さんが${updatedLabel(required.filter((x) => shared[x] === true))}を更新しました`, body: 'アプリで確認できます。' },
  };
  const msg = partner.privacyMode ? GENERIC : detailed[kind];
  return { sent: await sendToUser(deps, partnerUid, { ...msg, tag: partner.privacyMode ? 'futari' : `futari-${kind}` }) };
}

/** タイムゾーンでの現地日付・時刻 */
export function localParts(nowMs: number, tz: string): { date: string; hour: number } {
  let zone = tz;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
  } catch {
    zone = 'Asia/Tokyo';
  }
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(nowMs))
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

/**
 * 予定日リマインド。毎時実行し、各ユーザーの現地時刻が reminderHour のときだけ判定する。
 */
export async function runReminders(deps: Deps, reminderHour: number): Promise<{ checked: number; sent: number }> {
  const now = deps.now?.() ?? Date.now();
  const subs = await deps.db.query('push', { allDescendants: true });
  // 購読のあるユーザーごとにまとめる（path: users/{uid}/push/{id}）
  const tzByUid = new Map<string, string>();
  for (const s of subs) {
    const uid = s.path.split('/')[1];
    if (!tzByUid.has(uid)) tzByUid.set(uid, typeof s.data.tz === 'string' ? s.data.tz : 'Asia/Tokyo');
  }

  let checked = 0;
  let sent = 0;
  for (const [uid, tz] of tzByUid) {
    const local = localParts(now, tz);
    if (local.hour !== reminderHour) continue;
    try {
      const userDoc = await deps.db.get(`users/${uid}`);
      const p = prefs(userDoc);
      if (!(['before3', 'before1', 'ovulation3', 'ovulation'] as const).some((k) => p.notify(k))) continue;

      // 表示対象: 記録者は自分、パートナーは承認済みで生理日の共有がある相手
      let subjectUid: string | null = null;
      let subjectName = '';
      if (p.role === 'recorder') subjectUid = uid;
      else if (p.role === 'partner') {
        const shares = await deps.db.query('shares', { where: [['partnerUid', uid], ['status', 'active']] });
        const s = shares.find((x) => (x.data.scopes as Record<string, unknown> | undefined)?.periods === true);
        if (s) {
          subjectUid = s.id;
          subjectName = typeof s.data.ownerName === 'string' ? s.data.ownerName : '';
        }
      }
      if (!subjectUid) continue;
      checked++;

      const periods: PeriodRecord[] = (await deps.db.list(`users/${subjectUid}/periods`))
        .filter((d) => typeof d.data.start === 'string')
        .map((d) => ({ id: d.id, start: d.data.start as string, end: typeof d.data.end === 'string' ? (d.data.end as string) : null }));
      const cycleDoc = await deps.db.get(`users/${subjectUid}/meta/cycle`);
      const settings = cycleDoc ? clampSettings(cycleDoc.data as { cycleLength: number; periodLength: number }) : DEFAULT_SETTINGS;
      const status = computeStatus(periods, settings, local.date);
      if (!status.nextStart || status.currentPeriod || status.daysUntilNext === null) continue;

      const untilOv = status.ovulation ? diffDays(local.date, status.ovulation) : null;
      const which =
        status.daysUntilNext === 3 && p.notify('before3')
          ? 'before3'
          : status.daysUntilNext === 1 && p.notify('before1')
            ? 'before1'
            : untilOv === 3 && p.notify('ovulation3')
              ? 'ovulation3'
              : untilOv === 0 && p.notify('ovulation')
                ? 'ovulation'
                : null;
      if (!which) continue;

      // 1 日 1 回まで
      const statePath = `pushState/${uid}`;
      const state = (await deps.db.get(statePath))?.data ?? {};
      const key = `${local.date}:${which}`;
      if (state.lastReminder === key) continue;
      await deps.db.set(statePath, { ...state, lastReminder: key, updatedAt: now });

      const who = subjectUid === uid ? '' : `${subjectName || 'パートナー'}さんの`;
      const msg = p.privacyMode
        ? GENERIC
        : which === 'before3' || which === 'before1'
          ? { title: `${who}生理予定日の${which === 'before3' ? '3日前' : '前日'}です`, body: '予定日はあくまで目安です。' }
          : {
              title: which === 'ovulation3' ? `${who}排卵予測日の3日前です` : `今日は${who}排卵予測日です`,
              body: '予測は目安です。避妊・妊娠の判断には使えません。',
            };
      sent += await sendToUser(deps, uid, { ...msg, tag: p.privacyMode ? 'futari' : 'futari-reminder' });
    } catch {
      // 1 ユーザーの失敗で全体を止めない（内容はログに出さない）
    }
  }
  return { checked, sent };
}

/** 連続送信抑制用の状態は短期間だけ必要なため、2 日以上更新のないものを削除する */
export async function cleanupState(deps: Deps): Promise<number> {
  const now = deps.now?.() ?? Date.now();
  const docs = await deps.db.list('pushState');
  let removed = 0;
  for (const d of docs) {
    if (Number(d.data.updatedAt ?? 0) < now - 2 * 86_400_000) {
      await deps.db.delete(d.path);
      removed++;
    }
  }
  return removed;
}
