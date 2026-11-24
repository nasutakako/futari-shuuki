// 貼り付けたページ内容からレース情報・出走馬・近走・オッズを読み取る。
// 使えるときは Claude（sample）に読ませ、使えないときは表の形式から読み取る。
// どちらも「書かれていることだけ」を使い、推測で補わない。
import { parseOddsPaste, parseHorsesPaste } from './paste-parse.js';

const MAX_CHARS = 120000;

function prompt(text, needOdds) {
  return `あなたは競馬の出馬表・オッズのページを構造化するツールです。
次の「貼り付け内容」は競馬サイトのページを人がコピーしたものです。書かれている内容だけを、指定のJSONにしてください。
書かれていない値は入れないこと（推測・補完・計算での穴埋めは禁止）。JSONのみを出力すること。

{"race":{"date":"YYYY-MM-DD","venue":"競馬場名（例: 大井）","raceNo":数値,"name":"レース名","surface":"芝 または ダート","distance":数値},
 "horses":[{"num":馬番,"frame":枠番,"name":"馬名","jockey":"騎手名","winOdds":単勝オッズ,"scratched":出走取消・除外ならtrue,
   "past":[{"date":"YYYY-MM-DD","venue":"競馬場名","distance":距離m,"surface":"芝 または ダート","place":着順,"field":出走頭数,"pop":人気,"margin":勝ち馬とのタイム差(秒)・1着なら2着との差を負の数,"going":"良/稍重/重/不良","corners":[コーナー通過順位の数値...],"last3f":上がり3ハロン(秒)}]}]${
    needOdds ? `,
 "wide":{"1-2":[下限オッズ,上限オッズ]},
 "trio":{"1-2-3":オッズ}` : ''
  }}

ルール:
- 近走（過去の成績）は新しい順に最大5走。着差が秒で書かれていなければ margin は入れない。
- 馬番の組み合わせは小さい順に "-" でつなぐ。${needOdds ? '\n- オッズ表がなければ wide・trio は空のオブジェクト。' : ''}
- 1頭も読み取れなければ horses は空配列。

貼り付け内容:
<<<
${text.slice(0, MAX_CHARS)}
>>>`;
}

const n = (v) => {
  const x = Number(String(v ?? '').replace(/,/g, ''));
  return Number.isFinite(x) ? x : null;
};
const str = (v, max = 40) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const pairKey = (k, len) => {
  const parts = String(k).split(/[-ー－・,\s]+/).map(Number);
  if (parts.length !== len || parts.some((x) => !(x >= 1 && x <= 18)) || new Set(parts).size !== len) return null;
  return parts.sort((a, b) => a - b).join('-');
};

/** AIの出力を検査して、アプリの形にそろえる */
export function sanitizeRead(o) {
  const race = o?.race || {};
  const out = {
    race: {
      date: /^\d{4}-\d{2}-\d{2}$/.test(race.date || '') ? race.date : '',
      venue: str(race.venue, 10),
      raceNo: n(race.raceNo) && n(race.raceNo) <= 12 ? n(race.raceNo) : '',
      name: str(race.name, 60),
      surface: /ダ/.test(race.surface || '') ? 'ダート' : /芝/.test(race.surface || '') ? '芝' : '',
      distance: n(race.distance) && n(race.distance) >= 200 && n(race.distance) <= 4000 ? n(race.distance) : '',
    },
    horses: [],
    odds: { wide: {}, trio: {} },
  };
  const seen = new Set();
  for (const h of Array.isArray(o?.horses) ? o.horses : []) {
    const num = n(h?.num);
    if (!(num >= 1 && num <= 18) || seen.has(num) || !str(h?.name)) continue;
    seen.add(num);
    const past = (Array.isArray(h.past) ? h.past : []).slice(0, 5).map((p) => ({
      date: /^\d{4}-\d{2}-\d{2}$/.test(p?.date || '') ? p.date : '',
      venue: str(p?.venue, 10),
      distance: n(p?.distance),
      surface: /ダ/.test(p?.surface || '') ? 'ダート' : /芝/.test(p?.surface || '') ? '芝' : '',
      place: n(p?.place) && n(p.place) <= 18 ? n(p.place) : null,
      field: n(p?.field),
      pop: n(p?.pop),
      margin: n(p?.margin) !== null && Math.abs(n(p.margin)) < 30 ? n(p.margin) : null,
      going: str(p?.going, 4),
      corners: Array.isArray(p?.corners) ? p.corners.map(n).filter((x) => x >= 1 && x <= 18) : [],
      last3f: n(p?.last3f),
    })).filter((p) => p.date);
    const wo = n(h.winOdds);
    out.horses.push({ num, frame: n(h.frame) || '', name: str(h.name), jockey: str(h.jockey, 20), winOdds: wo && wo >= 1 ? wo : null, scratched: !!h.scratched, past });
  }
  out.horses.sort((a, b) => a.num - b.num);
  for (const [k, v] of Object.entries(o?.wide || {})) {
    const key = pairKey(k, 2);
    const arr = Array.isArray(v) ? v.map(n) : [n(v)];
    if (key && arr[0] >= 1) out.odds.wide[key] = { min: arr[0], max: arr[1] >= arr[0] ? arr[1] : arr[0] };
  }
  for (const [k, v] of Object.entries(o?.trio || {})) {
    const key = pairKey(k, 3);
    if (key && n(v) >= 1) out.odds.trio[key] = n(v);
  }
  return out;
}

/**
 * @param {string} text 貼り付け内容
 * @param {Function|null} sample claude.use('sample') の結果（なければ表の形式から読む）
 */
