/**
 * 生理周期の集計と予測ロジック（純粋関数のみ。UI・DB に依存しない）
 *
 * 注意: ここで算出する排卵日・妊娠しやすい期間は、一般的な目安
 * （次回予定日の約14日前に排卵、その5日前〜翌日を妊娠しやすい期間）に基づく推定値であり、
 * 避妊や妊娠の可否の判断に使えるものではない。
 */
import { addDays, diffDays, isBetween, type ISODate } from './date';

export interface PeriodRecord {
  id: string;
  start: ISODate;
  /** 未終了（記録中）の場合は null */
  end: ISODate | null;
}

export interface CycleSettings {
  /** 平均周期（日） */
  cycleLength: number;
  /** 平均生理期間（日） */
  periodLength: number;
}

export const CYCLE_LIMITS = { min: 20, max: 45 } as const;
export const PERIOD_LIMITS = { min: 2, max: 10 } as const;
export const DEFAULT_SETTINGS: CycleSettings = { cycleLength: 28, periodLength: 5 };

/** 集計に使う直近の周期数 */
const MAX_SAMPLES = 6;
/** これより短い/長い周期は記録漏れ等の可能性が高いとみなし集計から除外 */
const OUTLIER_MIN = 15;
const OUTLIER_MAX = 60;
/** 終了日が未記録のまま、この日数を超えたら「生理中」とはみなさない */
const OPEN_PERIOD_MAX_DAYS = 14;

export type Reliability = 'settings' | 'high' | 'medium' | 'low';

export interface CycleStats {
  cycleLength: number;
  periodLength: number;
  /** 周期の算出元 */
  source: 'settings' | 'history';
  /** 集計に使った周期の数 */
  sampleCount: number;
  /** 周期の最短・最長（履歴がある場合） */
  minCycle: number | null;
  maxCycle: number | null;
  /** 周期の標準偏差 */
  stdDev: number | null;
  reliability: Reliability;
}

export function clampSettings(s: Partial<CycleSettings> | null | undefined): CycleSettings {
  const cycle = Number(s?.cycleLength);
  const period = Number(s?.periodLength);
  return {
    cycleLength: Number.isFinite(cycle)
      ? Math.min(CYCLE_LIMITS.max, Math.max(CYCLE_LIMITS.min, Math.round(cycle)))
      : DEFAULT_SETTINGS.cycleLength,
    periodLength: Number.isFinite(period)
      ? Math.min(PERIOD_LIMITS.max, Math.max(PERIOD_LIMITS.min, Math.round(period)))
      : DEFAULT_SETTINGS.periodLength,
  };
}

/** 開始日の昇順に並べ、同じ開始日の重複を除く */
export function sortPeriods(periods: PeriodRecord[]): PeriodRecord[] {
  const seen = new Set<string>();
  return [...periods]
    .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0))
    .filter((p) => {
      if (seen.has(p.start)) return false;
      seen.add(p.start);
      return true;
    });
}

export function computeStats(periods: PeriodRecord[], settings: CycleSettings): CycleStats {
  const base = clampSettings(settings);
  const sorted = sortPeriods(periods);

  // 周期長 = 連続する開始日の差
  const cycles: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const len = diffDays(sorted[i - 1].start, sorted[i].start);
    if (len >= OUTLIER_MIN && len <= OUTLIER_MAX) cycles.push(len);
  }
  const recentCycles = cycles.slice(-MAX_SAMPLES);

  // 生理期間 = 終了日 - 開始日 + 1（終了日がある記録のみ）
  const lengths = sorted
    .filter((p) => p.end)
    .map((p) => diffDays(p.start, p.end as ISODate) + 1)
    .filter((n) => n >= 1 && n <= 15)
    .slice(-MAX_SAMPLES);
  const periodLength = lengths.length >= 2 ? Math.round(mean(lengths)) : base.periodLength;

  if (recentCycles.length < 2) {
    return {
      cycleLength: base.cycleLength,
      periodLength: Math.min(PERIOD_LIMITS.max, Math.max(1, periodLength)),
      source: 'settings',
      sampleCount: recentCycles.length,
      minCycle: recentCycles.length ? Math.min(...recentCycles) : null,
      maxCycle: recentCycles.length ? Math.max(...recentCycles) : null,
      stdDev: null,
      reliability: 'settings',
    };
  }

  const avg = mean(recentCycles);
  const sd = stdDev(recentCycles, avg);
  const min = Math.min(...recentCycles);
  const max = Math.max(...recentCycles);
  const range = max - min;

  let reliability: Reliability;
  if (range > 7 || sd > 4) reliability = 'low';
  else if (recentCycles.length < 3 || range > 4) reliability = 'medium';
  else reliability = 'high';

  return {
    cycleLength: Math.round(avg),
    periodLength: Math.min(PERIOD_LIMITS.max, Math.max(1, periodLength)),
    source: 'history',
    sampleCount: recentCycles.length,
    minCycle: min,
    maxCycle: max,
    stdDev: Math.round(sd * 10) / 10,
    reliability,
  };
}

