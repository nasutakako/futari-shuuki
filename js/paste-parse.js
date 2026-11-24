// 貼り付けたテキストから出走馬・オッズを読み取る（地方競馬など、自動取得しないサイト用）。
// 公式サイトの表を選択してコピーしたときの形（表の行がタブ区切り、見出しで区切られた一覧）と、
// 手で打った簡単な形の両方に対応する。読み取れない行は無視し、推測で埋めることはしない。

const Z2H = (s) =>
  String(s)
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[．]/g, '.')
    .replace(/[①-⑳]/g, (c) => String(c.charCodeAt(0) - 0x2460 + 1))
    .replace(/[‐－―−–—]/g, '-')
    .replace(/[〜～]/g, '~')
    .replace(/　/g, ' ')
    .replace(/(\d),(\d{3})/g, '$1$2');

const isInt = (s) => /^\d{1,2}$/.test(s);
const isOdds = (s) => /^\d+\.\d+$/.test(s);
const isName = (s) => !!s && /[^\d\s.\-~()（）]/.test(s) && !/^[\d.\-~()（）\s]+$/.test(s);

function key(nums) {
  return nums.map(Number).sort((a, b) => a - b).join('-');
}
function validNums(nums, max = 18) {
  const n = nums.map(Number);
  return n.every((x) => x >= 1 && x <= max) && new Set(n).size === n.length;
}

// ---------------- オッズ ----------------
const ODDS = String.raw`(\d+\.\d+)`;
const RANGE = String.raw`(?:\s*[-~]\s*(\d+\.\d+))?`;
// 1行で完結する形
const TRIO_LINE = new RegExp(String.raw`(?:^|[^\d.])(\d{1,2})\s*-\s*(\d{1,2})\s*-\s*(\d{1,2})\s+${ODDS}(?![\d.])`);
const WIDE_LINE = new RegExp(String.raw`(?:^|[^\d.])(\d{1,2})\s*-\s*(\d{1,2})\s+${ODDS}${RANGE}(?![\d.])`);
const WIDE_SP = new RegExp(String.raw`^\s*(\d{1,2})\s*[・=\s]\s*(\d{1,2})\s+${ODDS}(?:\s*[-~\s]\s*(\d+\.\d+))?\s*$`);
// 見出しで区切られた一覧（公式サイトの表をコピーした形）
const HEAD_ONE = /^\s*(\d{1,2})\s*$/; // ワイド: 「1」の下に「2 13.5-15.6」
const HEAD_TWO = /^\s*(\d{1,2})\s*-\s*(\d{1,2})\s*$/; // 三連複: 「1-2」の下に「3 1021.4」
const ROW = new RegExp(String.raw`^\s*(\d{1,2})\s+${ODDS}${RANGE}\s*$`);

/**
 * @param {string} text
 * @param {'auto'|'wide'|'trio'} mode
 */
export function parseOddsPaste(text, mode = 'auto') {
  const wide = {};
  const trio = {};
  let skipped = 0;
  let headA = null;
  let headPair = null;
  const lines = Z2H(text).split(/\r?\n/).filter((l) => l.trim());
  for (const line of lines) {
    let m;
    if ((m = line.match(HEAD_TWO)) && validNums([m[1], m[2]])) {
      headPair = [m[1], m[2]];
      headA = null;
      continue;
    }
    if ((m = line.match(HEAD_ONE))) {
      headA = m[1];
      headPair = null;
      continue;
    }
    if ((m = line.match(ROW))) {
      if (headPair && mode !== 'wide' && validNums([...headPair, m[1]])) {
        trio[key([...headPair, m[1]])] = m[2];
        continue;
      }
      if (headA && mode !== 'trio' && validNums([headA, m[1]])) {
        let min = Number(m[2]);
        let max = m[3] ? Number(m[3]) : min;
        if (max < min) [min, max] = [max, min];
        wide[key([headA, m[1]])] = { min: String(min), max: String(max) };
        continue;
      }
    }
    if (mode !== 'wide' && (m = line.match(TRIO_LINE)) && validNums([m[1], m[2], m[3]])) {
      trio[key([m[1], m[2], m[3]])] = m[4];
      continue;
    }
    if (mode !== 'trio' && ((m = line.match(WIDE_LINE)) || (m = line.match(WIDE_SP))) && validNums([m[1], m[2]])) {
      let min = Number(m[3]);
      let max = m[4] ? Number(m[4]) : min;
      if (max < min) [min, max] = [max, min];
      wide[key([m[1], m[2]])] = { min: String(min), max: String(max) };
      continue;
    }
    skipped++;
  }
  return { wide, trio, lines: lines.length, skipped };
}

