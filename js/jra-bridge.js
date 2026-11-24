// アプリ（Artifact）とJRA取得処理の橋渡し。
// Artifactのページは外部サイトに直接アクセスできないため、
//  1) 依頼を Artifact のデータベース（jra/request）に書き込み
//  2) Claude Code Remote の「JRA取得」タスクを起動（fire_trigger）
//  3) 起動したClaudeのセッションがJRAから取得し、結果を jra/week・jra_races/<key> に書き込む
//  4) このページはデータベースの変更を購読して表示を更新する
// という流れで取得する。

export const JRA_TRIGGER_ID = 'trig_01JNgugLnX7Qz66UrsbMo2Qy';
export const REMOTE_SERVER = 'Claude Code Remote';

const listeners = new Set();
export const jra = {
  db: null,
  mcp: null,
  ready: false, // db の可否が判明したか
  week: null,
  request: null,
  races: {}, // key -> オッズまで取得したデータ（jra_races）
  entries: {}, // key -> 定期取得の出馬表・近走（jra_entries）
  lastFireError: null,
};
const raceSubs = new Map();

function emit() {
  for (const fn of listeners) {
    try {
      fn(jra);
    } catch (e) {
      console.error(e);
    }
  }
}
export function onJraChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function initJra() {
  const claude = globalThis.window?.claude;
  if (!claude?.use) {
    jra.ready = true;
    emit();
    return;
  }
  const [db, mcp] = await Promise.all([claude.use('db').catch(() => null), claude.use('mcp').catch(() => null)]);
  jra.db = db;
  jra.mcp = mcp;
  jra.ready = true;
  if (db) {
    db.doc('jra/week').onSnapshot(
      (s) => {
        jra.week = s.exists ? s.data() : null;
        emit();
      },
      () => emit()
    );
    db.doc('jra/request').onSnapshot(
      (s) => {
        jra.request = s.exists ? s.data() : null;
        emit();
      },
      () => emit()
    );
  }
  emit();
}

const raceReady = new Map();
/** レースのデータを購読する。保存済みデータの最初の読み込みが終わると解決する（最大4秒） */
export function watchRace(key) {
  if (!jra.db || !key) return Promise.resolve();
  if (raceSubs.has(key)) return raceReady.get(key) || Promise.resolve();
  if (raceSubs.size >= 8) {
    // 古い購読から解除（購読上限対策）
    const [k, unsubs] = raceSubs.entries().next().value;
    unsubs.forEach((u) => u());
    raceSubs.delete(k);
    raceReady.delete(k);
  }
  let left = 2;
  let done;
  const ready = new Promise((res) => {
    done = res;
    setTimeout(res, 4000);
  });
  const first = () => {
    left -= 1;
    if (left === 0) done();
  };
  let f1 = true;
  let f2 = true;
  const u1 = jra.db.doc(`jra_races/${key}`).onSnapshot(
    (s) => {
      if (s.exists) jra.races[key] = s.data();
      if (f1) {
        f1 = false;
        first();
      }
      emit();
    },
    () => (f1 ? ((f1 = false), first()) : emit())
  );
  const u2 = jra.db.doc(`jra_entries/${key}`).onSnapshot(
    (s) => {
      if (s.exists) jra.entries[key] = s.data();
      if (f2) {
        f2 = false;
        first();
      }
      emit();
    },
    () => (f2 ? ((f2 = false), first()) : emit())
  );
  raceSubs.set(key, [u1, u2]);
  raceReady.set(key, ready);
  return ready;
}

/** そのレースで使える最新のデータ（オッズ取得分と定期取得分の新しい方） */
export function bestRaceData(key) {
  const a = jra.races[key];
  const b = jra.entries[key];
  if (a && b) return new Date(a.fetchedAt) >= new Date(b.fetchedAt) ? a : { ...b, odds: a.odds?.available ? a.odds : b.odds };
  return a || b || null;
}

const FIRE_ERRORS = {
  server_not_connected: 'Claude Code Remote コネクタが使えない状態です。claude.ai の「設定 → コネクタ」を確認してください。',
  not_in_manifest: 'このページからタスクを起動する許可がありません（許可を取り消した可能性があります）。',
  approval_required: 'タスクの起動には許可が必要です。表示された確認で「許可」を選んでください。',
  blocked_by_policy: '組織の設定でタスクの起動が禁止されています。',
  needs_reauth: 'Claude Code Remote コネクタの再接続が必要です（claude.ai の設定 → コネクタ）。',
  selection_required: 'Claude Code Remote コネクタが複数あり、選択が必要です。',
  tool_error: 'タスクの起動に失敗しました。',
};

/** 取得を依頼する。action: 'week' | 'race' */
export async function requestJra(action, extra = {}) {
  if (!jra.db) throw new Error('このページではデータベースが使えないため、JRAから取得できません（claude.ai上で開いてください）。');
  const r = jra.request;
  if (r && (r.status === 'pending' || r.status === 'running')) {
    const age = Date.now() - new Date(r.requestedAt).getTime();
    if (age < 5 * 60 * 1000) throw new Error('前の取得がまだ処理中です。1〜2分お待ちください。');
  }
  const req = { action, status: 'pending', requestedAt: new Date().toISOString(), ...extra };
  await jra.db.doc('jra/request').set(req);
  jra.lastFireError = null;
  if (!jra.mcp) {
    jra.lastFireError = 'このページからはタスクを起動できません。Claudeとのチャットで「JRA取得の依頼を処理して」と送ってください。';
    emit();
    return { fired: false };
  }
  try {
    await jra.mcp.callTool(REMOTE_SERVER, 'fire_trigger', { trigger_id: JRA_TRIGGER_ID, text: `依頼: ${action}${extra.entryCname ? ' ' + extra.entryCname : ''}` }, { cache: false });
    return { fired: true };
  } catch (e) {
    jra.lastFireError = (FIRE_ERRORS[e?.code] || `タスクを起動できませんでした（${e?.code || 'unknown'}）。`) + ' Claudeとのチャットで「JRA取得の依頼を処理して」と送っても取得できます。';
    emit();
    return { fired: false, error: e };
  }
}
