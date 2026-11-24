#!/usr/bin/env node
// 過去レースでの検証：アプリと同じ手順（近走から自動評価 → 買い目・金額 → 実際の払戻で精算）を過去のレースに当てはめる。
//   node tools/backtest/backtest.mjs <キャッシュdir> [出力json]
// 注意: オッズは「確定オッズ」を使う。実際に買う時点のオッズとは少しずれる（検証結果はやや良く出る方向）。
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { parseResult, parseTanpuku, parseWide, parseTrio } from '../../js/jra-parse.js';
import { analyzeRace } from '../../js/model.js';
import { buildPlan } from '../../js/strategy.js';
import { autoEvaluateRace } from '../../js/auto-eval.js';
import { mergeSettings } from '../../js/settings.js';

const [dir, outFile] = process.argv.slice(2);
import { readdirSync } from 'node:fs';
// 収集が途中でも検証できるように、index.json がなければ保存済みの結果ページから一覧を作る
const idx = existsSync(`${dir}/index.json`)
  ? JSON.parse(readFileSync(`${dir}/index.json`, 'utf8'))
  : {
      histFrom: process.env.HIST_FROM || '2026-07-01',
      testFrom: process.env.TEST_FROM || '2026-09-01',
      until: process.env.UNTIL || '2026-11-23',
      races: readdirSync(`${dir}/pages`)
        .filter((f) => /^pw01sde/.test(f))
        .map((f) => f.replace(/\.html$/, '').replace(/_([0-9A-F]{2})$/, '/$1')),
    };
const pageFile = (cname) => `${dir}/pages/${cname.replace(/[^\w]/g, '_')}.html`;
const read = (cname) => (existsSync(pageFile(cname)) ? readFileSync(pageFile(cname), 'utf8') : null);

// 1) 結果を読み、馬ごとの戦績（近走の材料）を作る
const results = [];
for (const c of idx.races) {
  const html = read(c);
  if (!html) continue;
  const r = parseResult(html);
  if (!r.race.date || !r.horses.length) continue;
  results.push(r);
}
results.sort((a, b) => (a.race.date + String(a.race.raceNo).padStart(2, '0') + a.race.venue < b.race.date + String(b.race.raceNo).padStart(2, '0') + b.race.venue ? -1 : 1));
const history = new Map();
for (const r of results) {
  const field = r.horses.length;
  for (const h of r.horses) {
    if (!h.horseId) continue;
    if (!history.has(h.horseId)) history.set(h.horseId, []);
    history.get(h.horseId).push({
      date: r.race.date,
      venue: r.race.venue,
      name: r.race.name,
      grade: r.race.grade,
      distance: r.race.distance,
      surface: r.race.surface,
      going: r.race.going,
      place: h.place,
      placeText: h.placeText,
      field,
      pop: h.pop,
      margin: h.margin,
      corners: h.corners,
      last3f: h.last3f,
    });
  }
}
const pastOf = (id, date) =>
  (history.get(id) || [])
    .filter((x) => x.date < date)
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, 4);

// 2) 検証期間のレースで、アプリと同じ判断をして精算
function runStrategy(settingsOverride, label) {
  const s = mergeSettings(settingsOverride);
  const agg = { label, races: 0, bets: 0, stake: 0, ret: 0, hitRaces: 0, wideBets: 0, wideHits: 0, trioBets: 0, trioHits: 0, byMonth: {}, perRace: [] };
  const calib = [];
  for (const r of results) {
    if (r.race.date < idx.testFrom || !r.oddsCname) continue;
    const tpHtml = read(r.oddsCname);
    if (!tpHtml) continue;
    const tp = parseTanpuku(tpHtml);
    const wide = tp.wideCname && read(tp.wideCname) ? parseWide(read(tp.wideCname)) : {};
    const trio = tp.trioCname && read(tp.trioCname) ? parseTrio(read(tp.trioCname)) : {};
    if (!Object.keys(wide).length) continue;
    const odds = new Map(tp.horses.map((h) => [h.num, h]));
    const scratched = (h) => /取消|除外/.test(h.placeText) || !odds.get(h.num)?.winOdds;
    const base = r.horses.map((h) => ({ num: h.num, name: h.name, scratched: scratched(h), past: scratched(h) ? [] : pastOf(h.horseId, r.race.date) }));
    const evals = autoEvaluateRace(base, { distance: r.race.distance, surface: r.race.surface, venue: r.race.venue, going: r.race.going });
    const horses = base.map((h) => {
      const ev = evals.get(h.num);
      const ratings = {};
      if (ev) for (const [k, v] of Object.entries(ev.ratings)) if (v != null) ratings[k] = String(v);
      return { num: String(h.num), name: h.name, winOdds: String(odds.get(h.num)?.winOdds ?? ''), style: ev?.style || '', scratched: h.scratched, ratings };
    });
    const a = analyzeRace(horses, s);
    if (!a.ok) continue;
    agg.races++;
    // 3着以内の当たり外れ（予測の精度を見る）
    const top3 = new Set(r.horses.filter((h) => h.place && h.place <= 3).map((h) => h.num));
    for (const h of a.horses) calib.push({ model: h.modelTop3, market: h.marketTop3, hit: top3.has(h.num) ? 1 : 0, cov: h.coverage });
    const plan = buildPlan({ race: { venueType: 'central' }, analysis: a, odds: { wide, trio }, settings: s });
    if (plan.status !== 'bet') continue;
    let ret = 0;
    let hit = false;
    for (const b of plan.bets) {
      const pay = b.type === 'wide' ? r.payouts.wide[b.key] : r.payouts.trio[b.key];
      if (b.type === 'wide') agg.wideBets++;
      else agg.trioBets++;
      if (pay) {
        ret += (b.stake / 100) * pay;
        hit = true;
        if (b.type === 'wide') agg.wideHits++;
        else agg.trioHits++;
      }
    }
    agg.bets++;
    agg.stake += plan.total;
    agg.ret += ret;
    if (hit) agg.hitRaces++;
    const m = r.race.date.slice(0, 7);
    agg.byMonth[m] ||= { stake: 0, ret: 0, bets: 0 };
    agg.byMonth[m].stake += plan.total;
    agg.byMonth[m].ret += ret;
    agg.byMonth[m].bets++;
    agg.perRace.push({ date: r.race.date, race: `${r.race.venue}${r.race.raceNo}R`, stake: plan.total, ret, bets: plan.bets.map((b) => `${b.type === 'wide' ? 'W' : 'T'}${b.key}:${b.stake}`).join(' ') });
  }
  return { agg, calib };
}

