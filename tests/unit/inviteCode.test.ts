import { describe, expect, it } from 'vitest';
import {
  CODE_ALPHABET,
  CODE_LENGTH,
  formatInviteCode,
  generateInviteCode,
  hashInviteCode,
  isValidInviteCode,
  normalizeInviteCode,
} from '../../src/lib/inviteCode';

describe('invite code', () => {
  it('指定長・指定文字種で生成される', () => {
    for (let i = 0; i < 200; i++) {
      const c = generateInviteCode();
      expect(c).toHaveLength(CODE_LENGTH);
      expect([...c].every((ch) => CODE_ALPHABET.includes(ch))).toBe(true);
      expect(isValidInviteCode(c)).toBe(true);
    }
  });

  it('重複しにくい', () => {
    const set = new Set(Array.from({ length: 2000 }, () => generateInviteCode()));
    expect(set.size).toBe(2000);
  });

  it('入力の揺れを正規化する', () => {
    expect(normalizeInviteCode(' abcd-efgh-jkmn ')).toBe('ABCDEFGHJKMN');
    expect(normalizeInviteCode('ＡＢＣＤ２３４５６７８９')).toBe('ABCD23456789');
  });

  it('紛らわしい文字を含むコードは無効', () => {
    expect(isValidInviteCode('ABCD0EFGHJKM')).toBe(false);
    expect(isValidInviteCode('ABCDIEFGHJKM')).toBe(false);
    expect(isValidInviteCode('ABC')).toBe(false);
  });

  it('表示用にハイフン区切りにする', () => {
    expect(formatInviteCode('ABCDEFGHJKMN')).toBe('ABCD-EFGH-JKMN');
  });

  it('ハッシュは決定的で64桁の16進数', async () => {
    const h1 = await hashInviteCode('ABCDEFGHJKMN');
    const h2 = await hashInviteCode('ABCDEFGHJKMN');
    const h3 = await hashInviteCode('ABCDEFGHJKMP');
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });
});
