#!/usr/bin/env node
// JRA公式サイトから出馬表・オッズを取得してJSONを出力する（個人利用）。
//
//   node tools/jra-fetch.mjs week [出力先] [--entries <dir>]
//                                                今週の開催とレース一覧（--entries で全レースの出馬表・近走も取得）
//   node tools/jra-fetch.mjs race <出馬表cname>    1レースの出馬表・単勝・ワイド・3連複
//
// 必要なときだけ実行し、リクエストの間隔を空ける（サーバー負荷に配慮）。
import { writeFileSync, mkdirSync } from 'node:fs';
import { parseEntryIndex, parseEntryDay, parseEntryRace, parseTanpuku, parseWide, parseTrio, raceKeyOf, decodeRaceKey } from '../js/jra-parse.js';
import { publicationSchedule } from '../js/jra-schedule.js';

const BASE = 'https://www.jra.go.jp';
const WAIT_MS = 800;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sjis = new TextDecoder('shift_jis');
let first = true;

async function get(path, cname) {
  if (!first) await sleep(WAIT_MS);
  first = false;
  // サイト自身と同じくPOSTで取得（GETはhttpへリダイレクトされるため）
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'User-Agent': 'Mozilla/5.0 (personal keiba notebook)', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `cname=${encodeURIComponent(cname)}`,
    redirect: 'error',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${path}`);
  return sjis.decode(await res.arrayBuffer());
}

export async function fetchWeek({ entriesDir = null, fromDate = null } = {}) {
  const idx = await get('/JRADB/accessD.html', 'pw01dli00/F3');
  const days = [];
  for (const d of parseEntryIndex(idx)) {
    const day = parseEntryDay(await get(d.path, d.cname));
    if (day.races.length) days.push(day);
  }
  days.sort((a, b) => (a.date + a.meeting < b.date + b.meeting ? -1 : 1));
  const week = { fetchedAt: new Date().toISOString(), source: 'JRA公式サイト（出馬表）', days };
  if (entriesDir) {
    mkdirSync(entriesDir, { recursive: true });
    const today = fromDate || new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
    let n = 0;
    for (const day of days) {
      if (day.date < today) continue;
      for (const r of day.races) {
        const entry = parseEntryRace(await get('/JRADB/accessD.html', r.entryCname));
        // 馬番の付いていない出馬表（木曜発表分）は予想に使えないので保存しない
        if (!entry.horses.length) continue;
        const data = {
          key: r.key,
          kind: 'entries',
          fetchedAt: new Date().toISOString(),
          source: 'JRA公式サイト（出馬表）',
          race: { ...decodeRaceKey(r.key), ...entry.race },
          horses: entry.horses,
          odds: { available: false, status: '', wide: {}, trio: {} },
          notes: [],
        };
        data.schedule = publicationSchedule(data.race.date, { grade: data.race.grade, name: data.race.name });
        writeFileSync(`${entriesDir}/${r.key}.json`, JSON.stringify(data));
        r.hasEntries = true;
        n++;
      }
    }
    week.entriesFetchedAt = new Date().toISOString();
    week.entriesCount = n;
  }
  return week;
}

export async function fetchRace(entryCname) {
  if (!/^pw01dde\d{22}\/[0-9A-F]{2}$/.test(entryCname)) throw new Error('出馬表のcnameの形式が正しくありません');
  const key = raceKeyOf(entryCname);
  const entry = parseEntryRace(await get('/JRADB/accessD.html', entryCname));
  const out = {
    key,
    fetchedAt: new Date().toISOString(),
    source: 'JRA公式サイト',
    race: { ...decodeRaceKey(key), ...entry.race },
    horses: entry.horses,
    odds: { available: false, status: '', wide: {}, trio: {} },
    notes: [],
  };
  out.schedule = publicationSchedule(out.race.date, { grade: out.race.grade });
  if (!entry.oddsCname) {
    out.notes.push('オッズはまだ発表されていません（発売開始前）。');
    return out;
  }
  const tp = parseTanpuku(await get('/JRADB/accessO.html', entry.oddsCname));
  out.odds.status = tp.status;
  if (tp.horses.length) {
    const byNum = new Map(tp.horses.map((h) => [h.num, h]));
    out.horses = out.horses.map((h) => {
      const t = byNum.get(h.num);
      return t ? { ...h, frame: h.frame ?? t.frame, jockey: h.jockey || t.jockey, winOdds: t.winOdds, placeMin: t.placeMin, placeMax: t.placeMax, scratched: h.scratched || t.scratched } : h;
    });
  }
  if (tp.wideCname) out.odds.wide = parseWide(await get('/JRADB/accessO.html', tp.wideCname));
  if (tp.trioCname) out.odds.trio = parseTrio(await get('/JRADB/accessO.html', tp.trioCname));
  out.odds.available = out.horses.some((h) => h.winOdds !== null && h.winOdds !== undefined);
  if (!out.odds.available) out.notes.push('オッズはまだ発表されていません（発売開始前）。');
  return out;
}

async function main() {
  const argv = process.argv.slice(2);
  const ei = argv.indexOf('--entries');
  const entriesDir = ei >= 0 ? argv[ei + 1] : null;
  if (ei >= 0) argv.splice(ei, 2);
  const [cmd, arg, outFile] = argv;
  let data;
  if (cmd === 'week') data = await fetchWeek({ entriesDir });
  else if (cmd === 'race' && arg) data = await fetchRace(arg);
  else {
    console.error('使い方: node tools/jra-fetch.mjs week [出力先]\n       node tools/jra-fetch.mjs race <出馬表cname> [出力先]');
    process.exit(2);
  }
  const json = JSON.stringify(data);
  const dest = cmd === 'week' ? arg : outFile;
  if (dest) writeFileSync(dest, json);
  else process.stdout.write(json + '\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error('取得エラー:', e.message);
    process.exit(1);
  });
}
