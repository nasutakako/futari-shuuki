/**
 * アプリ全体のデータ状態。
 * - プロフィール（役割: 記録する人 / パートナー）
 * - 表示対象（subject）: 記録する人は自分、パートナーは承認済みの共有元
 * - 記録データのリアルタイム購読
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { addDays, today as todayFn, type ISODate } from '../lib/date';
import { computeStatus, DEFAULT_SETTINGS, type CycleSettings, type CycleStatus } from '../lib/cycle';
import {
  AppError,
  DEFAULT_PROFILE,
  getRepository,
  type DailyLog,
  type Invite,
  type Profile,
  type Repository,
  type Share,
  type ShareScopes,
  type StoredPeriod,
} from '../data';
import { useAuth } from './auth';

/** 体調記録を読み込む期間（日）。無料枠の読み取り回数を抑えるため直近に限定 */
export const LOG_WINDOW_DAYS = 400;

const ALL_SCOPES: ShareScopes = { periods: true, symptoms: true, mood: true, memo: true };

export interface Subject {
  uid: string;
  name: string;
  isSelf: boolean;
  scopes: ShareScopes;
}

interface AppDataValue {
  repo: Repository;
  uid: string;
  profile: Profile | null;
  profileLoading: boolean;
  saveProfile(p: Profile): Promise<void>;

  /** 記録する人: 自分の共有設定 */
  ownShare: Share | null;
  invites: Invite[];
  /** パートナー: 自分宛の共有一覧 */
  partnerShares: Share[];

  subject: Subject | null;
  settings: CycleSettings;
  hasCustomSettings: boolean;
  periods: StoredPeriod[];
  logs: Map<ISODate, DailyLog>;
  dataLoading: boolean;
  dataError: AppError | null;
  /** 最終更新日時（表示対象の記録のうち最新） */
  lastUpdated: number | null;
  status: CycleStatus;
  today: ISODate;
}

const Ctx = createContext<AppDataValue | null>(null);

