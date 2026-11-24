import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeRace, top3Distribution, pairProb, frameOf, predictPace, comboKey } from '../js/model.js';
import { buildPlan, simulate, requiredCombos } from '../js/strategy.js';
import { effectiveBudget, mergeSettings } from '../js/settings.js';
import { settle, aggregate } from '../js/stats.js';
import { emptyDB, commitNew, commitRevision } from '../js/storage.js';

const R = (o) => ({ ability: o, form: o, distance: o, course: o, gate: 3, jockey: 3, going: 3 });

function sampleHorses() {
  const odds = [2.8, 4.5, 6.0, 9.5, 14.0, 22.0, 35.0, 50.0];
  const styles = ['先行', '差し', '逃げ', '先行', '差し', '追込', '先行', '差し'];
  return odds.map((o, i) => ({
    num: String(i + 1),
    name: `H${i + 1}`,
    winOdds: String(o),
    style: styles[i],
    ratings: i === 5 ? R(5) : i === 0 ? R(4) : R(3),
  }));
}

function allOdds(analysis, nums, factor = 1) {
  const { pairs, trios } = requiredCombos(nums);
  const wide = {};
  const trio = {};
  // 市場が適正に近い前提のオッズ（控除率込み）を作る
  for (const p of pairs) {
    const mp = pairProb(analysis.marketDist, p[0], p[1]);
    const o = Math.max(1.1, (0.775 / mp) * factor);
    wide[comboKey(p)] = { min: o.toFixed(1), max: (o * 1.3).toFixed(1) };
  }
  for (const t of trios) {
    const d = analysis.marketDist.find((x) => x.key === comboKey(t));
    trio[comboKey(t)] = Math.max(1.1, (0.75 / d.p) * factor).toFixed(1);
  }
  return { wide, trio };
}

function marketAnalysis(horses) {
  const flat = horses.map((h) => ({ ...h, ratings: {} }));
  const a = analyzeRace(flat, { beta: 0 });
  return { ...a, marketDist: a.dist };
}

test('3着以内の組み合わせ確率の合計は1、各馬の複勝率合計は3', () => {
  const p = [0.4, 0.25, 0.15, 0.1, 0.06, 0.04];
  const d = top3Distribution([1, 2, 3, 4, 5, 6], p);
  const sum = d.reduce((a, x) => a + x.p, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9);
  let t3 = 0;
  for (const n of [1, 2, 3, 4, 5, 6]) t3 += d.filter((x) => x.nums.includes(n)).reduce((a, x) => a + x.p, 0);
  assert.ok(Math.abs(t3 - 3) < 1e-9);
});

test('JRA方式の枠番', () => {
  assert.equal(frameOf(18, 18), 8);
  assert.equal(frameOf(15, 18), 7);
  assert.equal(frameOf(12, 18), 6);
  assert.equal(frameOf(9, 10), 8);
  assert.equal(frameOf(7, 10), 7);
  assert.equal(frameOf(5, 7), 5);
});

test('脚質未入力が多いと展開は判定しない', () => {
  const p = predictPace([{ num: 1, style: '逃げ' }, { num: 2 }, { num: 3 }, { num: 4 }]);
  assert.equal(p.pace, null);
});

test('予算はルール上限を超えない', () => {
  assert.equal(effectiveBudget('central', { budget: { central: 5000 } }), 1500);
  assert.equal(effectiveBudget('local', { budget: { local: 900 } }), 500);
  assert.equal(effectiveBudget('local', { budget: { local: 350 } }), 300);
});

test('単勝オッズ未入力なら計算せず入力を求める', () => {
  const hs = sampleHorses();
  hs[2].winOdds = '';
  const a = analyzeRace(hs, mergeSettings());
  assert.equal(a.ok, false);
  const plan = buildPlan({ race: { venueType: 'central' }, analysis: a, odds: {}, settings: mergeSettings() });
  assert.equal(plan.status, 'incomplete');
});

test('評価が市場と同じなら期待値不足で見送り', () => {
  const hs = sampleHorses().map((h) => ({ ...h, ratings: R(3) }));
  const s = mergeSettings();
  const a = analyzeRace(hs, s);
  const m = marketAnalysis(hs);
  const odds = allOdds(m, a.horses.map((h) => h.num));
  const plan = buildPlan({ race: { venueType: 'central' }, analysis: a, odds, settings: s });
  assert.equal(plan.status, 'skip');
  assert.equal(plan.total, 0);
});