export type Phase = 'menstrual' | 'follicular' | 'ovulatory' | 'luteal' | 'premenstrual' | 'late' | 'unknown';

export interface PredictedCycle {
  start: ISODate;
  end: ISODate;
  ovulation: ISODate;
  fertileStart: ISODate;
  fertileEnd: ISODate;
}

export interface CycleStatus {
  today: ISODate;
  stats: CycleStats;
  /** 最新の生理記録 */
  lastPeriod: PeriodRecord | null;
  /** 今日が生理中（実記録）なら何日目か */
  periodDay: number | null;
  /** 現在の（実記録の）生理 */
  currentPeriod: PeriodRecord | null;
  /** 次回生理予定日 */
  nextStart: ISODate | null;
  /** 次回予定日までの日数（予定日超過は負の値） */
  daysUntilNext: number | null;
  /** 今周期の排卵予測日 */
  ovulation: ISODate | null;
  fertileStart: ISODate | null;
  fertileEnd: ISODate | null;
  phase: Phase;
  /** 今日が周期の何日目か（最新の開始日を1日目とする） */
  cycleDay: number | null;
  /** 終了日未記録のまま長期間経過している生理 */
  staleOpenPeriod: PeriodRecord | null;
}

function predictFrom(start: ISODate, stats: CycleStats): PredictedCycle {
  const ovulation = addDays(start, -14);
  return {
    start,
    end: addDays(start, stats.periodLength - 1),
    ovulation,
    fertileStart: addDays(ovulation, -5),
    fertileEnd: addDays(ovulation, 1),
  };
}

/**
 * 今日時点の状態を求める
 */
export function computeStatus(
  periods: PeriodRecord[],
  settings: CycleSettings,
  todayDate: ISODate,
): CycleStatus {
  const stats = computeStats(periods, settings);
  // 未来日の記録は「状態」の判定に使わない
  const sorted = sortPeriods(periods).filter((p) => p.start <= todayDate);
  const last = sorted.length ? sorted[sorted.length - 1] : null;

  const empty: CycleStatus = {
    today: todayDate,
    stats,
    lastPeriod: last,
    periodDay: null,
    currentPeriod: null,
    nextStart: null,
    daysUntilNext: null,
    ovulation: null,
    fertileStart: null,
    fertileEnd: null,
    phase: 'unknown',
    cycleDay: null,
    staleOpenPeriod: null,
  };
  if (!last) return empty;

  const sinceStart = diffDays(last.start, todayDate); // 0 = 開始日当日
  let currentPeriod: PeriodRecord | null = null;
  let staleOpenPeriod: PeriodRecord | null = null;
  if (last.end) {
    if (isBetween(todayDate, last.start, last.end)) currentPeriod = last;
  } else if (sinceStart < OPEN_PERIOD_MAX_DAYS) {
    currentPeriod = last;
  } else {
    staleOpenPeriod = last;
  }

  const nextStart = addDays(last.start, stats.cycleLength);
  const daysUntilNext = diffDays(todayDate, nextStart);
  const next = predictFrom(nextStart, stats);

  let phase: Phase;
  if (currentPeriod) phase = 'menstrual';
  else if (daysUntilNext < 0) phase = 'late';
  else if (todayDate >= next.fertileStart && todayDate <= next.fertileEnd) phase = 'ovulatory';
  else if (todayDate < next.fertileStart) phase = 'follicular';
  else if (daysUntilNext <= 7) phase = 'premenstrual';
  else phase = 'luteal';

  return {
    ...empty,
    periodDay: currentPeriod ? sinceStart + 1 : null,
    currentPeriod,
    nextStart,
    daysUntilNext,
    ovulation: next.ovulation,
    fertileStart: next.fertileStart,
    fertileEnd: next.fertileEnd,
    phase,
    cycleDay: sinceStart + 1,
    staleOpenPeriod,
  };
}

/**
 * カレンダー表示用に、指定期間内の予測周期を列挙する。
 * 予定日を過ぎても記録がない場合は、今日を起点に表示をずらさず「予定日」をそのまま示す。
 */
