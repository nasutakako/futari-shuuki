// 予算ルール（上限）。設定でこれより下げることはできるが、超えることはできない。
export const RULE_MAX_BUDGET = Object.freeze({ central: 1500, local: 500 });
export const UNIT = 100;

export const VENUE_TYPE_LABEL = { central: '中央', local: '地方' };

export const DEFAULT_WEIGHTS = Object.freeze({
  ability: 3,
  form: 2,
  distance: 1.5,
  course: 1.5,
  pace: 1,
  gate: 0.5,
  jockey: 1,
  going: 1,
});

export const DEFAULT_SETTINGS = Object.freeze({
  budget: { central: 1500, local: 500 },
  // 評価の反映度：評価スコア1点差あたりの勝率補正（指数）。0で市場評価のみ。
  beta: 0.4,
  // 想定資金 = 1レース予算 × この倍率（Kelly基準の配分計算に使用）
  bankrollMultiple: 20,
  // 評価項目の網羅率がこれ未満の馬は「根拠が乏しい」として候補外
  minCoverage: 0.5,
  // 推定複勝率（3着以内率）がこれ未満の馬は候補外
  minTop3Prob: 0.2,
  maxCandidates: 5,
  minEvWide: 1.05,
  minEvTrio: 1.1,
  minWideOdds: 1.5,
  minTrioOdds: 5.0,
  // 回収目標：ワイド1点だけの的中で max(最低払戻, 総額×比率) 以上
  wideMinReturn: 500,
  wideReturnRatio: 0.8,
  // 回収目標：三連複1点の払戻だけ（同時に当たるワイドは含めない）で max(最低払戻, 総額×比率) 以上
  trioMinReturn: 500,
  trioReturnRatio: 2.0,
  maxWide: 4,
  maxTrio: 3,
  weights: { ...DEFAULT_WEIGHTS },
});

export function mergeSettings(s) {
  const base = structuredCloneSafe(DEFAULT_SETTINGS);
  if (!s || typeof s !== 'object') return base;
  const out = { ...base, ...s };
  out.budget = { ...base.budget, ...(s.budget || {}) };
  out.weights = { ...base.weights, ...(s.weights || {}) };
  return out;
}

export function structuredCloneSafe(o) {
  return JSON.parse(JSON.stringify(o));
}

/** 実際に使う予算（ルール上限を超えない、100円単位） */
export function effectiveBudget(venueType, settings) {
  const cap = RULE_MAX_BUDGET[venueType];
  if (!cap) throw new Error(`不明な競馬区分: ${venueType}`);
  const req = Number(settings?.budget?.[venueType]);
  const v = Number.isFinite(req) && req > 0 ? Math.min(cap, req) : cap;
  return Math.floor(v / UNIT) * UNIT;
}
