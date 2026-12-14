import {
  Timestamp,
  clearIndexedDbPersistence,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  terminate,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type Firestore,
  type QuerySnapshot,
} from 'firebase/firestore';
import { getFirebase } from '../config/firebase';
import type { ISODate } from '../lib/date';
import type { CycleSettings } from '../lib/cycle';
import {
  INVITE_MAX_USES,
  INVITE_TTL_MS,
  generateInviteCode,
  hashInviteCode,
  isValidInviteCode,
  normalizeInviteCode,
} from '../lib/inviteCode';
import { AppError, type ErrorHandler, type Repository, type Unsubscribe } from './repository';
import { toAppError } from './errors';
import {
  mergeLogs,
  normalizeBody,
  normalizeMemo,
  normalizeMood,
  normalizePeriod,
  normalizeProfile,
  normalizeSettings,
  normalizeShare,
  toMillis,
} from './normalize';
import type { BodyLog, Invite, LogPatch, MemoLog, MoodLog, Profile, Share, ShareScopes, StoredPeriod } from './types';

const SNAP = { serverTimestamps: 'estimate' } as const;

/** オフライン時に書き込み完了（サーバー到達）を待たずに UI を進めるためのヘルパー */
let backgroundErrorHandler: (e: AppError) => void = () => {};
export function setBackgroundErrorHandler(fn: (e: AppError) => void) {
  backgroundErrorHandler = fn;
}

/** 記録イベント（パートナーへのプッシュ通知依頼に使う） */
export type RecordEvent = { kind: 'start'; date: ISODate } | { kind: 'end'; date: ISODate } | { kind: 'update'; date: ISODate; scope: 'symptoms' | 'mood' | 'memo' };
let recordEventHandler: (e: RecordEvent) => void = () => {};
export function setRecordEventHandler(fn: (e: RecordEvent) => void) {
  recordEventHandler = fn;
}
function emit(e: RecordEvent) {
  try {
    recordEventHandler(e);
  } catch {
    // 通知依頼の失敗は記録の保存に影響させない
  }
}

async function commit(p: Promise<unknown>): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    // オフライン: ローカルキャッシュに書き込まれ、再接続時に同期される
    p.catch((e) => backgroundErrorHandler(toAppError(e, '記録の同期に失敗しました。')));
    return;
  }
  try {
    await p;
  } catch (e) {
    throw toAppError(e);
  }
}

function requireOnline(action: string) {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new AppError(`${action}にはインターネット接続が必要です。`, 'offline');
  }
}

export class FirestoreRepository implements Repository {
  readonly mode = 'firebase' as const;
  readonly supportsSharing = true;
  private knownProfiles = new Set<string>();

  private get db(): Firestore {
    return getFirebase().db;
  }

  private wrapError(onError: ErrorHandler) {
    return (e: unknown) => onError(toAppError(e, 'データの読み込みに失敗しました。'));
  }

  // ---------------- プロフィール ----------------
  subscribeProfile(uid: string, cb: (p: Profile | null) => void, onError: ErrorHandler): Unsubscribe {
    return onSnapshot(
      doc(this.db, 'users', uid),
      (snap) => {
        if (snap.exists()) {
          this.knownProfiles.add(uid);
          cb(normalizeProfile(snap.data(SNAP)));
        } else cb(null);
      },
      this.wrapError(onError),
    );
  }

  async saveProfile(uid: string, profile: Profile): Promise<void> {
    const ref = doc(this.db, 'users', uid);
    const data = {
      role: profile.role,
      displayName: profile.displayName.trim().slice(0, 40),
      notify: { ...profile.notify },
      privacyMode: profile.privacyMode,
      theme: profile.theme,
      updatedAt: serverTimestamp(),
    };
    let exists = this.knownProfiles.has(uid);
    if (!exists) {
      try {
        exists = (await getDoc(ref)).exists();
      } catch (e) {
        throw toAppError(e);
      }
    }
    if (exists) await commit(updateDoc(ref, data));
    else await commit(setDoc(ref, { ...data, createdAt: serverTimestamp() }));
    this.knownProfiles.add(uid);
  }

  // ---------------- 記録の購読 ----------------
  subscribeCycleSettings(subjectUid: string, cb: (s: CycleSettings | null) => void, onError: ErrorHandler) {
    return onSnapshot(
      doc(this.db, 'users', subjectUid, 'meta', 'cycle'),
      (snap) => cb(snap.exists() ? normalizeSettings(snap.data(SNAP)) : null),
      this.wrapError(onError),
    );
  }

