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

// 公式サイトの表をコピーしたときの形（構造だけを模した架空データ）
test('表をコピーした形：ワイド（見出しの馬番の下に相手と幅）', () => {
  const r = parseOddsPaste('ワイドオッズ（馬番順）\n1\n2\t13.5-15.6\n3\t8.0-9.1\n2\n3\t20.4-22.0\n');
  assert.deepEqual(r.wide, { '1-2': { min: '13.5', max: '15.6' }, '1-3': { min: '8', max: '9.1' }, '2-3': { min: '20.4', max: '22' } });
});

test('表をコピーした形：三連複（「1-2」の下に3頭目とオッズ）', () => {
  const r = parseOddsPaste('3連複オッズ（馬番順）\n1ウマA ページトップへ戻る\n1-2\n3\t1021.4\n4\t96.3\n1-3\n4\t51.0\n');
  assert.deepEqual(r.trio, { '1-2-3': '1021.4', '1-2-4': '96.3', '1-3-4': '51.0' });
  assert.deepEqual(r.wide, {});
});

test('表をコピーした形：出走馬（見出し行で列を合わせる、枠セル欠けにも対応）', async () => {
  const { parseHorsesPaste } = await import('../js/paste-parse.js');
  const text = '枠\t馬番\t馬名\t単勝\t複勝\t性齢\t馬体重\t負担重量\t騎手名\t調教師名\n\t1\tウマA\t4.3\t1.3-1.7\t牡2\t470(0)\t56.0\tA.テスト\t調教 一\n2\tウマB\t36.1\t4.8-8.3\t牝3\t500(0)\t55.0\t騎手 二\t調教 二\n\t3\tウマC\t取消\t\t牡4\t\t57.0\t騎手 三\t調教 三\n';
  const { horses } = parseHorsesPaste(text);
  assert.deepEqual(horses.map((h) => [h.num, h.name, h.jockey, h.winOdds, h.scratched]), [
    [1, 'ウマA', 'A.テスト', '4.3', false],
    [2, 'ウマB', '騎手 二', '36.1', false],
    [3, 'ウマC', '騎手 三', '', true],
  ]);
});

test('手入力の形：馬番 馬名 騎手 単勝', async () => {
  const { parseHorsesPaste } = await import('../js/paste-parse.js');
  const { horses } = parseHorsesPaste('1 サンプル 騎手A 3.4\n2 テスト 12.5\n3 ウマ');
  assert.deepEqual(horses.map((h) => [h.num, h.name, h.jockey, h.winOdds]), [[1, 'サンプル', '騎手A', '3.4'], [2, 'テスト', '', '12.5'], [3, 'ウマ', '', '']]);
});
