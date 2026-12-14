/**
 * デモモード用リポジトリ（端末内 localStorage のみ）
 *
 * Firebase 未設定時に使用する。ログイン・端末間同期・パートナー共有は提供しない。
 * 共有系のメソッドは「利用できない」ことを明示するエラーを返す（動作しているように見せない）。
 */
import type { ISODate } from '../lib/date';
import type { CycleSettings } from '../lib/cycle';
import { AppError, type ErrorHandler, type Repository, type Unsubscribe } from './repository';
import { mergeLogs, normalizeBody, normalizeMemo, normalizeMood, normalizePeriod, normalizeProfile, normalizeSettings } from './normalize';
import type { BodyLog, DailyLog, Invite, LogPatch, MemoLog, MoodLog, Profile, Share, ShareScopes, StoredPeriod } from './types';

const KEY = 'futari-demo-v1';

interface Store {
  profile: Record<string, unknown> | null;
  settings: Record<string, unknown> | null;
  periods: Record<string, Record<string, unknown>>;
  body: Record<string, Record<string, unknown>>;
  mood: Record<string, Record<string, unknown>>;
  memo: Record<string, Record<string, unknown>>;
}

const empty = (): Store => ({ profile: null, settings: null, periods: {}, body: {}, mood: {}, memo: {} });

const notAvailable = () =>
  new AppError('デモモードではパートナー共有は利用できません。Firebase を設定した本番モードでご利用ください。', 'demo');

export class LocalRepository implements Repository {
  readonly mode = 'demo' as const;
  readonly supportsSharing = false;
  private listeners = new Set<() => void>();

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', (e) => {
        if (e.key === KEY) this.emit();
      });
    }
  }

  private read(): Store {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return empty();
      return { ...empty(), ...(JSON.parse(raw) as Partial<Store>) };
    } catch {
      return empty();
    }
  }

  private write(fn: (s: Store) => void) {
    const s = this.read();
    fn(s);
    try {
      localStorage.setItem(KEY, JSON.stringify(s));
    } catch {
      throw new AppError('端末の保存容量が不足しているため保存できませんでした。', 'quota');
    }
    this.emit();
  }

  private emit() {
    this.listeners.forEach((l) => l());
  }

  private watch(fn: () => void): Unsubscribe {
    const l = () => fn();
    this.listeners.add(l);
    queueMicrotask(l);
    return () => this.listeners.delete(l);
  }

  subscribeProfile(_uid: string, cb: (p: Profile | null) => void, _onError: ErrorHandler): Unsubscribe {
    return this.watch(() => {
      const p = this.read().profile;
      cb(p ? normalizeProfile(p) : null);
    });
  }

  async saveProfile(_uid: string, profile: Profile): Promise<void> {
    this.write((s) => {
      s.profile = { ...profile, displayName: profile.displayName.slice(0, 40), updatedAt: Date.now() };
    });
  }

  subscribeCycleSettings(_uid: string, cb: (s: CycleSettings | null) => void): Unsubscribe {
    return this.watch(() => cb(normalizeSettings(this.read().settings)));
  }

  subscribePeriods(_uid: string, cb: (p: StoredPeriod[]) => void): Unsubscribe {
    return this.watch(() => {
      const list = Object.entries(this.read().periods)
        .map(([id, raw]) => normalizePeriod(id, raw))
        .filter((p): p is StoredPeriod => !!p)
        .sort((a, b) => (a.start < b.start ? -1 : 1));
      cb(list);
    });
  }

  subscribeLogs(
    _uid: string,
    _scopes: Pick<ShareScopes, 'symptoms' | 'mood' | 'memo'>,
    since: ISODate,
    cb: (logs: Map<ISODate, DailyLog>) => void,
  ): Unsubscribe {
    return this.watch(() => {
      const s = this.read();
      const body = new Map<ISODate, BodyLog>();
      const mood = new Map<ISODate, MoodLog>();
      const memo = new Map<ISODate, MemoLog>();
      for (const [d, raw] of Object.entries(s.body)) if (d >= since) body.set(d, normalizeBody(raw));
      for (const [d, raw] of Object.entries(s.mood)) if (d >= since) mood.set(d, normalizeMood(raw));
      for (const [d, raw] of Object.entries(s.memo)) if (d >= since) memo.set(d, normalizeMemo(raw));
      cb(mergeLogs(body, mood, memo));
    });
  }

  async saveCycleSettings(_uid: string, st: CycleSettings): Promise<void> {
    this.write((s) => {
      s.settings = { ...st, updatedAt: Date.now() };
    });
  }

  async addPeriod(_uid: string, start: ISODate, end: ISODate | null): Promise<string> {
    const id = crypto.randomUUID();
    this.write((s) => {
      s.periods[id] = { start, end, createdAt: Date.now(), updatedAt: Date.now() };
    });
    return id;
  }

  async updatePeriod(_uid: string, id: string, start: ISODate, end: ISODate | null): Promise<void> {
    this.write((s) => {
      const prev = s.periods[id];
      if (!prev) throw new AppError('記録が見つかりません。', 'not-found');
      s.periods[id] = { ...prev, start, end, updatedAt: Date.now() };
    });
  }

  async deletePeriod(_uid: string, id: string): Promise<void> {
    this.write((s) => {
      delete s.periods[id];
    });
  }

  async saveLog(_uid: string, date: ISODate, patch: LogPatch): Promise<void> {
    this.write((s) => {
      const target = s[patch.kind];
      let isEmpty: boolean;
      if (patch.kind === 'body') isEmpty = !patch.data.flow && !Object.values(patch.data.symptoms).some(Boolean);
      else if (patch.kind === 'mood') isEmpty = !patch.data.moods.length && !patch.data.appetite;
      else isEmpty = !patch.data.text.trim();
      if (isEmpty) delete target[date];
      else target[date] = { date, ...patch.data, updatedAt: Date.now() };
    });
  }

  subscribeOwnShare(_uid: string, cb: (s: Share | null) => void): Unsubscribe {
    queueMicrotask(() => cb(null));
    return () => {};
  }
  subscribeSharesAsPartner(_uid: string, cb: (s: Share[]) => void): Unsubscribe {
    queueMicrotask(() => cb([]));
    return () => {};
  }
  subscribeInvites(_uid: string, cb: (i: Invite[]) => void): Unsubscribe {
    queueMicrotask(() => cb([]));
    return () => {};
  }
  async createInvite(): Promise<{ code: string; expiresAt: number }> {
    throw notAvailable();
  }
  async revokeInvite(): Promise<void> {
    throw notAvailable();
  }
  async redeemInvite(): Promise<{ ownerName: string }> {
    throw notAvailable();
  }
  async approveShare(): Promise<void> {
    throw notAvailable();
  }
  async updateScopes(): Promise<void> {
    throw notAvailable();
  }
  async deleteShare(): Promise<void> {
    throw notAvailable();
  }

  async savePushSubscription(): Promise<void> {
    throw new AppError('デモモードではプッシュ通知を利用できません。', 'demo');
  }
  async deletePushSubscription(): Promise<void> {}

  async deleteAllRecords(): Promise<void> {
    this.write((s) => {
      s.settings = null;
      s.periods = {};
      s.body = {};
      s.mood = {};
      s.memo = {};
    });
  }

  async deleteAllUserData(): Promise<void> {
    localStorage.removeItem(KEY);
    this.emit();
  }

  async clearLocalCache(): Promise<void> {}
}