test('評価が市場より高い馬がいれば予算内・100円単位で購入', () => {
  for (const venueType of ['central', 'local']) {
    const hs = sampleHorses();
    const s = mergeSettings();
    const a = analyzeRace(hs, s);
    const m = marketAnalysis(hs);
    const odds = allOdds(m, a.horses.map((h) => h.num));
    const plan = buildPlan({ race: { venueType }, analysis: a, odds, settings: s });
    assert.equal(plan.status, 'bet', JSON.stringify(plan.skipReasons));
    assert.ok(plan.total <= (venueType === 'central' ? 1500 : 500));
    assert.ok(plan.bets.every((b) => b.stake % 100 === 0 && b.stake > 0));
    // 6番(評価5の穴馬)が候補に入る
    assert.ok(plan.candidates.some((c) => c.num === 6));
    // ワイドは単独で期待値基準を満たす
    for (const b of plan.bets.filter((x) => x.type === 'wide')) assert.ok(b.ev >= s.minEvWide);
    // 三連複合計はワイド合計以下
    const w = plan.bets.filter((x) => x.type === 'wide').reduce((a2, b) => a2 + b.stake, 0);
    const t = plan.bets.filter((x) => x.type === 'trio').reduce((a2, b) => a2 + b.stake, 0);
    assert.ok(t <= w);
    // シミュレーション確率合計は1
    const ps = plan.simulation.patterns.reduce((a2, p) => a2 + p.p, 0);
    assert.ok(Math.abs(ps - 1) < 1e-6);
    assert.equal(plan.simulation.missLoss, -plan.total);
  }
});

test('オッズ未入力の組み合わせは購入しない', () => {
  const hs = sampleHorses();
  const s = mergeSettings();
  const a = analyzeRace(hs, s);
  const m = marketAnalysis(hs);
  const odds = allOdds(m, a.horses.map((h) => h.num));
  const plan0 = buildPlan({ race: { venueType: 'central' }, analysis: a, odds, settings: s });
  const firstKey = plan0.bets[0].key;
  delete odds.wide[firstKey];
  const plan = buildPlan({ race: { venueType: 'central' }, analysis: a, odds, settings: s });
  assert.ok(!plan.bets.some((b) => b.type === 'wide' && b.key === firstKey));
  assert.ok(plan.missing.pairs.includes(firstKey));
});

test('シミュレーション：三連複的中時はワイド3通りも同時的中', () => {
  const bets = [
    { type: 'wide', key: '1-2', horses: [1, 2], oddsMin: 3, oddsMax: 4, stake: 300 },
    { type: 'wide', key: '1-3', horses: [1, 3], oddsMin: 5, oddsMax: 6, stake: 200 },
    { type: 'wide', key: '2-3', horses: [2, 3], oddsMin: 8, oddsMax: 9, stake: 100 },
    { type: 'trio', key: '1-2-3', horses: [1, 2, 3], odds: 20, stake: 100 },
  ];
  const d = top3Distribution([1, 2, 3, 4, 5], [0.3, 0.25, 0.2, 0.15, 0.1]);
  const sim = simulate(bets, d);
  const trio = sim.patterns.find((p) => p.kind === 'trio');
  assert.equal(trio.returnMin, 900 + 1000 + 800 + 2000);
  assert.equal(trio.profitMin, 4700 - 700);
  const only12 = sim.patterns.find((p) => p.label.includes('1-2 のみ'));
  assert.equal(only12.returnMin, 900);
  assert.equal(only12.returnMax, 1200);
  assert.equal(only12.profitMin, 200);
});

test('精算と集計', () => {
  const plan = {
    status: 'bet',
    total: 600,
    bets: [
      { type: 'wide', key: '1-2', horses: [1, 2], stake: 300 },
      { type: 'wide', key: '1-3', horses: [1, 3], stake: 200 },
      { type: 'trio', key: '1-2-5', horses: [1, 2, 5], stake: 100 },
    ],
  };
  const st = settle(plan, { top3: [2, 4, 1], widePayouts: { '1-2': 350, '2-4': 900, '1-4': 1200 }, trioPayout: 5000 });
  assert.equal(st.ret, 1050);
  assert.equal(st.wideHits, 1);
  assert.equal(st.trioHit, false);

  const db = emptyDB();
  const rec = commitNew(db, { race: { venueType: 'central' }, plan });
  rec.result = { top3: [2, 4, 1], widePayouts: { '1-2': 350 }, trioPayout: 5000 };
  commitNew(db, { race: { venueType: 'local' }, plan: { status: 'skip', total: 0, bets: [] } });
  const ag = aggregate(db.races);
  assert.equal(ag.all.races, 2);
  assert.equal(ag.all.skipRaces, 1);
  assert.equal(ag.all.returnRate, 1050 / 600);
  assert.equal(ag.central.hitRate, 1);
});

