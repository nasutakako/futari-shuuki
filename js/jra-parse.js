// JRA公式サイト（www.jra.go.jp/JRADB/）のHTMLを読み取る純粋関数群。
// 取得は tools/jra-fetch.mjs が行う（ブラウザ／Artifactからは直接取得できないため）。
// 個人利用の範囲で、必要なときだけ取得する前提。

const ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };
export function decodeEntities(s) {
  return String(s)
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENT[m]);
}
export function text(html) {
  return decodeEntities(String(html).replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}
function num(s) {
  const v = Number(String(s).replace(/,/g, '').trim());
  return Number.isFinite(v) ? v : null;
}
function cut(html, startMarker, endMarker) {
  const i = html.indexOf(startMarker);
  if (i < 0) return '';
  const j = endMarker ? html.indexOf(endMarker, i + startMarker.length) : -1;
  return j < 0 ? html.slice(i) : html.slice(i, j);
}

/** doAction('/JRADB/accessX.html','cname') と href="...?CNAME=..." の両方を拾う */
export function findLinks(html) {
  const out = [];
  const re1 = /doAction\(\s*'(\/JRADB\/access\w+\.html)'\s*,\s*'([^']+)'\s*\)/g;
  const re2 = /href="(\/JRADB\/access\w+\.html)\?CNAME=([^"&]+)"/g;
  let m;
  while ((m = re1.exec(html))) out.push({ path: m[1], cname: m[2] });
  while ((m = re2.exec(html))) out.push({ path: m[1], cname: m[2] });
  return out;
}

/** cname から 22桁のレースキー（例: 1005202605061120261123）を取り出す */
export function raceKeyOf(cname) {
  const m = String(cname).match(/^pw\d{2,3}[a-z]{2,3}(\d{22})/);
  return m ? m[1] : null;
}

/** レースキーの中身。場コード(05=東京など)・年・回・日・R・日付 */
export const VENUES = { '01': '札幌', '02': '函館', '03': '福島', '04': '新潟', '05': '東京', '06': '中山', '07': '中京', '08': '京都', '09': '阪神', '10': '小倉' };
export function decodeRaceKey(key) {
  const m = String(key).match(/^\d{2}(\d{2})(\d{4})(\d{2})(\d{2})(\d{2})(\d{4})(\d{2})(\d{2})$/);
  if (!m) return null;
  return { venueCode: m[1], venue: VENUES[m[1]] || '', year: m[2], kai: Number(m[3]), day: Number(m[4]), raceNo: Number(m[5]), date: `${m[6]}-${m[7]}-${m[8]}` };
}

/** レース見出し（出馬表・オッズページ共通） */
export function parseRaceHeader(html) {
  const h = cut(html, 'class="race_header', 'class="prize"') || html;
  const dateTxt = text((h.match(/class="cell date">([\s\S]*?)<\/div>/) || [])[1] || '');
  const dm = dateTxt.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
  const timeTxt = text((h.match(/class="cell time">([\s\S]*?)<\/div>/) || [])[1] || '');
  const tm = timeTxt.match(/(\d{1,2})時(\d{2})分/);
  const raceNo = num((h.match(/alt="(\d{1,2})レース"/) || [])[1]);
  const name = text((h.match(/class="race_name">([\s\S]*?)<\/span>\s*<\/span>/) || h.match(/class="race_name">([\s\S]*?)<\/span>/) || [])[1] || '');
  const grade = (h.match(/icon_grade_(g\d|jg\d|l|op)/i) || [])[1] || '';
  const courseHtml = (h.match(/class="cell course">([\s\S]*?)<\/div>/) || [])[1] || '';
  const distance = num((text(courseHtml).match(/([\d,]+)\s*メートル/) || [])[1]);
  const detail = text((courseHtml.match(/class="detail">([\s\S]*?)<\/span>/) || [])[1] || '');
  const surface = /障/.test(detail) ? '障害' : /ダ/.test(detail) ? 'ダート' : /芝/.test(detail) ? '芝' : '';
  const meeting = (dateTxt.match(/(\d+回\S+?\d+日)/) || [])[1] || '';
  const venue = (meeting.match(/\d+回(\D+?)\d+日/) || [])[1] || '';
  return {
    date: dm ? `${dm[1]}-${dm[2].padStart(2, '0')}-${dm[3].padStart(2, '0')}` : '',
    meeting,
    venue,
    postTime: tm ? `${tm[1].padStart(2, '0')}:${tm[2]}` : '',
    raceNo,
    name,
    grade: grade.toUpperCase(),
    distance,
    surface,
    courseDetail: detail.replace(/[（）()]/g, ''),
  };
}