  subscribePeriods(subjectUid: string, cb: (p: StoredPeriod[]) => void, onError: ErrorHandler) {
    return onSnapshot(
      collection(this.db, 'users', subjectUid, 'periods'),
      (snap) => {
        const list: StoredPeriod[] = [];
        snap.forEach((d) => {
          const p = normalizePeriod(d.id, d.data(SNAP));
          if (p) list.push(p);
        });
        list.sort((a, b) => (a.start < b.start ? -1 : 1));
        cb(list);
      },
      this.wrapError(onError),
    );
  }

  subscribeLogs(
    subjectUid: string,
    scopes: Pick<ShareScopes, 'symptoms' | 'mood' | 'memo'>,
    since: ISODate,
    cb: (logs: Map<ISODate, import('./types').DailyLog>) => void,
    onError: ErrorHandler,
  ): Unsubscribe {
    const body = new Map<ISODate, BodyLog>();
    const mood = new Map<ISODate, MoodLog>();
    const memo = new Map<ISODate, MemoLog>();
    const emit = () => cb(mergeLogs(body, mood, memo));
    const unsubs: Unsubscribe[] = [];
    const listen = <T,>(name: string, target: Map<ISODate, T>, parse: (raw: DocumentData) => T) => {
      const q = query(collection(this.db, 'users', subjectUid, name), where('date', '>=', since));
      unsubs.push(
        onSnapshot(
          q,
          (snap: QuerySnapshot) => {
            target.clear();
            snap.forEach((d) => target.set(d.id, parse(d.data(SNAP))));
            emit();
          },
          this.wrapError(onError),
        ),
      );
    };
    if (scopes.symptoms) listen('body', body, normalizeBody);
    if (scopes.mood) listen('mood', mood, normalizeMood);
    if (scopes.memo) listen('memo', memo, normalizeMemo);
    if (!unsubs.length) emit();
    return () => unsubs.forEach((u) => u());
  }

  // ---------------- 記録の書き込み ----------------
  async saveCycleSettings(uid: string, s: CycleSettings): Promise<void> {
    await commit(
      setDoc(doc(this.db, 'users', uid, 'meta', 'cycle'), {
        cycleLength: s.cycleLength,
        periodLength: s.periodLength,
        updatedAt: serverTimestamp(),
      }),
    );
  }

  async addPeriod(uid: string, start: ISODate, end: ISODate | null): Promise<string> {
    const ref = doc(collection(this.db, 'users', uid, 'periods'));
    await commit(setDoc(ref, { start, end, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }));
    emit({ kind: 'start', date: start });
    if (end) emit({ kind: 'end', date: end });
    return ref.id;
  }

  async updatePeriod(uid: string, id: string, start: ISODate, end: ISODate | null): Promise<void> {
    await commit(updateDoc(doc(this.db, 'users', uid, 'periods', id), { start, end, updatedAt: serverTimestamp() }));
    if (end) emit({ kind: 'end', date: end });
  }

  async deletePeriod(uid: string, id: string): Promise<void> {
    await commit(deleteDoc(doc(this.db, 'users', uid, 'periods', id)));
  }

  async saveLog(uid: string, date: ISODate, patch: LogPatch): Promise<void> {
    const ref = doc(this.db, 'users', uid, patch.kind, date);
    let empty: boolean;
    let data: DocumentData;
    if (patch.kind === 'body') {
      const symptoms: Record<string, number> = {};
      for (const [k, v] of Object.entries(patch.data.symptoms)) if (v) symptoms[k] = v;
      empty = !patch.data.flow && Object.keys(symptoms).length === 0;
      data = { date, flow: patch.data.flow, symptoms };
    } else if (patch.kind === 'mood') {
      empty = patch.data.moods.length === 0 && !patch.data.appetite;
      data = { date, moods: patch.data.moods, appetite: patch.data.appetite };
    } else {
      const text = patch.data.text.slice(0, 500);
      empty = text.trim().length === 0;
      data = { date, text };
    }
    // 空になった記録はドキュメントごと削除する（不要なデータを残さない）
    if (empty) await commit(deleteDoc(ref));
    else {
      await commit(setDoc(ref, { ...data, updatedAt: serverTimestamp() }));
      emit({ kind: 'update', date, scope: patch.kind === 'body' ? 'symptoms' : patch.kind });
    }
  }