test('修正は理由必須・結果入力後は不可、元の版は残る', () => {
  const db = emptyDB();
  const rec = commitNew(db, { race: { venueType: 'central' }, plan: { status: 'skip', total: 0, bets: [] } });
  assert.throws(() => commitRevision(db, rec.id, {}, { reason: '', newInfo: 'x' }));
  commitRevision(db, rec.id, { race: { venueType: 'central' }, plan: { status: 'skip', total: 0, bets: [] } }, { reason: '馬場悪化', newInfo: '重馬場に変更' });
  assert.equal(rec.revisions.length, 2);
  rec.result = { top3: [1, 2, 3] };
  assert.throws(() => commitRevision(db, rec.id, {}, { reason: 'a', newInfo: 'b' }));
});

test('回収目標：ワイド1点的中で max(500, 総額×0.8)、三連複単体（ワイド除く）で max(500, 総額×2) 以上', () => {
  for (const venueType of ['central', 'local']) {
    for (const factor of [0.8, 1, 1.3]) {
      const hs = sampleHorses();
      const s = mergeSettings();
      const a = analyzeRace(hs, s);
      const m = marketAnalysis(hs);
      const odds = allOdds(m, a.horses.map((h) => h.num), factor);
      const plan = buildPlan({ race: { venueType }, analysis: a, odds, settings: s });
      if (plan.status !== 'bet') continue;
      const T = plan.total;
      for (const b of plan.bets) {
        assert.ok(b.stake >= 100 && b.stake % 100 === 0);
        if (b.type === 'wide') assert.ok(b.stake * b.oddsMin >= Math.max(500, 0.8 * T) - 1e-6, `${b.key} ${b.stake}x${b.oddsMin} < target (T=${T})`);
      }
      for (const b of plan.bets.filter((x) => x.type === 'trio')) assert.ok(b.stake * b.odds >= Math.max(500, 2 * T) - 1e-6, `三連複${b.key}単体 ${b.stake}x${b.odds} < 2x${T}`);
      for (const p of plan.simulation.patterns.filter((x) => x.kind === 'wide')) assert.ok(p.returnMin >= Math.max(500, 0.8 * T) - 1);
    }
  }
});

test('回収目標を満たせない低オッズのみなら見送り', () => {
  const hs = sampleHorses();
  const s = mergeSettings({ wideReturnRatio: 10 });
  const a = analyzeRace(hs, s);
  const m = marketAnalysis(hs);
  const odds = allOdds(m, a.horses.map((h) => h.num));
  const plan = buildPlan({ race: { venueType: 'central' }, analysis: a, odds, settings: s });
  assert.equal(plan.status, 'skip');
  assert.ok(plan.skipReasons[0].includes('回収目標'));
});

test('三連複はワイドの馬を含まなくても、期待値があれば選べる', async () => {
  const { allocate } = await import('../js/strategy.js');
  const nums = [1, 2, 3, 4, 5, 6];
  const d = top3Distribution(nums, [0.3, 0.25, 0.15, 0.12, 0.1, 0.08]);
  const pw = pairProb(d, 1, 2);
  const pt = d.find((x) => x.key === '3-4-5').p;
  const bets = [
    { type: 'wide', key: '1-2', horses: [1, 2], oddsMin: (1.4 / pw).toFixed(1) * 1, oddsMax: (1.6 / pw).toFixed(1) * 1 },
    { type: 'trio', key: '3-4-5', horses: [3, 4, 5], odds: Math.round(1.8 / pt) },
  ];
  const st = allocate(bets, d, { budget: 1500, bankroll: 30000, settings: mergeSettings() });
  assert.ok(st && st[0] > 0 && st[1] > 0, `stakes=${st}`);
});

test('ワイドは必ず入れる：期待値のあるワイドがなければ三連複だけでは買わない', async () => {
  const { allocate } = await import('../js/strategy.js');
  const d = top3Distribution([1, 2, 3, 4, 5, 6], [0.3, 0.25, 0.15, 0.12, 0.1, 0.08]);
  const pt = d.find((x) => x.key === '3-4-5').p;
  const st = allocate([{ type: 'trio', key: '3-4-5', horses: [3, 4, 5], odds: Math.round(3 / pt) }], d, { budget: 1500, bankroll: 30000, settings: mergeSettings() });
  assert.equal(st, null);

  // 計画全体でも：ワイドのオッズが全部低くて基準未満なら、三連複が高配当でも見送り
  const hs = sampleHorses();
  const s = mergeSettings();
  const a = analyzeRace(hs, s);
  const { pairs, trios } = requiredCombos(a.horses.map((h) => h.num));
  const wide = Object.fromEntries(pairs.map((p) => [comboKey(p), { min: '1.1', max: '1.2' }]));
  const trio = Object.fromEntries(trios.map((t) => [comboKey(t), '999.0']));
  const plan = buildPlan({ race: { venueType: 'central' }, analysis: a, odds: { wide, trio }, settings: s });
  assert.equal(plan.status, 'skip');
  assert.equal(plan.bets.length, 0);
  assert.ok(plan.skipReasons[0].includes('三連複だけでは買いません'));
});