// ---------------- 出走馬 ----------------
const HEADER_KEYS = { num: /^馬番/, name: /^馬名/, win: /^単勝/, jockey: /^騎手/ };

function cellsOf(line) {
  if (line.includes('\t')) return line.split('\t').map((c) => c.trim());
  return line.trim().split(/\s+/);
}

/** 表の見出し行（馬番・馬名・単勝・騎手…）から列の位置を得る */
function headerOf(cells) {
  const h = {};
  cells.forEach((c, i) => {
    for (const [k, re] of Object.entries(HEADER_KEYS)) if (h[k] === undefined && re.test(c)) h[k] = i;
  });
  return h.name !== undefined && (h.num !== undefined || h.win !== undefined) ? h : null;
}

/**
 * 出走馬の貼り付け。対応する形:
 *  - 公式サイトの表をコピーした形（タブ区切り、見出し行があれば列を合わせる）
 *  - 「馬番 馬名 騎手 単勝」（スペース区切り、騎手・単勝は省略可）
 * @returns {{horses:{num:number,name:string,jockey:string,winOdds:string,scratched:boolean}[], skipped:number}}
 */
export function parseHorsesPaste(text) {
  const out = new Map();
  let header = null;
  let skipped = 0;
  for (const raw of Z2H(text).split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const all = cellsOf(raw);
    const h = headerOf(all);
    if (h) {
      header = h;
      continue;
    }
    const cells = all.map((c) => c.trim());
    // 馬名セル：数字や記号だけでない最初のセルで、直前が馬番
    let j = -1;
    for (let i = 1; i < cells.length; i++) {
      if (isName(cells[i]) && isInt(cells[i - 1])) {
        j = i;
        break;
      }
    }
    if (j < 0) {
      skipped++;
      continue;
    }
    const num = Number(cells[j - 1]);
    if (!(num >= 1 && num <= 18)) {
      skipped++;
      continue;
    }
    const name = cells[j].replace(/\s+/g, '');
    let winOdds = '';
    let jockey = '';
    const text = cells.join(' ');
    const scratched = /取消|除外|中止/.test(text);
    if (header && header.name !== undefined) {
      const off = j - header.name;
      const w = header.win !== undefined ? cells[header.win + off] : undefined;
      if (w && isOdds(w)) winOdds = w;
      const jk = header.jockey !== undefined ? cells[header.jockey + off] : undefined;
      if (jk && isName(jk)) jockey = jk;
    } else {
      // 見出しなし：馬名の後の最初の数値（範囲でない小数）を単勝、名前らしいセルを騎手とみなす
      const rest = cells.slice(j + 1).filter(Boolean);
      const oi = rest.findIndex(isOdds);
      if (oi >= 0) winOdds = rest[oi];
      if (rest.length <= 3) {
        const jk = rest.find((c) => isName(c) && !/^[牡牝セ騸]\d/.test(c));
        if (jk) jockey = jk;
      }
    }
    if (scratched) winOdds = '';
    out.set(num, { num, name, jockey, winOdds, scratched });
  }
  return { horses: [...out.values()].sort((a, b) => a.num - b.num), skipped };
}
