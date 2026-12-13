/**
 * 保存データ → アプリ内の型への変換と検証。
 * 想定外の値は捨てる（ルールで検証済みでも、クライアント側でも防御的に扱う）。
 */
import { isISODate, type ISODate } from '../lib/date';
import { clampSettings, type CycleSettings } from '../lib/cycle';
import {
  APPETITE_KEYS,
  FLOW_KEYS,
  MAX_MOODS,
  MEMO_MAX,
  MOOD_KEYS,
  SYMPTOM_KEYS,
  type AppetiteKey,
  type FlowKey,
  type MoodKey,
  type SymptomKey,
  type SymptomLevel,
} from '../lib/symptoms';
import {
  DEFAULT_NOTIFY,
  DEFAULT_PROFILE,
  DEFAULT_SCOPES,
  emptyLog,
  type BodyLog,
  type DailyLog,
  type MemoLog,
  type MoodLog,
  type Profile,
  type Share,
  type ShareScopes,
  type StoredPeriod,
} from './types';

type Raw = Record<string, unknown>;

export function toMillis(v: unknown): number | null {
  if (typeof v === 'number') return v;
  if (v && typeof v === 'object' && 'toMillis' in v && typeof (v as { toMillis: unknown }).toMillis === 'function') {
    return (v as { toMillis: () => number }).toMillis();
  }
  return null;
}

export function normalizeProfile(raw: Raw | undefined | null): Profile {
  if (!raw) return { ...DEFAULT_PROFILE };
  const n = (raw.notify ?? {}) as Raw;
  const notify = { ...DEFAULT_NOTIFY };
  for (const k of Object.keys(DEFAULT_NOTIFY) as (keyof typeof DEFAULT_NOTIFY)[]) {
    if (typeof n[k] === 'boolean') notify[k] = n[k] as boolean;
  }
  return {
    role: raw.role === 'recorder' || raw.role === 'partner' ? raw.role : null,
    displayName: typeof raw.displayName === 'string' ? raw.displayName.slice(0, 40) : '',
    notify,
    privacyMode: typeof raw.privacyMode === 'boolean' ? raw.privacyMode : true,
    theme: raw.theme === 'light' || raw.theme === 'dark' ? raw.theme : 'system',
  };
}

export function normalizeSettings(raw: Raw | undefined | null): CycleSettings | null {
  if (!raw) return null;
  return clampSettings({ cycleLength: Number(raw.cycleLength), periodLength: Number(raw.periodLength) });
}

export function normalizePeriod(id: string, raw: Raw): StoredPeriod | null {
  if (!isISODate(raw.start)) return null;
  const end = isISODate(raw.end) && raw.end >= raw.start ? raw.end : null;
  return { id, start: raw.start, end, updatedAt: toMillis(raw.updatedAt), createdAt: toMillis(raw.createdAt) };
}

export function normalizeBody(raw: Raw): BodyLog {
  const s = (raw.symptoms ?? {}) as Raw;
  const symptoms: Partial<Record<SymptomKey, SymptomLevel>> = {};
  for (const k of SYMPTOM_KEYS) {
    const v = s[k];
    if (v === 1 || v === 2) symptoms[k] = v;
  }
  return {
    flow: FLOW_KEYS.includes(raw.flow as FlowKey) ? (raw.flow as FlowKey) : null,
    symptoms,
    updatedAt: toMillis(raw.updatedAt),
  };
}

export function normalizeMood(raw: Raw): MoodLog {
  const list = Array.isArray(raw.moods) ? raw.moods : [];
  const moods = list.filter((m): m is MoodKey => MOOD_KEYS.includes(m as MoodKey)).slice(0, MAX_MOODS);
  return {
    moods,
    appetite: APPETITE_KEYS.includes(raw.appetite as AppetiteKey) ? (raw.appetite as AppetiteKey) : null,
    updatedAt: toMillis(raw.updatedAt),
  };
}

export function normalizeMemo(raw: Raw): MemoLog {
  return { text: typeof raw.text === 'string' ? raw.text.slice(0, MEMO_MAX) : '', updatedAt: toMillis(raw.updatedAt) };
}

export function normalizeScopes(raw: unknown): ShareScopes {
  const r = (raw ?? {}) as Raw;
  return {
    periods: r.periods === true,
    symptoms: r.symptoms === true,
    mood: r.mood === true,
    memo: r.memo === true,
  };
}

export function normalizeShare(raw: Raw): Share | null {
  if (typeof raw.ownerUid !== 'string' || typeof raw.partnerUid !== 'string') return null;
  return {
    ownerUid: raw.ownerUid,
    partnerUid: raw.partnerUid,
    ownerName: typeof raw.ownerName === 'string' ? raw.ownerName : '',
    partnerName: typeof raw.partnerName === 'string' ? raw.partnerName : '',
    status: raw.status === 'active' ? 'active' : 'pending',
    scopes: raw.scopes ? normalizeScopes(raw.scopes) : { ...DEFAULT_SCOPES },
    createdAt: toMillis(raw.createdAt),
    approvedAt: toMillis(raw.approvedAt),
  };
}

/** 3 種類の記録を日付ごとに統合 */
export function mergeLogs(
  body: Map<ISODate, BodyLog>,
  mood: Map<ISODate, MoodLog>,
  memo: Map<ISODate, MemoLog>,
): Map<ISODate, DailyLog> {
  const out = new Map<ISODate, DailyLog>();
  const get = (d: ISODate) => {
    let l = out.get(d);
    if (!l) {
      l = emptyLog(d);
      out.set(d, l);
    }
    return l;
  };
  const bump = (l: DailyLog, t: number | null) => {
    if (t && (!l.updatedAt || t > l.updatedAt)) l.updatedAt = t;
  };
  body.forEach((b, d) => {
    const l = get(d);
    l.flow = b.flow;
    l.symptoms = b.symptoms;
    bump(l, b.updatedAt);
  });
  mood.forEach((m, d) => {
    const l = get(d);
    l.moods = m.moods;
    l.appetite = m.appetite;
    bump(l, m.updatedAt);
  });
  memo.forEach((m, d) => {
    const l = get(d);
    l.memo = m.text;
    bump(l, m.updatedAt);
  });
  return out;
}
