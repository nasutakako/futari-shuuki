// 候補選定・買い目構築・予算配分・収支シミュレーション
import { comboKey, pairProb, trioProb, parseOdds } from './model.js';
import { effectiveBudget, mergeSettings, UNIT } from './settings.js';

const pct = (x) => `${(x * 100).toFixed(1)}%`;

/** 候補馬の選定。根拠の乏しい馬・推定複勝率が低い馬は除外し、理由を残す。 */
export function selectCandidates(analysis, settings) {
  const s = mergeSettings(settings);
  const eligible = [];
  const excluded = [];
  for (const h of analysis.horses) {
    if (h.coverage < s.minCoverage) {
      excluded.push({ ...h, reason: `評価項目の入力が不足（網羅率${Math.round(h.coverage * 100)}%）のため根拠が乏しい` });
    } else if (h.modelTop3 < s.minTop3Prob) {
      excluded.push({ ...h, reason: `推定複勝率${pct(h.modelTop3)}が基準${pct(s.minTop3Prob)}未満` });
    } else {
      eligible.push(h);
    }
  }
  eligible.sort((a, b) => b.modelTop3 - a.modelTop3);
  const candidates = eligible.slice(0, s.maxCandidates);
  for (const h of eligible.slice(s.maxCandidates)) {
    excluded.push({ ...h, reason: `候補上限（${s.maxCandidates}頭）を超えたため。推定複勝率${pct(h.modelTop3)}` });
  }
  const half = Math.ceil(analysis.horses.length / 2);
  const roles = candidates.map((h, i) => {
    const isLongshot = h.popularity >= Math.max(6, half) && (h.valueRatio ?? 0) >= 1.15;
    const role = i === 0 ? '軸' : isLongshot ? '穴' : '相手';
    return { ...h, role };
  });
  excluded.sort((a, b) => a.num - b.num);
  return { candidates: roles, excluded };
}

export function requiredCombos(nums) {
  const ns = [...nums].map(Number).sort((a, b) => a - b);
  const pairs = [];
  const trios = [];
  for (let i = 0; i < ns.length; i++)
    for (let j = i + 1; j < ns.length; j++) {
      pairs.push([ns[i], ns[j]]);
      for (let k = j + 1; k < ns.length; k++) trios.push([ns[i], ns[j], ns[k]]);
    }
  return { pairs, trios };
}

function betHits(bet, set) {
  return bet.horses.every((x) => set.includes(x));
}

/** 的中パターン（どの買い目が当たるか）ごとに着順の組み合わせを集約 */
export function outcomeGroups(bets, dist) {
  const groups = new Map();
  let covered = 0;
  for (const d of dist) {
    const hits = [];
    bets.forEach((b, i) => {
      if (b.type === 'wide' ? betHits(b, d.nums) : comboKey(b.horses) === d.key) hits.push(i);
    });
    const sig = hits.join(',');
    const g = groups.get(sig) || { hits, p: 0 };
    g.p += d.p;
    groups.set(sig, g);
    covered += d.p;
  }
  // 数値誤差の補正（全外れ側に寄せる）
  const miss = groups.get('') || { hits: [], p: 0 };
  miss.p = Math.max(0, miss.p + (1 - covered));
  groups.set('', miss);
  return [...groups.values()];
}

function betMult(b, conservative = true) {
  if (b.type === 'trio') return b.odds;
  return conservative ? b.oddsMin : b.oddsMax;
}

/** 回収目標（設定値）。ワイドは1点単独的中時、三連複は三連複1点だけ（ワイドを含めない）の払戻の下限。 */
export function returnTargets(total, s) {
  return {
    wide: Math.max(Number(s.wideMinReturn) || 0, (Number(s.wideReturnRatio) || 0) * total),
    trio: Math.max(Number(s.trioMinReturn) || 0, (Number(s.trioReturnRatio) || 0) * total),
  };
}

function* subsets(arr) {
  const n = arr.length;
  for (let m = 0; m < 1 << n; m++) yield arr.filter((_, i) => m & (1 << i));
}

