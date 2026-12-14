import type { ISODate } from '../lib/date';
import type { CycleSettings } from '../lib/cycle';
import type { DailyLog, Invite, LogPatch, Profile, Share, ShareScopes, StoredPeriod } from './types';

export type Unsubscribe = () => void;
export type ErrorHandler = (error: AppError) => void;

/** 画面に表示できる形に整理したエラー */
export class AppError extends Error {
  constructor(
    message: string,
    public readonly code: string = 'unknown',
  ) {
    super(message);
    this.name = 'AppError';
  }
}

/**
 * データアクセスの抽象。
 * - FirestoreRepository: 本番モード（Firebase 設定あり）
 * - LocalRepository: デモモード（端末内 localStorage のみ・共有機能なし）
 */
export interface Repository {
  readonly mode: 'firebase' | 'demo';
  readonly supportsSharing: boolean;

  subscribeProfile(uid: string, cb: (p: Profile | null) => void, onError: ErrorHandler): Unsubscribe;
  saveProfile(uid: string, profile: Profile): Promise<void>;

  /** subjectUid の記録を購読する（本人または共有元の記録者） */
  subscribeCycleSettings(subjectUid: string, cb: (s: CycleSettings | null) => void, onError: ErrorHandler): Unsubscribe;
  subscribePeriods(subjectUid: string, cb: (p: StoredPeriod[]) => void, onError: ErrorHandler): Unsubscribe;
  subscribeLogs(
    subjectUid: string,
    scopes: Pick<ShareScopes, 'symptoms' | 'mood' | 'memo'>,
    since: ISODate,
    cb: (logs: Map<ISODate, DailyLog>) => void,
    onError: ErrorHandler,
  ): Unsubscribe;

  saveCycleSettings(uid: string, s: CycleSettings): Promise<void>;
  addPeriod(uid: string, start: ISODate, end: ISODate | null): Promise<string>;
  updatePeriod(uid: string, id: string, start: ISODate, end: ISODate | null): Promise<void>;
  deletePeriod(uid: string, id: string): Promise<void>;
  saveLog(uid: string, date: ISODate, patch: LogPatch): Promise<void>;

  // ---- パートナー共有 ----
  subscribeOwnShare(uid: string, cb: (s: Share | null) => void, onError: ErrorHandler): Unsubscribe;
  subscribeSharesAsPartner(uid: string, cb: (s: Share[]) => void, onError: ErrorHandler): Unsubscribe;
  subscribeInvites(uid: string, cb: (invites: Invite[]) => void, onError: ErrorHandler): Unsubscribe;
  createInvite(uid: string, ownerName: string): Promise<{ code: string; expiresAt: number }>;
  revokeInvite(uid: string, inviteId: string): Promise<void>;
  redeemInvite(uid: string, partnerName: string, code: string): Promise<{ ownerName: string }>;
  approveShare(uid: string, scopes: ShareScopes, ownerName: string): Promise<void>;
  updateScopes(uid: string, scopes: ShareScopes): Promise<void>;
  /** 連携解除・申請拒否（記録者の場合は自分の uid、パートナーの場合は記録者の uid） */
  deleteShare(ownerUid: string): Promise<void>;

  // ---- プッシュ通知の購読（端末ごと） ----
  savePushSubscription(uid: string, id: string, sub: { endpoint: string; p256dh: string; auth: string; tz: string }): Promise<void>;
  deletePushSubscription(uid: string, id: string): Promise<void>;

  // ---- 削除 ----
  /** 記録データ（生理記録・体調記録・周期設定）をすべて削除 */
  deleteAllRecords(uid: string): Promise<void>;
  /** 記録・共有・招待・プロフィールをすべて削除（認証アカウントの削除は AuthService 側） */
  deleteAllUserData(uid: string): Promise<void>;

  /** サインアウト時に端末内キャッシュを消去 */
  clearLocalCache(): Promise<void>;
}