/** オッズの時点表示（「最終オッズ」「15時20分現在」など） */
export function parseOddsStatus(html) {
  const r = cut(html, 'class="refresh_line', '</div></div>');
  const t = text((r.match(/class="cell time">([\s\S]*?)<\/div>/) || [])[1] || '');
  return t || '';
}

/** 出馬表の開催選択ページ → 開催日のリンク */
export function parseEntryIndex(html) {
  const seen = new Set();
  return findLinks(html)
    .filter((l) => l.path === '/JRADB/accessD.html' && /^pw01drl/.test(l.cname))
    .filter((l) => (seen.has(l.cname) ? false : seen.add(l.cname)));
}

/** 開催日のレース一覧ページ */
export function parseEntryDay(html) {
  const caption = text((html.match(/id="race_list"[\s\S]*?<h2>([\s\S]*?)<\/h2>/) || [])[1] || '');
  const dm = caption.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
  const meeting = (caption.match(/(\d+回\S+?\d+日)/) || [])[1] || '';
  const tbody = cut(html, '<tbody', '</tbody>');
  const races = [];
  for (const row of tbody.split(/<tr[\s>]/).slice(1)) {
    const link = findLinks(row).find((l) => l.path === '/JRADB/accessD.html' && /^pw01dde/.test(l.cname));
    if (!link) continue;
    const raceNo = num((row.match(/alt="(\d{1,2})レース"/) || [])[1]);
    const time = text((row.match(/class="time">([\s\S]*?)<\/td>/) || [])[1] || '');
    const tm = time.match(/(\d{1,2})時(\d{2})分/);
    const rn = (row.match(/class="race_name">([\s\S]*?)<\/td>/) || [])[1] || '';
    const name = text((rn.match(/<div>\s*<div>([\s\S]*?)<\/div>/) || [])[1] || rn);
    const course = text((row.match(/class="course">([\s\S]*?)<\/span>/) || [])[1] || '');
    const distance = num(text((row.match(/class="dist">([\d,]+)/) || [])[1] || ''));
    const headcount = num((text((row.match(/class="num">([\s\S]*?)<\/span>\s*<\/span>/) || row.match(/class="num">(\d+)/) || [])[1] || '').match(/\d+/) || [])[0]);
    races.push({
      key: raceKeyOf(link.cname),
      raceNo,
      postTime: tm ? `${tm[1].padStart(2, '0')}:${tm[2]}` : time,
      name,
      surface: course === 'ダート' ? 'ダート' : course.includes('障') ? '障害' : course === '芝' ? '芝' : course,
      distance,
      headcount,
      entryCname: link.cname,
    });
  }
  return {
    date: dm ? `${dm[1]}-${dm[2].padStart(2, '0')}-${dm[3].padStart(2, '0')}` : '',
    meeting,
    venue: (meeting.match(/\d+回(\D+?)\d+日/) || [])[1] || '',
    races,
  };
}

function isScratched(rowHtml) {
  return /取消|除外|競走除外|出走取消/.test(text(rowHtml));
}

/** 馬番セル。取消・除外の馬は馬番の代わりに「取消」等が入るため、直前の馬番+1とみなす（馬番順の表） */
function rowNum(row, last) {
  const cell = (row.match(/<td class="num">([\s\S]*?)<\/td>/) || [])[1];
  if (cell === undefined) return null;
  const n = num(text(cell));
  if (n) return { num: n, scratched: false };
  if (/取消|除外|中止/.test(text(cell))) return { num: last + 1, scratched: true };
  return null;
}

