import { describe, expect, it } from 'vitest';
import {
  classifyDays,
  clampSettings,
  computeStats,
  computeStatus,
  predictCycles,
  validatePeriod,
  type PeriodRecord,
} from '../../src/lib/cycle';
import { addDays, diffDays, isISODate } from '../../src/lib/date';

const S = { cycleLength: 28, periodLength: 5 };
const p = (id: string, start: string, end: string | null = null): PeriodRecord => ({ id, start, end });

/** 指定間隔で開始日を並べた記録を作る */
function series(first: string, gaps: number[], len = 5): PeriodRecord[] {
  const out: PeriodRecord[] = [];
  let d = first;
  out.push(p('0', d, addDays(d, len - 1)));
  gaps.forEach((g, i) => {
    d = addDays(d, g);
    out.push(p(String(i + 1), d, addDays(d, len - 1)));
  });
  return out;
}

describe('date utils', () => {
  it('うるう年・月末を正しく扱う', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(diffDays('2026-03-01', '2026-03-31')).toBe(30);
    expect(isISODate('2026-02-30')).toBe(false);
    expect(isISODate('2028-02-29')).toBe(true);
    expect(isISODate('2026-1-01')).toBe(false);
  });
});

describe('clampSettings', () => {
  it('範囲外の値を丸める', () => {
    expect(clampSettings({ cycleLength: 100, periodLength: 0 })).toEqual({ cycleLength: 45, periodLength: 2 });
    expect(clampSettings(null)).toEqual({ cycleLength: 28, periodLength: 5 });
  });
});

describe('computeStats', () => {
  it('記録がない場合は初期設定を使う', () => {
    const s = computeStats([], { cycleLength: 30, periodLength: 6 });
    expect(s).toMatchObject({ cycleLength: 30, periodLength: 6, source: 'settings', reliability: 'settings' });
  });

  it('周期が1つだけなら初期設定を使う', () => {
    const s = computeStats(series('2026-01-01', [32]), S);
    expect(s.source).toBe('settings');
    expect(s.cycleLength).toBe(28);
  });

  it('2周期以上で平均周期を算出する', () => {
    const s = computeStats(series('2026-01-01', [30, 31, 29]), S);
    expect(s.source).toBe('history');
    expect(s.cycleLength).toBe(30);
    expect(s.reliability).toBe('high');
    expect(s.sampleCount).toBe(3);
  });

  it('記録済みの生理期間から平均期間を算出する', () => {
    const s = computeStats(series('2026-01-01', [28, 28], 7), S);
    expect(s.periodLength).toBe(7);
  });

  it('ばらつきが大きいと精度低とする', () => {
    const s = computeStats(series('2026-01-01', [24, 35, 26, 38]), S);
    expect(s.reliability).toBe('low');
    expect(s.minCycle).toBe(24);
    expect(s.maxCycle).toBe(38);
  });

  it('記録漏れと思われる極端な周期は除外する', () => {
    // 58日は含むが 70日（記録漏れ）は除外
    const s = computeStats(series('2026-01-01', [28, 70, 28, 29]), S);
    expect(s.sampleCount).toBe(3);
    expect(s.cycleLength).toBe(28);
  });

  it('直近6周期のみ使う', () => {
    const s = computeStats(series('2025-01-01', [40, 40, 40, 28, 28, 28, 28, 28, 28]), S);
    expect(s.cycleLength).toBe(28);
    expect(s.sampleCount).toBe(6);
  });

  it('入力順に依存しない', () => {
    const recs = series('2026-01-01', [30, 31, 29]).reverse();
    expect(computeStats(recs, S).cycleLength).toBe(30);
  });
});