  // ---------------- 共有 ----------------
  subscribeOwnShare(uid: string, cb: (s: Share | null) => void, onError: ErrorHandler) {
    return onSnapshot(
      doc(this.db, 'shares', uid),
      (snap) => cb(snap.exists() ? normalizeShare(snap.data(SNAP)) : null),
      this.wrapError(onError),
    );
  }

  subscribeSharesAsPartner(uid: string, cb: (s: Share[]) => void, onError: ErrorHandler) {
    return onSnapshot(
      query(collection(this.db, 'shares'), where('partnerUid', '==', uid)),
      (snap) => {
        const list: Share[] = [];
        snap.forEach((d) => {
          const s = normalizeShare(d.data(SNAP));
          if (s) list.push(s);
        });
        cb(list);
      },
      this.wrapError(onError),
    );
  }

  subscribeInvites(uid: string, cb: (invites: Invite[]) => void, onError: ErrorHandler) {
    return onSnapshot(
      query(collection(this.db, 'invites'), where('ownerUid', '==', uid)),
      (snap) => {
        const list: Invite[] = [];
        snap.forEach((d) => {
          const raw = d.data(SNAP);
          list.push({
            id: d.id,
            expiresAt: toMillis(raw.expiresAt) ?? 0,
            maxUses: Number(raw.maxUses) || 1,
            useCount: Number(raw.useCount) || 0,
            createdAt: toMillis(raw.createdAt),
          });
        });
        cb(list);
      },
      this.wrapError(onError),
    );
  }

  async createInvite(uid: string, ownerName: string): Promise<{ code: string; expiresAt: number }> {
    requireOnline('招待コードの発行');
    const code = generateInviteCode();
    const id = await hashInviteCode(code);
    // 端末時計のずれを考慮し、ルール上限（25時間）より短い 24 時間に設定
    const expiresAt = Date.now() + INVITE_TTL_MS;
    try {
      await setDoc(doc(this.db, 'invites', id), {
        ownerUid: uid,
        ownerName: ownerName.trim().slice(0, 40),
        createdAt: serverTimestamp(),
        expiresAt: Timestamp.fromMillis(expiresAt),
        maxUses: INVITE_MAX_USES,
        useCount: 0,
      });
    } catch (e) {
      throw toAppError(e, '招待コードを発行できませんでした。');
    }
    return { code, expiresAt };
  }

  async revokeInvite(_uid: string, inviteId: string): Promise<void> {
    try {
      await deleteDoc(doc(this.db, 'invites', inviteId));
    } catch (e) {
      throw toAppError(e);
    }
  }

  async redeemInvite(uid: string, partnerName: string, rawCode: string): Promise<{ ownerName: string }> {
    requireOnline('パートナー連携');
    const code = normalizeInviteCode(rawCode);
    if (!isValidInviteCode(code)) throw new AppError('招待コードの形式が正しくありません。', 'invalid-code');
    const id = await hashInviteCode(code);
    const inviteRef = doc(this.db, 'invites', id);
    const invalid = new AppError('招待コードが無効か、有効期限切れ・使用済みです。', 'invalid-code');
    try {
      return await runTransaction(this.db, async (tx) => {
        const snap = await tx.get(inviteRef);
        if (!snap.exists()) throw invalid;
        const inv = snap.data();
        const ownerUid = String(inv.ownerUid);
        if (ownerUid === uid) throw new AppError('自分が発行した招待コードは使用できません。', 'self-invite');
        if ((toMillis(inv.expiresAt) ?? 0) <= Date.now() || Number(inv.useCount) >= Number(inv.maxUses)) throw invalid;
        tx.update(inviteRef, { useCount: Number(inv.useCount) + 1 });
        tx.set(doc(this.db, 'shares', ownerUid), {
          ownerUid,
          partnerUid: uid,
          ownerName: String(inv.ownerName ?? ''),
          partnerName: partnerName.trim().slice(0, 40),
          status: 'pending',
          scopes: { periods: false, symptoms: false, mood: false, memo: false },
          inviteId: id,
          createdAt: serverTimestamp(),
          approvedAt: null,
        });
        return { ownerName: String(inv.ownerName ?? '') };
      });
    } catch (e) {
      if (e instanceof AppError) throw e;
      const err = toAppError(e);
      // 存在しない・期限切れ・相手が連携済み のいずれも同じ文言にし、推測の手がかりを与えない
      if (err.code === 'permission-denied' || err.code === 'not-found') throw invalid;
      throw err;
    }
  }

