import type { ISODate } from '../lib/date';
import type { CycleSettings, PeriodRecord } from '../lib/cycle';
import type { AppetiteKey, FlowKey, MoodKey, SymptomKey, SymptomLevel } from '../lib/symptoms';

export type Role = 'recorder' | 'partner';
export type ThemePref = 'system' | 'light' | 'dark';

export interface NotifyPrefs {
  before3: boolean;
  before1: boolean;
  /** 排卵予測日の3日前 */
  ovulation3: boolean;
  /** 排卵予測日当日 */
  ovulation: boolean;
  start: boolean;
  end: boolean;
  partnerUpdate: boolean;
}

export interface Profile {
  role: Role | null;
  displayName: string;
  notify: NotifyPrefs;
  /** true の場合、OS 通知に生理に関する具体的な文言を出さない */
  privacyMode: boolean;
  theme: ThemePref;
}

export const DEFAULT_NOTIFY: NotifyPrefs = {
  before3: true,
  before1: true,
  ovulation3: false,
  ovulation: false,
  start: true,
  end: true,
  partnerUpdate: true,
};

export const DEFAULT_PROFILE: Profile = {
  role: null,
  displayName: '',
  notify: DEFAULT_NOTIFY,
  privacyMode: true,
  theme: 'system',
};

/** パートナーに共有する項目 */
export interface ShareScopes {
  /** 生理記録・予測 */
  periods: boolean;
  /** 経血量・体の症状 */
  symptoms: boolean;
  /** 気分・食欲 */
  mood: boolean;
  /** 自由記述メモ */
  memo: boolean;
}

export const DEFAULT_SCOPES: ShareScopes = { periods: true, symptoms: true, mood: true, memo: false };

export type ShareStatus = 'pending' | 'active';

export interface Share {
  ownerUid: string;
  partnerUid: string;
  ownerName: string;
  partnerName: string;
  status: ShareStatus;
  scopes: ShareScopes;
  createdAt: number | null;
  approvedAt: number | null;
}

export interface Invite {
  id: string;
  expiresAt: number;
  maxUses: number;
  useCount: number;
  createdAt: number | null;
}

/** 体の記録（経血量・症状） */
export interface BodyLog {
  flow: FlowKey | null;
  symptoms: Partial<Record<SymptomKey, SymptomLevel>>;
  updatedAt: number | null;
}

/** 気分の記録 */
export interface MoodLog {
  moods: MoodKey[];
  appetite: AppetiteKey | null;
  updatedAt: number | null;
}

export interface MemoLog {
  text: string;
  updatedAt: number | null;
}

/** 1日分の記録（画面表示用に統合したもの） */
export interface DailyLog {
  date: ISODate;
  flow: FlowKey | null;
  symptoms: Partial<Record<SymptomKey, SymptomLevel>>;
  moods: MoodKey[];
  appetite: AppetiteKey | null;
  memo: string;
  updatedAt: number | null;
}

export type LogPatch =
  | { kind: 'body'; data: Omit<BodyLog, 'updatedAt'> }
  | { kind: 'mood'; data: Omit<MoodLog, 'updatedAt'> }
  | { kind: 'memo'; data: Omit<MemoLog, 'updatedAt'> };

export interface StoredPeriod extends PeriodRecord {
  updatedAt: number | null;
  createdAt: number | null;
}

export interface SubjectData {
  settings: CycleSettings | null;
  periods: StoredPeriod[];
  logs: Map<ISODate, DailyLog>;
}

export function emptyLog(date: ISODate): DailyLog {
  return { date, flow: null, symptoms: {}, moods: [], appetite: null, memo: '', updatedAt: null };
}

export function hasLogContent(log: DailyLog | undefined | null): boolean {
  if (!log) return false;
  return (
    !!log.flow ||
    Object.values(log.symptoms).some((v) => (v ?? 0) > 0) ||
    log.moods.length > 0 ||
    !!log.appetite ||
    log.memo.trim().length > 0
  );
}