/**
 * 買い目の組み合わせと金額を同時に決める。
 * 候補の部分集合 × 総額（100円刻み）をすべて試し、以下の制約を満たす中で
 * 期待対数収益（Kelly基準）が最大のものを選ぶ。どれも「買わない」より悪ければ null（見送り）。
 * - 総額は予算以内、各買い目は100円以上・100円単位
 * - ワイド1点だけの的中で 払戻 ≥ max(最低払戻, 総額×比率)（保守的オッズ）
 * - 三連複1点の払戻だけで（ワイドを含めず）払戻 ≥ max(最低払戻, 総額×比率)
 * - ワイドは必ず1点以上入れる（三連複だけの買い方はしない）
 * - 三連複はワイドと同じ馬でなくてよい（候補馬の中から三連複そのものの期待値で選ぶ）。三連複の合計はワイドの合計以下
 */
export function allocate(bets, dist, { budget, bankroll, settings }) {
  const groups = outcomeGroups(bets, dist);
  const W = bankroll;
  const f = (st) => {
    const cost = st.reduce((a, b) => a + b, 0) * UNIT;
    let v = 0;
    for (const g of groups) {
      if (g.p <= 0) continue;
      let ret = 0;
      for (const i of g.hits) ret += st[i] * UNIT * betMult(bets[i], true);
      v += g.p * Math.log(W - cost + ret);
    }
    return v;
  };
  const idx = bets.map((_, i) => i);
  const wideIdx = idx.filter((i) => bets[i].type === 'wide');
  const trioIdx = idx.filter((i) => bets[i].type === 'trio');
  const covers = (t, w) => bets[w].horses.every((x) => bets[t].horses.includes(x));
  const noBet = Math.log(W);
  let best = null;
  for (const ws of subsets(wideIdx)) {
    if (!ws.length) continue;
    const trioPool = trioIdx;
    for (const ts of subsets(trioPool)) {
      const sel = [...ws, ...ts];
      for (let T = UNIT; T <= budget; T += UNIT) {
        const tg = returnTargets(T, settings);
        const st = bets.map(() => 0);
        for (const w of ws) st[w] = Math.max(1, Math.ceil(tg.wide / (UNIT * bets[w].oddsMin) - 1e-9));
        // 三連複は同時に当たるワイドを含めず、三連複だけの払戻で目標を満たす
        for (const t of ts) st[t] = Math.max(1, Math.ceil(tg.trio / (UNIT * bets[t].odds) - 1e-9));
        let units = st.reduce((a, b) => a + b, 0);
        const target = T / UNIT;
        if (units > target) continue;
        // 残りを期待対数収益の増分が最大の買い目へ1口ずつ（総額をちょうどTにする）
        while (units < target) {
          const wu = ws.reduce((a, w) => a + st[w], 0);
          const tu = ts.reduce((a, t) => a + st[t], 0);
          let bi = -1;
          let bv = -Infinity;
          for (const i of sel) {
            if (bets[i].type === 'trio' && tu + 1 > wu) continue;
            st[i]++;
            const v = f(st);
            st[i]--;
            if (v > bv) {
              bv = v;
              bi = i;
            }
          }
          if (bi < 0) break;
          st[bi]++;
          units++;
        }
        if (units !== target) continue;
        const wu = ws.reduce((a, w) => a + st[w], 0);
        const tu = ts.reduce((a, t) => a + st[t], 0);
        if (tu > wu) continue;
        const v = f(st);
        if (v > noBet + 1e-12 && (!best || v > best.v)) best = { v, st: [...st] };
      }
    }
  }
  return best ? best.st.map((u) => u * UNIT) : null;
}

function betLabel(b) {
  return `${b.type === 'wide' ? 'ワイド' : '三連複'} ${b.horses.join('-')}`;
}

