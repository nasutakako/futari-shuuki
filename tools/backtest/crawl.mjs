#!/usr/bin/env node
// 過去レースの検証用データをJRA公式サイトから集める（個人利用・1秒以上の間隔で取得）。
//   node tools/backtest/crawl.mjs <キャッシュdir> <履歴の開始YYYY-MM-DD> <検証の開始YYYY-MM-DD> <終了YYYY-MM-DD>
// 履歴の開始〜終了: レース結果ページ（近走の材料）
// 検証の開始〜終了: さらに確定オッズ（単勝・ワイド・3連複）
// 取得済みのページは保存し、再実行時は取り直さない（中断しても続きから再開できる）。
import { mkdirSync, existsSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { findLinks, parseResult, parseTanpuku } from '../../js/jra-parse.js';

const [dir, histFrom, testFrom, until] = process.argv.slice(2);
if (!dir || !histFrom || !testFrom || !until) {
  console.error('使い方: node tools/backtest/crawl.mjs <dir> <履歴開始> <検証開始> <終了>');
  process.exit(2);
}
const BASE = 'https://www.jra.go.jp';
const WAIT_MS = 1100;
const sjis = new TextDecoder('shift_jis');
mkdirSync(`${dir}/pages`, { recursive: true });
const log = (m) => {
  const line = `${new Date().toISOString()} ${m}`;
  console.log(line);
  appendFileSync(`${dir}/crawl.log`, line + '\n');
};
let fetched = 0;
let last = 0;
async function page(path, cname) {
  const f = `${dir}/pages/${cname.replace(/[^\w]/g, '_')}.html`;
  if (existsSync(f)) return readFileSync(f, 'utf8');
  const wait = last + WAIT_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  for (let i = 0; i < 3; i++) {
    try {
      last = Date.now();
      const res = await fetch(BASE + path, {
        method: 'POST',
        headers: { 'User-Agent': 'Mozilla/5.0 (personal keiba notebook; backtest)', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `cname=${encodeURIComponent(cname)}`,
        redirect: 'error',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const html = sjis.decode(await res.arrayBuffer());
      writeFileSync(f, html);
      fetched++;
      return html;
    } catch (e) {
      log(`再試行 ${cname}: ${e.message}`);
      await new Promise((r) => setTimeout(r, 5000 * (i + 1)));
    }
  }
  throw new Error(`取得できません: ${cname}`);
}
const dateOf = (cname) => {
  const m = cname.match(/(20\d{6})(?:Z\d*)?\/[0-9A-F]{2}$/);
  return m ? `${m[1].slice(0, 4)}-${m[1].slice(4, 6)}-${m[1].slice(6, 8)}` : null;
};
const ym = (d) => d.slice(0, 7).replace('-', '');

// 1) 月ページをたどる
const months = new Map();
const start = await page('/JRADB/accessS.html', 'pw01skl00999999/B3');
months.set('current', 'pw01skl00999999/B3'); // 今月の一覧（検索ページの初期表示）
const queue = [start];
while (queue.length) {
  const html = queue.shift();
  for (const l of findLinks(html)) {
    const m = l.cname.match(/^pw01skl10(\d{6})\//);
    if (!m || months.has(m[1])) continue;
    if (m[1] < ym(histFrom) || m[1] > ym(until)) continue;
    months.set(m[1], l.cname);
    queue.push(await page('/JRADB/accessS.html', l.cname));
  }
}
log(`対象の月: ${[...months.keys()].sort().join(',')}`);


// 2) 開催日 → レース結果
const days = new Set();
for (const c of months.values()) {
  for (const l of findLinks(await page('/JRADB/accessS.html', c))) {
    if (!/^pw01srl/.test(l.cname)) continue;
    const d = dateOf(l.cname);
    if (d && d >= histFrom && d <= until) days.add(l.cname);
  }
}
log(`開催日（場ごと）: ${days.size}`);
const races = new Set();
for (const c of [...days].sort((a, b) => (dateOf(a) < dateOf(b) ? -1 : 1))) {
  for (const l of findLinks(await page('/JRADB/accessS.html', c))) {
    if (!/^pw01sde/.test(l.cname)) continue;
    const d = dateOf(l.cname);
    if (d && d >= histFrom && d <= until) races.add(l.cname);
  }
}
log(`レース: ${races.size}`);
let n = 0;
const list = [...races].sort((a, b) => (dateOf(a) < dateOf(b) ? -1 : a < b ? -1 : 1));
for (const c of list) {
  const html = await page('/JRADB/accessS.html', c);
  n++;
  if (n % 50 === 0) log(`結果 ${n}/${list.length}（新規取得 ${fetched}）`);
  // 3) 検証期間はオッズも
  if (dateOf(c) >= testFrom) {
    const r = parseResult(html);
    if (!r.oddsCname) continue;
    const tp = await page('/JRADB/accessO.html', r.oddsCname);
    const t = parseTanpuku(tp);
    if (t.wideCname) await page('/JRADB/accessO.html', t.wideCname);
    if (t.trioCname) await page('/JRADB/accessO.html', t.trioCname);
  }
}
writeFileSync(`${dir}/index.json`, JSON.stringify({ histFrom, testFrom, until, races: list }));
log(`完了: レース${list.length}件・新規取得${fetched}ページ`);
