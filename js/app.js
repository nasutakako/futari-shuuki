// 画面（UI）
import { analyzeRace, FACTORS, STYLES, frameOf, comboKey, parseOdds } from './model.js';
import { buildPlan, requiredCombos, selectCandidates } from './strategy.js';
import { effectiveBudget, mergeSettings, RULE_MAX_BUDGET, VENUE_TYPE_LABEL, structuredCloneSafe } from './settings.js';
import { loadDB, saveDB, commitNew, commitRevision, exportJSON, importJSON } from './storage.js';
import { settle, aggregate, latestRevision } from './stats.js';
import { jra, initJra, onJraChange, watchRace, requestJra, bestRaceData } from './jra-bridge.js';
import { autoEvaluateRace } from './auto-eval.js';
import { readPastedRace as readPasted, readScreenshots } from './ai-read.js';
const readPastedRace = (text) => readPasted(text, state.caps.sample);
import { publicationSchedule, scheduleStatus, formatJst } from './jra-schedule.js';
import { parseOddsPaste, parseHorsesPaste } from './paste-parse.js';

const root = document.getElementById('app');
const state = {
  tab: 'new',
  step: 1,
  db: loadDB(),
  viewId: null,
  viewRev: null,
  resultForm: null,
  settingsForm: null,
  jraSel: { date: null, venue: null, key: null },
  autoGo: null,
  view: 'quick', // quick=かんたん予想 / wizard=詳しく入力
  quick: null, // {key} または {local:true}
  aiBusy: false,
  caps: { sample: null, imagesOk: null },
  localFiles: [],
  aiMsg: '',
};

// ---------- ユーティリティ ----------
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const yen = (n) => `${Math.round(n).toLocaleString('ja-JP')}円`;
const signed = (n) => (n > 0 ? '+' : n < 0 ? '−' : '±') + Math.abs(Math.round(n)).toLocaleString('ja-JP') + '円';
const pct = (x, d = 1) => (x === null || x === undefined ? '—' : `${(x * 100).toFixed(d)}%`);
const circ = (n) => {
  n = Number(n);
  return n >= 1 && n <= 20 ? String.fromCharCode(0x2460 + n - 1) : `(${n})`;
};
const today = () => new Date().toLocaleDateString('sv-SE');

let saveTimer = null;
function persist(immediate = false) {
  clearTimeout(saveTimer);
  const run = () => {
    if (!saveDB(state.db)) toast('保存に失敗しました（ブラウザの保存領域を確認してください）');
  };
  if (immediate) run();
  else saveTimer = setTimeout(run, 250);
}

function toast(msg) {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}

function modal(inner) {
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = `<div class="dialog" role="dialog" aria-modal="true">${inner}</div>`;
  document.body.appendChild(ov);
  return ov;
}

/** 画面内の確認ダイアログ（confirm()の代わり） */
function ask(message) {
  return new Promise((resolve) => {
    const ov = modal(`<p>${esc(message)}</p>
      <div class="row gap end"><button class="btn" data-m="no">キャンセル</button><button class="btn primary" data-m="yes">OK</button></div>`);
    const done = (v) => {
      ov.remove();
      resolve(v);
    };
    ov.querySelector('[data-m="yes"]').onclick = () => done(true);
    ov.querySelector('[data-m="no"]').onclick = () => done(false);
    ov.querySelector('[data-m="yes"]').focus();
  });
}

function getPath(obj, path) {
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}
function setPath(obj, path, value) {
  const ks = path.split('.');
  let o = obj;
  for (let i = 0; i < ks.length - 1; i++) {
    if (o[ks[i]] == null || typeof o[ks[i]] !== 'object') o[ks[i]] = {};
    o = o[ks[i]];
  }
  o[ks[ks.length - 1]] = value;
}

function settings() {
  return mergeSettings(state.db.settings);
}

// ---------- 下書き ----------
function newDraft() {
  return {
    race: { date: today(), venueType: 'central', venue: '', raceNo: '', name: '', surface: '芝', distance: '', going: '不明', memo: '' },
    horses: [],
    odds: { wide: {}, trio: {} },
    reviseOf: null,
    revise: { reason: '', newInfo: '' },
  };
}
function draft() {
  if (!state.db.draft) state.db.draft = newDraft();
  if (!SHOW_LOCAL && state.db.draft.race.venueType === 'local' && !state.db.draft.reviseOf) state.db.draft.race.venueType = 'central';
  return state.db.draft;
}
function newHorse(num, headcount) {
  return { num: String(num), frame: headcount ? String(frameOf(num, headcount) ?? '') : '', name: '', jockey: '', winOdds: '', style: '', scratched: false, ratings: {}, memo: '' };
}

// ---------- 描画 ----------
function render() {
  const tabs = [
    ['new', '予想'],
    ['history', '履歴'],
    ['stats', '成績'],
    ['settings', '設定'],
  ];
  let body = '';
  if (state.tab === 'new') body = state.view === 'quick' ? renderQuick() : renderWizard();
  else if (state.tab === 'history') body = state.viewId ? renderDetail() : renderHistory();
  else if (state.tab === 'stats') body = renderStats();
  else body = renderSettings();
  root.innerHTML = `
    <header class="topbar"><h1>競馬予想ノート</h1><span class="sub">ワイド＋三連複 期待値戦略</span></header>
    <main class="main">${body}</main>
    <nav class="tabbar">${tabs
      .map(([k, l]) => `<button class="tab ${state.tab === k ? 'on' : ''}" data-action="tab" data-tab="${k}">${l}</button>`)
      .join('')}</nav>`;
}

// ===== 予想作成ウィザード =====
const STEPS = ['レース情報', '出走馬', '馬の評価', '候補・オッズ', '予想'];

function renderWizard() {
  const d = draft();
  const hasContent = d.horses.length || d.race.venue || d.race.name;
  const head = `
    ${!d.reviseOf ? '<div class="row"><button class="link" data-action="to-quick">← かんたん予想に戻る</button></div>' : ''}
    ${hasContent && !d.reviseOf ? '<div class="row end"><button class="btn sm" data-action="new-draft">新規作成（入力をクリア）</button></div>' : ''}
    ${d.reviseOf ? `<div class="notice warn">予想の修正中です。修正は新しい版として保存され、元の予想は残ります。安易な変更は避け、新しく確認できた情報がある場合のみ修正してください。<button class="link" data-action="cancel-revise">修正をやめる</button></div>` : ''}
    <ol class="steps">${STEPS.map(
      (s, i) => `<li class="${state.step === i + 1 ? 'on' : ''}" data-action="step" data-step="${i + 1}"><span>${i + 1}</span><em class="lbl">${s}</em></li>`
    ).join('')}</ol>`;
  const content = [null, renderStep1, renderStep2, renderStep3, renderStep4, renderStep5][state.step]();
  const nav = `<div class="stepnav">
      ${state.step > 1 ? `<button class="btn" data-action="step" data-step="${state.step - 1}">← 戻る</button>` : '<span></span>'}
      ${state.step < 5 ? `<button class="btn primary" data-action="step" data-step="${state.step + 1}">次へ →</button>` : ''}
    </div>`;
  return head + content + nav;
}

function field(label, inner, cls = '') {
  return `<label class="field ${cls}"><span>${label}</span>${inner}</label>`;
}
function input(bind, value, attrs = '') {
  return `<input data-bind="${bind}" value="${esc(value)}" ${attrs}>`;
}
function select(bind, value, options, attrs = '') {
  return `<select data-bind="${bind}" ${attrs}>${options
    .map(([v, l]) => `<option value="${esc(v)}" ${String(value ?? '') === String(v) ? 'selected' : ''}>${esc(l)}</option>`)
    .join('')}</select>`;
}

function sampleDraft() {
  const d = newDraft();
  d.race = { ...d.race, venue: 'サンプル', raceNo: '11', name: '【サンプル】操作確認用レース', distance: '1600', memo: 'これは操作確認用の架空データです。実際のレースではありません。' };
  const odds = [2.8, 4.5, 6.0, 9.5, 14.0, 22.0, 35.0, 50.0];
  const styles = ['先行', '差し', '逃げ', '先行', '差し', '追込', '先行', '差し'];
  const lv = [4, 3, 3, 3, 3, 5, 2, 3];
  d.horses = odds.map((o, i) => {
    const h = newHorse(i + 1, 8);
    h.name = `サンプル${i + 1}`;
    h.jockey = `騎手${String.fromCharCode(65 + i)}`;
    h.winOdds = String(o);
    h.style = styles[i];
    h.ratings = { ability: String(lv[i]), form: String(lv[i]), distance: String(lv[i]), course: '3', gate: '3', jockey: '3', going: '3' };
    return h;
  });
  // 架空のオッズ（人気順に応じた目安値）
  for (let a = 1; a <= 8; a++)
    for (let b = a + 1; b <= 8; b++) {
      const w = 1 + (odds[a - 1] * odds[b - 1]) ** 0.5 * 0.55;
      d.odds.wide[`${a}-${b}`] = { min: w.toFixed(1), max: (w * 1.35).toFixed(1) };
      for (let c = b + 1; c <= 8; c++) d.odds.trio[`${a}-${b}-${c}`] = (Math.cbrt(odds[a - 1] * odds[b - 1] * odds[c - 1]) * 3.2).toFixed(1);
    }
  return d;
}

// ===== JRAからの取り込み =====
function fmtTime(iso) {
  if (!iso) return '';
  return formatJst(new Date(iso));
}

/** 次の土日（今日が土日ならその日から）の公開予定 */
function upcomingSchedule() {
  const now = new Date();
  const jstNow = new Date(now.getTime() + 9 * 3600 * 1000);
  const w = jstNow.getUTCDay();
  const toSat = (6 - w + 7) % 7;
  const mk = (off) => {
    const d = new Date(Date.UTC(jstNow.getUTCFullYear(), jstNow.getUTCMonth(), jstNow.getUTCDate() + off));
    return d.toISOString().slice(0, 10);
  };
  const days = w === 0 ? [mk(0)] : [mk(toSat), mk(toSat + 1)];
  return days.map((date) => ({ date, items: scheduleStatus(publicationSchedule(date), now) }));
}

function requestLine() {
  const r = jra.request;
  let html = '';
  if (r) {
    const what = r.action === 'week' ? '開催一覧' : `レース（${esc(r.label || '')}）`;
    if (r.status === 'pending' || r.status === 'running')
      html = `<div class="notice">⏳ ${what}を取得中です（${r.status === 'pending' ? '起動待ち' : '取得中'}・1〜2分ほどかかります）。この画面のままお待ちください。</div>`;
    else if (r.status === 'error') html = `<div class="notice warn">取得に失敗しました: ${esc(r.message || '理由不明')}（${fmtTime(r.finishedAt)}）</div>`;
  }
  if (jra.lastFireError) html += `<div class="notice warn">${esc(jra.lastFireError)}</div>`;
  return html;
}

const JRA_VENUES = ['札幌', '函館', '福島', '新潟', '東京', '中山', '中京', '京都', '阪神', '小倉'];
const NAR_VENUES = ['帯広', '門別', '盛岡', '水沢', '浦和', '船橋', '大井', '川崎', '金沢', '笠松', '名古屋', '園田', '姫路', '高知', '佐賀'];
const WDAY = '日月火水木金土';
const mdw = (date) => {
  const [y, m, d] = date.split('-').map(Number);
  return `${m}/${d}(${WDAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]})`;
};

// 地方競馬は今は使わない（データの質がそろう中央競馬に絞る）。戻すときは true にする
const SHOW_LOCAL = false;

function renderJraPanel() {
  if (!SHOW_LOCAL) return renderCentralPanel();
  const vt = draft().race.venueType;
  const seg = `<div class="seg" role="tablist">
      <button class="${vt === 'central' ? 'on' : ''}" data-action="vt" data-vt="central" role="tab" aria-selected="${vt === 'central'}">中央競馬（JRA）</button>
      <button class="${vt === 'local' ? 'on' : ''}" data-action="vt" data-vt="local" role="tab" aria-selected="${vt === 'local'}">地方競馬</button>
    </div>`;
  return seg + (vt === 'local' ? renderLocalPanel() : renderCentralPanel());
}

