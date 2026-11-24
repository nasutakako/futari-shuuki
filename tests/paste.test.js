import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseOddsPaste } from '../js/paste-parse.js';

test('オッズ貼り付け：ワイド（幅・全角・丸数字）と三連複を読み取る', () => {
  const r = parseOddsPaste('ワイド\n1-2 3.4-4.1\n１－３　１２．５～１４．０\n①-④ 5.0\n2 3 6.1 7.0\n1-2-3 45.6\n1-2-4 1,020.5\n5-5 3.0');
  assert.deepEqual(r.wide['1-2'], { min: '3.4', max: '4.1' });
  assert.deepEqual(r.wide['1-3'], { min: '12.5', max: '14' });
  assert.deepEqual(r.wide['1-4'], { min: '5', max: '5' });
  assert.deepEqual(r.wide['2-3'], { min: '6.1', max: '7' });
  assert.equal(r.trio['1-2-3'], '45.6');
  assert.equal(r.trio['1-2-4'], '1020.5');
  assert.equal(r.skipped, 2); // 見出し行と同じ馬番の行
});

test('オッズ貼り付け：モード指定で取り違えない', () => {
  assert.deepEqual(parseOddsPaste('1-2 3.4', 'trio').wide, {});
  assert.deepEqual(parseOddsPaste('1-2-3 45.6', 'wide').trio, {});
});