function logLoss(rows, key) {
  let s = 0;
  for (const r of rows) {
    const p = Math.min(0.999, Math.max(0.001, r[key]));
    s += -(r.hit * Math.log(p) + (1 - r.hit) * Math.log(1 - p));
  }
  return s / rows.length;
}
function buckets(rows, key) {
  const edges = [0, 0.1, 0.2, 0.3, 0.45, 0.6, 1.01];
  const out = [];
  for (let i = 0; i < edges.length - 1; i++) {
    const b = rows.filter((r) => r[key] >= edges[i] && r[key] < edges[i + 1]);
    if (!b.length) continue;
    out.push({ range: `${Math.round(edges[i] * 100)}-${Math.round(Math.min(1, edges[i + 1]) * 100)}%`, n: b.length, predicted: b.reduce((a, r) => a + r[key], 0) / b.length, actual: b.reduce((a, r) => a + r.hit, 0) / b.length });
  }
  return out;
}
/** 回収率のばらつき（レース単位のブートストラップ、95%の範囲） */
function bootstrap(perRace, n = 2000) {
  if (!perRace.length) return null;
  const rates = [];
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let i = 0; i < n; i++) {
    let st = 0;
    let rt = 0;
    for (let j = 0; j < perRace.length; j++) {
      const x = perRace[Math.floor(rnd() * perRace.length)];
      st += x.stake;
      rt += x.ret;
    }
    rates.push(rt / st);
  }
  rates.sort((a, b) => a - b);
  return [rates[Math.floor(n * 0.025)], rates[Math.floor(n * 0.975)]];
}

const main = runStrategy({}, '今のアプリの設定');
const variants = [
  runStrategy({ beta: 0 }, '比較: 近走評価なし（オッズだけ）'),
  runStrategy({ beta: 0.8 }, '比較: 近走評価を強めに（反映度0.8）'),
  runStrategy({ wideReturnRatio: 0, trioReturnRatio: 0, wideMinReturn: 0, trioMinReturn: 0 }, '比較: 回収目標なし'),
];
const calib = main.calib;
const summary = (x) => ({
  label: x.label,
  races: x.races,
  betRaces: x.bets,
  stake: x.stake,
  ret: Math.round(x.ret),
  returnRate: x.stake ? x.ret / x.stake : null,
  ci95: bootstrap(x.perRace),
  hitRate: x.bets ? x.hitRaces / x.bets : null,
  wide: `${x.wideHits}/${x.wideBets}`,
  trio: `${x.trioHits}/${x.trioBets}`,
  byMonth: Object.fromEntries(Object.entries(x.byMonth).map(([m, v]) => [m, { bets: v.bets, stake: v.stake, ret: Math.round(v.ret), rate: v.ret / v.stake }])),
});
const out = {
  period: { history: `${idx.histFrom}〜${idx.until}`, test: `${idx.testFrom}〜${idx.until}` },
  resultsParsed: results.length,
  strategies: [summary(main.agg), ...variants.map((v) => summary(v.agg))],
  prediction: {
    horses: calib.length,
    logLoss: { model: logLoss(calib, 'model'), market: logLoss(calib, 'market') },
    modelBuckets: buckets(calib, 'model'),
    marketBuckets: buckets(calib, 'market'),
  },
  sampleBets: main.agg.perRace.slice(0, 15),
};
const json = JSON.stringify(out, null, 2);
if (outFile) writeFileSync(outFile, json);
console.log(json);
