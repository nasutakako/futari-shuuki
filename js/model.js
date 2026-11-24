// 馬の評価と確率モデル
import { DEFAULT_WEIGHTS } from './settings.js';

// Lo & Bacon-Shone による Harville 補正の指数（2着・3着の確率を人気薄寄りに補正）
export const LAMBDA2 = 0.81;
export const LAMBDA3 = 0.65;

export const FACTORS = [
  { key: 'ability', label: '能力' },
  { key: 'form', label: '近走成績' },
  { key: 'distance', label: '距離適性' },
  { key: 'course', label: 'コース適性' },
  { key: 'pace', label: '展開' },
  { key: 'gate', label: '枠順' },
  { key: 'jockey', label: '騎手' },
  { key: 'going', label: '馬場状態' },
];
export const FACTOR_LABEL = Object.fromEntries(FACTORS.map((f) => [f.key, f.label]));

export const STYLES = ['逃げ', '先行', '差し', '追込'];

export function comboKey(nums) {
  return [...nums].map(Number).sort((a, b) => a - b).join('-');
}

export function parseOdds(x) {
  if (x === null || x === undefined || x === '') return null;
  const v = Number(String(x).trim());
  return Number.isFinite(v) && v >= 1.0 ? v : null;
}

export function activeHorses(horses) {
  return (horses || []).filter((h) => !h.scratched && Number.isInteger(Number(h.num)) && Number(h.num) > 0);
}

/** JRA方式の枠番（8枠）。頭数8以下は馬番=枠番。 */
export function frameOf(num, headcount) {
  num = Number(num);
  headcount = Number(headcount);
  if (!(num >= 1) || !(headcount >= 1) || num > headcount) return null;
  if (headcount <= 8) return num;
  const base = Math.floor(headcount / 8);
  const extra = headcount % 8; // 外枠側の (extra) 枠が base+1 頭
  const smallFrames = 8 - extra;
  const inSmall = smallFrames * base;
  if (num <= inSmall) return Math.ceil(num / base);
  return smallFrames + Math.ceil((num - inSmall) / (base + 1));
}

// ---- 展開予想 ----
const PACE_FIT = {
  ハイ: { 逃げ: 2, 先行: 2.5, 差し: 4, 追込: 4 },
  ミドル: { 逃げ: 3, 先行: 3.5, 差し: 3.5, 追込: 2.5 },
  スロー: { 逃げ: 4.5, 先行: 4, 差し: 2.5, 追込: 2 },
};

export function predictPace(horses) {
  const act = activeHorses(horses);
  const n = act.length;
  const counts = { 逃げ: 0, 先行: 0, 差し: 0, 追込: 0 };
  let known = 0;
  for (const h of act) {
    if (STYLES.includes(h.style)) {
      counts[h.style]++;
      known++;
    }
  }
  if (n === 0 || known < Math.ceil(n / 2)) {
    return {
      pace: null,
      counts,
      known,
      n,
      text: '脚質の入力が出走馬の半数未満のため、展開は判定しません（推測で補いません）。',
    };
  }
  const front = counts.逃げ + counts.先行;
  const ratio = front / known;
  let pace;
  if (counts.逃げ >= 3 || (counts.逃げ >= 2 && ratio >= 0.4) || ratio >= 0.55) pace = 'ハイ';
  else if (counts.逃げ === 0 || (counts.逃げ === 1 && ratio <= 0.3)) pace = 'スロー';
  else pace = 'ミドル';

  const favored = { ハイ: '差し・追込', ミドル: '先行・差し', スロー: '逃げ・先行' }[pace];
  let text = `逃げ${counts.逃げ}頭・先行${counts.先行}頭・差し${counts.差し}頭・追込${counts.追込}頭（脚質入力 ${known}/${n}頭）。`;
  text += `前に行く馬の割合は${Math.round(ratio * 100)}%で、${pace}ペースを想定。${favored}が有利と見ます。`;
  if (pace === 'スロー' && counts.逃げ === 1) text += '単騎逃げが見込めるため、逃げ馬の残り目に注意。';
  if (counts.逃げ === 0) text += '明確な逃げ馬が不在で、隊列が落ち着きやすい。';
  return { pace, counts, known, n, ratio, text, favored };
}

export function autoPaceScore(style, paceInfo) {
  if (!paceInfo?.pace || !STYLES.includes(style)) return null;
  let v = PACE_FIT[paceInfo.pace][style];
  if (paceInfo.pace === 'スロー' && style === '逃げ' && paceInfo.counts.逃げ === 1) v = 5;
  return v;
}

function ratingVal(x) {
  if (x === null || x === undefined || x === '') return null;
  const v = Number(x);
  return Number.isFinite(v) && v >= 1 && v <= 5 ? v : null;
}

/** 総合評価。未入力項目は計算から除外し、網羅率(coverage)として明示する。 */
export function evaluateHorse(h, paceInfo, weights = DEFAULT_WEIGHTS) {
  let wsum = 0;
  let wknown = 0;
  let acc = 0;
  const factors = [];
  for (const f of FACTORS) {
    const w = Number(weights[f.key] ?? DEFAULT_WEIGHTS[f.key]) || 0;
    wsum += w;
    let v = ratingVal(h.ratings?.[f.key]);
    let auto = false;
    if (v === null && f.key === 'pace') {
      v = autoPaceScore(h.style, paceInfo);
      auto = v !== null;
    }
    factors.push({ key: f.key, label: f.label, value: v, auto });
    if (v !== null && w > 0) {
      acc += v * w;
      wknown += w;
    }
  }
  const score = wknown > 0 ? acc / wknown : null;
  const coverage = wsum > 0 ? wknown / wsum : 0;
  return { score, coverage, factors };
}