describe('computeStatus', () => {
  it('記録なしは unknown', () => {
    const st = computeStatus([], S, '2026-12-13');
    expect(st.phase).toBe('unknown');
    expect(st.nextStart).toBeNull();
  });

  it('生理中は何日目かを返す', () => {
    const st = computeStatus([p('a', '2026-12-11')], S, '2026-12-13');
    expect(st.phase).toBe('menstrual');
    expect(st.periodDay).toBe(3);
    expect(st.nextStart).toBe('2027-01-08');
    expect(st.daysUntilNext).toBe(26);
  });

  it('終了日を過ぎたら生理中ではない', () => {
    const st = computeStatus([p('a', '2026-12-01', '2026-12-05')], S, '2026-12-06');
    expect(st.periodDay).toBeNull();
    expect(st.phase).toBe('follicular');
  });

  it('次回予定日・排卵予測日・妊娠しやすい期間を返す', () => {
    const st = computeStatus([p('a', '2026-12-01', '2026-12-05')], S, '2026-12-13');
    expect(st.nextStart).toBe('2026-12-29');
    expect(st.ovulation).toBe('2026-12-15');
    expect(st.fertileStart).toBe('2026-12-10');
    expect(st.fertileEnd).toBe('2026-12-16');
    expect(st.phase).toBe('ovulatory');
    expect(st.cycleDay).toBe(13);
  });

  it('予定日7日前以内は生理前', () => {
    const st = computeStatus([p('a', '2026-12-01', '2026-12-05')], S, '2026-12-24');
    expect(st.phase).toBe('premenstrual');
    expect(st.daysUntilNext).toBe(5);
  });

  it('黄体期', () => {
    const st = computeStatus([p('a', '2026-12-01', '2026-12-05')], S, '2026-12-19');
    expect(st.phase).toBe('luteal');
  });

  it('予定日を過ぎると late・残り日数は負', () => {
    const st = computeStatus([p('a', '2026-11-01', '2026-11-05')], S, '2026-12-03');
    expect(st.phase).toBe('late');
    expect(st.daysUntilNext).toBe(-4);
  });

  it('終了日未記録のまま14日以上経過したら生理中とみなさない', () => {
    const st = computeStatus([p('a', '2026-11-25')], S, '2026-12-13');
    expect(st.periodDay).toBeNull();
    expect(st.staleOpenPeriod?.id).toBe('a');
  });

  it('未来日の記録は状態判定に使わない', () => {
    const st = computeStatus([p('a', '2026-12-01', '2026-12-05'), p('b', '2026-12-20')], S, '2026-12-13');
    expect(st.lastPeriod?.id).toBe('a');
  });
});

describe('predictCycles / classifyDays', () => {
  it('将来の予測周期を列挙する', () => {
    const c = predictCycles([p('a', '2026-12-01', '2026-12-05')], S, '2026-12-13', '2027-03-31');
    expect(c[0].start).toBe('2026-12-29');
    expect(c[1].start).toBe('2027-01-26');
    expect(c.every((x, i) => i === 0 || diffDays(c[i - 1].start, x.start) === 28)).toBe(true);
  });

  it('実記録と予測を区別する', () => {
    const m = classifyDays([p('a', '2026-12-01', '2026-12-05')], S, '2026-12-13', '2026-12-01', '2027-01-31');
    expect(m.get('2026-12-03')).toMatchObject({ actualPeriod: true, predictedPeriod: false });
    expect(m.get('2026-12-15')).toMatchObject({ ovulation: true, fertile: true, actualPeriod: false });
    expect(m.get('2026-12-29')).toMatchObject({ predictedPeriod: true, actualPeriod: false });
    expect(m.get('2027-01-02')).toMatchObject({ predictedPeriod: true });
    expect(m.get('2027-01-03')).toMatchObject({ predictedPeriod: false });
  });

  it('過去日は予測の生理期間として表示しない', () => {
    const m = classifyDays([p('a', '2026-11-01', '2026-11-05')], S, '2026-12-13', '2026-11-25', '2026-12-31');
    expect(m.get('2026-11-29')?.predictedPeriod).toBe(false);
  });

  it('生理中は平均期間の残りを予測として表示', () => {
    const m = classifyDays([p('a', '2026-12-12')], S, '2026-12-13', '2026-12-10', '2026-12-20');
    expect(m.get('2026-12-12')?.actualPeriod).toBe(true);
    expect(m.get('2026-12-13')?.actualPeriod).toBe(true);
    expect(m.get('2026-12-14')).toMatchObject({ actualPeriod: false, predictedPeriod: true });
    expect(m.get('2026-12-16')?.predictedPeriod).toBe(true);
    expect(m.get('2026-12-17')?.predictedPeriod).toBe(false);
  });
});

describe('validatePeriod', () => {
  const existing = [p('a', '2026-11-01', '2026-11-05')];
  it('妥当な記録を受け付ける', () => {
    expect(validatePeriod({ start: '2026-12-01', end: '2026-12-05' }, existing, '2026-12-13')).toBeNull();
  });
  it('未来日・逆転・重複・長すぎる期間を拒否する', () => {
    expect(validatePeriod({ start: '2026-12-20', end: null }, existing, '2026-12-13')).toMatch(/未来/);
    expect(validatePeriod({ start: '2026-12-05', end: '2026-12-01' }, existing, '2026-12-13')).toMatch(/以降/);
    expect(validatePeriod({ start: '2026-11-04', end: '2026-11-08' }, existing, '2026-12-13')).toMatch(/重な/);
    expect(validatePeriod({ start: '2026-11-10', end: '2026-11-30' }, existing, '2026-12-13')).toMatch(/15日/);
  });
});