  async approveShare(uid: string, scopes: ShareScopes, ownerName: string): Promise<void> {
    requireOnline('共有の承認');
    const ref = doc(this.db, 'shares', uid);
    try {
      const snap = await getDoc(ref);
      if (!snap.exists()) throw new AppError('連携申請が見つかりません。', 'not-found');
      const inviteId = snap.data().inviteId as string | undefined;
      await updateDoc(ref, { status: 'active', scopes: { ...scopes }, approvedAt: serverTimestamp(), ownerName: ownerName.trim().slice(0, 40) });
      // 使用済みの招待は削除しておく
      if (inviteId) await deleteDoc(doc(this.db, 'invites', inviteId)).catch(() => undefined);
    } catch (e) {
      throw toAppError(e);
    }
  }

  async updateScopes(uid: string, scopes: ShareScopes): Promise<void> {
    requireOnline('共有項目の変更');
    try {
      await updateDoc(doc(this.db, 'shares', uid), { scopes: { ...scopes } });
    } catch (e) {
      throw toAppError(e);
    }
  }

  async deleteShare(ownerUid: string): Promise<void> {
    requireOnline('連携の解除');
    try {
      await deleteDoc(doc(this.db, 'shares', ownerUid));
    } catch (e) {
      throw toAppError(e);
    }
  }

  // ---------------- プッシュ通知の購読 ----------------
  async savePushSubscription(uid: string, id: string, sub: { endpoint: string; p256dh: string; auth: string; tz: string }): Promise<void> {
    requireOnline('プッシュ通知の設定');
    try {
      await setDoc(doc(this.db, 'users', uid, 'push', id), { ...sub, updatedAt: serverTimestamp() });
    } catch (e) {
      throw toAppError(e, 'プッシュ通知を設定できませんでした。');
    }
  }

  async deletePushSubscription(uid: string, id: string): Promise<void> {
    try {
      await deleteDoc(doc(this.db, 'users', uid, 'push', id));
    } catch (e) {
      throw toAppError(e);
    }
  }

  // ---------------- 削除 ----------------
  private async deleteCollection(path: string[]): Promise<void> {
    const [first, ...rest] = path;
    const snap = await getDocs(collection(this.db, first, ...rest));
    let batch = writeBatch(this.db);
    let n = 0;
    for (const d of snap.docs) {
      batch.delete(d.ref);
      if (++n >= 400) {
        await batch.commit();
        batch = writeBatch(this.db);
        n = 0;
      }
    }
    if (n > 0) await batch.commit();
  }

  async deleteAllRecords(uid: string): Promise<void> {
    requireOnline('データの削除');
    try {
      for (const sub of ['periods', 'body', 'mood', 'memo']) {
        await this.deleteCollection(['users', uid, sub]);
      }
      // meta は 'cycle' のみ許可されている（一覧取得はルールで不可）ため個別に削除
      await deleteDoc(doc(this.db, 'users', uid, 'meta', 'cycle'));
    } catch (e) {
      throw toAppError(e, 'データの削除に失敗しました。');
    }
  }

  async deleteAllUserData(uid: string): Promise<void> {
    requireOnline('アカウントの削除');
    try {
      // 共有を先に解除し、以降パートナーが読めない状態にする
      await deleteDoc(doc(this.db, 'shares', uid)).catch((e) => {
        if (toAppError(e).code !== 'not-found') throw e;
      });
      const asPartner = await getDocs(query(collection(this.db, 'shares'), where('partnerUid', '==', uid)));
      for (const d of asPartner.docs) await deleteDoc(d.ref);
      const invites = await getDocs(query(collection(this.db, 'invites'), where('ownerUid', '==', uid)));
      for (const d of invites.docs) await deleteDoc(d.ref);
      await this.deleteAllRecords(uid);
      await this.deleteCollection(['users', uid, 'push']);
      await deleteDoc(doc(this.db, 'users', uid));
      this.knownProfiles.delete(uid);
    } catch (e) {
      throw toAppError(e, 'データの削除に失敗しました。');
    }
  }

  async clearLocalCache(): Promise<void> {
    try {
      await terminate(this.db);
      await clearIndexedDbPersistence(this.db);
    } catch {
      // キャッシュ消去に失敗しても、サインアウト自体は継続する
    }
  }
}