/** 次の開催の公開予定（1行ずつのコンパクト表示） */
function nextScheduleHtml() {
  const up = upcomingSchedule();
  return `<div class="next">
    <p class="next-title">次の開催の公開予定 <small>JRA公式発表に基づく目安</small></p>
    ${up
      .map((d) => {
        const it = Object.fromEntries(d.items.map((i) => [i.key, i]));
        const cell = (i, label) => (i ? `<span class="pub ${i.open ? 'open' : ''}"><em>${label}</em>${esc(i.label2)}〜${i.open ? '<b>公開済</b>' : ''}</span>` : '');
        return `<div class="next-row"><span class="next-day">${mdw(d.date)}</span>${cell(it.entries, '出馬表')}${cell(it.odds, 'オッズ')}</div>`;
      })
      .join('')}
    <p class="hint">馬番なしの出馬表は木曜16時頃。GIなどは時刻が異なります。サイト反映まで15分ほどかかることがあります。</p>
  </div>`;
}

function renderCentralPanel() {
  if (!jra.ready) return '<p class="hint">読み込み中…</p>';
  if (!jra.db)
    return `<div class="notice">JRAからの取得は、このアプリを claude.ai 上で開いたときに使えます。出馬表とオッズは手入力してください。</div>${nextScheduleHtml()}`;
  const w = jra.week;
  const days = w?.days || [];
  const dates = [...new Set(days.map((d) => d.date))];
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const selDate = state.jraSel.date && dates.includes(state.jraSel.date) ? state.jraSel.date : dates.find((d) => d >= today) || dates[dates.length - 1];
  const dayList = days.filter((d) => d.date === selDate);
  const selVenue = state.jraSel.venue && dayList.some((d) => d.venue === state.jraSel.venue) ? state.jraSel.venue : dayList[0]?.venue;
  const day = dayList.find((d) => d.venue === selVenue);
  const stale = dates.length && dates.every((d) => d < today);
  let body;
  if (!w) {
    body = `<div class="empty-box"><p>まず今週のレースを読み込みます。</p><button class="btn primary big" data-action="jra-week">今週のレースを読み込む</button><p class="hint">1〜3分かかります（全レースの出馬表・近走もまとめて集めます）。</p></div>`;
  } else {
    body = `
      ${stale ? '<div class="notice">表示中の一覧は先週分です。今週の出馬表が公開されたら「更新」を押してください。</div>' : ''}
      <div class="chips" role="tablist" aria-label="日付">${dates.map((d) => `<button class="chip ${d === selDate ? 'on' : ''}" data-action="jra-date" data-date="${d}">${mdw(d)}</button>`).join('')}</div>
      <div class="chips" role="tablist" aria-label="競馬場">${dayList.map((d) => `<button class="chip ${d.venue === selVenue ? 'on' : ''}" data-action="jra-venue" data-venue="${esc(d.venue)}">${esc(d.venue)}<small>${esc(d.meeting)}</small></button>`).join('')}</div>
      ${day ? `<ul class="race-list">${day.races.map((r) => raceRow(r)).join('')}</ul>` : ''}
      <div class="panel-foot"><span class="hint">一覧 ${fmtTime(w.fetchedAt)} 取得</span><button class="btn sm" data-action="jra-week">一覧を更新</button></div>`;
  }
  return `${requestLine()}${body}<details class="sched-box"><summary>出馬表・オッズはいつから見られる？</summary>${nextScheduleHtml()}</details>`;
}

function raceRow(r) {
  const [title, ...rest] = String(r.name).split(' ');
  const got = bestRaceData(r.key);
  const on = state.jraSel.key === r.key;
  const badge = got?.odds?.available ? '<span class="badge green">オッズあり</span>' : got || r.hasEntries ? '<span class="badge">出馬表・近走あり</span>' : '';
  return `<li><button class="race-row ${on ? 'on' : ''}" data-action="q-open" data-key="${esc(r.key)}" aria-pressed="${on}">
    <span class="rno">${r.raceNo}<small>R</small></span>
    <span class="rbody"><span class="rname">${esc(title)}</span><span class="rmeta">${esc(r.postTime)}発走・${esc(r.surface)}${r.distance || ''}m・${r.headcount || '—'}頭${rest.length ? '・' + esc(rest.join(' ')) : ''}</span></span>
    ${badge}
  </button></li>`;
}

function renderJraRace(day) {
  const key = state.jraSel.key;
  if (!day || !key) return '';
  const r = day.races.find((x) => x.key === key);
  if (!r) return '';
  const data = bestRaceData(key);
  const sched = scheduleStatus(publicationSchedule(day.date, { name: r.name, grade: data?.race?.grade }));
  const odds = data?.odds;
  const req = jra.request;
  const busy = req && req.key === key && (req.status === 'pending' || req.status === 'running');
  const waiting = state.autoGo?.key === key;
  let st;
  if (busy || waiting) st = `<p class="state busy">${busy ? 'JRAから最新のオッズを取得中です（1〜2分）。' : '取得を依頼しました。'}取れしだい自動で予想を表示します。</p>`;
  else if (!data) st = '<p class="state">まだ取得していません。「予想する」でJRAから出馬表・近走・オッズを取得します（1〜2分）。</p>';
  else {
    const nW = Object.keys(odds?.wide || {}).length;
    const nT = Object.keys(odds?.trio || {}).length;
    const scr = data.horses.filter((h) => h.scratched).map((h) => h.num);
    const nPast = data.horses.filter((h) => h.past?.length).length;
    st = `<dl class="got">
        <dt>取得</dt><dd>${fmtTime(data.fetchedAt)}</dd>
        <dt>出走</dt><dd>${data.horses.length - scr.length}頭${scr.length ? `（取消 ${scr.join('・')}番）` : ''}・近走あり${nPast}頭</dd>
        <dt>オッズ</dt><dd>${odds?.available ? `${esc(odds.status || '')}／ワイド${nW}・三連複${nT}通り` : '<b>未取得</b>（「予想する」で取得します）'}</dd>
      </dl>`;
  }
  return `<div class="race-card" id="race-card">
    <p class="rc-title">${esc(day.venue)}${r.raceNo}R ${esc(String(r.name).split(' ')[0])}</p>
    <p class="rc-meta">${esc(day.date)} ${esc(r.postTime)}発走・${esc(r.surface)}${r.distance || ''}m・${r.headcount || '—'}頭</p>
    <ul class="rc-sched">${sched.map((i) => `<li class="${i.open ? 'open' : ''}"><span>${esc(i.label)}</span><span>${esc(i.label2)}〜</span><b>${i.open ? '公開済' : 'まだ'}</b></li>`).join('')}</ul>
    ${st}
    <button class="btn primary big" data-action="jra-predict" ${busy || waiting ? 'disabled' : ''}>${odds?.available ? 'このレースを予想する' : 'JRAから取得して予想する'}</button>
    <p class="hint">出馬表・近4走から各馬を自動で評価し、オッズと合わせて買い目まで出します。${odds?.available ? '「オッズを最新に」で取り直せます。' : ''}</p>
    ${odds?.available ? `<button class="btn sm" data-action="jra-fetch-race" ${busy || waiting ? 'disabled' : ''}>オッズを最新に</button>` : ''}
  </div>`;
}

function renderLocalPanel() {
  const n = state.localFiles?.length || 0;
  const imgOk = state.caps.imagesOk;
  return `<div class="local">
    <p class="lead">スクショを選ぶだけで、AIが読み取って予想します。</p>
    <div class="shots-guide">
      <p class="q-sub">撮る画面（どのサイト・アプリでもOK）</p>
      <ol class="howto">
        <li><span>1</span><span><b>出馬表</b>（馬名・騎手・前走の成績が見える画面。縦に長ければ2〜3枚に分けて）</span></li>
        <li><span>2</span><span><b>ワイドのオッズ</b>（人気順の一覧でOK）</span></li>
        <li><span>3</span><span><b>3連複のオッズ</b>（あれば。人気順の上の方だけでOK）</span></li>
      </ol>
      <p class="hint">地方競馬公式・netkeiba・SPAT4・楽天競馬など、普段見ている画面で構いません。</p>
      <a class="btn sm site-link" href="https://www.keiba.go.jp/" target="_blank" rel="noopener">地方競馬公式サイトを開く ↗</a>
      <p class="hint site-url">https://www.keiba.go.jp/</p>
    </div>
    ${
      imgOk === false
        ? '<div class="notice warn">この画面ではAIに画像を送れません。claude.ai 上で開いてください。下の「文字を貼り付ける」も使えます。</div>'
        : `<label class="btn big pick">${n ? `スクショ ${n}枚 選択中（選び直す）` : 'スクショを選ぶ'}<input type="file" id="local-shots" accept="image/*" multiple hidden></label>
    <button class="btn primary big" data-action="local-shots-read" ${!n || state.aiBusy ? 'disabled' : ''}>${state.aiBusy ? esc(state.aiMsg || '読み取り中…（30秒〜1分）') : '読み取って予想する'}</button>`
    }
    <details class="paste-alt"><summary>文字を貼り付ける場合</summary>
      <p class="hint">ページを全選択してコピーし、貼り付けてください。</p>
      <textarea id="local-paste" rows="5" placeholder="ここに貼り付け"></textarea>
      <button class="btn" data-action="local-read" ${state.aiBusy ? 'disabled' : ''}>読み取って予想する</button>
    </details>
    <div class="next">
      <p class="next-title">発売時間（即PATでの地方競馬） <small>JRA公式FAQより</small></p>
      <div class="next-row"><span class="next-day">通常</span><span class="pub"><em>オッズ</em>当日10:00〜発走2分前</span></div>
      <div class="next-row"><span class="next-day">ナイター</span><span class="pub"><em>オッズ</em>当日12:00〜発走2分前</span></div>
      <p class="hint">名古屋・高知のナイターは時間が異なります。前日発売・夜間発売はありません。</p>
    </div>
  </div>`;
}

function updateJraPanel() {
  const el = document.getElementById('jra-panel');
  if (el) el.innerHTML = renderJraPanel();
}

/**
 * 取得・読み取りしたデータを下書きに反映し、近走から自動で評価する。
 * 手で直した評価・脚質（manual）は上書きしない。同じ馬番でも別の馬なら引き継がない。
 */
function applyRaceData(data, venueType = 'central') {
  const d = draft();
  const old = new Map(d.horses.map((h) => [`${h.num}:${h.name}`, h]));
  const rc = data.race || {};
  d.race = {
    ...d.race,
    date: rc.date || d.race.date,
    venueType,
    venue: rc.venue || d.race.venue,
    raceNo: rc.raceNo != null && rc.raceNo !== '' ? String(rc.raceNo) : d.race.raceNo,
    name: rc.name || d.race.name,
    surface: rc.surface || d.race.surface,
    distance: rc.distance ? String(rc.distance) : d.race.distance,
  };
  const evals = autoEvaluateRace(data.horses || [], { distance: d.race.distance, surface: d.race.surface, venue: d.race.venue, going: d.race.going });
  d.horses = (data.horses || []).map((h) => {
    const prev = old.get(`${h.num}:${h.name}`);
    const ev = evals.get(Number(h.num));
    const manual = prev?.manual || {};
    const ratings = {};
    for (const k of ['ability', 'form', 'distance', 'course', 'pace', 'gate', 'jockey', 'going']) {
      if (manual[k]) ratings[k] = prev.ratings?.[k] ?? '';
      else if (ev && ev.ratings[k] != null) ratings[k] = String(ev.ratings[k]);
    }
    return {
      num: String(h.num),
      frame: h.frame ? String(h.frame) : '',
      name: h.name,
      jockey: h.jockey || '',
      winOdds: h.winOdds != null && h.winOdds !== '' ? String(h.winOdds) : '',
      style: prev?.manualStyle ? prev.style : ev?.style || prev?.style || '',
      scratched: !!h.scratched,
      ratings,
      manual,
      manualStyle: !!prev?.manualStyle,
      basis: ev?.basis || [],
      memo: prev?.memo || '',
    };
  });
  if (data.odds) {
    const wide = {};
    for (const [k, v] of Object.entries(data.odds.wide || {})) wide[k] = { min: String(v.min ?? v[0]), max: String(v.max ?? v[1] ?? v.min ?? v[0]) };
    const trio = {};
    for (const [k, v] of Object.entries(data.odds.trio || {})) trio[k] = String(v);
    if (Object.keys(wide).length || Object.keys(trio).length || venueType === 'central') d.odds = { wide, trio };
  }
  d.jra = venueType === 'central' ? { key: data.key, fetchedAt: data.fetchedAt, oddsStatus: data.odds?.status || '', oddsAvailable: !!data.odds?.available } : { source: '貼り付け', fetchedAt: new Date().toISOString(), oddsStatus: '貼り付け時点', oddsAvailable: true };
  persist(true);
}
const applyJraRace = (data) => applyRaceData(data, 'central');

