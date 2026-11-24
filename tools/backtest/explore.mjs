#!/usr/bin/env node
// 「オッズに織り込まれていない情報」と「回収率が100%を超える条件」を探す。
//   node tools/backtest/explore.mjs <キャッシュdir> [出力json]
// 過学習を避けるため、条件は前半（探索期間）で探し、後半（確認期間）で通用するかを見る。
import { writeFileSync } from 'node:fs';
import { loadData } from './data.mjs';
import { top3Distribution } from '../../js/model.js';

const [dir, outFile] = process.argv.slice(2);
const SPLIT = process.env.SPLIT || '2026-11-01'; // これより前=探索、以降=確認
const { idx, results, pastOf, oddsOf } = loadData(dir);

const dayDiff = (a, b) => (new Date(a) - new Date(b)) / 86400000;
const styleOf = (past) => {
  const xs = past.slice(0, 4).filter((r) => r.corners?.length && r.field).map((r) => r.corners[0] / r.field);
  if (!xs.length) return null;
  const v = xs.reduce((a, b) => a + b, 0) / xs.length;
  return v <= 0.15 ? '逃げ' : v <= 0.35 ? '先行' : v <= 0.65 ? '差し' : '追込';
};
const classOf = (name) => (/新馬/.test(name) ? '新馬' : /未勝利/.test(name) ? '未勝利' : /1勝/.test(name) ? '1勝' : /2勝/.test(name) ? '2勝' : /3勝/.test(name) ? '3勝' : 'OP以上');

// 当日の馬場の傾向：同じ日・同じ場・同じ芝ダの、それより前のレースの3着以内馬
const dayBias = new Map(); // key -> {front:[], inside:[]}
function biasBefore(r) {
  const k = `${r.race.date}|${r.race.venue}|${r.race.surface}`;
  const b = dayBias.get(k) || { front: [], inside: [] };
  const n = b.front.length;
  const out = n >= 6 ? { front: b.front.reduce((a, x) => a + x, 0) / n, inside: b.inside.reduce((a, x) => a + x, 0) / n, n } : null;
  return { k, out };
}
function addBias(r) {
  const k = `${r.race.date}|${r.race.venue}|${r.race.surface}`;
  if (!dayBias.has(k)) dayBias.set(k, { front: [], inside: [] });
  const b = dayBias.get(k);
  const field = r.horses.length;
  for (const h of r.horses) {
    if (!h.place || h.place > 3) continue;
    if (h.corners?.length) b.front.push(h.corners[0] / field);
    b.inside.push((h.num - 1) / Math.max(1, field - 1));
  }
}