/** 的中パターン別の収支 */
export function simulate(bets, dist) {
  const total = bets.reduce((a, b) => a + b.stake, 0);
  const groups = outcomeGroups(bets, dist);
  const patterns = groups.map((g) => {
    const hitBets = g.hits.map((i) => bets[i]);
    const retMin = hitBets.reduce((a, b) => a + (b.stake / UNIT) * betMult(b, true) * UNIT, 0);
    const retMax = hitBets.reduce((a, b) => a + (b.stake / UNIT) * betMult(b, false) * UNIT, 0);
    const trio = hitBets.filter((b) => b.type === 'trio');
    const wides = hitBets.filter((b) => b.type === 'wide');
    let kind;
    let label;
    if (!hitBets.length) {
      kind = 'miss';
      label = 'すべて不的中';
    } else if (trio.length) {
      kind = 'trio';
      label = `${trio.map(betLabel).join('・')} 的中` + (wides.length ? `（同時に ${wides.map((w) => 'ワイド' + w.horses.join('-')).join('・')} も的中）` : '');
    } else if (wides.length >= 2) {
      kind = 'multiWide';
      label = `ワイド ${wides.map((w) => w.horses.join('-')).join('・')} の${wides.length}点が的中`;
    } else {
      kind = 'wide';
      label = `ワイド ${wides[0].horses.join('-')} のみ的中`;
    }
    return {
      kind,
      label,
      hits: hitBets.map((b) => b.key + ':' + b.type),
      p: g.p,
      returnMin: Math.round(retMin),
      returnMax: Math.round(retMax),
      profitMin: Math.round(retMin - total),
      profitMax: Math.round(retMax - total),
    };
  });
  const order = { trio: 0, multiWide: 1, wide: 2, miss: 3 };
  patterns.sort((a, b) => order[a.kind] - order[b.kind] || b.returnMin - a.returnMin);
  const expectedMin = patterns.reduce((a, x) => a + x.p * x.returnMin, 0);
  const expectedMax = patterns.reduce((a, x) => a + x.p * x.returnMax, 0);
  const hitProb = patterns.filter((x) => x.kind !== 'miss').reduce((a, x) => a + x.p, 0);
  const perBet = bets.map((b) => {
    const rmin = (b.stake / UNIT) * betMult(b, true) * UNIT;
    const rmax = (b.stake / UNIT) * betMult(b, false) * UNIT;
    return {
      key: b.key,
      type: b.type,
      returnMin: Math.round(rmin),
      returnMax: Math.round(rmax),
      profitMin: Math.round(rmin - total),
      profitMax: Math.round(rmax - total),
      recoversTotal: rmin >= total,
    };
  });
  return {
    total,
    patterns,
    perBet,
    expectedReturnMin: Math.round(expectedMin),
    expectedReturnMax: Math.round(expectedMax),
    expectedRateMin: total > 0 ? expectedMin / total : 0,
    expectedRateMax: total > 0 ? expectedMax / total : 0,
    hitProb,
    missLoss: -total,
  };
}

