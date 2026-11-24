import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseWide, parseTrio, parseEntryRace, raceKeyOf, decodeRaceKey } from '../js/jra-parse.js';
import { publicationSchedule, scheduleStatus } from '../js/jra-schedule.js';

// JRAページの構造だけを模した最小のHTML（実データではない）
const wideHtml = `<div id="odds_list"><ul class="wide_list">
<li><table class="basic narrow-xy wide"><caption>1</caption><tbody>
<tr><th scope="row">2</th><td class="odds"><span class="inner"><span class="min">3.1</span><span class="cap">-</span><span class="max">3.9</span></span></td></tr>
<tr><th scope="row">3</th><td class="odds"><span class="inner"><span class="min">10.5</span><span class="cap">-</span><span class="max">12.0</span></span></td></tr>
</tbody></table></li>
<li><table class="basic narrow-xy wide"><caption>2</caption><tbody>
<tr><th scope="row">3</th><td class="odds"><span class="inner"><span class="min">1,020.4</span><span class="cap">-</span><span class="max">1,100.0</span></span></td></tr>
</tbody></table></li></ul></div>`;

const trioHtml = `<div id="odds_list"><ul class="fuku3_list">
<li><table class="basic narrow-xy fuku3"><caption>1-2</caption><tbody>
<tr> <th scope="row">3</th><td>45.8</td></tr> <tr> <th scope="row">4</th><td><strong class="red">12.3</strong></td></tr>
</tbody></table></li></ul></div>`;

const entryHtml = `<div class="race_header"><div class="cell date">2026年11月29日（日曜） 5回東京8日</div>
<div class="cell time"> 発走時刻：<strong>15時40分</strong> </div><img alt="11レース">
<span class="race_name">テストステークス<span class="grade_icon"><img src="/JRADB/img/grade/icon_grade_g1.png"></span></span>
<div class="cell course"><span class="cap">コース：</span>2,400<span class="unit">メートル</span><span class="detail">（芝・左）</span></div></div><ul class="prize"></ul>
<table id="syutsuba"><tbody>
<tr><td class="waku"><img alt="枠1白" /></td><td class="num">1</td><td class="horse"><div class="name"><a>ウマA</a></div><div class="odds_line"><span class="num">3.4</span><span class="pop_rank">(1<span>番人気</span>)</span></div></td><td class="jockey"><p class="jockey"><a>騎手A</a></p></td></tr>
<tr><td class="waku"><img alt="枠2黒" /></td><td class="num"><span class="cap">取消</span></td><td class="horse"><div class="name"><a>ウマB</a></div></td><td class="jockey"><p class="jockey"><a>騎手B</a></p></td></tr>
<tr><td class="waku"><img alt="枠3赤" /></td><td class="num">3</td><td class="horse"><div class="name"><a>ウマC</a></div><div class="odds_line"><span class="num">8.0</span><span class="pop_rank">(2<span>番人気</span>)</span></div></td><td class="jockey"><p class="jockey"><a>騎手C</a></p></td></tr>
</tbody></table>
<a onclick="return doAction('/JRADB/accessO.html', 'pw151ou1005202605081120261129Z/AA');">オッズ</a>`;

test('ワイドオッズの読み取り（幅・カンマ付き）', () => {
  const w = parseWide(wideHtml);
  assert.deepEqual(w['1-2'], { min: 3.1, max: 3.9 });
  assert.deepEqual(w['2-3'], { min: 1020.4, max: 1100 });
  assert.equal(Object.keys(w).length, 3);
});

test('3連複オッズの読み取り', () => {
  const t = parseTrio(trioHtml);
  assert.equal(t['1-2-3'], 45.8);
  assert.equal(t['1-2-4'], 12.3);
});

test('出馬表の読み取り（取消馬は直前の馬番+1）', () => {
  const e = parseEntryRace(entryHtml);
  assert.equal(e.race.date, '2026-11-29');
  assert.equal(e.race.postTime, '15:40');
  assert.equal(e.race.raceNo, 11);
  assert.equal(e.race.distance, 2400);
  assert.equal(e.race.surface, '芝');
  assert.equal(e.race.grade, 'G1');
  assert.deepEqual(e.horses.map((h) => [h.num, h.scratched]), [[1, false], [2, true], [3, false]]);
  assert.equal(e.horses[0].jockey, '騎手A');
  assert.equal(e.horses[0].winOdds, 3.4);
  assert.equal(e.horses[1].winOdds, null);
  assert.equal(e.oddsCname, 'pw151ou1005202605081120261129Z/AA');
  assert.equal(decodeRaceKey(raceKeyOf(e.oddsCname)).venue, '東京');
});

test('公開時刻の目安（通常の土日・GI）', () => {
  const fmt = (s) => Object.fromEntries(scheduleStatus(s, new Date('2026-01-01')).map((i) => [i.key, i.label2]));
  assert.deepEqual(fmt(publicationSchedule('2026-11-28')), { entriesNoNum: '11/26(木) 16:00', entries: '11/27(金) 10:00', odds: '11/27(金) 18:30' });
  assert.deepEqual(fmt(publicationSchedule('2026-11-29')), { entriesNoNum: '11/26(木) 16:00', entries: '11/28(土) 10:00', odds: '11/28(土) 19:30' });
  assert.deepEqual(fmt(publicationSchedule('2026-11-29', { name: 'ジャパンカップ' })), { entries: '11/26(木) 14:00', odds: '11/27(金) 18:30' });
});