/** 出馬表の近走セル（前走〜4走前）。出走していない欄は null */
export function parsePastRun(cell) {
  const g = (re) => text((cell.match(re) || [])[1] || '');
  const date = g(/class="date">([\s\S]*?)<\/div>/);
  const dm = date.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
  if (!dm) return null;
  const placeTxt = g(/class="place">([\s\S]*?)<\/div>/);
  const distTxt = g(/class="dist">([\s\S]*?)<\/span>/);
  const dd = distTxt.match(/(\d{3,4})\s*(芝|ダ|障)/);
  const margin = (cell.match(/class="fin">[\s\S]*?\((-?[\d.]+)\)/) || [])[1];
  const corners = [...(cell.match(/class="corner_list">([\s\S]*?)<\/ul>/) || ['', ''])[1].matchAll(/<li[^>]*>(\d+)<\/li>/g)].map((m) => Number(m[1]));
  const place = num((placeTxt.match(/^(\d+)/) || [])[1]);
  const gradeImg = (cell.match(/icon_grade_s_(g\d|jg\d|l|op)/i) || [])[1] || '';
  return {
    date: `${dm[1]}-${dm[2].padStart(2, '0')}-${dm[3].padStart(2, '0')}`,
    venue: g(/class="rc">([\s\S]*?)<\/div>/),
    name: g(/class="name">([\s\S]*?)<\/div>/),
    grade: gradeImg.toUpperCase(),
    place,
    placeText: placeTxt,
    field: num(g(/class="max">([\s\S]*?)<span/)),
    gate: num(g(/class="gate">([\s\S]*?)<span/)),
    pop: num(g(/class="pop">([\s\S]*?)<span/)),
    jockey: g(/class="jockey">([\s\S]*?)<\/div>/),
    distance: dd ? Number(dd[1]) : null,
    surface: dd ? (dd[2] === '芝' ? '芝' : dd[2] === 'ダ' ? 'ダート' : '障害') : '',
    time: g(/class="time">([\s\S]*?)<\/p>/),
    going: g(/class="condition">([\s\S]*?)<\/span>/),
    corners,
    last3f: num((g(/class="f3">([\s\S]*?)<\/div>/).match(/3F\s*([\d.]+)/) || [])[1]),
    // 着差（秒）。1着のときは2着との差なので負の値（リード）にする
    margin: margin !== undefined && num(margin) !== null ? (place === 1 ? -Math.abs(num(margin)) : num(margin)) : null,
  };
}