export function predictCycles(
  periods: PeriodRecord[],
  settings: CycleSettings,
  todayDate: ISODate,
  rangeEnd: ISODate,
): PredictedCycle[] {
  const stats = computeStats(periods, settings);
  const sorted = sortPeriods(periods).filter((p) => p.start <= todayDate);
  if (!sorted.length) return [];
  const last = sorted[sorted.length - 1];
  const result: PredictedCycle[] = [];

  // 最新周期の排卵予測（すでに過ぎていても今周期分として表示）
  let start = addDays(last.start, stats.cycleLength);
  // 予定日を大きく過ぎた場合は、今日以降の最初の予定日まで進める
  let guard = 0;
  while (diffDays(start, todayDate) > stats.cycleLength && guard++ < 24) {
    start = addDays(start, stats.cycleLength);
  }
  guard = 0;
  while (start <= addDays(rangeEnd, 14) && guard++ < 36) {
    result.push(predictFrom(start, stats));
    start = addDays(start, stats.cycleLength);
  }
  return result;
}

export type DayKind = {
  /** 実際の生理記録の日 */
  actualPeriod: boolean;
  /** 予測の生理期間 */
  predictedPeriod: boolean;
  /** 排卵予測日 */
  ovulation: boolean;
  /** 妊娠しやすいと推定される期間 */
  fertile: boolean;
};

/** 実記録の生理期間に含まれる日の集合（未終了の記録は今日まで or 平均期間まで） */
export function actualPeriodDays(
  periods: PeriodRecord[],
  stats: CycleStats,
  todayDate: ISODate,
): Set<ISODate> {
  const days = new Set<ISODate>();
  for (const p of sortPeriods(periods)) {
    let end: ISODate;
    if (p.end) end = p.end;
    else {
      // 終了未記録: 今日（上限14日）まで実績として扱う
      const limit = addDays(p.start, OPEN_PERIOD_MAX_DAYS - 1);
      end = todayDate < limit ? todayDate : limit;
      if (end < p.start) end = p.start;
    }
    const n = Math.min(diffDays(p.start, end), 30);
    for (let i = 0; i <= n; i++) days.add(addDays(p.start, i));
  }
  void stats;
  return days;
}

export function classifyDays(
  periods: PeriodRecord[],
  settings: CycleSettings,
  todayDate: ISODate,
  rangeStart: ISODate,
  rangeEnd: ISODate,
): Map<ISODate, DayKind> {
  const stats = computeStats(periods, settings);
  const actual = actualPeriodDays(periods, stats, todayDate);
  const predicted = predictCycles(periods, settings, todayDate, rangeEnd);
  const status = computeStatus(periods, settings, todayDate);
  const map = new Map<ISODate, DayKind>();
  const n = diffDays(rangeStart, rangeEnd);
  for (let i = 0; i <= n; i++) {
    const d = addDays(rangeStart, i);
    let predictedPeriod = false;
    let ovulation = false;
    let fertile = false;
    for (const c of predicted) {
      // 予測は「今日以降」だけを予測期間として表示する（過去は実記録のみ）
      if (d >= todayDate && isBetween(d, c.start, c.end)) predictedPeriod = true;
      if (d === c.ovulation) ovulation = true;
      if (isBetween(d, c.fertileStart, c.fertileEnd)) fertile = true;
    }
    // 生理中であれば、予測期間の残りを表示する
    if (status.currentPeriod && !status.currentPeriod.end) {
      const expectedEnd = addDays(status.currentPeriod.start, stats.periodLength - 1);
      if (d > todayDate && d <= expectedEnd) predictedPeriod = true;
    }
    const isActual = actual.has(d);
    map.set(d, {
      actualPeriod: isActual,
      predictedPeriod: predictedPeriod && !isActual,
      ovulation: ovulation && !isActual,
      fertile: fertile && !isActual,
    });
  }
  return map;
}

/** 新しい生理開始日として妥当か（既存記録と重複しないか） */
export function validatePeriod(
  candidate: { start: ISODate; end: ISODate | null },
  others: PeriodRecord[],
  todayDate: ISODate,
): string | null {
  if (candidate.start > todayDate) return '未来の日付は開始日に設定できません';
  if (candidate.end) {
    if (candidate.end < candidate.start) return '終了日は開始日以降にしてください';
    if (candidate.end > todayDate) return '未来の日付は終了日に設定できません';
    if (diffDays(candidate.start, candidate.end) > 14) return '生理期間は15日以内で入力してください';
  }
  const cEnd = candidate.end ?? candidate.start;
  for (const o of others) {
    const oEnd = o.end ?? addDays(o.start, OPEN_PERIOD_MAX_DAYS - 1);
    if (candidate.start <= oEnd && cEnd >= o.start) return '既存の生理記録と期間が重なっています';
  }
  return null;
}

function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function stdDev(xs: number[], m: number): number {
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length);
}