const horses = []; // 1頭ごと
const pairs = []; // ワイド1組ごと
for (const r of results) {
  const { out: bias } = biasBefore(r);
  const inTest = r.race.date >= idx.testFrom;
  if (inTest) {
    const od = oddsOf(r);
    if (od && Object.keys(od.wide).length) {
      const oddsBy = new Map(od.tp.horses.map((h) => [h.num, h]));
      const run = r.horses.filter((h) => !/取消|除外/.test(h.placeText) && oddsBy.get(h.num)?.winOdds);
      const field = run.length;
      const nums = run.map((h) => h.num);
      const inv = run.map((h) => 1 / oddsBy.get(h.num).winOdds);
      const s = inv.reduce((a, b) => a + b, 0);
      const dist = top3Distribution(nums, inv.map((x) => x / s));
      const pTop3 = new Map(nums.map((n) => [n, 0]));
      for (const d of dist) for (const n of d.nums) pTop3.set(n, pTop3.get(n) + d.p);
      const feats = new Map();
      const styles = [];
      for (const h of run) {
        const past = pastOf(h.horseId, r.race.date);
        const last = past[0];
        const st = styleOf(past);
        styles.push(st);
        feats.set(h.num, { h, past, last, st });
      }
      const frontCnt = styles.filter((x) => x === '逃げ' || x === '先行').length;
      const nigeCnt = styles.filter((x) => x === '逃げ').length;
      const pace = styles.filter(Boolean).length < field / 2 ? null : nigeCnt >= 2 || frontCnt / field >= 0.5 ? 'ハイ' : nigeCnt === 0 || frontCnt / field <= 0.25 ? 'スロー' : 'ミドル';
      const period = r.race.date < SPLIT ? 'train' : 'test';
      for (const h of run) {
        const { past, last, st } = feats.get(h.num);
        const o = oddsBy.get(h.num);
        const pop = h.pop;
        const f = {
          period,
          num: h.num,
          p: pTop3.get(h.num),
          hit: h.place && h.place <= 3 ? 1 : 0,
          pop,
          popBand: pop <= 1 ? '1番人気' : pop <= 3 ? '2-3番人気' : pop <= 6 ? '4-6番人気' : pop <= 9 ? '7-9番人気' : '10番人気以下',
          surface: r.race.surface,
          distBand: r.race.distance <= 1400 ? '短距離(〜1400)' : r.race.distance <= 1800 ? 'マイル〜中(1500〜1800)' : '中長距離(1900〜)',
          fieldBand: field <= 10 ? '少頭数(〜10)' : field <= 14 ? '中頭数(11〜14)' : '多頭数(15〜)',
          cls: classOf(r.race.name),
          going: /稍|重|不良/.test(r.race.going) ? '道悪' : '良',
          frameBand: (h.num - 1) / Math.max(1, field - 1) <= 0.33 ? '内枠' : (h.num - 1) / Math.max(1, field - 1) >= 0.67 ? '外枠' : '中枠',
          style: st || '脚質不明',
          pace: pace || '展開不明',
          stylePace: st && pace ? `${st}×${pace}` : null,
          hasPast: past.length ? '近走あり' : '近走なし',
          lastPlace: !last || !last.place ? null : last.place === 1 ? '前走1着' : last.place <= 3 ? '前走2-3着' : last.place <= 5 ? '前走4-5着' : last.place <= 9 ? '前走6-9着' : '前走10着以下',
          lastMargin: !last || last.margin == null ? null : last.margin <= 0.2 ? '前走着差0.2秒以内' : last.margin <= 0.5 ? '前走着差0.3-0.5' : last.margin <= 1.0 ? '前走着差0.6-1.0' : '前走着差1.1秒以上',
          lastPopVsPlace: !last || !last.place || !last.pop ? null : last.place < last.pop ? '前走 人気より上の着順' : last.place > last.pop + 3 ? '前走 人気より大きく下' : '前走 人気どおり',
          popUp: !last || !last.pop ? null : pop < last.pop - 2 ? '前走より人気上昇' : pop > last.pop + 2 ? '前走より人気下降' : '人気 前走並み',
          rest: !last ? null : dayDiff(r.race.date, last.date) >= 70 ? '休み明け(70日〜)' : dayDiff(r.race.date, last.date) <= 14 ? '連闘・中1週' : '通常間隔',
          jockeyChange: !last ? null : last.jockey && last.jockey !== h.jockey ? '騎手乗り替わり' : '騎手継続',
          weightChange: !last || last.weight == null || h.weight == null ? null : h.weight < last.weight ? '斤量減' : h.weight > last.weight ? '斤量増' : '斤量同じ',
          hwChange: !last || last.hWeight == null || h.hWeight == null ? null : h.hWeight - last.hWeight >= 10 ? '馬体重+10kg以上' : h.hWeight - last.hWeight <= -10 ? '馬体重-10kg以上' : '馬体重 増減10kg未満',
          distChange: !last || !last.distance ? null : r.race.distance > last.distance ? '距離延長' : r.race.distance < last.distance ? '距離短縮' : '同距離',
          surfChange: !last ? null : last.surface !== r.race.surface ? '芝ダ替わり' : null,
          last3fBest: !last || !last.last3f ? null : null,
          biasFront: !bias ? null : bias.front <= 0.3 && (st === '逃げ' || st === '先行') ? '前残り馬場×先行馬' : bias.front >= 0.5 && (st === '差し' || st === '追込') ? '差し有利馬場×差し馬' : bias.front <= 0.3 ? '前残り馬場×後方の馬' : bias.front >= 0.5 ? '差し有利馬場×前の馬' : '馬場傾向ふつう',
          biasInside: !bias ? null : bias.inside <= 0.35 && (h.num - 1) / Math.max(1, field - 1) <= 0.33 ? '内有利馬場×内枠' : bias.inside >= 0.6 && (h.num - 1) / Math.max(1, field - 1) >= 0.67 ? '外有利馬場×外枠' : null,
        };
        horses.push(f);
      }
      // ワイドの全組
      for (const [key, w] of Object.entries(od.wide)) {
        const [a, b] = key.split('-').map(Number);
        const fa = horses.find((x) => x.period === period && x === horses[horses.length - run.length + run.findIndex((h) => h.num === a)]);
        const fb = horses[horses.length - run.length + run.findIndex((h) => h.num === b)];
        if (!fa || !fb) continue;
        const pay = r.payouts.wide[key] || 0;
        pairs.push({ period, oddsMin: w.min, pay, a: fa, b: fb });
      }
    }
  }
  addBias(r);
}