/**
 * 3着以内に入る3頭の組み合わせ（順不同）の確率分布。
 * Harville モデルに Lo-Bacon-Shone 補正を適用。
 * @returns {{key:string, nums:number[], p:number}[]}
 */
export function top3Distribution(nums, probs) {
  const n = nums.length;
  if (n < 3) return [];
  const q = probs.map((x) => Math.pow(x, LAMBDA2));
  const r = probs.map((x) => Math.pow(x, LAMBDA3));
  const Q = q.reduce((a, b) => a + b, 0);
  const R = r.reduce((a, b) => a + b, 0);
  const acc = new Map();
  for (let a = 0; a < n; a++) {
    if (!(probs[a] > 0)) continue;
    for (let b = 0; b < n; b++) {
      if (b === a) continue;
      const pb = q[b] / (Q - q[a]);
      if (!(pb > 0)) continue;
      for (let c = 0; c < n; c++) {
        if (c === a || c === b) continue;
        const pc = r[c] / (R - r[a] - r[b]);
        if (!(pc > 0)) continue;
        const key = comboKey([nums[a], nums[b], nums[c]]);
        acc.set(key, (acc.get(key) || 0) + probs[a] * pb * pc);
      }
    }
  }
  return [...acc].map(([key, p]) => ({ key, nums: key.split('-').map(Number), p }));
}

export function pairProb(dist, a, b) {
  a = Number(a);
  b = Number(b);
  let s = 0;
  for (const d of dist) if (d.nums.includes(a) && d.nums.includes(b)) s += d.p;
  return s;
}

export function trioProb(dist, nums) {
  const key = comboKey(nums);
  const d = dist.find((x) => x.key === key);
  return d ? d.p : 0;
}

function top3ByHorse(dist) {
  const m = new Map();
  for (const d of dist) for (const x of d.nums) m.set(x, (m.get(x) || 0) + d.p);
  return m;
}

function rankBy(values, desc = true) {
  // values: [{num, v}] -> Map num->rank (同値は同順位)
  const sorted = [...values].sort((x, y) => (desc ? y.v - x.v : x.v - y.v));
  const m = new Map();
  let rank = 0;
  let prev = null;
  sorted.forEach((x, i) => {
    if (prev === null || x.v !== prev) rank = i + 1;
    prev = x.v;
    m.set(x.num, rank);
  });
  return m;
}

/** レース全体の分析。オッズ不足などは errors に入れて計算しない。 */
export function analyzeRace(horses, settings) {
  const beta = Number(settings?.beta ?? 0.4);
  const weights = settings?.weights || DEFAULT_WEIGHTS;
  const act = activeHorses(horses);
  const errors = [];
  if (act.length < 3) errors.push('出走馬（取消除く）が3頭未満です。');
  const nums = act.map((h) => Number(h.num));
  const dup = nums.filter((x, i) => nums.indexOf(x) !== i);
  if (dup.length) errors.push(`馬番が重複しています: ${[...new Set(dup)].join(', ')}`);
  const missingOdds = act.filter((h) => parseOdds(h.winOdds) === null).map((h) => Number(h.num));
  if (missingOdds.length)
    errors.push(`単勝オッズが未入力の馬があります（馬番 ${missingOdds.join(', ')}）。確率計算に必要なため入力してください。`);
  const paceInfo = predictPace(horses);
  if (errors.length) return { ok: false, errors, pace: paceInfo };

  const inv = act.map((h) => 1 / parseOdds(h.winOdds));
  const invSum = inv.reduce((a, b) => a + b, 0);
  const market = inv.map((x) => x / invSum);
  const evals = act.map((h) => evaluateHorse(h, paceInfo, weights));
  const adj = evals.map((e) => (e.score === null ? 1 : Math.exp(beta * e.coverage * (e.score - 3))));
  const raw = market.map((p, i) => p * adj[i]);
  const rawSum = raw.reduce((a, b) => a + b, 0);
  const model = raw.map((x) => x / rawSum);

  const dist = top3Distribution(nums, model);
  const mdist = top3Distribution(nums, market);
  const mTop3 = top3ByHorse(mdist);
  const top3 = top3ByHorse(dist);
  const popRank = rankBy(act.map((h) => ({ num: Number(h.num), v: parseOdds(h.winOdds) })), false);
  const modelRank = rankBy(nums.map((n) => ({ num: n, v: top3.get(n) || 0 })));

  const fieldSize = Math.max(...(horses || []).map((h) => Number(h.num)).filter((x) => Number.isInteger(x) && x > 0));
  const rows = act.map((h, i) => {
    const num = Number(h.num);
    const marketTop3 = mTop3.get(num) || 0;
    const modelTop3 = top3.get(num) || 0;
    return {
      num,
      frame: h.frame ? Number(h.frame) : frameOf(num, fieldSize),
      name: h.name || '',
      jockey: h.jockey || '',
      style: h.style || '',
      memo: h.memo || '',
      basis: Array.isArray(h.basis) ? h.basis : [],
      winOdds: parseOdds(h.winOdds),
      popularity: popRank.get(num),
      marketWin: market[i],
      modelWin: model[i],
      marketTop3,
      modelTop3,
      valueRatio: marketTop3 > 0 ? modelTop3 / marketTop3 : null,
      modelRank: modelRank.get(num),
      score: evals[i].score,
      coverage: evals[i].coverage,
      factors: evals[i].factors,
    };
  });
  rows.sort((a, b) => a.num - b.num);
  return { ok: true, errors: [], pace: paceInfo, horses: rows, dist, headcount: act.length };
}
