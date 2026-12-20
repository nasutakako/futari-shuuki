import { describe, expect, it } from 'vitest';
import { PHASES, learnOfDay } from '../../src/lib/phases';
import type { Phase } from '../../src/lib/cycle';

describe('豆知識', () => {
  it('すべての段階に1件以上あり、日ごとに順番に切り替わる', () => {
    for (const k of Object.keys(PHASES) as Phase[]) {
      expect(PHASES[k].learn.length).toBeGreaterThan(0);
      expect(learnOfDay(k, null)).toBe(PHASES[k].learn[0]);
    }
    const list = PHASES.premenstrual.learn;
    expect(learnOfDay('premenstrual', 2)).toBe(list[1]);
    expect(learnOfDay('premenstrual', list.length + 1)).toBe(list[0]);
  });
});