// ===== かんたん予想（レースを押すだけ） =====
function renderQuick() {
  if (state.quick) return renderQuickResult();
  const vt = draft().race.venueType;
  return `<section class="card quick" id="jra-panel">${renderJraPanel()}</section>
    <p class="center"><button class="link" data-action="q-manual">手入力で予想する（詳しく入力）</button></p>`;
}

function quickRaceInfo() {
  const q = state.quick;
  if (q?.key) {
    const day = (jra.week?.days || []).find((d) => d.races.some((x) => x.key === q.key));
    const r = day?.races.find((x) => x.key === q.key);
    if (r) return { day, r, title: `${day.venue}${r.raceNo}R ${String(r.name).split(' ')[0]}`, meta: `${mdw(day.date)} ${r.postTime}発走・${r.surface}${r.distance || ''}m・${r.headcount || '—'}頭` };
  }
  const rc = draft().race;
  return { title: `${rc.venue || '競馬場不明'}${rc.raceNo ? rc.raceNo + 'R' : ''} ${rc.name || ''}`.trim(), meta: `${rc.date || ''} ${rc.surface || ''}${rc.distance ? rc.distance + 'm' : ''}` };
}

function renderQuickResult() {
  const q = state.quick;
  const info = quickRaceInfo();
  const d = draft();
  const loaded = q.local || (d.jra?.key === q.key && d.horses.length);
  const loading = q.key && (state.autoGo?.key === q.key || q.loadingCache);
  let body = '';
  if (loading)
    body += `<div class="loading"><span class="spinner" aria-hidden="true"></span><div><b>情報を集めています…</b><br><span class="small">JRAから出馬表・近走・オッズを取得中（1〜2分）。この画面のままお待ちください。</span></div></div>`;
  if (q.key && !loading && jra.request?.key === q.key && jra.request.status === 'error')
    body += `<div class="notice warn">取得に失敗しました: ${esc(jra.request.message || '')} <button class="link" data-action="q-refresh">もう一度</button></div>`;
  if (jra.lastFireError && loading) body += `<div class="notice warn">${esc(jra.lastFireError)}</div>`;
  if (loaded) {
    const snap = computeDraftPlan();
    body += (loading ? '<p class="hint">↓ 前回取得したデータでの予想です。最新の取得が終わると自動で更新します。</p>' : '') + renderCompact(snap);
  } else if (!loading) {
    body += '<p class="state">まだ情報がありません。</p><button class="btn primary big" data-action="q-refresh">情報を集めて予想する</button>';
  }
  return `<div class="q-head"><button class="btn sm" data-action="q-back">← レース一覧</button></div>
    <section class="card">
      <p class="rc-title">${esc(info.title)}</p>
      <p class="rc-meta">${esc(info.meta)}</p>
      ${body}
    </section>`;
}

/** 買い目に入らなかった理由のまとめ（何が足りないか分かるように） */
function whyHtml(snap) {
  const { plan } = snap;
  const odds = snap.odds || { wide: {}, trio: {} };
  const nW = Object.keys(odds.wide || {}).length;
  const nT = Object.keys(odds.trio || {}).length;
  const short = (r) => {
    const t = String(r || '');
    if (t.startsWith('期待値不足')) return '期待値が足りない';
    if (t.startsWith('低配当')) return '配当が低すぎる';
    if (t.startsWith('選定したワイド')) return 'ワイドの組み合わせから外れる';
    if (t.startsWith('点数上限')) return '点数の上限';
    if (t.startsWith('回収目標')) return '予算内で回収目標を満たせない';
    return t.split('（')[0];
  };
  const group = (arr) => {
    const m = new Map();
    for (const e of arr) {
      if (e.status === 'ok') continue;
      const k = e.status === 'missing' ? 'オッズなし' : short(e.reason);
      m.set(k, (m.get(k) || 0) + 1);
    }
    return [...m].map(([k, v]) => `${k} ${v}点`).join('・');
  };
  const lines = [];
  lines.push(`読み取れたオッズ: ワイド${nW}通り・三連複${nT}通り`);
  const nc = (plan.candidates || []).length;
  if (nc) lines.push(`候補にした馬: ${nc}頭（3着以内の見込みが低い馬・データ不足の馬は外しています）`);
  const gw = group(plan.wideEval || []);
  if (gw) lines.push(`入れなかったワイド: ${gw}`);
  if (!nT) lines.push('三連複: オッズがないため検討できていません。3連複のオッズ画面も入れると検討します。');
  else {
    const gt = group(plan.trioEval || []);
    if (gt) lines.push(`入れなかった三連複: ${gt}`);
  }
  lines.push(`予算の上限は${yen(plan.budget)}。期待値が足りない買い目は、予算が余っても買いません。`);
  return `<div class="why"><p class="q-sub">なぜこの買い目？</p><ul>${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul></div>`;
}

/** 買い目と収支だけを大きく見せる */
function renderCompact(snap) {
  const { plan, analysis } = snap;
  const names = new Map((analysis.horses || []).map((h) => [h.num, h.name]));
  const hn = (n) => `<b>${circ(n)}</b>${esc(names.get(Number(n)) || '')}`;
  let html = '';
  if (plan.status === 'incomplete') {
    const sched = draft().race.venueType === 'central' && draft().race.date ? scheduleStatus(publicationSchedule(draft().race.date, { name: draft().race.name })) : [];
    const oddsAt = sched.find((i) => i.key === 'odds');
    html += `<div class="verdict wait"><p class="v-title">まだ予想できません</p><p>${esc(plan.skipReasons[0] || 'オッズがありません。')}</p>${oddsAt && !oddsAt.open ? `<p>オッズは <b>${esc(oddsAt.label2)}頃</b> から発表されます。発表後にもう一度開いてください。</p>` : ''}</div>`;
  } else if (plan.status !== 'bet') {
    html += `<div class="verdict skip"><p class="v-title">このレースは見送り</p><p>${esc(plan.skipReasons[0] || '')}</p><p class="small muted">期待値が足りないレースは買わないのが長期的にプラスです。</p></div>`;
  } else {
    const sim = plan.simulation;
    const rows = plan.bets
      .map((b) => `<li><span class="bt ${b.type}">${b.type === 'wide' ? 'ワイド' : '三連複'}</span><span class="bn">${b.horses.map(hn).join('<i>-</i>')}</span><span class="ba">${yen(b.stake)}</span></li>`)
      .join('');
    const trio = sim.patterns.filter((p) => p.kind === 'trio');
    const wideOnly = sim.patterns.filter((p) => p.kind === 'wide' || p.kind === 'multiWide');
    const minW = wideOnly.length ? Math.min(...wideOnly.map((p) => p.profitMin)) : null;
    const maxW = wideOnly.length ? Math.max(...wideOnly.map((p) => p.profitMax)) : null;
    html += `<div class="verdict buy"><p class="v-title">買い目</p><ul class="buy-list">${rows}</ul>
      <p class="buy-total">合計 <b>${yen(plan.total)}</b></p></div>
      <ul class="outcomes">
        ${trio.length ? `<li><span>三連複が当たれば</span><b class="up">${signed(Math.min(...trio.map((p) => p.profitMin)))}〜</b></li>` : ''}
        ${wideOnly.length ? `<li><span>ワイドだけ当たれば</span><b class="${minW >= 0 ? 'up' : 'down'}">${minW === maxW ? signed(minW) : `${signed(minW)}〜${signed(maxW)}`}</b></li>` : ''}
        <li><span>全部外れたら</span><b class="down">${signed(sim.missLoss)}</b></li>
        <li><span>何か当たる確率（推定）</span><b>${pct(sim.hitProb, 0)}</b></li>
      </ul>`;
  }
  if (plan.status !== 'incomplete') html += whyHtml(snap);
  const picks = (plan.candidates || []).slice(0, 4);
  if (picks.length)
    html += `<div class="q-picks"><p class="q-sub">注目馬</p>${picks
      .map((c) => `<p><span class="role role-${c.role}">${c.role}</span>${hn(c.num)} <span class="muted small">${c.popularity}番人気・3着内${pct(c.modelTop3, 0)}</span>${c.basis?.[0] ? `<br><span class="small muted">${esc(c.basis[0])}</span>` : ''}</p>`)
      .join('')}</div>`;
  const src = snap.source?.fetchedAt ? `<p class="hint">データ: ${esc(snap.source.source || 'JRA公式')} ${esc(formatJst(new Date(snap.source.fetchedAt)))}時点（オッズ: ${esc(snap.source.oddsStatus || '—')}）</p>` : '';
  return `${html}${src}
    <div class="q-actions">
      ${plan.status !== 'incomplete' ? '<button class="btn primary" data-action="commit">この予想を記録</button>' : ''}
      <button class="btn" data-action="q-detail">詳しく見る</button>
      ${state.quick?.key ? '<button class="btn" data-action="q-refresh">オッズを最新に</button>' : ''}
    </div>`;
}

function renderStep1() {
  const r = draft().race;
  const s = settings();
  const isEmpty = !draft().horses.length && !r.venue && !r.name;
  return `<section class="card" id="jra-panel">${renderJraPanel()}</section>
  ${isEmpty ? `<section class="card"><p class="small">初めての方は、架空のサンプルで操作の流れを確認できます。</p><button class="btn" data-action="load-sample">サンプルを読み込む</button></section>` : ''}<section class="card">
    <h2>① レース情報 <small class="muted">${VENUE_TYPE_LABEL[r.venueType]}競馬</small></h2>
    <div class="grid2">
      ${field('開催日', input('race.date', r.date, 'type="date"'))}
      ${field('競馬場', input('race.venue', r.venue, `placeholder="例: ${r.venueType === 'local' ? '大井' : '東京'}" id="venue-input"`))}
      ${field('レース番号', input('race.raceNo', r.raceNo, 'inputmode="numeric" placeholder="例: 11"'))}
      ${field('レース名', input('race.name', r.name, 'placeholder="例: ○○ステークス"'), 'full')}
      ${field('コース', select('race.surface', r.surface, [['芝', '芝'], ['ダート', 'ダート'], ['障害', '障害']]))}
      ${field('距離(m)', input('race.distance', r.distance, 'inputmode="numeric" placeholder="例: 1600"'))}
      ${field('馬場状態', select('race.going', r.going, [['良', '良'], ['稍重', '稍重'], ['重', '重'], ['不良', '不良'], ['不明', '不明']]))}
    </div>
    <div class="chips venue-chips" aria-label="競馬場">${(r.venueType === 'local' ? NAR_VENUES : JRA_VENUES).map((v) => `<button class="chip sm ${r.venue === v ? 'on' : ''}" data-action="venue" data-venue="${v}">${v}</button>`).join('')}</div>
    ${field('展開・レースのメモ（任意）', `<textarea data-bind="race.memo" rows="3" placeholder="例: 内枠先行有利の馬場。逃げ馬が揃った">${esc(r.memo)}</textarea>`, 'full')}
    <p class="hint">このレースの予算上限: <b>${yen(effectiveBudget(r.venueType, s))}</b>（${VENUE_TYPE_LABEL[r.venueType]}ルール上限 ${yen(RULE_MAX_BUDGET[r.venueType])}）。予算は使い切りません。</p>
  </section>`;
}

