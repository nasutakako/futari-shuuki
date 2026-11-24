// 貼り付けたテキストからオッズを読み取る（地方競馬など、自動取得しないサイト用）。
// 形式の例（1行に1組。区切りは - ― － ・ スペースなど、全角も可）:
//   ワイド    1-2 3.4-4.1     1-2 3.4      ① - ② 3.4〜4.1
//   三連複    1-2-3 45.6
// 読み取れない行は無視し、件数を返す。推測で埋めることはしない。

const Z2H = (s) =>
  s
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[．]/g, '.')
    .replace(/[①-⑳]/g, (c) => String(c.charCodeAt(0) - 0x2460 + 1))
    .replace(/[‐－―ー−–—]/g, '-')
    .replace(/[〜～]/g, '~')
    .replace(/,/g, '');

const SEP = String.raw`\s*[-・=\s]\s*`;
const ODDS = String.raw`(\d+\.\d+)`;
const RANGE = String.raw`(?:\s*[-~]\s*(\d+\.\d+))?`;
const TRIO = new RegExp(String.raw`(?:^|[^\d.])(\d{1,2})\s*-\s*(\d{1,2})\s*-\s*(\d{1,2})\s+${ODDS}(?![\d.])`);
const WIDE = new RegExp(String.raw`(?:^|[^\d.])(\d{1,2})\s*-\s*(\d{1,2})\s+${ODDS}${RANGE}(?![\d.])`);
const WIDE_SP = new RegExp(String.raw`^\s*(\d{1,2})${SEP}(\d{1,2})\s+${ODDS}(?:\s*[-~\s]\s*(\d+\.\d+))?\s*$`);

function key(nums) {
  return nums.map(Number).sort((a, b) => a - b).join('-');
}
function validNums(nums, max = 18) {
  const n = nums.map(Number);
  return n.every((x) => x >= 1 && x <= max) && new Set(n).size === n.length;
}

/**
 * @param {string} text
 * @param {'auto'|'wide'|'trio'} mode
 * @returns {{wide: Record<string,{min:string,max:string}>, trio: Record<string,string>, lines:number, skipped:number}}
 */
export function parseOddsPaste(text, mode = 'auto') {
  const wide = {};
  const trio = {};
  let skipped = 0;
  const lines = String(text || '').split(/\r?\n/).map(Z2H).filter((l) => l.trim());
  for (const line of lines) {
    let m;
    if (mode !== 'wide' && (m = line.match(TRIO)) && validNums([m[1], m[2], m[3]])) {
      trio[key([m[1], m[2], m[3]])] = m[4];
      continue;
    }
    if (mode !== 'trio' && ((m = line.match(WIDE)) || (m = line.match(WIDE_SP))) && validNums([m[1], m[2]])) {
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