// ---- 3: オッズに織り込まれていない情報（実際の3着以内数 ÷ オッズから見た期待数） ----
const FEATS = ['popBand', 'surface', 'distBand', 'fieldBand', 'cls', 'going', 'frameBand', 'style', 'pace', 'stylePace', 'hasPast', 'lastPlace', 'lastMargin', 'lastPopVsPlace', 'popUp', 'rest', 'jockeyChange', 'weightChange', 'hwChange', 'distChange', 'surfChange', 'biasFront', 'biasInside'];
function ae(rows) {
  const n = rows.length;
  const A = rows.reduce((s, r) => s + r.hit, 0);
  const E = rows.reduce((s, r) => s + r.p, 0);
  const V = rows.reduce((s, r) => s + r.p * (1 - r.p), 0);
  return { n, actual: A, expected: E, ratio: E ? A / E : null, z: V ? (A - E) / Math.sqrt(V) : 0 };
}
const aeTable = [];
for (const k of FEATS) {
  const vals = [...new Set(horses.map((h) => h[k]).filter(Boolean))];
  for (const v of vals) {
    const tr = ae(horses.filter((h) => h.period === 'train' && h[k] === v));
    const te = ae(horses.filter((h) => h.period === 'test' && h[k] === v));
    if (tr.n < 150) continue;
    aeTable.push({ feature: k, value: v, train: tr, test: te });
  }
}
aeTable.sort((x, y) => Math.abs(y.train.z) - Math.abs(x.train.z));

