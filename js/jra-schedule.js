// JRAの出馬表・オッズがいつから見られるか（公式発表に基づく目安）。
// 出典（2026年11月確認）:
//  - 出馬表 開催選択ページ「出馬表掲載スケジュール」
//  - FAQ「出馬表はいつごろ発表されるのですか？」 https://www.jra.go.jp/faq/pop02/2_2.html
//  - 即PAT会員の発売時間（2026年） https://www.jra.go.jp/dento/soku/instructions/hatsubai/jra.html
// オッズは発売開始とともに表示される。JRAホームページへの反映には約15分かかる場合がある。

// FAQ (1)：馬番・枠番ありの出馬表を木曜14時すぎに発表するGI
const GI_THU14 = ['桜花賞', '皐月賞', '天皇賞（春）', 'オークス', '優駿牝馬', '日本ダービー', '東京優駿', '宝塚記念', '菊花賞', '天皇賞（秋）', 'ジャパンカップ', 'チャンピオンズカップ'];
// FAQ (2)：馬番なし木曜14時すぎ・馬番あり金曜9時すぎのGI
const GI_FRI9 = ['フェブラリーステークス', '高松宮記念', '大阪杯', 'NHKマイルカップ', 'ヴィクトリアマイル', '安田記念', 'スプリンターズステークス', '秋華賞', 'エリザベス女王杯', 'マイルチャンピオンシップ', '阪神ジュベナイルフィリーズ', '朝日杯フューチュリティステークス'];

const WD = ['日', '月', '火', '水', '木', '金', '土'];

/** 'YYYY-MM-DD' と時刻から JST の Date を作る */
function jst(dateStr, hh, mm, dayOffset = 0) {
  const [y, m, d] = dateStr.split('-').map(Number);
  // JST = UTC+9
  return new Date(Date.UTC(y, m - 1, d + dayOffset, hh - 9, mm));
}
function dow(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}
/** 直前の木曜日までの日数（負の値） */
function toThursday(dateStr) {
  const w = dow(dateStr);
  const back = (w - 4 + 7) % 7 || 7;
  return -back;
}

export function formatJst(date) {
  const t = new Date(date.getTime() + 9 * 3600 * 1000);
  const mm = String(t.getUTCMinutes()).padStart(2, '0');
  return `${t.getUTCMonth() + 1}/${t.getUTCDate()}(${WD[t.getUTCDay()]}) ${t.getUTCHours()}:${mm}`;
}

/**
 * @param {string} date レース日 'YYYY-MM-DD'
 * @param {{grade?:string, name?:string, presale?:boolean}} opt presale=前日発売のレース
 * @returns {{items:{key:string,label:string,at:string,approx:boolean}[], notes:string[]}}
 */
export function publicationSchedule(date, opt = {}) {
  const notes = [];
  const items = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return { items, notes: ['開催日が不明なため公開時刻を計算できません。'] };
  const w = dow(date);
  const grade = String(opt.grade || '').toUpperCase();
  const name = opt.name || '';
  const isGI = grade === 'G1' || GI_THU14.some((n) => name.includes(n)) || GI_FRI9.some((n) => name.includes(n));
  const thu = toThursday(date);
  const add = (key, label, d) => items.push({ key, label, at: d.toISOString(), approx: true });

  if (GI_THU14.some((n) => name.includes(n))) {
    add('entries', '出馬表（馬番・枠番あり）', jst(date, 14, 0, thu));
  } else if (GI_FRI9.some((n) => name.includes(n))) {
    add('entriesNoNum', '出馬表（馬番なし）', jst(date, 14, 0, thu));
    add('entries', '出馬表（馬番・枠番あり）', jst(date, 9, 0, thu + 1));
  } else if (w === 6 || w === 0) {
    add('entriesNoNum', '出馬表（馬番なし）', jst(date, 16, 0, thu));
    add('entries', '出馬表（馬番・枠番あり）', jst(date, 10, 0, -1));
  } else if (w === 1) {
    add('entries', '出馬表（馬番・枠番あり）', jst(date, 10, 0, -1));
    notes.push('月曜開催の馬番なし出馬表の発表時刻は公式FAQに明記がありません。');
  } else {
    notes.push('土日月以外の開催日のため、公開時刻は通常と異なる可能性があります。JRAの発表を確認してください。');
  }

  // オッズ = 発売開始（即PAT・2026年）
  let odds = null;
  if (isGI) {
    odds = jst(date, 18, 30, w === 6 ? -1 : w === 0 ? -2 : -1);
    notes.push('GIは前日発売：金曜18:30から発売（オッズ表示）。');
  } else if (opt.presale && w === 0) {
    odds = jst(date, 7, 0, -1);
    notes.push('前日発売の日曜重賞は土曜7:00から発売。');
  } else if (opt.presale && w === 1) {
    odds = jst(date, 19, 30, -2);
  } else if (w === 6) odds = jst(date, 18, 30, -1);
  else if (w === 0 || w === 1) odds = jst(date, 19, 30, -1);
  if (odds) add('odds', 'オッズ（発売開始）', odds);
  if (date.slice(5, 7) === '07' || date.slice(5, 7) === '08')
    notes.push('夏の「競走時間帯の拡大」期間は発売開始が遅くなる日があります（金曜20:00・土曜21:30など）。');
  notes.push('時刻は公式発表に基づく目安です。JRAホームページへの反映には15分ほどかかることがあります。');
  return { items, notes };
}

/** 現在時刻に対して、各項目が公開済みかどうか */
export function scheduleStatus(schedule, now = new Date()) {
  return schedule.items.map((it) => ({ ...it, open: new Date(it.at) <= now, label2: formatJst(new Date(it.at)) }));
}