export async function readPastedRace(text, sample) {
  // オッズの表は形式から確実に読めるので先に読む（AIに大量の数字を書き写させない）
  const odds = parseOddsPaste(text);
  const hasOdds = Object.keys(odds.wide).length + Object.keys(odds.trio).length > 0;
  if (sample) {
    let o;
    try {
      o = await sample.json(prompt(text, !hasOdds), { modelTier: 'default' });
    } catch (e) {
      const msg = { not_granted: 'AIの利用が許可されていません。', rate_limited: 'AIの利用が混み合っています。少し待ってからもう一度押してください。' }[e?.code];
      throw new Error(msg || `AIで読み取れませんでした（${e?.code || 'error'}）。`);
    }
    const r = sanitizeRead(o);
    if (hasOdds) r.odds = { wide: odds.wide, trio: odds.trio };
    return r;
  }
  const { horses } = parseHorsesPaste(text);
  return {
    race: {},
    horses: horses.map((h) => ({ ...h, winOdds: h.winOdds ? Number(h.winOdds) : null, past: [] })),
    odds: { wide: odds.wide, trio: odds.trio },
  };
}

// ---------------- スクリーンショットから読む ----------------
function imagePrompt(nImages) {
  return `添付の画像${nImages}枚は、競馬サイトやアプリ（地方競馬公式サイト、netkeiba、SPAT4、楽天競馬など）の画面のスクリーンショットです。
同じ1レースの「出馬表」「近走成績」「単勝オッズ」「ワイドオッズ」「3連複オッズ」などが写っています（一部だけの場合もあります）。
画像に写っている内容だけを、次のJSONにしてください。写っていない値は入れないこと（推測・補完・計算での穴埋めは禁止）。読み取りに自信がない数字は入れないこと。JSONのみを出力すること。

{"race":{"date":"YYYY-MM-DD","venue":"競馬場名（例: 大井）","raceNo":数値,"name":"レース名","surface":"芝 または ダート","distance":数値},
 "horses":[{"num":馬番,"frame":枠番,"name":"馬名","jockey":"騎手名","winOdds":単勝オッズ,"scratched":出走取消・除外ならtrue,
   "past":[{"date":"YYYY-MM-DD","venue":"競馬場名","distance":距離m,"surface":"芝 または ダート","place":着順,"field":出走頭数,"pop":人気,"margin":勝ち馬とのタイム差(秒)・1着なら2着との差を負の数,"going":"良/稍重/重/不良","corners":[コーナー通過順位の数値...],"last3f":上がり3ハロン(秒)}]}],
 "wide":{"1-2":[下限オッズ,上限オッズ]},
 "trio":{"1-2-3":オッズ}}

ルール:
- 近走は新しい順に最大5走。着差が秒で写っていなければ margin は入れない。年が写っていない日付は入れない。
- 馬番の組み合わせは小さい順に "-" でつなぐ。ワイドのオッズが1つだけなら [そのオッズ, そのオッズ]。
- 写っていない項目は省略し、オッズが写っていなければ wide・trio は空のオブジェクト。`;
}

export function mergeRead(a, b) {
  const race = { ...a.race };
  for (const [k, v] of Object.entries(b.race)) if (v !== '' && v != null && (race[k] === '' || race[k] == null)) race[k] = v;
  const byNum = new Map(a.horses.map((h) => [h.num, { ...h }]));
  for (const h of b.horses) {
    const cur = byNum.get(h.num);
    if (!cur) byNum.set(h.num, { ...h });
    else {
      for (const k of ['frame', 'name', 'jockey', 'winOdds']) if (!cur[k] && h[k]) cur[k] = h[k];
      cur.scratched = cur.scratched || h.scratched;
      if ((h.past?.length || 0) > (cur.past?.length || 0)) cur.past = h.past;
    }
  }
  return {
    race,
    horses: [...byNum.values()].sort((x, y) => x.num - y.num),
    odds: { wide: { ...a.odds.wide, ...b.odds.wide }, trio: { ...a.odds.trio, ...b.odds.trio } },
  };
}

/**
 * スクリーンショット（複数可）を読み取る。1回に送れる枚数を超える分は分けて読み、結果をまとめる。
 * @param {File[]} files
 * @param {Function} sample
 * @param {(msg:string)=>void} [onProgress]
 */
export async function readScreenshots(files, sample, onProgress) {
  if (!sample) throw new Error('この画面ではAIが使えないため、画像を読み取れません（claude.ai上で開いてください）。');
  const lim = await sample.limits().catch(() => null);
  if (!lim?.images) throw new Error('この画面では画像を送れません。文字の貼り付けを使ってください。');
  const ok = files.filter((f) => lim.images.mediaTypes.includes(f.type) && f.size <= lim.images.maxInputBytes);
  if (!ok.length) throw new Error('読み取れる画像がありません（画像の形式か大きさを確認してください）。');
  const per = Math.max(1, lim.images.maxCount);
  let result = { race: {}, horses: [], odds: { wide: {}, trio: {} } };
  for (let i = 0; i < ok.length; i += per) {
    const part = ok.slice(i, i + per);
    onProgress?.(`画像を読み取り中（${Math.min(i + per, ok.length)}/${ok.length}枚）…`);
    let o;
    try {
      o = await sample.json(imagePrompt(part.length), { images: part, modelTier: 'default' });
    } catch (e) {
      const msg = {
        not_granted: 'AIの利用が許可されていません。',
        rate_limited: 'AIの利用が混み合っています。少し待ってからもう一度押してください。',
        image_rejected: '画像を読み込めませんでした（枚数・形式・大きさ）。',
        images_unavailable: 'この画面では画像を送れません。',
      }[e?.code];
      throw new Error(msg || `AIで読み取れませんでした（${e?.code || 'error'}）。`);
    }
    result = mergeRead(result, sanitizeRead(o));
  }
  return result;
}