// ---- 2: ワイドの回収率が100%を超える条件 ----
const pairPreds = [];
const oddsBands = [[1, 3, 'ワイド〜3倍'], [3, 6, 'ワイド3〜6倍'], [6, 12, 'ワイド6〜12倍'], [12, 30, 'ワイド12〜30倍'], [30, 9999, 'ワイド30倍〜']];
for (const [lo, hi, name] of oddsBands) pairPreds.push({ name, fn: (p) => p.oddsMin >= lo && p.oddsMin < hi });
const popPat = (p) => {
  const x = [p.a.pop, p.b.pop].sort((m, n) => m - n);
  return x[1] <= 3 ? '人気馬同士(1-3番人気)' : x[0] <= 3 && x[1] <= 6 ? '人気馬×中穴(4-6)' : x[0] <= 3 ? '人気馬×穴(7〜)' : x[1] <= 6 ? '中穴同士' : '穴絡み(人気馬なし)';
};
for (const v of ['人気馬同士(1-3番人気)', '人気馬×中穴(4-6)', '人気馬×穴(7〜)', '中穴同士', '穴絡み(人気馬なし)']) pairPreds.push({ name: v, fn: (p) => popPat(p) === v });
for (const k of FEATS.filter((k) => !['popBand'].includes(k))) {
  const vals = [...new Set(horses.map((h) => h[k]).filter(Boolean))];
  for (const v of vals) {
    if (['surface', 'distBand', 'fieldBand', 'cls', 'going', 'pace'].includes(k)) pairPreds.push({ name: v, fn: (p) => p.a[k] === v });
    else {
      pairPreds.push({ name: `2頭とも ${v}`, fn: (p) => p.a[k] === v && p.b[k] === v });
      pairPreds.push({ name: `どちらか ${v}`, fn: (p) => p.a[k] === v || p.b[k] === v });
    }
  }
}
function roi(rows) {
  const n = rows.length;
  const ret = rows.reduce((s, p) => s + p.pay, 0);
  const hits = rows.filter((p) => p.pay > 0).length;
  return { n, hits, roi: n ? ret / (n * 100) : null };
}
const seg1 = [];
for (const pr of pairPreds) {
  const tr = roi(pairs.filter((p) => p.period === 'train' && pr.fn(p)));
  const te = roi(pairs.filter((p) => p.period === 'test' && pr.fn(p)));
  if (tr.n >= 300 && tr.hits >= 25) seg1.push({ name: pr.name, train: tr, test: te });
}
seg1.sort((x, y) => y.train.roi - x.train.roi);
// 2つの条件の組み合わせ（探索期間の上位から）
const top = seg1.slice(0, 25);
const seg2 = [];
for (let i = 0; i < top.length; i++)
  for (let j = i + 1; j < top.length; j++) {
    const f1 = pairPreds.find((p) => p.name === top[i].name).fn;
    const f2 = pairPreds.find((p) => p.name === top[j].name).fn;
    const tr = roi(pairs.filter((p) => p.period === 'train' && f1(p) && f2(p)));
    const te = roi(pairs.filter((p) => p.period === 'test' && f1(p) && f2(p)));
    if (tr.n >= 200 && tr.hits >= 20) seg2.push({ name: `${top[i].name} ＋ ${top[j].name}`, train: tr, test: te });
  }
seg2.sort((x, y) => y.train.roi - x.train.roi);
const all = { train: roi(pairs.filter((p) => p.period === 'train')), test: roi(pairs.filter((p) => p.period === 'test')) };

const out = { split: SPLIT, horses: { train: horses.filter((h) => h.period === 'train').length, test: horses.filter((h) => h.period === 'test').length }, pairsAll: all, ae: aeTable, wide1: seg1, wide2: seg2.slice(0, 30) };
if (outFile) writeFileSync(outFile, JSON.stringify(out, null, 2));
const pct = (x) => (x == null ? '—' : `${(x * 100).toFixed(0)}%`);
console.log(`ワイド全組（100円ずつ全部買った場合）: 探索 ${pct(all.train.roi)}（${all.train.n}組）/ 確認 ${pct(all.test.roi)}（${all.test.n}組）`);
console.log('\n=== 3着以内: 実際÷オッズの期待（探索期間でズレが大きい順）===');
for (const r of aeTable.slice(0, 30)) console.log(`${r.feature}=${r.value}`.padEnd(34), `探索 ${r.train.ratio.toFixed(2)} (z=${r.train.z.toFixed(1)}, n=${r.train.n})`, `確認 ${r.test.ratio ? r.test.ratio.toFixed(2) : '—'} (z=${r.test.z.toFixed(1)}, n=${r.test.n})`);
console.log('\n=== ワイド回収率 1条件（探索期間の上位）===');
for (const s of seg1.slice(0, 20)) console.log(s.name.padEnd(30), `探索 ${pct(s.train.roi)} (${s.train.hits}/${s.train.n})`, `確認 ${pct(s.test.roi)} (${s.test.hits}/${s.test.n})`);
console.log('\n=== ワイド回収率 2条件（探索期間の上位）===');
for (const s of seg2.slice(0, 15)) console.log(s.name.padEnd(48), `探索 ${pct(s.train.roi)} (${s.train.hits}/${s.train.n})`, `確認 ${pct(s.test.roi)} (${s.test.hits}/${s.test.n})`);