/** 出馬表（1レース） */
export function parseEntryRace(html) {
  const race = parseRaceHeader(html);
  const tbody = cut(html, '<tbody', '</tbody>');
  const horses = [];
  let last = 0;
  for (const row of tbody.split(/<tr[\s>]/).slice(1)) {
    const n = rowNum(row, last);
    if (!n) continue;
    last = n.num;
    const frame = num((row.match(/alt="枠(\d)/) || [])[1]);
    const name = text((row.match(/class="name">([\s\S]*?)<\/div>/) || [])[1] || '');
    const oddsTxt = text((row.match(/class="odds_line">[\s\S]*?class="num">([\s\S]*?)<\/span>/) || [])[1] || '');
    const pop = num((text((row.match(/class="pop_rank">([\s\S]*?)<\/span>\s*\)?/) || [])[1] || '').match(/\d+/) || [])[0]);
    const jockey = text((row.match(/<p class="jockey">([\s\S]*?)<\/p>/) || [])[1] || '');
    const past = [...row.matchAll(/<td class="past[^"]*"[^>]*>([\s\S]*?)<\/td>/g)].map((m) => parsePastRun(m[1])).filter(Boolean);
    const sexAge = text((row.match(/<p class="age">([\s\S]*?)<\/p>/) || [])[1] || '');
    const weight = num(text((row.match(/<p class="weight">([\s\S]*?)<span/) || [])[1] || ''));
    horses.push({ num: n.num, frame, name, jockey, winOdds: n.scratched ? null : num(oddsTxt), popularity: n.scratched ? null : pop, scratched: n.scratched, sexAge, weight, past });
  }
  const oddsLink = findLinks(html).find((l) => l.path === '/JRADB/accessO.html' && /^pw151ou/.test(l.cname));
  return { race, horses, oddsCname: oddsLink ? oddsLink.cname : null };
}

/** 単勝・複勝オッズ（馬番順） */
export function parseTanpuku(html) {
  const race = parseRaceHeader(html);
  const status = parseOddsStatus(html);
  const table = cut(html, 'id="odds_list"', '</table>');
  const tbody = cut(table, '<tbody', '</tbody>');
  const horses = [];
  let last = 0;
  for (const row of tbody.split(/<tr[\s>]/).slice(1)) {
    const n = rowNum(row, last);
    if (!n) continue;
    last = n.num;
    const frame = num((row.match(/alt="枠(\d)/) || [])[1]);
    const name = text((row.match(/<td class="horse">([\s\S]*?)<\/td>/) || [])[1] || '');
    const win = num(text((row.match(/<td class="odds_tan">([\s\S]*?)<\/td>/) || [])[1] || ''));
    const fuku = (row.match(/<td class="odds_fuku">([\s\S]*?)<\/td>/) || [])[1] || '';
    const placeMin = num(text((fuku.match(/class="min">([\s\S]*?)<\/span>/) || [])[1] || ''));
    const placeMax = num(text((fuku.match(/class="max">([\s\S]*?)<\/span>/) || [])[1] || ''));
    const jockey = text((row.match(/<td class="jockey">([\s\S]*?)<\/td>/) || [])[1] || '');
    horses.push({ num: n.num, frame, name, jockey, winOdds: n.scratched ? null : win, placeMin, placeMax, scratched: n.scratched || (win === null && isScratched(row)) });
  }
  const links = findLinks(html).filter((l) => l.path === '/JRADB/accessO.html');
  const wide = links.find((l) => /^pw155ou/.test(l.cname));
  const trio = links.find((l) => /^pw157ou\d{22}Z99\//.test(l.cname)) || links.find((l) => /^pw157ou/.test(l.cname));
  return { race, status, horses, wideCname: wide?.cname || null, trioCname: trio?.cname || null };
}

/** ワイドオッズ（馬番順）→ { 'a-b': {min, max} } */
export function parseWide(html) {
  const body = cut(html, 'id="odds_list"', 'id="footer') || html;
  const out = {};
  const tables = body.split(/<table[^>]*class="[^"]*\bwide\b[^"]*"[^>]*>/).slice(1);
  for (const t of tables) {
    const a = num(text((t.match(/<caption>([\s\S]*?)<\/caption>/) || [])[1] || ''));
    if (!a) continue;
    const re = /<th scope="row">(\d+)<\/th>\s*<td class="odds">([\s\S]*?)<\/td>/g;
    let m;
    while ((m = re.exec(t))) {
      const b = Number(m[1]);
      const min = num(text((m[2].match(/class="min">([\s\S]*?)<\/span>/) || [])[1] || ''));
      const max = num(text((m[2].match(/class="max">([\s\S]*?)<\/span>/) || [])[1] || ''));
      if (min === null) continue;
      const key = [a, b].sort((x, y) => x - y).join('-');
      out[key] = { min, max: max ?? min };
    }
  }
  return out;
}

/** 3連複オッズ（馬番順・すべて）→ { 'a-b-c': odds } */
export function parseTrio(html) {
  const body = cut(html, 'id="odds_list"', 'id="footer') || html;
  const out = {};
  const tables = body.split(/<table[^>]*class="[^"]*\bfuku3\b[^"]*"[^>]*>/).slice(1);
  for (const t of tables) {
    const cap = text((t.match(/<caption>([\s\S]*?)<\/caption>/) || [])[1] || '');
    const cm = cap.match(/^(\d+)-(\d+)$/);
    if (!cm) continue;
    const re = /<th scope="row">(\d+)<\/th>\s*<td>([\s\S]*?)<\/td>/g;
    let m;
    while ((m = re.exec(t))) {
      const v = num(text(m[2]));
      if (v === null) continue;
      const key = [Number(cm[1]), Number(cm[2]), Number(m[1])].sort((x, y) => x - y).join('-');
      out[key] = v;
    }
  }
  return out;
}

// ---------------- レース結果ページ（検証用） ----------------
function toSec(t) {
  const m = String(t || '').match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/);
  return m ? Number(m[1] || 0) * 60 + Number(m[2]) : null;
}

/** レース結果ページ → 着順・タイム・通過順・上がり・人気・払戻 */
export function parseResult(html) {
  const race = parseRaceHeader(html);
  const baba = cut(html, 'class="cell baba"', '</ul>');
  const going = text((baba.match(/class="(?:turf|durt|dirt)"[\s\S]*?class="txt">([\s\S]*?)<\/span>/) || [])[1] || '');
  const tbody = cut(cut(html, 'basic narrow-xy striped', '</table>'), '<tbody', '</tbody>');
  const horses = [];
  for (const row of tbody.split(/<tr[\s>]/).slice(1)) {
    const g = (re) => text((row.match(re) || [])[1] || '');
    const num = num_(g(/<td class="num">([\s\S]*?)<\/td>/));
    if (!num) continue;
    const placeTxt = g(/<td class="place">([\s\S]*?)<\/td>/);
    const idm = row.match(/accessU\.html\?CNAME=pw01dud\d\d(\d{10})/);
    horses.push({
      num,
      frame: num_((row.match(/alt="枠(\d)/) || [])[1]),
      name: g(/<td class="horse">([\s\S]*?)<\/td>/),
      horseId: idm ? idm[1] : null,
      place: /^\d+$/.test(placeTxt) ? Number(placeTxt) : null,
      placeText: placeTxt,
      jockey: g(/<td class="jockey">([\s\S]*?)<\/td>/).replace(/^[◇☆▲△★]\s*/, ''),
      sexAge: g(/<td class="age">([\s\S]*?)<\/td>/),
      weight: num_(g(/<td class="weight">([\s\S]*?)<\/td>/)),
      hWeight: num_((g(/<td class="h_weight">([\s\S]*?)<\/td>/).match(/^(\d+)/) || [])[1]),
      timeSec: toSec(g(/<td class="time">([\s\S]*?)<\/td>/)),
      corners: [...((row.match(/class="corner_list">([\s\S]*?)<\/ul>/) || ['', ''])[1]).matchAll(/<li[^>]*>(\d+)<\/li>/g)].map((m) => Number(m[1])),
      last3f: num_(g(/<td class="f_time">([\s\S]*?)<\/td>/)),
      pop: num_(g(/<td class="pop">([\s\S]*?)<\/td>/)),
    });
  }
  // 勝ち馬とのタイム差（1着は2着との差を負の数）
  const fin = horses.filter((h) => h.place && h.timeSec);
  const w = fin.find((h) => h.place === 1);
  const second = fin.filter((h) => h.place > 1).sort((a, b) => a.timeSec - b.timeSec)[0];
  for (const h of horses) {
    if (!w || !h.place || !h.timeSec) h.margin = null;
    else if (h.place === 1) h.margin = second ? -Math.round((second.timeSec - w.timeSec) * 10) / 10 : 0;
    else h.margin = Math.round((h.timeSec - w.timeSec) * 10) / 10;
  }
  const refund = cut(html, 'refund_area', 'caution');
  const pay = (cls) => {
    const blk = (refund.match(new RegExp(`<li class="${cls}">([\\s\\S]*?)</li>`)) || [])[1] || '';
    const out = {};
    for (const m of blk.matchAll(/class="num">([\d-]+)<\/div>\s*<div class="yen">([\d,]+)/g)) out[m[1].split('-').map(Number).sort((a, b) => a - b).join('-')] = Number(m[2].replace(/,/g, ''));
    return out;
  };
  const odds = findLinks(html).find((l) => l.path === '/JRADB/accessO.html' && /^pw151ou/.test(l.cname));
  return {
    race: { ...race, going },
    field: horses.length,
    horses,
    payouts: { wide: pay('wide'), trio: pay('trio'), win: pay('win') },
    oddsCname: odds?.cname || null,
  };
}
const num_ = (s) => {
  const v = Number(String(s).replace(/,/g, '').trim());
  return String(s).trim() !== '' && Number.isFinite(v) ? v : null;
};