/** レースの買い目プランを作成 */
export function buildPlan({ race, analysis, odds, settings }) {
  const s = mergeSettings(settings);
  const budget = effectiveBudget(race.venueType, s);
  const plan = {
    status: 'skip',
    budget,
    total: 0,
    bets: [],
    wideEval: [],
    trioEval: [],
    missing: { pairs: [], trios: [] },
    candidates: [],
    excluded: [],
    skipReasons: [],
    reasons: [],
    warnings: [],
    simulation: null,
  };
  if (!analysis?.ok) {
    plan.status = 'incomplete';
    plan.skipReasons = analysis?.errors || ['分析に必要な情報が不足しています。'];
    return plan;
  }
  const { candidates, excluded } = selectCandidates(analysis, s);
  plan.candidates = candidates;
  plan.excluded = excluded;
  if (candidates.length < 2) {
    plan.skipReasons.push('馬券内に入る根拠がある候補馬が2頭未満のため、ワイドが組めません。');
    return plan;
  }
  const { pairs, trios } = requiredCombos(candidates.map((c) => c.num));
  const dist = analysis.dist;

  // ワイド：単独で期待値を満たすものだけ（三連複的中を前提にしない）
  for (const pr of pairs) {
    const key = comboKey(pr);
    const o = odds?.wide?.[key] || {};
    let min = parseOdds(o.min);
    let max = parseOdds(o.max);
    const prob = pairProb(dist, pr[0], pr[1]);
    if (min === null && max !== null) min = max;
    if (min === null) {
      plan.missing.pairs.push(key);
      plan.wideEval.push({ key, horses: pr, prob, status: 'missing', reason: 'オッズ未入力のため評価できません' });
      continue;
    }
    if (max === null) max = min;
    if (max < min) [min, max] = [max, min];
    const ev = prob * min;
    const evMax = prob * max;
    let reason = '';
    if (min < s.minWideOdds) reason = `低配当（保守的オッズ${min}倍 < 基準${s.minWideOdds}倍）`;
    else if (ev < s.minEvWide) reason = `期待値不足（保守的期待値${ev.toFixed(2)} < 基準${s.minEvWide}）`;
    plan.wideEval.push({ key, horses: pr, prob, oddsMin: min, oddsMax: max, ev, evMax, status: reason ? 'rejected' : 'ok', reason });
  }
  const wideOk = plan.wideEval.filter((w) => w.status === 'ok').sort((a, b) => b.ev - a.ev);
  wideOk.slice(s.maxWide).forEach((w) => {
    w.status = 'rejected';
    w.reason = `点数上限（${s.maxWide}点）を超えるため期待値上位を優先`;
  });
  const wideSel = wideOk.slice(0, s.maxWide);
  const wideKeys = new Set(wideSel.map((w) => w.key));

  // 三連複：選定ワイドの組み合わせを含むものだけ
  for (const tr of trios) {
    const key = comboKey(tr);
    const o = parseOdds(odds?.trio?.[key]);
    const prob = trioProb(dist, tr);
    if (o === null) {
      plan.missing.trios.push(key);
      plan.trioEval.push({ key, horses: tr, prob, status: 'missing', reason: 'オッズ未入力のため評価できません' });
      continue;
    }
    const ev = prob * o;
    const subPairs = [comboKey([tr[0], tr[1]]), comboKey([tr[0], tr[2]]), comboKey([tr[1], tr[2]])];
    const linked = subPairs.filter((k) => wideKeys.has(k));
    let reason = '';
    if (o < s.minTrioOdds) reason = `低配当（${o}倍 < 基準${s.minTrioOdds}倍）`;
    else if (ev < s.minEvTrio) reason = `期待値不足（${ev.toFixed(2)} < 基準${s.minEvTrio}）`;
    plan.trioEval.push({ key, horses: tr, prob, odds: o, ev, linked, status: reason ? 'rejected' : 'ok', reason });
  }
  const trioOk = plan.trioEval.filter((t) => t.status === 'ok').sort((a, b) => b.ev - a.ev);
  trioOk.slice(s.maxTrio).forEach((t) => {
    t.status = 'rejected';
    t.reason = `点数上限（${s.maxTrio}点）を超えるため期待値上位を優先`;
  });
  const trioSel = trioOk.slice(0, s.maxTrio);

  if (plan.missing.pairs.length || plan.missing.trios.length) {
    plan.warnings.push(
      `オッズ未入力の組み合わせ（ワイド${plan.missing.pairs.length}点・三連複${plan.missing.trios.length}点）は払戻を推測せず、購入対象から外しています。`
    );
  }
  const enteredWide = plan.wideEval.filter((w) => w.status !== 'missing').length;
  if (enteredWide === 0) {
    plan.status = 'incomplete';
    plan.skipReasons.push('ワイドのオッズが1点も入力されていません。候補馬の組み合わせのオッズを入力してください。');
    return plan;
  }
  if (!wideSel.length) {
    plan.skipReasons.push('期待値・配当の基準を満たすワイドがありません。ワイドは必ず入れるルールのため、三連複だけでは買いません。');
    return plan;
  }

  const candBets = [
    ...wideSel.map((w) => ({ type: 'wide', key: w.key, horses: w.horses, oddsMin: w.oddsMin, oddsMax: w.oddsMax, prob: w.prob, ev: w.ev, evMax: w.evMax })),
    ...trioSel.map((t) => ({ type: 'trio', key: t.key, horses: t.horses, odds: t.odds, prob: t.prob, ev: t.ev })),
  ];
  const stakes = allocate(candBets, dist, { budget, bankroll: budget * s.bankrollMultiple, settings: s });
  if (!stakes) {
    const tg = returnTargets(1000, s);
    plan.skipReasons.push(
      `回収目標（ワイド1点的中で最低${s.wideMinReturn}円かつ総額の${Math.round(s.wideReturnRatio * 100)}%以上、三連複の払戻だけ（ワイド除く）で最低${s.trioMinReturn}円かつ総額の${Math.round(s.trioReturnRatio * 100)}%以上。例：1,000円購入ならワイド${tg.wide}円・三連複${tg.trio}円）を満たし、かつ長期的な収益がプラスになる配分が予算内にありません。`
    );
    return plan;
  }
  candBets.forEach((b, i) => (b.stake = stakes[i]));
  const bets = candBets.filter((b) => b.stake > 0);
  for (const b of candBets) {
    if (b.stake === 0) {
      const arr = b.type === 'wide' ? plan.wideEval : plan.trioEval;
      const e = arr.find((x) => x.key === b.key);
      if (e) {
        e.status = 'rejected';
        e.reason = '回収目標・予算の制約の中で、外した方が収益が良いため不採用';
      }
    }
  }
  if (!bets.length) {
    plan.skipReasons.push('予算内で長期的な収益がプラスになる配分が見つかりませんでした。');
    return plan;
  }
  const total = bets.reduce((a, b) => a + b.stake, 0);
  if (total > budget || bets.some((b) => b.stake % UNIT !== 0)) {
    throw new Error('予算ルール違反の買い目が生成されました（安全のため中止）');
  }
  plan.bets = bets;
  plan.total = total;
  plan.status = 'bet';
  plan.simulation = simulate(bets, dist);
  plan.reasons = explain(plan, analysis, s);
  return plan;
}

