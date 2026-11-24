// 検証用データの読み込み（収集済みのページから）
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { parseResult, parseTanpuku, parseWide, parseTrio } from '../../js/jra-parse.js';

export function loadData(dir) {
  const idx = existsSync(`${dir}/index.json`)
    ? JSON.parse(readFileSync(`${dir}/index.json`, 'utf8'))
    : { histFrom: '2026-07-01', testFrom: '2026-09-01', until: '2026-11-23', races: readdirSync(`${dir}/pages`).filter((f) => /^pw01sde/.test(f)).map((f) => f.replace(/\.html$/, '').replace(/_([0-9A-F]{2})$/, '/$1')) };
  const pageFile = (c) => `${dir}/pages/${c.replace(/[^\w]/g, '_')}.html`;
  const read = (c) => (c && existsSync(pageFile(c)) ? readFileSync(pageFile(c), 'utf8') : null);
  const results = [];
  for (const c of idx.races) {
    const html = read(c);
    if (!html) continue;
    const r = parseResult(html);
    if (r.race.date && r.horses.length) results.push(r);
  }
  const ord = (r) => r.race.date + String(r.race.postTime || '').padStart(5, '0') + r.race.venue;
  results.sort((a, b) => (ord(a) < ord(b) ? -1 : 1));
  const history = new Map();
  for (const r of results) {
    for (const h of r.horses) {
      if (!h.horseId) continue;
      if (!history.has(h.horseId)) history.set(h.horseId, []);
      history.get(h.horseId).push({
        date: r.race.date, venue: r.race.venue, name: r.race.name, grade: r.race.grade, distance: r.race.distance, surface: r.race.surface, going: r.race.going,
        place: h.place, placeText: h.placeText, field: r.horses.length, pop: h.pop, margin: h.margin, corners: h.corners, last3f: h.last3f,
        jockey: h.jockey, weight: h.weight, hWeight: h.hWeight, frame: h.frame,
      });
    }
  }
  const pastOf = (id, date) => (history.get(id) || []).filter((x) => x.date < date).sort((a, b) => (a.date < b.date ? 1 : -1));
  /** 検証期間のレースの確定オッズ */
  const oddsOf = (r) => {
    const tpHtml = read(r.oddsCname);
    if (!tpHtml) return null;
    const tp = parseTanpuku(tpHtml);
    return { tp, wide: tp.wideCname && read(tp.wideCname) ? parseWide(read(tp.wideCname)) : {}, trio: tp.trioCname && read(tp.trioCname) ? parseTrio(read(tp.trioCname)) : {} };
  };
  return { idx, results, history, pastOf, oddsOf };
}