function renderStep2() {
  const d = draft();
  const rows = d.horses
    .map(
      (h, i) => `<div class="horse-row ${h.scratched ? 'scratched' : ''}">
      <div class="hr-top">
        ${field('馬番', input(`horses.${i}.num`, h.num, 'inputmode="numeric" class="w-num"'), 'xs')}
        ${field('枠', input(`horses.${i}.frame`, h.frame, 'inputmode="numeric" class="w-num"'), 'xs')}
        ${field('馬名', input(`horses.${i}.name`, h.name), 'grow')}
      </div>
      <div class="hr-bottom">
        ${field('騎手', input(`horses.${i}.jockey`, h.jockey), 'grow')}
        ${field('単勝', input(`horses.${i}.winOdds`, h.winOdds, 'inputmode="decimal" class="w-odds" placeholder="倍"'), 'sm')}
        ${field('脚質', select(`horses.${i}.style`, h.style, [['', '不明'], ...STYLES.map((x) => [x, x])]), 'sm')}
        <label class="chk"><input type="checkbox" data-bind="horses.${i}.scratched" ${h.scratched ? 'checked' : ''}>取消</label>
        <button class="icon" data-action="del-horse" data-idx="${i}" aria-label="削除">✕</button>
      </div>
    </div>`
    )
    .join('');
  return `<section class="card">
    <h2>② 出走馬とオッズ</h2>
    <p class="hint">単勝オッズは確率計算の基礎になるため全頭必須です。分からない項目は空欄のままにしてください（推測で埋めません）。</p>
    <div class="row gap">
      <input id="bulk-n" inputmode="numeric" placeholder="頭数" class="w-num">
      <button class="btn" data-action="make-rows">頭数分の行を作成</button>
      <button class="btn" data-action="add-horse">＋1頭</button>
      <button class="btn" data-action="auto-frame">枠を自動計算</button>
    </div>
    <details class="paste"><summary>まとめて貼り付け</summary>
      <p class="hint">公式サイトの「単勝・複勝オッズ」の表を選択してコピーし、そのまま貼り付けられます（見出し行ごとコピーすると騎手名も読み取ります）。手入力なら1行1頭で「馬番 馬名 騎手 単勝」。</p>
      <textarea id="paste-area" rows="5" placeholder="1 サンプルホース 騎手A 3.4&#10;2 テストラン 騎手B 12.5"></textarea>
      <button class="btn" data-action="paste">取り込む</button>
    </details>
    <div class="horses">${rows || '<p class="empty">出走馬を追加してください。</p>'}</div>
  </section>`;
}

const RATING_OPTS = [
  ['', '不明'],
  ['5', '5 非常に良い'],
  ['4', '4 良い'],
  ['3', '3 普通'],
  ['2', '2 やや劣る'],
  ['1', '1 劣る'],
];

function scoreBadge(e) {
  if (e.score === null) return '<span class="badge gray">評価なし</span>';
  return `<span class="badge">総合 ${e.score.toFixed(2)}</span><span class="badge ${e.coverage < settings().minCoverage ? 'red' : 'gray'}">網羅率 ${Math.round(e.coverage * 100)}%</span>`;
}

function renderStep3() {
  const d = draft();
  const a = analyzeRace(d.horses, settings());
  const pace = a.pace;
  const byNum = new Map((a.horses || []).map((h) => [h.num, h]));
  const cards = d.horses
    .map((h, i) => {
      if (h.scratched) return '';
      const row = byNum.get(Number(h.num));
      const autoPace = row?.factors.find((f) => f.key === 'pace' && f.auto)?.value;
      const sel = FACTORS.map((f) => {
        const opts = f.key === 'pace' && autoPace ? [['', `自動 ${autoPace}（脚質×展開）`], ...RATING_OPTS.slice(1)] : RATING_OPTS;
        return field(f.label, select(`horses.${i}.ratings.${f.key}`, h.ratings?.[f.key] ?? '', opts, `data-live="score" data-idx="${i}"`), 'sm');
      }).join('');
      return `<div class="eval-card">
        <div class="eval-head"><b>${circ(h.num)} ${esc(h.name || '(馬名未入力)')}</b>
          <span class="muted">${esc(h.jockey)} ${h.style ? '・' + esc(h.style) : ''} ${row ? `・${row.popularity}番人気 ${row.winOdds}倍` : ''}</span></div>
        <div class="eval-score" id="score-${i}">${row ? scoreBadge(row) : ''}</div>
        ${h.basis?.length ? `<details class="basis"><summary>自動評価の根拠${Object.keys(h.manual || {}).length ? `（手で直した項目: ${Object.keys(h.manual).map((k) => FACTORS.find((f) => f.key === k)?.label || k).join('・')}）` : ''}</summary><ul>${h.basis.map((b) => `<li>${esc(b)}</li>`).join('')}</ul></details>` : ''}
        <div class="grid-eval">${sel}</div>
        ${field('根拠メモ', `<textarea data-bind="horses.${i}.memo" rows="2" placeholder="評価の根拠（近走内容・適性など）">${esc(h.memo)}</textarea>`, 'full')}
      </div>`;
    })
    .join('');
  return `<section class="card">
    <h2>③ 馬の評価</h2>
    <p class="hint">JRAから取得・貼り付けで読み取ったレースは、近走成績から<b>自動で評価済み</b>です（出走馬どうしで比べて3が平均）。直したい項目だけ変更してください。手で直した項目は、オッズを取り直しても上書きしません。確認できない項目は「不明」のままにしてください。網羅率が${Math.round(settings().minCoverage * 100)}%未満の馬は根拠不足として候補から外れます。</p>
    <div class="notice">${esc(pace.text)}</div>
    ${a.ok ? '' : `<div class="notice warn">${a.errors.map(esc).join('<br>')}</div>`}
    ${cards || '<p class="empty">先に出走馬を入力してください。</p>'}
  </section>`;
}

function analysisTable(horses) {
  return `<div class="tablewrap"><table class="tbl">
    <thead><tr><th>馬</th><th>人気</th><th>単勝</th><th>評価</th><th>市場<br>複勝率</th><th>推定<br>複勝率</th><th>差</th></tr></thead>
    <tbody>${horses
      .map(
        (h) => `<tr>
        <td class="nm">${circ(h.num)} ${esc(h.name)}</td><td>${h.popularity}</td><td>${h.winOdds}</td>
        <td>${h.score === null ? '—' : h.score.toFixed(1)}<small> ${Math.round(h.coverage * 100)}%</small></td>
        <td>${pct(h.marketTop3, 0)}</td><td><b>${pct(h.modelTop3, 0)}</b></td>
        <td class="${(h.valueRatio ?? 1) >= 1.1 ? 'up' : (h.valueRatio ?? 1) <= 0.9 ? 'down' : ''}">${h.valueRatio ? '×' + h.valueRatio.toFixed(2) : '—'}</td>
      </tr>`
      )
      .join('')}</tbody></table></div>`;
}

function renderStep4() {
  const d = draft();
  const s = settings();
  const a = analyzeRace(d.horses, s);
  if (!a.ok) return `<section class="card"><h2>④ 候補・オッズ</h2><div class="notice warn">${a.errors.map(esc).join('<br>')}</div></section>`;
  const { candidates, excluded } = selectCandidates(a, s);
  const { pairs, trios } = requiredCombos(candidates.map((c) => c.num));
  const name = (n) => esc(a.horses.find((h) => h.num === n)?.name || '');
  const cand = candidates
    .map((c) => `<li><span class="role role-${c.role}">${c.role}</span>${circ(c.num)} ${esc(c.name)} <span class="muted">推定複勝率 ${pct(c.modelTop3, 0)}（市場 ${pct(c.marketTop3, 0)}）</span></li>`)
    .join('');
  const pairInputs = pairs
    .map((p) => {
      const k = comboKey(p);
      const o = d.odds.wide[k] || {};
      return `<div class="odds-row"><span class="combo">${circ(p[0])}-${circ(p[1])}<small>${name(p[0])} / ${name(p[1])}</small></span>
        ${input(`odds.wide.${k}.min`, o.min ?? '', 'inputmode="decimal" placeholder="下限" class="w-odds"')}<span>〜</span>
        ${input(`odds.wide.${k}.max`, o.max ?? '', 'inputmode="decimal" placeholder="上限" class="w-odds"')}</div>`;
    })
    .join('');
  const trioInputs = trios
    .map((t) => {
      const k = comboKey(t);
      return `<div class="odds-row"><span class="combo">${t.map(circ).join('-')}</span>
        ${input(`odds.trio.${k}`, d.odds.trio[k] ?? '', 'inputmode="decimal" placeholder="倍" class="w-odds"')}</div>`;
    })
    .join('');
  return `<section class="card">
    <h2>④ 候補選定とオッズ入力</h2>
    <div class="notice">${esc(a.pace.text)}</div>
    <h3>全馬の評価（推定複勝率 = 市場オッズ × あなたの評価）</h3>
    ${analysisTable(a.horses)}
    <h3>候補馬（${candidates.length}頭）</h3>
    ${candidates.length ? `<ul class="cand">${cand}</ul>` : '<p class="empty">基準を満たす候補馬がいません。この場合は見送りになります。</p>'}
    ${excluded.length ? `<details><summary>候補外の馬（${excluded.length}頭）と理由</summary><ul class="small">${excluded.map((h) => `<li>${circ(h.num)} ${esc(h.name)}（${h.popularity}番人気）: ${esc(h.reason)}</li>`).join('')}</ul></details>` : ''}
  </section>
  ${
    candidates.length >= 2
      ? `<section class="card">
    <details class="paste" ${d.race.venueType === 'local' ? 'open' : ''}><summary>オッズをまとめて貼り付け</summary>
      <p class="hint">公式サイトのワイド・3連複オッズの表（馬番順）を選択してコピーし、そのまま貼り付けられます。手入力なら1行に1組「1-2 3.4-4.1」（ワイド）、「1-2-3 45.6」（三連複）。読めない行は無視します。</p>
      <select id="odds-paste-mode"><option value="auto">自動判別</option><option value="wide">ワイドとして読む</option><option value="trio">三連複として読む</option></select>
      <textarea id="odds-paste" rows="5" placeholder="1-2 3.4-4.1&#10;1-3 8.2-9.5&#10;1-2-3 45.6"></textarea>
      <button class="btn" data-action="odds-paste">取り込む</button>
    </details>
    <h3>ワイドのオッズ（${pairs.length}通り）</h3>
    <p class="hint">幅表示はそのまま下限・上限を入力。1つだけ表示なら下限のみでOK。計算は下限（保守的）を基準にします。未入力の組み合わせは購入対象外になります。</p>
    ${pairInputs}
    <h3>三連複のオッズ（${trios.length}通り）</h3>
    ${trioInputs || '<p class="empty">候補が3頭未満のため三連複はありません。</p>'}
  </section>`
      : ''
  }`;
}

function computeDraftPlan() {
  const d = draft();
  const s = settings();
  const a = analyzeRace(d.horses, s);
  const plan = buildPlan({ race: d.race, analysis: a, odds: d.odds, settings: s });
  const snapshot = {
    race: structuredCloneSafe(d.race),
    horses: structuredCloneSafe(d.horses),
    odds: structuredCloneSafe(d.odds),
    settings: s,
    analysis: a.ok ? { pace: a.pace, horses: a.horses, headcount: a.headcount } : { pace: a.pace, horses: [], errors: a.errors },
    plan,
    source: d.jra ? structuredCloneSafe(d.jra) : null,
    appVersion: 1,
  };
  return snapshot;
}

