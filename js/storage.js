// localStorage による保存。予想は確定後イミュータブル（版を追加するのみ）。
import { mergeSettings, structuredCloneSafe } from './settings.js';

const KEY = 'keiba-ai:v1';

export function emptyDB() {
  return { version: 1, settings: mergeSettings(null), races: [], draft: null };
}

function defaultStorage() {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

export function loadDB(storage = defaultStorage()) {
  try {
    const raw = storage?.getItem(KEY);
    if (!raw) return emptyDB();
    const db = JSON.parse(raw);
    return { ...emptyDB(), ...db, settings: mergeSettings(db.settings), races: Array.isArray(db.races) ? db.races : [] };
  } catch (e) {
    console.error(e);
    return emptyDB();
  }
}

export function saveDB(db, storage = defaultStorage()) {
  try {
    storage?.setItem(KEY, JSON.stringify(db));
    return true;
  } catch (e) {
    console.error(e);
    return false;
  }
}

export function newId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

/** 予想を確定保存（新規） */
export function commitNew(db, snapshot) {
  const rec = {
    id: newId(),
    createdAt: new Date().toISOString(),
    revisions: [{ no: 1, createdAt: new Date().toISOString(), reason: null, newInfo: null, snapshot: structuredCloneSafe(snapshot) }],
    result: null,
  };
  db.races.unshift(rec);
  return rec;
}

/** 予想の修正（新しい版を追加。理由と新情報が必須。結果入力後は不可） */
export function commitRevision(db, id, snapshot, { reason, newInfo }) {
  const rec = db.races.find((r) => r.id === id);
  if (!rec) throw new Error('対象の予想が見つかりません');
  if (rec.result) throw new Error('結果入力済みの予想は修正できません');
  if (!reason?.trim() || !newInfo?.trim()) throw new Error('変更理由と新たに確認できた情報の入力が必要です');
  rec.revisions.push({
    no: rec.revisions.length + 1,
    createdAt: new Date().toISOString(),
    reason: reason.trim(),
    newInfo: newInfo.trim(),
    snapshot: structuredCloneSafe(snapshot),
  });
  return rec;
}

export function freezeRecord(rec) {
  for (const rv of rec.revisions) deepFreeze(rv);
  return rec;
}

export function exportJSON(db) {
  return JSON.stringify({ ...db, draft: null, exportedAt: new Date().toISOString() }, null, 2);
}

/** インポート（IDで統合。既存の予想は上書きしない） */
export function importJSON(db, text) {
  const data = JSON.parse(text);
  if (!data || !Array.isArray(data.races)) throw new Error('形式が正しくありません');
  let added = 0;
  for (const r of data.races) {
    if (!r?.id || !Array.isArray(r.revisions) || !r.revisions.length) continue;
    if (db.races.some((x) => x.id === r.id)) continue;
    db.races.push(r);
    added++;
  }
  db.races.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  return added;
}
