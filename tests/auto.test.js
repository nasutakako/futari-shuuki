import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoEvaluate, autoEvaluateRace, runScore } from '../js/auto-eval.js';
import { sanitizeRead } from '../js/ai-read.js';

const run = (o) => ({ date: '2026-10-01', venue: '東京', distance: 1600, surface: '芝', field: 16, going: '良', corners: [5, 5], ...o });

test('1走の内容点：勝ち・僅差は高く、大差は低く、中止は不明', () => {
  assert.ok(runScore(run({ place: 1, margin: -0.3 })) > runScore(run({ place: 5, margin: 0.4 })));
  assert.ok(runScore(run({ place: 12, margin: 2.0 })) < 2);
  assert.equal(runScore(run({ place: null, placeText: '中止' })), null);
});

test('近走がない馬は評価しない（推測で埋めない）', () => {
  const r = autoEvaluate({ past: [] }, { distance: 1600, surface: '芝', venue: '東京' });
  assert.deepEqual(Object.values(r.ratings), [null, null, null, null, null]);
  assert.equal(r.style, '');
});

test('距離・コースの近走がなければその項目は不明', () => {
  const r = autoEvaluate({ past: [run({ place: 2, margin: 0.1, distance: 2400, venue: '京都' })] }, { distance: 1200, surface: 'ダート', venue: '東京' });
  assert.equal(r.ratings.distance, null);
  assert.equal(r.ratings.course, null);
  assert.ok(r.ratings.form >= 4);
});

test('脚質：最初のコーナーで先頭なら逃げ、後方なら追込', () => {
  assert.equal(autoEvaluate({ past: [run({ place: 1, margin: -0.1, corners: [1, 1] }), run({ place: 3, margin: 0.2, corners: [1, 1] })] }, {}).style, '逃げ');
  assert.equal(autoEvaluate({ past: [run({ place: 4, margin: 0.5, corners: [15, 14] })] }, {}).style, '追込');
});

test('レース内で比べる：内容が良い馬ほど評価が高い', () => {
  const horses = [
    { num: 1, past: [run({ place: 1, margin: -0.2 }), run({ place: 2, margin: 0.1 })] },
    { num: 2, past: [run({ place: 6, margin: 0.8 }), run({ place: 7, margin: 1.0 })] },
    { num: 3, past: [run({ place: 14, margin: 2.6 }), run({ place: 12, margin: 2.0 })] },
  ];
  const m = autoEvaluateRace(horses, { distance: 1600, surface: '芝', venue: '東京' });
  assert.ok(m.get(1).ratings.form > m.get(2).ratings.form);
  assert.ok(m.get(2).ratings.form > m.get(3).ratings.form);
});

test('AI読み取り結果の検査：不正な値は捨てる', () => {
  const r = sanitizeRead({
    race: { venue: '大井', raceNo: 11, distance: 1600, surface: 'ダ' },
    horses: [{ num: 1, name: 'ウマA', winOdds: '3.4', past: [{ date: '2026-10-01', place: 2, field: 12, margin: 0.2 }] }, { num: 1, name: '重複' }, { num: 25, name: '範囲外' }, { num: 2, name: '' }],
    wide: { '2-1': [3.1, 3.8], '1-1': [2, 3] },
    trio: { '3-1-2': 45.6, '1-2': 9 },
  });
  assert.equal(r.race.surface, 'ダート');
  assert.equal(r.horses.length, 1);
  assert.equal(r.horses[0].winOdds, 3.4);
  assert.deepEqual(r.odds.wide, { '1-2': { min: 3.1, max: 3.8 } });
  assert.deepEqual(r.odds.trio, { '1-2-3': 45.6 });
});

test('スクショを分けて読んだ結果をまとめる（足りない項目を補い、オッズは合わせる）', async () => {
  const { mergeRead } = await import('../js/ai-read.js');
  const a = { race: { venue: '大井', raceNo: 11, name: '' }, horses: [{ num: 1, name: 'ウマA', jockey: '', winOdds: null, past: [] }], odds: { wide: { '1-2': { min: 3, max: 4 } }, trio: {} } };
  const b = { race: { venue: '', raceNo: '', name: 'テスト賞' }, horses: [{ num: 1, name: 'ウマA', jockey: '騎手A', winOdds: 2.5, past: [{ date: '2026-10-01' }] }, { num: 2, name: 'ウマB', past: [] }], odds: { wide: {}, trio: { '1-2-3': 20 } } };
  const m = mergeRead(a, b);
  assert.deepEqual(m.race, { venue: '大井', raceNo: 11, name: 'テスト賞' });
  assert.equal(m.horses.length, 2);
  assert.equal(m.horses[0].jockey, '騎手A');
  assert.equal(m.horses[0].winOdds, 2.5);
  assert.equal(m.horses[0].past.length, 1);
  assert.deepEqual(Object.keys(m.odds.wide), ['1-2']);
  assert.deepEqual(Object.keys(m.odds.trio), ['1-2-3']);
});
