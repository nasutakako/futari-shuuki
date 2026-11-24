// 近走成績（出馬表の前走〜4走前）から、馬の評価を自動でつける。
// データがない項目は null（不明）のままにして、推測で埋めない。
// あくまで機械的な目安なので、手で直した項目はそちらを優先する。

const W_RECENT = [1, 0.8, 0.6, 0.5];

/** 1走ぶんの内容点（1〜5）。勝ち馬との着差（秒）を主に、着順と格を少し加味 */
export function runScore(run) {
  if (!run || !run.place) return null; // 中止・除外など
  const m = run.margin;
  let s;
  if (m === null || m === undefined) {
    const r = run.field ? run.place / run.field : null;
    if (r === null) return null;
    s = r <= 0.1 ? 4.5 : r <= 0.25 ? 4 : r <= 0.45 ? 3.2 : r <= 0.7 ? 2.4 : 1.6;
  } else if (m <= 0) s = run.place === 1 ? 5 : 4.7;
  else if (m <= 0.2) s = 4.6;
  else if (m <= 0.4) s = 4.1;
  else if (m <= 0.7) s = 3.5;
  else if (m <= 1.0) s = 3.0;
  else if (m <= 1.5) s = 2.4;
  else if (m <= 2.5) s = 1.8;
  else s = 1.2;
  if (run.place <= 3) s += 0.2;
  const g = String(run.grade || '').toUpperCase();
  if (/^G1|JG1/.test(g)) s += 0.5;
  else if (/^G[23]|JG[23]/.test(g)) s += 0.3;
  else if (/^L|^OP/.test(g)) s += 0.15;
  return Math.max(1, Math.min(5, s));
}

function wavg(items) {
  let a = 0;
  let w = 0;
  for (const [v, wt] of items) {
    if (v === null || v === undefined) continue;
    a += v * wt;
    w += wt;
  }
  return w > 0 ? a / w : null;
}
const toRating = (v) => (v === null ? null : Math.max(1, Math.min(5, Math.round(v))));
const raw = (v) => (v === null ? null : v);
const isHeavy = (g) => /稍|重|不良/.test(g || '');

function placeLabel(r) {
  if (!r.place) return r.placeText || '—';
  const m =
    r.margin === null || r.margin === undefined
      ? ''
      : r.place === 1
        ? `・${Math.abs(r.margin).toFixed(1)}秒差で勝利`
        : r.margin <= 0
          ? '・同タイム'
          : `・${r.margin.toFixed(1)}秒差`;
  return `${r.place}着(${r.field || '?'}頭${r.pop ? `・${r.pop}人気` : ''}${m})`;
}

/**
 * @param {{past?:object[]}} horse 取得した出走馬（past: 新しい順）
 * @param {{distance?:number|string, surface?:string, venue?:string, going?:string}} race 今回のレース
 * @returns {{ratings:Record<string,number|null>, style:string, basis:string[], runs:number}}
 */
export function autoEvaluate(horse, race) {
  const past = (horse.past || []).filter((r) => r && r.date);
  const ratings = { ability: null, form: null, distance: null, course: null, going: null };
  const rawv = { ability: null, form: null, distance: null, course: null, going: null };
  const basis = [];
  if (!past.length) {
    return { ratings, raw: rawv, style: '', basis: ['近走データなし（新馬・転入初戦など）。自動評価はできません。'], runs: 0 };
  }
  const scored = past.map((r) => ({ r, s: runScore(r) }));
  basis.push(`近${past.length}走: ${past.map(placeLabel).join('／')}`);

  // 近走成績：新しい走ほど重く
  rawv.form = wavg(scored.map((x, i) => [x.s, W_RECENT[i] ?? 0.4]));
  // 能力：近走のうち良い2走の平均（ピークの力）
  const top = scored.map((x) => x.s).filter((v) => v !== null).sort((a, b) => b - a).slice(0, 2);
  rawv.ability = top.length ? top.reduce((a, b) => a + b, 0) / top.length : null;

  const D = Number(race?.distance) || null;
  const S = race?.surface || '';
  if (D && S) {
    const same = scored.filter((x) => x.r.surface === S && x.r.distance && Math.abs(x.r.distance - D) <= 200);
    if (same.length) {
      rawv.distance = wavg(same.map((x) => [x.s, 1]));
      basis.push(`${S}${D - 200}〜${D + 200}m: ${same.length}走（${same.map((x) => placeLabel(x.r)).join('・')}）`);
    } else basis.push(`${S}${D}m前後の近走なし（距離適性は不明）`);
  }
  if (race?.venue && S) {
    const same = scored.filter((x) => x.r.venue === race.venue && x.r.surface === S);
    if (same.length) {
      rawv.course = wavg(same.map((x) => [x.s, 1]));
      basis.push(`${race.venue}${S}: ${same.length}走（${same.map((x) => placeLabel(x.r)).join('・')}）`);
    } else basis.push(`${race.venue}${S}の近走なし（コース適性は不明）`);
  }
  if (race?.going && race.going !== '不明') {
    const heavy = isHeavy(race.going);
    const same = scored.filter((x) => x.r.going && isHeavy(x.r.going) === heavy);
    if (same.length) {
      rawv.going = wavg(same.map((x) => [x.s, 1]));
      basis.push(`${heavy ? '稍重〜不良' : '良'}馬場: ${same.length}走`);
    }
  }

  // 脚質：最初のコーナー通過順 ÷ 頭数
  const pos = past.filter((r) => r.corners?.length && r.field).map((r) => r.corners[0] / r.field);
  let style = '';
  if (pos.length) {
    const avg = pos.reduce((a, b) => a + b, 0) / pos.length;
    const leads = past.filter((r) => r.corners?.[0] === 1).length;
    style = leads >= Math.ceil(pos.length / 2) || avg <= 0.12 ? '逃げ' : avg <= 0.35 ? '先行' : avg <= 0.65 ? '差し' : '追込';
    basis.push(`脚質: ${style}（最初のコーナー平均 ${Math.round(avg * 100)}%地点）`);
  }
  const f3 = past.map((r) => r.last3f).filter(Boolean);
  if (f3.length) basis.push(`上がり3F: ${f3.join('・')}`);
  for (const k of Object.keys(rawv)) ratings[k] = toRating(rawv[k]);
  return { ratings, raw: rawv, style, basis, runs: past.length };
}

/**
 * レース全体で評価する。各項目を出走馬どうしで比べ（平均=3、ばらつきで1〜5に割り振る）、
 * 「今回の相手関係の中でどうか」を評価にする。データのない馬・項目は null のまま。
 * @returns {Map<number, ReturnType<typeof autoEvaluate>>}
 */
export function autoEvaluateRace(horses, race) {
  const res = new Map();
  for (const h of horses) if (!h.scratched) res.set(Number(h.num), autoEvaluate(h, race));
  for (const k of ['ability', 'form', 'distance', 'course', 'going']) {
    const vals = [...res.values()].map((r) => r.raw[k]).filter((v) => v !== null);
    if (vals.length < 3) continue; // 比べる相手が少ない項目は絶対値のまま
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length) || 1;
    for (const r of res.values()) {
      if (r.raw[k] === null) continue;
      r.ratings[k] = Math.max(1, Math.min(5, Math.round(3 + (1.2 * (r.raw[k] - mean)) / sd)));
    }
  }
  return res;
}