function renderStep5() {
  const d = draft();
  let snap;
  try {
    snap = computeDraftPlan();
  } catch (e) {
    return `<section class="card"><div class="notice warn">${esc(e.message)}</div></section>`;
  }
  const canSave = snap.plan.status !== 'incomplete';
  let revise = '';
  if (d.reviseOf) {
    const rec = state.db.races.find((r) => r.id === d.reviseOf);
    const prev = rec ? latestRevision(rec).snapshot.plan : null;
    revise = `<section class="card">
      <h3>修正の記録（必須）</h3>
      ${prev ? `<p class="small">前回（第${rec.revisions.length}版）: ${prev.status === 'bet' ? prev.bets.map((b) => `${b.type === 'wide' ? 'ワイド' : '三連複'}${b.key} ${yen(b.stake)}`).join(' / ') + ` 計${yen(prev.total)}` : '見送り'}</p>` : ''}
      ${field('新たに確認できた情報', `<textarea data-bind="revise.newInfo" rows="2" placeholder="例: 馬場が稍重に変化／○番が取消">${esc(d.revise.newInfo)}</textarea>`, 'full')}
      ${field('変更理由', `<textarea data-bind="revise.reason" rows="2" placeholder="上記の情報により評価がどう変わったか">${esc(d.revise.reason)}</textarea>`, 'full')}
    </section>`;
  }
  return `${renderPrediction(snap)}
    ${revise}
    <div class="savebar">
      ${canSave ? `<button class="btn primary big" data-action="commit">${d.reviseOf ? '修正版として保存' : 'この予想を確定して保存'}</button>
      <p class="hint">確定した予想（買い目・金額・オッズ）は後から書き換えできません。</p>` : `<div class="notice warn">入力が不足しているため保存できません。</div>`}
    </div>`;
}