function explain(plan, analysis, s) {
  const r = [];
  const sim = plan.simulation;
  const axis = plan.candidates[0];
  r.push(`軸は${axis.num}番${axis.name}（推定複勝率${pct(axis.modelTop3)}、市場評価${pct(axis.marketTop3)}、${axis.popularity}番人気）。`);
  const holes = plan.candidates.filter((c) => c.role === '穴');
  if (holes.length)
    r.push(
      `穴馬として ${holes.map((h) => `${h.num}番${h.name}（${h.popularity}番人気・推定複勝率は市場の${h.valueRatio.toFixed(2)}倍）`).join('、')} を採用。`
    );
  for (const b of plan.bets) {
    if (b.type === 'wide')
      r.push(
        `ワイド${b.key}：推定的中率${pct(b.prob)}×保守的オッズ${b.oddsMin}倍＝期待値${b.ev.toFixed(2)}${b.oddsMax !== b.oddsMin ? `（上限オッズなら${b.evMax.toFixed(2)}）` : ''}。単独で基準を満たすため購入。`
      );
    else {
      const wideKeys = plan.bets.filter((x) => x.type === 'wide').map((x) => x.key);
      const pairs = [[0, 1], [0, 2], [1, 2]].map(([i, j]) => [b.horses[i], b.horses[j]].sort((x, y) => x - y).join('-'));
      const overlap = pairs.filter((k) => wideKeys.includes(k));
      r.push(
        `三連複${b.key}：推定的中率${pct(b.prob)}×${b.odds}倍＝期待値${b.ev.toFixed(2)}。${overlap.length ? `ワイド${overlap.join('・')}と重なるので、当たればワイドも同時に当たる。` : 'ワイドとは別の組み合わせで、三連複単独の期待値で選んだ。'}`
      );
    }
  }
  const tg = returnTargets(plan.total, s);
  const wideRets = sim.perBet.filter((p) => p.type === 'wide').map((p) => p.returnMin);
  r.push(
    `回収目標：ワイド1点だけの的中で${Math.round(tg.wide)}円以上（総額${plan.total}円の${Math.round(s.wideReturnRatio * 100)}%・最低${s.wideMinReturn}円）→ 最小${Math.min(...wideRets)}円で達成（保守的オッズ基準）。`
  );
  const trioRets = sim.perBet.filter((p) => p.type === 'trio').map((p) => p.returnMin);
  if (trioRets.length)
    r.push(
      `三連複は三連複の払戻だけで${Math.round(tg.trio)}円以上（総額の${Math.round(s.trioReturnRatio * 100)}%・最低${s.trioMinReturn}円、ワイドは含めない）→ 最小${Math.min(...trioRets)}円で達成。同時に当たるワイドの分はさらに上乗せ。`
    );
  else r.push('三連複は回収目標・期待値の条件を満たす組み合わせがないため購入しません。');
  const rec = sim.perBet.filter((p) => p.type === 'wide' && p.recoversTotal).length;
  const wn = wideRets.length;
  if (rec < wn) r.push(`ワイド${wn}点のうち${wn - rec}点は、その1点だけの的中では総額に届かず赤字になります（目標の${Math.round(s.wideReturnRatio * 100)}%回収は満たす）。`);
  if (plan.total < plan.budget)
    r.push(`予算上限${plan.budget}円のうち${plan.total}円のみ使用。これ以上増やすと長期的な収益が下がるため購入しません。`);
  r.push(
    `推定回収率（保守的）${(sim.expectedRateMin * 100).toFixed(0)}%、何らかの的中確率${pct(sim.hitProb)}。※推定値はあなたの評価入力と市場オッズに基づくモデル計算で、結果を保証するものではありません。`
  );
  return r;
}