export function AppDataProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const repo = getRepository();
  const uid = user?.uid ?? '';

  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const [ownShare, setOwnShare] = useState<Share | null>(null);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [partnerShares, setPartnerShares] = useState<Share[]>([]);
  const [shareLoading, setShareLoading] = useState(true);

  const [settings, setSettings] = useState<CycleSettings | null>(null);
  const [periods, setPeriods] = useState<StoredPeriod[]>([]);
  const [logs, setLogs] = useState<Map<ISODate, DailyLog>>(new Map());
  const [loaded, setLoaded] = useState({ settings: false, periods: false, logs: false });
  const [dataError, setDataError] = useState<AppError | null>(null);
  const [today, setToday] = useState(todayFn());

  // 日付が変わったら更新（アプリを開いたまま日をまたいだ場合）
  useEffect(() => {
    const update = () => setToday(todayFn());
    const id = window.setInterval(update, 60_000);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);

  // プロフィール
  useEffect(() => {
    if (!uid) return;
    setProfileLoading(true);
    return repo.subscribeProfile(
      uid,
      (p) => {
        setProfile(p);
        setProfileLoading(false);
      },
      (e) => {
        setDataError(e);
        setProfileLoading(false);
      },
    );
  }, [repo, uid]);

  const role = profile?.role ?? null;

  // 共有情報
  useEffect(() => {
    if (!uid || !role) return;
    setShareLoading(true);
    const unsubs: (() => void)[] = [];
    const onErr = (e: AppError) => setDataError(e);
    if (role === 'recorder') {
      unsubs.push(
        repo.subscribeOwnShare(
          uid,
          (s) => {
            setOwnShare(s);
            setShareLoading(false);
          },
          (e) => {
            onErr(e);
            setShareLoading(false);
          },
        ),
      );
      unsubs.push(repo.subscribeInvites(uid, setInvites, () => setInvites([])));
      setPartnerShares([]);
    } else {
      unsubs.push(
        repo.subscribeSharesAsPartner(
          uid,
          (list) => {
            setPartnerShares(list);
            setShareLoading(false);
          },
          (e) => {
            onErr(e);
            setShareLoading(false);
          },
        ),
      );
      setOwnShare(null);
      setInvites([]);
    }
    return () => unsubs.forEach((u) => u());
  }, [repo, uid, role]);

  // 表示対象
  const activePartnerShare = partnerShares.find((s) => s.status === 'active') ?? null;
  const subject: Subject | null = useMemo(() => {
    if (!uid || !role) return null;
    if (role === 'recorder') return { uid, name: profile?.displayName ?? '', isSelf: true, scopes: ALL_SCOPES };
    if (!activePartnerShare) return null;
    return {
      uid: activePartnerShare.ownerUid,
      name: activePartnerShare.ownerName,
      isSelf: false,
      scopes: activePartnerShare.scopes,
    };
  }, [uid, role, profile?.displayName, activePartnerShare]);

  const subjectKey = subject
    ? `${subject.uid}|${subject.scopes.periods}|${subject.scopes.symptoms}|${subject.scopes.mood}|${subject.scopes.memo}`
    : '';

  // 記録データ
  useEffect(() => {
    setSettings(null);
    setPeriods([]);
    setLogs(new Map());
    setDataError(null);
    if (!subject) {
      setLoaded({ settings: true, periods: true, logs: true });
      return;
    }
    setLoaded({ settings: !subject.scopes.periods, periods: !subject.scopes.periods, logs: false });
    const unsubs: (() => void)[] = [];
    const onErr = (e: AppError) => {
      // 共有解除直後は権限エラーになる（解除の反映は共有購読側で行われる）
      if (!subject.isSelf && e.code === 'permission-denied') return;
      setDataError(e);
    };
    if (subject.scopes.periods) {
      unsubs.push(
        repo.subscribeCycleSettings(
          subject.uid,
          (s) => {
            setSettings(s);
            setLoaded((l) => ({ ...l, settings: true }));
          },
          onErr,
        ),
      );
      unsubs.push(
        repo.subscribePeriods(
          subject.uid,
          (p) => {
            setPeriods(p);
            setLoaded((l) => ({ ...l, periods: true }));
          },
          onErr,
        ),
      );
    }
    unsubs.push(
      repo.subscribeLogs(
        subject.uid,
        subject.scopes,
        addDays(todayFn(), -LOG_WINDOW_DAYS),
        (l) => {
          setLogs(l);
          setLoaded((x) => ({ ...x, logs: true }));
        },
        onErr,
      ),
    );
    return () => unsubs.forEach((u) => u());
    // subjectKey で依存を表現している
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repo, subjectKey]);

  const effectiveSettings = settings ?? DEFAULT_SETTINGS;
  const status = useMemo(() => computeStatus(periods, effectiveSettings, today), [periods, effectiveSettings, today]);

  const lastUpdated = useMemo(() => {
    let max = 0;
    for (const p of periods) if (p.updatedAt && p.updatedAt > max) max = p.updatedAt;
    logs.forEach((l) => {
      if (l.updatedAt && l.updatedAt > max) max = l.updatedAt;
    });
    return max || null;
  }, [periods, logs]);

  const saveProfile = useCallback((p: Profile) => repo.saveProfile(uid, p), [repo, uid]);

  const value: AppDataValue = {
    repo,
    uid,
    profile,
    profileLoading,
    saveProfile,
    ownShare,
    invites,
    partnerShares,
    subject,
    settings: effectiveSettings,
    hasCustomSettings: settings !== null,
    periods,
    logs,
    dataLoading: profileLoading || (!!role && shareLoading) || !loaded.settings || !loaded.periods || !loaded.logs,
    dataError,
    lastUpdated,
    status,
    today,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAppData(): AppDataValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAppData must be used within AppDataProvider');
  return v;
}

export function useProfile(): Profile {
  return useAppData().profile ?? DEFAULT_PROFILE;
}