// ===== 予想表示（下書き・履歴共通） =====
function renderPrediction(snap, opts = {}) {
  const { race, plan, analysis } = snap;
  const names = new Map((analysis.horses || []).map((h) => [h.num, h.name]));
  const hn = (n) => `${circ(n)}${esc(names.get(Number(n)) || '')}`;
  const isBet = plan.status === 'bet';
  const statusBadge = isBet ? '<span class="badge green">購入</span>' : plan.status === 'incomplete' ? '<span class="badge red">入力不足</span>' : '<span class="badge gray">見送り</span>';

  // 1. レース情報
  const s1 = `<section class="card pred"><h2>1. レース情報 ${statusBadge}</h2>
    <p class="race-title">${esc(race.date)} ${VENUE_TYPE_LABEL[race.venueType]}・${esc(race.venue || '競馬場未入力')} ${esc(race.raceNo ? race.raceNo + 'R' : '')}</p>
    <p><b>${esc(race.name || '(レース名未入力)')}</b></p>
    <p class="muted">${esc(race.surface)}${esc(race.distance ? race.distance + 'm' : '（距離未入力）')}・馬場 ${esc(race.going)}・${analysis.headcount ?? '—'}頭立て・予算上限 ${yen(plan.budget)}</p>
    <p class="small muted">データ: ${snap.source ? `JRA公式サイトから取得（${esc(formatJst(new Date(snap.source.fetchedAt)))}・オッズ ${esc(snap.source.oddsAvailable ? snap.source.oddsStatus || '取得時点' : '未発表')}）` : '手入力'}</p>
    ${opts.meta || ''}</section>`;

  // 2. 展開予想
  const s2 = `<section class="card pred"><h2>2. 展開予想</h2><p>${esc(analysis.pace?.text || '')}</p>${race.memo ? `<p class="memo">メモ: ${esc(race.memo)}</p>` : ''}</section>`;

  // 3. 注目馬
  const candHtml = (plan.candidates || [])
    .map((c) => {
      const good = c.factors.filter((f) => f.value !== null && f.value >= 4).map((f) => f.label + (f.auto ? '(自動)' : ''));
      const bad = c.factors.filter((f) => f.value !== null && f.value <= 2).map((f) => f.label + (f.auto ? '(自動)' : ''));
      const unk = c.factors.filter((f) => f.value === null).map((f) => f.label);
      let gap = '';
      if (c.valueRatio >= 1.1)
        gap =
          c.popularity <= 3
            ? `${c.popularity}番人気。推定複勝率は市場評価の${c.valueRatio.toFixed(2)}倍で、人気以上に信頼できると判断。`
            : `${c.popularity}番人気だが、推定複勝率は市場評価の${c.valueRatio.toFixed(2)}倍。実力に対して人気が低いと判断。`;
      else if (c.valueRatio <= 0.9) gap = `人気ほどの信頼度はない（市場評価の${c.valueRatio.toFixed(2)}倍）が、3着以内率は基準を満たす。`;
      else gap = '人気と評価がおおむね一致。';
      return `<div class="horse-pick">
        <div><span class="role role-${c.role}">${c.role}</span><b>${hn(c.num)}</b> <span class="muted">${esc(c.jockey)} ${c.popularity}番人気 ${c.winOdds}倍</span></div>
        <div class="small">推定複勝率 <b>${pct(c.modelTop3)}</b>（市場 ${pct(c.marketTop3)}）・総合評価 ${c.score === null ? '—' : c.score.toFixed(2)}</div>
        <div class="small">${good.length ? `強み: ${good.join('、')}　` : ''}${bad.length ? `不安: ${bad.join('、')}　` : ''}${unk.length ? `<span class="muted">不明: ${unk.join('、')}</span>` : ''}</div>
        <div class="small">${esc(gap)}</div>
        ${c.basis?.length ? `<div class="small muted">${c.basis.slice(0, 3).map(esc).join('<br>')}</div>` : ''}
        ${c.memo ? `<div class="memo small">メモ: ${esc(c.memo)}</div>` : ''}
      </div>`;
    })
    .join('');
  const popularOut = (plan.excluded || []).filter((h) => h.popularity <= 3);
  const s3 = `<section class="card pred"><h2>3. 注目馬と選定理由</h2>
    ${candHtml || '<p class="empty">候補馬なし</p>'}
    ${popularOut.length ? `<p class="small"><b>人気でも候補外:</b> ${popularOut.map((h) => `${hn(h.num)}（${h.popularity}番人気）${esc(h.reason)}`).join('／')}</p>` : ''}
    ${(plan.excluded || []).length ? `<details><summary>候補外の全馬</summary><ul class="small">${plan.excluded.map((h) => `<li>${hn(h.num)}: ${esc(h.reason)}</li>`).join('')}</ul></details>` : ''}
  </section>`;

  // 4. ワイド
  const wides = plan.bets.filter((b) => b.type === 'wide');
  const trios = plan.bets.filter((b) => b.type === 'trio');
  const evalList = (arr, isWide) =>
    arr.length
      ? `<details><summary>検討した全組み合わせ（${arr.length}）</summary><ul class="small">${arr
          .map(
            (e) =>
              `<li>${e.horses.map(circ).join('-')} ${isWide ? (e.oddsMin ? `${e.oddsMin}${e.oddsMax !== e.oddsMin ? '〜' + e.oddsMax : ''}倍` : '') : e.odds ? e.odds + '倍' : ''} 的中率${pct(e.prob)}${e.ev !== undefined ? ` 期待値${e.ev.toFixed(2)}` : ''} → ${e.status === 'ok' ? '<b>採用</b>' : esc(e.reason)}</li>`
          )
          .join('')}</ul></details>`
      : '';
  const s4 = `<section class="card pred"><h2>4. ワイドの買い目</h2>
    ${
      wides.length
        ? `<div class="tablewrap"><table class="tbl"><thead><tr><th>組み合わせ</th><th>オッズ</th><th>推定的中率</th><th>期待値</th><th>金額</th></tr></thead><tbody>
      ${wides.map((b) => `<tr><td class="nm">${hn(b.horses[0])}<br>${hn(b.horses[1])}</td><td>${b.oddsMin}${b.oddsMax !== b.oddsMin ? `〜${b.oddsMax}` : ''}倍</td><td>${pct(b.prob)}</td><td>${b.ev.toFixed(2)}</td><td class="amt">${yen(b.stake)}</td></tr>`).join('')}
      </tbody></table></div>`
        : '<p class="empty">購入なし</p>'
    }
    ${evalList(plan.wideEval || [], true)}
  </section>`;

  // 5. 三連複
  const s5 = `<section class="card pred"><h2>5. 三連複の買い目</h2>
    ${
      trios.length
        ? `<div class="tablewrap"><table class="tbl"><thead><tr><th>組み合わせ</th><th>オッズ</th><th>推定的中率</th><th>期待値</th><th>金額</th></tr></thead><tbody>
      ${trios.map((b) => `<tr><td class="nm">${b.horses.map(hn).join('<br>')}</td><td>${b.odds}倍</td><td>${pct(b.prob)}</td><td>${b.ev.toFixed(2)}</td><td class="amt">${yen(b.stake)}</td></tr>`).join('')}
      </tbody></table></div>`
        : '<p class="empty">購入なし</p>'
    }
    ${evalList(plan.trioEval || [], false)}
  </section>`;

  // 6. 総額
  const s6 = `<section class="card pred"><h2>6. 総購入金額</h2>
    <p class="total">${yen(plan.total)} <small>/ 上限 ${yen(plan.budget)}</small></p>
    ${isBet ? `<p class="small">ワイド ${wides.length}点 ${yen(wides.reduce((a, b) => a + b.stake, 0))}・三連複 ${trios.length}点 ${yen(trios.reduce((a, b) => a + b.stake, 0))}</p>` : ''}
  </section>`;

  // 7. シミュレーション
  let s7 = `<section class="card pred"><h2>7. 的中パターン別の収支</h2>`;
  if (isBet && plan.simulation) {
    const sim = plan.simulation;
    const range = (a, b) => (a === b ? yen(a) : `${yen(a)}〜${yen(b)}`);
    const srange = (a, b) => (a === b ? signed(a) : `${signed(a)}〜${signed(b)}`);
    s7 += `<div class="tablewrap"><table class="tbl sim"><thead><tr><th>パターン</th><th>推定確率</th><th>払戻</th><th>収支</th></tr></thead><tbody>
      ${sim.patterns
        .map(
          (p) => `<tr class="k-${p.kind}"><td>${esc(p.label)}</td><td>${pct(p.p)}</td><td>${range(p.returnMin, p.returnMax)}</td><td class="${p.profitMin >= 0 ? 'up' : 'down'}">${srange(p.profitMin, p.profitMax)}</td></tr>`
        )
        .join('')}
      </tbody></table></div>
      <h3>買い目ごとの単独払戻（その1点だけ当たった場合）</h3>
      <ul class="small">${sim.perBet
        .map(
          (p) =>
            `<li>${p.type === 'wide' ? 'ワイド' : '三連複'}${p.key}: 払戻 ${range(p.returnMin, p.returnMax)} → 収支 <span class="${p.profitMin >= 0 ? 'up' : 'down'}">${srange(p.profitMin, p.profitMax)}</span>${p.type === 'wide' ? (p.recoversTotal ? ' ✓総額回収' : ' ✗総額未回収') : ''}</li>`
        )
        .join('')}</ul>
      <p class="small">すべて外れた場合の損失: <b class="down">${signed(sim.missLoss)}</b>／推定回収率 ${pct(sim.expectedRateMin, 0)}${sim.expectedRateMax !== sim.expectedRateMin ? `（上限オッズ時 ${pct(sim.expectedRateMax, 0)}）` : ''}／何らかの的中確率 ${pct(sim.hitProb)}</p>
      <p class="hint">払戻は100円あたりオッズ×金額で計算。ワイドは下限オッズ（保守的）〜上限オッズの幅で表示。確率は入力した評価に基づく推定値です。</p>`;
  } else s7 += '<p class="empty">購入なしのため収支は発生しません。</p>';
  s7 += '</section>';

  // 8. 戦略理由
  const s8 = `<section class="card pred"><h2>8. 今回の戦略を選んだ理由</h2>
    ${plan.reasons.length ? `<ul>${plan.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : '<p class="muted">—</p>'}
    ${plan.warnings.length ? `<div class="notice warn">${plan.warnings.map(esc).join('<br>')}</div>` : ''}
  </section>`;

  // 9. 見送り
  const s9 = `<section class="card pred ${isBet ? '' : 'skip'}"><h2>9. 見送り判定</h2>
    ${isBet ? '<p>購入条件を満たしたため見送りではありません。</p>' : `<p class="skip-title">${plan.status === 'incomplete' ? '入力不足のため判定できません' : 'このレースは見送り'}</p><ul>${plan.skipReasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>`}
  </section>`;

  return s1 + s2 + s3 + s4 + s5 + s6 + s7 + s8 + s9;
}

// ===== 履歴 =====
function recordSummary(rec) {
  const snap = latestRevision(rec).snapshot;
  const plan = snap.plan;
  let res = '<span class="badge gray">結果未入力</span>';
  let money = '';
  if (rec.result && plan.status === 'bet') {
    const st = settle(plan, rec.result);
    res = st.hit ? `<span class="badge green">的中${st.trioHit ? '(三連複)' : ''}</span>` : '<span class="badge red">不的中</span>';
    money = `<span class="${st.ret - st.stake >= 0 ? 'up' : 'down'}">${signed(st.ret - st.stake)}</span>`;
  } else if (plan.status !== 'bet') {
    res = '<span class="badge gray">見送り</span>';
  }
  return { snap, plan, res, money };
}

function renderHistory() {
  const races = state.db.races;
  if (!races.length) return '<section class="card"><p class="empty">保存された予想はまだありません。</p></section>';
  return `<section class="card"><h2>予想履歴（${races.length}件）</h2><ul class="hist">${races
    .map((rec) => {
      const { snap, plan, res, money } = recordSummary(rec);
      const r = snap.race;
      return `<li data-action="open" data-id="${rec.id}">
        <div><b>${esc(r.date)} ${esc(r.venue)}${esc(r.raceNo ? r.raceNo + 'R' : '')}</b> <span class="muted">${VENUE_TYPE_LABEL[r.venueType]}</span>${rec.revisions.length > 1 ? ` <span class="badge gray">第${rec.revisions.length}版</span>` : ''}</div>
        <div class="small">${esc(r.name)}</div>
        <div class="small">${plan.status === 'bet' ? `購入 ${yen(plan.total)}` : '購入なし'} ${res} ${money}</div>
      </li>`;
    })
    .join('')}</ul></section>`;
}

function renderDetail() {
  const rec = state.db.races.find((r) => r.id === state.viewId);
  if (!rec) {
    state.viewId = null;
    return renderHistory();
  }
  const revNo = state.viewRev ?? rec.revisions.length;
  const rev = rec.revisions[revNo - 1];
  const snap = rev.snapshot;
  const isLatest = revNo === rec.revisions.length;
  const revTabs =
    rec.revisions.length > 1
      ? `<div class="row gap">${rec.revisions.map((rv) => `<button class="btn sm ${rv.no === revNo ? 'primary' : ''}" data-action="rev" data-no="${rv.no}">第${rv.no}版</button>`).join('')}</div>`
      : '';
  const meta = `<p class="small muted">確定日時: ${new Date(rev.createdAt).toLocaleString('ja-JP')}（第${rev.no}版${isLatest ? '・最新' : '・旧版'}）</p>
    ${rev.reason ? `<div class="notice small"><b>新たに確認できた情報:</b> ${esc(rev.newInfo)}<br><b>変更理由:</b> ${esc(rev.reason)}</div>` : ''}`;
  return `<div class="row gap"><button class="btn" data-action="back">← 履歴一覧</button></div>
    ${revTabs}
    ${!isLatest ? '<div class="notice warn">旧版を表示中です。成績集計には最新版が使われます。</div>' : ''}
    ${renderPrediction(snap, { meta })}
    ${renderResultSection(rec)}
    <section class="card">
      ${!rec.result ? '<button class="btn" data-action="revise">予想を修正（理由の記録が必要）</button>' : '<p class="hint">結果入力済みのため予想は修正できません。</p>'}
      <button class="btn danger" data-action="delete">この記録を削除</button>
    </section>`;
}

function renderResultSection(rec) {
  const snap = latestRevision(rec).snapshot;
  const plan = snap.plan;
  const nums = (snap.analysis.horses || []).map((h) => h.num);
  if (rec.result && !state.resultForm) {
    const r = rec.result;
    const st = settle(plan, r);
    return `<section class="card"><h2>レース結果</h2>
      <p>1着 ${circ(r.top3[0])}・2着 ${circ(r.top3[1])}・3着 ${circ(r.top3[2])}</p>
      <p class="small">ワイド払戻: ${Object.entries(r.widePayouts || {}).map(([k, v]) => `${k}=${v ? yen(v) : '未入力'}`).join(' / ')}　三連複: ${r.trioPayout ? yen(r.trioPayout) : '未入力'}</p>
      ${
        plan.status === 'bet'
          ? `<ul class="small">${st.details.map((d) => `<li>${d.type === 'wide' ? 'ワイド' : '三連複'}${d.key} ${yen(d.stake)} → ${d.hit ? `<b class="up">的中 ${yen(d.ret)}</b>` : '不的中'}</li>`).join('')}</ul>
      <p>購入 ${yen(st.stake)} → 払戻 ${yen(st.ret)}（<b class="${st.ret - st.stake >= 0 ? 'up' : 'down'}">${signed(st.ret - st.stake)}</b>）</p>
      ${st.missingPayouts.length ? `<div class="notice warn">的中した ${st.missingPayouts.join('、')} の払戻金が未入力です。正確な集計のため入力してください。</div>` : ''}`
          : '<p class="small">見送りのため収支なし（結果は記録として保存）。</p>'
      }
      <button class="btn sm" data-action="edit-result">結果の入力を訂正</button>
    </section>`;
  }
  const f = state.resultForm || { top3: ['', '', ''], widePayouts: {}, trioPayout: '' };
  state.resultForm = f;
  const opts = [['', '—'], ...nums.map((n) => [String(n), `${n}番`])];
  const t = f.top3.map(Number).filter((x) => x > 0);
  const ready = t.length === 3 && new Set(t).size === 3;
  const pairs = ready ? [comboKey([t[0], t[1]]), comboKey([t[0], t[2]]), comboKey([t[1], t[2]])] : [];
  return `<section class="card"><h2>レース結果の入力</h2>
    <div class="grid3">
      ${[0, 1, 2].map((i) => field(`${i + 1}着`, select(`top3.${i}`, f.top3[i], opts, 'data-rform="1" data-rerender="1"'))).join('')}
    </div>
    ${
      ready
        ? `<h3>払戻金（100円あたり）</h3>
      ${pairs.map((k) => field(`ワイド ${k}`, `<input data-bind="widePayouts.${k}" data-rform="1" inputmode="numeric" value="${esc(f.widePayouts[k] ?? '')}" placeholder="円">`)).join('')}
      ${field(`三連複 ${comboKey(t)}`, `<input data-bind="trioPayout" data-rform="1" inputmode="numeric" value="${esc(f.trioPayout ?? '')}" placeholder="円">`)}
      <button class="btn primary" data-action="save-result">結果を保存</button>`
        : '<p class="hint">1〜3着の馬番を選ぶと払戻金の入力欄が表示されます。</p>'
    }
    ${rec.result ? '<button class="btn sm" data-action="cancel-result">訂正をやめる</button>' : ''}
  </section>`;
}

// ===== 成績 =====
function renderStats() {
  const ag = aggregate(state.db.races);
  const block = (title, a) => `<div class="statblock"><h3>${title}</h3>
    <div class="kpis">
      <div><span>回収率</span><b class="${(a.returnRate ?? 0) >= 1 ? 'up' : 'down'}">${pct(a.returnRate, 1)}</b></div>
      <div><span>的中率</span><b>${pct(a.hitRate, 1)}</b></div>
      <div><span>収支</span><b class="${a.profit >= 0 ? 'up' : 'down'}">${signed(a.profit)}</b></div>
    </div>
    <table class="tbl small"><tbody>
      <tr><th>予想数</th><td>${a.races}（購入${a.betRaces}・見送り${a.skipRaces}）</td></tr>
      <tr><th>精算済み</th><td>${a.settled}レース（結果待ち${a.pending}）</td></tr>
      <tr><th>購入/払戻</th><td>${yen(a.stake)} / ${yen(a.ret)}</td></tr>
      <tr><th>ワイド</th><td>${a.wideHits}/${a.wideBets}点的中（${pct(a.wideHitRate, 1)}）回収率 ${pct(a.wideReturnRate, 1)}</td></tr>
      <tr><th>三連複</th><td>${a.trioHits}/${a.trioBets}点的中（${pct(a.trioHitRate, 1)}）回収率 ${pct(a.trioReturnRate, 1)}</td></tr>
    </tbody></table></div>`;
  return `<section class="card"><h2>成績集計</h2>
    <p class="hint">的中率＝結果入力済みの購入レースのうち1点以上的中した割合。各予想の最新版で集計します。</p>
    ${block('全体', ag.all)}${block('中央競馬', ag.central)}${block('地方競馬', ag.local)}
  </section>`;
}

// ===== 設定 =====
const SETTING_FIELDS = [
  ['budget.central', '中央の1レース予算(円)', `上限${RULE_MAX_BUDGET.central}円・100円単位`],
  ['budget.local', '地方の1レース予算(円)', `上限${RULE_MAX_BUDGET.local}円・100円単位`],
  ['beta', '評価の反映度', '0で市場オッズのみ。0.4で評価1点差あたり勝率約1.5倍'],
  ['bankrollMultiple', '想定資金（予算の何倍）', '配分計算（Kelly基準）用。大きいほど積極的'],
  ['minCoverage', '候補に必要な評価網羅率', '0〜1。未入力が多い馬を除外'],
  ['minTop3Prob', '候補に必要な推定複勝率', '0〜1'],
  ['maxCandidates', '候補馬の最大数', ''],
  ['minEvWide', 'ワイドの最低期待値', '保守的オッズ基準'],
  ['minEvTrio', '三連複の最低期待値', ''],
  ['minWideOdds', 'ワイドの最低オッズ(倍)', '低配当の除外'],
  ['minTrioOdds', '三連複の最低オッズ(倍)', ''],
  ['wideMinReturn', 'ワイド的中時の最低払戻(円)', 'その1点だけ当たった場合'],
  ['wideReturnRatio', 'ワイド的中時の回収目標（総額比）', '0.8 = 総額の80%'],
  ['trioMinReturn', '三連複的中時の最低払戻(円)', '三連複の払戻だけ（ワイドは含めない）'],
  ['trioReturnRatio', '三連複的中時の回収目標（総額比）', '2.0 = 総額の2倍（ワイドは含めない）'],
  ['maxWide', 'ワイドの最大点数', ''],
  ['maxTrio', '三連複の最大点数', ''],
];

function renderSettings() {
  if (!state.settingsForm) state.settingsForm = structuredCloneSafe(settings());
  const f = state.settingsForm;
  return `<section class="card"><h2>設定</h2>
    ${SETTING_FIELDS.map(([k, l, h]) => field(`${l}${h ? `<small>${h}</small>` : ''}`, `<input data-sbind="${k}" inputmode="decimal" value="${esc(getPath(f, k))}">`)).join('')}
    <h3>評価項目の重み</h3>
    <div class="grid2">${FACTORS.map((x) => field(x.label, `<input data-sbind="weights.${x.key}" inputmode="decimal" value="${esc(f.weights[x.key])}">`)).join('')}</div>
    <div class="row gap"><button class="btn primary" data-action="save-settings">設定を保存</button><button class="btn" data-action="reset-settings">初期値に戻す</button></div>
    <p class="hint">設定の変更は今後の予想にのみ影響します。保存済みの予想は確定時の設定で記録されています。</p>
  </section>
  <section class="card"><h2>データ管理</h2>
    <p class="hint">データはこのブラウザ内に保存されています。機種変更やブラウザのデータ削除に備えて定期的にバックアップしてください。</p>
    <div class="row gap">
      <button class="btn" data-action="export">バックアップを書き出し</button>
      <button class="btn" data-action="import-paste">バックアップを読み込み（貼り付け）</button>
      <label class="btn">ファイルから読み込み<input type="file" id="import-file" accept="application/json,.json" hidden></label>
    </div>
    <button class="btn danger" data-action="wipe">全データを削除</button>
  </section>`;
}

// ---------- イベント ----------
const actions = {
  async tab(el) {
    state.tab = el.dataset.tab;
    if (state.tab === 'history') state.viewId = null;
    if (state.tab === 'settings') state.settingsForm = null;
    render();
    window.scrollTo(0, 0);
  },
  async step(el) {
    state.step = Number(el.dataset.step);
    render();
    window.scrollTo(0, 0);
  },
  async 'jra-week'() {
    try {
      await requestJra('week', { label: '開催一覧' });
      toast('取得を依頼しました（1〜2分）');
    } catch (e) {
      toast(e.message);
    }
    updateJraPanel();
  },
  async 'jra-pick'(el) {
    state.jraSel = { ...state.jraSel, key: el.dataset.key };
    watchRace(el.dataset.key);
    updateJraPanel();
    document.getElementById('race-card')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  },
  async 'jra-date'(el) {
    state.jraSel = { date: el.dataset.date, venue: null, key: null };
    updateJraPanel();
  },
  async 'jra-venue'(el) {
    state.jraSel = { ...state.jraSel, venue: el.dataset.venue, key: null };
    updateJraPanel();
  },
  async vt(el) {
    const d = draft();
    if (d.race.venueType === el.dataset.vt) return;
    d.race.venueType = el.dataset.vt;
    if (d.race.venue && !(el.dataset.vt === 'local' ? NAR_VENUES : JRA_VENUES).includes(d.race.venue)) d.race.venue = '';
    persist();
    render();
  },
  async venue(el) {
    draft().race.venue = el.dataset.venue;
    persist();
    render();
  },
  async 'odds-paste'() {
    const text = document.getElementById('odds-paste')?.value || '';
    const mode = document.getElementById('odds-paste-mode')?.value || 'auto';
    const r = parseOddsPaste(text, mode);
    const nW = Object.keys(r.wide).length;
    const nT = Object.keys(r.trio).length;
    if (!nW && !nT) return toast('オッズを読み取れませんでした。「1-2 3.4-4.1」「1-2-3 45.6」の形式か確認してください');
    const d = draft();
    Object.assign(d.odds.wide, r.wide);
    Object.assign(d.odds.trio, r.trio);
    persist(true);
    render();
    toast(`ワイド${nW}件・三連複${nT}件を取り込みました${r.skipped ? `（見出しなど${r.skipped}行は読み飛ばし）` : ''}`);
  },
  async 'q-open'(el) {
    const key = el.dataset.key;
    state.quick = { key, loadingCache: true };
    render();
    await watchRace(key);
    state.quick = { key };
    const data = bestRaceData(key);
    if (data && draft().jra?.key !== key) applyJraRace(data);
    const got = jra.races[key];
    const fresh = got?.odds?.available && (/最終/.test(got.odds.status || '') || Date.now() - new Date(got.fetchedAt).getTime() < 15 * 60e3);
    if (!fresh) await startRaceFetch(key);
    render();
    window.scrollTo(0, 0);
  },
  async 'q-refresh'() {
    if (state.quick?.key) await startRaceFetch(state.quick.key, true);
    render();
  },
  async 'q-back'() {
    state.quick = null;
    render();
    window.scrollTo(0, 0);
  },
  async 'q-detail'() {
    state.view = 'wizard';
    state.step = 5;
    render();
    window.scrollTo(0, 0);
  },
  async 'q-manual'() {
    state.view = 'wizard';
    state.step = 1;
    render();
  },
  async 'to-quick'() {
    state.view = 'quick';
    state.quick = null;
    render();
  },
  async 'jra-predict'() {
    const key = state.jraSel.key;
    const day = (jra.week?.days || []).find((d) => d.races.some((x) => x.key === key));
    const r = day?.races.find((x) => x.key === key);
    if (!r) return;
    const d = draft();
    if (d.horses.length && d.jra?.key !== key && d.race.name && !(await ask('入力中のレースを、このレースに置き換えます。よろしいですか？'))) return;
    const data = bestRaceData(key);
    if (data) applyJraRace(data);
    const got = jra.races[key];
    const fresh = got?.odds?.available && (/最終/.test(got.odds.status || '') || Date.now() - new Date(got.fetchedAt).getTime() < 15 * 60e3);
    if (fresh) {
      state.step = 5;
      render();
      window.scrollTo(0, 0);
      return;
    }
    try {
      await requestJra('race', { entryCname: r.entryCname, key, label: `${day.venue}${r.raceNo}R` });
      state.autoGo = { key, since: Date.now() };
      toast('JRAからオッズを取得中（1〜2分）。取れしだい予想を表示します');
    } catch (e) {
      toast(e.message);
      if (data?.odds?.available) {
        state.step = 5;
        render();
        return;
      }
    }
    updateJraPanel();
  },
  async 'local-shots-read'() {
    const files = state.localFiles || [];
    if (!files.length) return toast('スクショを選んでください');
    state.aiBusy = true;
    state.aiMsg = '';
    updateJraPanel();
    try {
      const parsed = await readScreenshots(files, state.caps.sample, (m) => {
        state.aiMsg = m;
        updateJraPanel();
      });
      await finishLocalRead(parsed);
      state.localFiles = [];
    } catch (e) {
      toast(e.message || '読み取りに失敗しました');
    } finally {
      state.aiBusy = false;
      updateJraPanel();
    }
  },
  async 'local-read'() {
    const text = document.getElementById('local-paste')?.value || '';
    if (!text.trim()) return toast('公式サイトのページをコピーして貼り付けてください');
    state.aiBusy = true;
    updateJraPanel();
    try {
      const parsed = await readPastedRace(text);
      await finishLocalRead(parsed);
    } catch (e) {
      toast(e.message || '読み取りに失敗しました');
    } finally {
      state.aiBusy = false;
      updateJraPanel();
    }
  },
  async 'jra-fetch-race'() {
    const day = (jra.week?.days || []).find((d) => d.races.some((x) => x.key === state.jraSel.key));
    const r = day?.races.find((x) => x.key === state.jraSel.key);
    if (!r) return;
    try {
      await requestJra('race', { entryCname: r.entryCname, key: r.key, label: `${day.venue}${r.raceNo}R` });
      toast('取得を依頼しました（1〜2分）');
    } catch (e) {
      toast(e.message);
    }
    updateJraPanel();
  },
  async 'jra-apply'() {
    const data = jra.races[state.jraSel.key];
    if (!data) return;
    const d = draft();
    if (d.horses.length && d.race.name && d.race.name !== data.race.name && !(await ask('入力中のレースをJRAのデータで置き換えます。よろしいですか？'))) return;
    applyJraRace(data);
    toast(data.odds?.available ? '出馬表とオッズを反映しました' : '出馬表を反映しました（オッズは未発表）');
    render();
  },
  async 'load-sample'() {
    state.db.draft = sampleDraft();
    persist(true);
    state.step = 5;
    render();
    window.scrollTo(0, 0);
    toast('サンプルを読み込みました（架空データ）');
  },
  async 'add-horse'() {
    const d = draft();
    const max = Math.max(0, ...d.horses.map((h) => Number(h.num) || 0));
    d.horses.push(newHorse(max + 1));
    persist();
    render();
  },
  async 'make-rows'() {
    const n = Number(document.getElementById('bulk-n').value);
    if (!(n >= 3 && n <= 18)) return toast('頭数は3〜18で入力してください');
    const d = draft();
    if (d.horses.length && !(await ask('入力済みの出走馬を置き換えます。よろしいですか？'))) return;
    d.horses = Array.from({ length: n }, (_, i) => newHorse(i + 1, n));
    persist();
    render();
  },
  async 'auto-frame'() {
    const d = draft();
    const n = Math.max(0, ...d.horses.map((h) => Number(h.num) || 0));
    d.horses.forEach((h) => (h.frame = String(frameOf(h.num, n) ?? '')));
    persist();
    render();
  },
  async 'del-horse'(el) {
    const d = draft();
    const h = d.horses[Number(el.dataset.idx)];
    if (!(await ask(`${h.num}番 ${h.name || ''} を削除しますか？（出走取消は「取消」にチェック）`))) return;
    d.horses.splice(Number(el.dataset.idx), 1);
    persist();
    render();
  },
  async paste() {
    const text = document.getElementById('paste-area').value;
    const { horses, skipped } = parseHorsesPaste(text);
    if (!horses.length)
      return toast('出走馬を読み取れませんでした。オッズ（単勝）の表をコピーするか、「馬番 馬名 騎手 単勝」の形で貼り付けてください');
    const d = draft();
    for (const p of horses) {
      let h = d.horses.find((x) => String(x.num) === String(p.num));
      if (!h) {
        h = newHorse(p.num);
        d.horses.push(h);
      }
      if (h.name && h.name !== p.name) {
        // 別の馬に変わった場合は評価を持ち越さない
        h.ratings = {};
        h.style = '';
        h.memo = '';
      }
      h.name = p.name;
      if (p.jockey) h.jockey = p.jockey;
      if (p.winOdds) h.winOdds = p.winOdds;
      h.scratched = p.scratched;
    }
    d.horses.sort((a, b) => Number(a.num) - Number(b.num));
    const n = Math.max(0, ...d.horses.map((h) => Number(h.num) || 0));
    d.horses.forEach((h) => {
      if (!h.frame) h.frame = String(frameOf(h.num, n) ?? '');
    });
    persist(true);
    render();
    const noOdds = horses.filter((h) => !h.winOdds && !h.scratched).length;
    toast(`${horses.length}頭を取り込みました${noOdds ? `（単勝なし ${noOdds}頭）` : ''}${skipped ? `（見出しなど${skipped}行は読み飛ばし）` : ''}`);
  },
  async commit() {
    const d = draft();
    const snap = computeDraftPlan();
    if (snap.plan.status === 'incomplete') return toast('入力不足のため保存できません');
    try {
      let rec;
      if (d.reviseOf) {
        if (!d.revise.reason.trim() || !d.revise.newInfo.trim()) return toast('「新たに確認できた情報」と「変更理由」を入力してください');
        if (!(await ask('修正版として保存します。元の予想も履歴に残ります。よろしいですか？'))) return;
        rec = commitRevision(state.db, d.reviseOf, snap, d.revise);
      } else {
        if (!(await ask('この予想を確定します。確定後は買い目を書き換えできません。よろしいですか？'))) return;
        rec = commitNew(state.db, snap);
      }
      state.db.draft = null;
      state.quick = null;
      persist(true);
      state.tab = 'history';
      state.viewId = rec.id;
      state.viewRev = null;
      state.step = 1;
      render();
      window.scrollTo(0, 0);
      toast('保存しました');
    } catch (e) {
      toast(e.message);
    }
  },
  async 'cancel-revise'() {
    if (!(await ask('修正を破棄します。よろしいですか？'))) return;
    state.db.draft = null;
    persist(true);
    state.step = 1;
    render();
  },
  async 'new-draft'() {
    if (!(await ask('入力中の内容を破棄して新しく作成しますか？'))) return;
    state.db.draft = newDraft();
    state.step = 1;
    persist(true);
    render();
  },
  async open(el) {
    state.viewId = el.dataset.id;
    state.viewRev = null;
    state.resultForm = null;
    render();
    window.scrollTo(0, 0);
  },
  async back() {
    state.viewId = null;
    state.resultForm = null;
    render();
  },
  async rev(el) {
    state.viewRev = Number(el.dataset.no);
    render();
  },
  async revise() {
    const rec = state.db.races.find((r) => r.id === state.viewId);
    if (!rec || rec.result) return;
    if (state.db.draft && (state.db.draft.horses.length || state.db.draft.reviseOf) && !(await ask('入力中の下書きは破棄されます。よろしいですか？'))) return;
    const snap = latestRevision(rec).snapshot;
    state.db.draft = {
      race: structuredCloneSafe(snap.race),
      horses: structuredCloneSafe(snap.horses),
      odds: structuredCloneSafe(snap.odds),
      reviseOf: rec.id,
      revise: { reason: '', newInfo: '' },
      jra: snap.source ? structuredCloneSafe(snap.source) : undefined,
    };
    persist(true);
    state.tab = 'new';
    state.step = 1;
    render();
    window.scrollTo(0, 0);
  },
  async 'edit-result'() {
    const rec = state.db.races.find((r) => r.id === state.viewId);
    state.resultForm = structuredCloneSafe({ top3: rec.result.top3.map(String), widePayouts: rec.result.widePayouts || {}, trioPayout: rec.result.trioPayout ?? '' });
    render();
  },
  async 'cancel-result'() {
    state.resultForm = null;
    render();
  },
  async 'save-result'() {
    const rec = state.db.races.find((r) => r.id === state.viewId);
    const f = state.resultForm;
    const top3 = f.top3.map(Number);
    if (top3.some((x) => !(x > 0)) || new Set(top3).size !== 3) return toast('1〜3着を正しく選んでください');
    const pairs = [comboKey([top3[0], top3[1]]), comboKey([top3[0], top3[2]]), comboKey([top3[1], top3[2]])];
    const wp = {};
    for (const k of pairs) {
      const v = Number(f.widePayouts[k]);
      wp[k] = Number.isFinite(v) && v > 0 ? v : null;
    }
    const tp = Number(f.trioPayout);
    rec.result = { top3, widePayouts: wp, trioPayout: Number.isFinite(tp) && tp > 0 ? tp : null, recordedAt: new Date().toISOString() };
    state.resultForm = null;
    persist(true);
    render();
    toast('結果を保存しました');
  },
  async delete() {
    if (!(await ask('この予想記録を完全に削除します。成績集計からも消えます。よろしいですか？'))) return;
    state.db.races = state.db.races.filter((r) => r.id !== state.viewId);
    state.viewId = null;
    persist(true);
    render();
  },
  async 'save-settings'() {
    const f = state.settingsForm;
    const num = (v) => Number(v);
    const out = mergeSettings(null);
    for (const [k] of SETTING_FIELDS) {
      const v = num(getPath(f, k));
      if (!Number.isFinite(v) || v < 0) return toast(`「${SETTING_FIELDS.find((x) => x[0] === k)[1]}」の値が不正です`);
      setPath(out, k, v);
    }
    for (const x of FACTORS) {
      const v = num(f.weights[x.key]);
      if (!Number.isFinite(v) || v < 0) return toast(`重み「${x.label}」の値が不正です`);
      out.weights[x.key] = v;
    }
    for (const vt of ['central', 'local']) {
      if (out.budget[vt] > RULE_MAX_BUDGET[vt]) return toast(`${VENUE_TYPE_LABEL[vt]}の予算はルール上限${RULE_MAX_BUDGET[vt]}円を超えられません`);
      if (out.budget[vt] % 100 !== 0 || out.budget[vt] < 100) return toast('予算は100円以上・100円単位で入力してください');
    }
    for (const k of ['minCoverage', 'minTop3Prob']) if (out[k] > 1) return toast('網羅率・複勝率は0〜1で入力してください');
    for (const k of ['maxCandidates', 'maxWide', 'maxTrio']) out[k] = Math.max(k === 'maxCandidates' ? 2 : 0, Math.floor(out[k]));
    if (out.bankrollMultiple < 2) return toast('想定資金は2倍以上にしてください');
    state.db.settings = out;
    state.settingsForm = null;
    persist(true);
    render();
    toast('設定を保存しました');
  },
  async 'reset-settings'() {
    state.settingsForm = mergeSettings(null);
    render();
  },
  async export() {
    const json = exportJSON(state.db);
    const box = modal(`<h3>バックアップ</h3>
      <p class="hint">下の内容をすべてコピーして、メモアプリなどに保存してください。復元するときは「バックアップを読み込み」に貼り付けます。</p>
      <textarea id="export-text" rows="10" readonly>${esc(json)}</textarea>
      <div class="row gap"><button class="btn primary" data-m="copy">コピー</button><button class="btn" data-m="close">閉じる</button></div>`);
    box.querySelector('[data-m="copy"]').onclick = async () => {
      const ta = box.querySelector('#export-text');
      try {
        await navigator.clipboard.writeText(json);
        toast('コピーしました');
      } catch {
        ta.focus();
        ta.select();
        toast('自動コピーできませんでした。選択された文字をコピーしてください');
      }
    };
    box.querySelector('[data-m="close"]').onclick = () => box.remove();
  },
  async 'import-paste'() {
    const box = modal(`<h3>バックアップを読み込み</h3>
      <p class="hint">書き出したバックアップの内容を貼り付けてください。同じ予想（ID）は上書きしません。</p>
      <textarea id="import-text" rows="10"></textarea>
      <div class="row gap"><button class="btn primary" data-m="ok">読み込む</button><button class="btn" data-m="close">閉じる</button></div>`);
    box.querySelector('[data-m="close"]').onclick = () => box.remove();
    box.querySelector('[data-m="ok"]').onclick = () => {
      try {
        const added = importJSON(state.db, box.querySelector('#import-text').value);
        persist(true);
        box.remove();
        toast(`${added}件の予想を読み込みました`);
        render();
      } catch (err) {
        toast('読み込みに失敗しました: ' + err.message);
      }
    };
  },
  async wipe() {
    if (!(await ask('全ての予想・結果・設定を削除します。元に戻せません。よろしいですか？'))) return;
    if (!(await ask('本当に削除しますか？（バックアップ推奨）'))) return;
    state.db = { version: 1, settings: mergeSettings(null), races: [], draft: null };
    persist(true);
    state.settingsForm = null;
    render();
  },
};

root.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.tagName === 'SELECT' || el.tagName === 'INPUT') return;
  const fn = actions[el.dataset.action];
  if (fn) fn(el, e);
});

function onInput(e) {
  const el = e.target;
  if (el.id === 'import-file' || el.id === 'local-shots') return;
  const val = el.type === 'checkbox' ? el.checked : el.value;
  if (el.dataset.sbind) {
    setPath(state.settingsForm, el.dataset.sbind, val);
    return;
  }
  if (!el.dataset.bind) return;
  if (el.dataset.rform) {
    setPath(state.resultForm, el.dataset.bind, val);
  } else {
    setPath(draft(), el.dataset.bind, val);
    const mr = el.dataset.bind.match(/^horses\.(\d+)\.ratings\.(\w+)$/);
    if (mr) {
      const h = draft().horses[Number(mr[1])];
      h.manual = { ...(h.manual || {}), [mr[2]]: true };
    }
    const ms = el.dataset.bind.match(/^horses\.(\d+)\.style$/);
    if (ms) draft().horses[Number(ms[1])].manualStyle = true;
    persist();
  }
  if (e.type === 'change' && el.dataset.rerender) render();
  if (el.dataset.live === 'score') updateScore(Number(el.dataset.idx));
  if (e.type === 'change' && el.type === 'checkbox') render();
}
root.addEventListener('input', onInput);
root.addEventListener('change', onInput);

root.addEventListener('change', (e) => {
  if (e.target.id !== 'local-shots') return;
  state.localFiles = [...(e.target.files || [])];
  updateJraPanel();
});

root.addEventListener('change', async (e) => {
  if (e.target.id !== 'import-file') return;
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const added = importJSON(state.db, await file.text());
    persist(true);
    toast(`${added}件の予想を読み込みました（既存IDは上書きしません）`);
    render();
  } catch (err) {
    toast('読み込みに失敗しました: ' + err.message);
  }
});

function updateScore(idx) {
  const d = draft();
  const a = analyzeRace(d.horses, settings());
  const h = d.horses[idx];
  const row = (a.horses || []).find((x) => x.num === Number(h.num));
  const el = document.getElementById(`score-${idx}`);
  if (el && row) el.innerHTML = scoreBadge(row);
}

/** 地方：読み取った結果を反映して予想画面へ */
async function finishLocalRead(parsed) {
  if (!parsed.horses.length) throw new Error('出走馬を読み取れませんでした。出馬表の画面（馬名が並んでいる画面）を含めてください');
  const d = draft();
  if (d.horses.length && d.race.name && parsed.race.name && d.race.name !== parsed.race.name && !(await ask('入力中のレースを、読み取ったレースに置き換えます。よろしいですか？'))) return;
  applyRaceData(parsed, 'local');
  const nOdds = Object.keys(parsed.odds.wide).length + Object.keys(parsed.odds.trio).length;
  const nPast = parsed.horses.filter((h) => h.past?.length).length;
  state.view = 'quick';
  state.quick = { local: true };
  render();
  window.scrollTo(0, 0);
  toast(`${parsed.horses.length}頭（近走あり${nPast}頭）・オッズ${nOdds}件を読み取りました${nOdds ? '' : '。ワイドのオッズ画面のスクショも追加してください'}`);
}

/** レースの最新情報（出馬表・近走・オッズ）の取得を依頼する */
async function startRaceFetch(key, force = false) {
  const day = (jra.week?.days || []).find((d) => d.races.some((x) => x.key === key));
  const r = day?.races.find((x) => x.key === key);
  if (!r) return;
  const req = jra.request;
  if (!force && req?.key === key && (req.status === 'pending' || req.status === 'running')) {
    state.autoGo = state.autoGo || { key, since: Date.now() };
    return;
  }
  try {
    await requestJra('race', { entryCname: r.entryCname, key, label: `${day.venue}${r.raceNo}R` });
    state.autoGo = { key, since: Date.now() };
  } catch (e) {
    toast(e.message);
  }
}

onJraChange(() => {
  const ag = state.autoGo;
  if (ag) {
    const got = jra.races[ag.key];
    if (got && new Date(got.fetchedAt).getTime() > ag.since - 60e3) {
      state.autoGo = null;
      applyJraRace(bestRaceData(ag.key));
      state.tab = 'new';
      if (state.view !== 'quick') state.step = 5;
      else state.quick = { key: ag.key };
      render();
      window.scrollTo(0, 0);
      toast(got.odds?.available ? '最新のオッズで予想しました' : 'オッズがまだ発表されていません（出馬表と近走で評価済み）');
      return;
    }
    const req = jra.request;
    if (req?.key === ag.key && req.status === 'error') {
      state.autoGo = null;
      toast('取得に失敗しました: ' + (req.message || ''));
    }
  }
  if (state.tab === 'new' && state.view === 'quick') {
    if (state.quick) render();
    else updateJraPanel();
  } else if (state.tab === 'new' && state.step === 1) updateJraPanel();
});
globalThis.window?.claude?.use?.('sample')
  .then(async (sm) => {
    state.caps.sample = sm;
    const lim = sm ? await sm.limits().catch(() => null) : null;
    state.caps.imagesOk = !!lim?.images;
    updateJraPanel();
  })
  .catch(() => {});
initJra();

render();
