// 結果の精算と成績集計
import { comboKey } from './model.js';
import { UNIT } from './settings.js';

export function latestRevision(record) {
  return record.revisions[record.revisions.length - 1];
}

/**
 * 保存済みの買い目と実際の結果から収支を計算。
 * result: { top3:[a,b,c], widePayouts:{ 'a-b': 円(100円あたり) }, trioPayout: 円(100円あたり) }
 */
export function settle(plan, result) {
  const top3 = (result?.top3 || []).map(Number);
  const out = { stake: plan?.total || 0, ret: 0, hit: false, wideHits: 0, trioHit: false, details: [], missingPayouts: [] };
  if (!plan || plan.status !== 'bet' || top3.length !== 3) return out;
  const trioKey = comboKey(top3);
  for (const b of plan.bets) {
    const hit = b.type === 'wide' ? b.horses.every((x) => top3.includes(Number(x))) : comboKey(b.horses) === trioKey;
    let payout = null;
    if (hit) {
      payout = b.type === 'wide' ? Number(result.widePayouts?.[b.key]) : Number(result.trioPayout);
      if (!Number.isFinite(payout) || payout <= 0) {
        out.missingPayouts.push(`${b.type === 'wide' ? 'ワイド' : '三連複'}${b.key}`);
        payout = null;
      }
    }
    const ret = hit && payout ? (b.stake / UNIT) * payout : 0;
    out.ret += ret;
    if (hit) {
      out.hit = true;
      if (b.type === 'wide') out.wideHits++;
      else out.trioHit = true;
    }
    out.details.push({ type: b.type, key: b.key, stake: b.stake, hit, payout, ret });
  }
  out.ret = Math.round(out.ret);
  return out;
}

function emptyAgg() {
  return { races: 0, betRaces: 0, skipRaces: 0, settled: 0, hitRaces: 0, stake: 0, ret: 0, wideBets: 0, wideHits: 0, wideStake: 0, wideRet: 0, trioBets: 0, trioHits: 0, trioStake: 0, trioRet: 0, pending: 0 };
}

function addTo(a, rec) {
  const rev = latestRevision(rec);
  const plan = rev.snapshot.plan;
  a.races++;
  if (plan.status !== 'bet') {
    a.skipRaces++;
    return;
  }
  a.betRaces++;
  if (!rec.result) {
    a.pending++;
    return;
  }
  const st = settle(plan, rec.result);
  a.settled++;
  a.stake += st.stake;
  a.ret += st.ret;
  if (st.hit) a.hitRaces++;
  for (const d of st.details) {
    if (d.type === 'wide') {
      a.wideBets++;
      a.wideStake += d.stake;
      a.wideRet += d.ret;
      if (d.hit) a.wideHits++;
    } else {
      a.trioBets++;
      a.trioStake += d.stake;
      a.trioRet += d.ret;
      if (d.hit) a.trioHits++;
    }
  }
}

function finalize(a) {
  return {
    ...a,
    hitRate: a.settled ? a.hitRaces / a.settled : null,
    returnRate: a.stake ? a.ret / a.stake : null,
    profit: a.ret - a.stake,
    wideHitRate: a.wideBets ? a.wideHits / a.wideBets : null,
    wideReturnRate: a.wideStake ? a.wideRet / a.wideStake : null,
    trioHitRate: a.trioBets ? a.trioHits / a.trioBets : null,
    trioReturnRate: a.trioStake ? a.trioRet / a.trioStake : null,
  };
}

export function aggregate(records) {
  const all = emptyAgg();
  const byType = { central: emptyAgg(), local: emptyAgg() };
  for (const rec of records) {
    addTo(all, rec);
    const vt = latestRevision(rec).snapshot.race.venueType;
    if (byType[vt]) addTo(byType[vt], rec);
  }
  return { all: finalize(all), central: finalize(byType.central), local: finalize(byType.local) };
}
