/**
 * 通知
 *
 * - アプリ内通知: 予定日リマインド・パートナーの記録更新を通知センター（ベル）とトーストで表示
 * - 端末通知: 通知を許可した場合、アプリがバックグラウンドで動作している間に Service Worker 経由で表示
 *   （プッシュ通知が有効な端末では、送信サーバー（worker/）から届くため重複表示しない）
 * - プライバシーモード: 端末通知（ロック画面等）に生理に関する具体的な文言を出さない
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAppData } from './appData';
import { readLocal, writeLocal } from './localState';
import { diffDays, formatJa } from '../lib/date';
import { getPushState, installPartnerNotifier, type PushState } from '../lib/pushClient';

export interface AppNotification {
  id: string;
  title: string;
  body: string;
  at: number;
  read: boolean;
}

interface NotificationsValue {
  items: AppNotification[];
  unread: number;
  markAllRead(): void;
  clear(): void;
  permission: NotificationPermission | 'unsupported';
  requestPermission(): Promise<void>;
  /** アプリを閉じていても届くプッシュ通知の状態 */
  pushState: PushState;
  refreshPushState(): Promise<void>;
  /** 画面上部に一時表示するトースト */
  toast: AppNotification | null;
  dismissToast(): void;
}

const Ctx = createContext<NotificationsValue | null>(null);
const MAX_ITEMS = 50;

interface Baseline {
  subject: string;
  periods: Record<string, string | null>;
  logsSeenAt: number;
}

function supportsNotification(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window && 'serviceWorker' in navigator;
}

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { uid, profile, subject, periods, logs, status, dataLoading, today, ownShare } = useAppData();
  const [pushState, setPushState] = useState<PushState>('unsupported');
  const refreshPushState = useCallback(async () => {
    setPushState(await getPushState().catch(() => 'unsupported' as PushState));
  }, []);
  useEffect(() => {
    void refreshPushState();
  }, [refreshPushState]);

  // 記録者が承認済みパートナーと連携中なら、記録時に送信サーバーへ通知を依頼する
  const shareActive = profile?.role === 'recorder' && ownShare?.status === 'active';
  useEffect(() => (shareActive ? installPartnerNotifier() : undefined), [shareActive]);
  const [items, setItems] = useState<AppNotification[]>(() => (uid ? readLocal(uid, 'notifications', []) : []));
  const [toast, setToast] = useState<AppNotification | null>(null);
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(
    supportsNotification() ? Notification.permission : 'unsupported',
  );
  const itemsRef = useRef(items);
  itemsRef.current = items;

  useEffect(() => {
    if (uid) setItems(readLocal(uid, 'notifications', []));
  }, [uid]);

  const push = useCallback(
    (key: string, title: string, body: string) => {
      if (!uid) return;
      // 同じ通知は一度だけ
      const sent = readLocal<string[]>(uid, 'sentKeys', []);
      if (sent.includes(key)) return;
      writeLocal(uid, 'sentKeys', [...sent, key].slice(-200));

      const n: AppNotification = { id: key, title, body, at: Date.now(), read: false };
      const next = [n, ...itemsRef.current].slice(0, MAX_ITEMS);
      setItems(next);
      writeLocal(uid, 'notifications', next);

      if (document.visibilityState === 'visible') {
        setToast(n);
      } else if (pushState !== 'on' && supportsNotification() && Notification.permission === 'granted') {
        // プッシュ通知が有効な端末では送信サーバーから届くため、重複して表示しない
        const privacy = profile?.privacyMode ?? true;
        navigator.serviceWorker.ready
          .then((reg) =>
            reg.showNotification(privacy ? 'ルナリズム' : title, {
              body: privacy ? '新しいお知らせがあります' : body,
              tag: privacy ? 'futari' : key,
              icon: `${import.meta.env.BASE_URL}icons/icon-192.png`,
              badge: `${import.meta.env.BASE_URL}icons/badge-72.png`,
            }),
          )
          .catch(() => undefined);
      }
    },
    [uid, profile?.privacyMode, pushState],
  );

  // 予定日リマインド（記録する人・パートナー共通）
  useEffect(() => {
    if (dataLoading || !profile || !subject || !subject.scopes.periods) return;
    if (!status.nextStart || status.daysUntilNext === null || status.currentPeriod) return;
    const who = subject.isSelf ? '' : `${subject.name || 'パートナー'}さんの`;
    if (status.daysUntilNext === 3 && profile.notify.before3) {
      push(`before3:${subject.uid}:${status.nextStart}`, `${who}生理予定日の3日前です`, `予定日は${formatJa(status.nextStart)}頃です。`);
    }
    if (status.daysUntilNext === 1 && profile.notify.before1) {
      push(`before1:${subject.uid}:${status.nextStart}`, `${who}生理予定日の前日です`, `予定日は${formatJa(status.nextStart)}頃です。`);
    }
    if (status.ovulation) {
      const untilOv = diffDays(status.today, status.ovulation);
      const note = '予測は目安です。避妊・妊娠の判断には使えません。';
      if (untilOv === 3 && profile.notify.ovulation3) {
        push(`ovulation3:${subject.uid}:${status.ovulation}`, `${who}排卵予測日の3日前です`, `排卵予測日は${formatJa(status.ovulation)}頃です。${note}`);
      }
      if (untilOv === 0 && profile.notify.ovulation) {
        push(`ovulation:${subject.uid}:${status.ovulation}`, `今日は${who}排卵予測日です`, note);
      }
    }
  }, [dataLoading, profile, subject, status, push, today]);

  // パートナー側: 相手の記録の変化を検知
  useEffect(() => {
    if (dataLoading || !uid || !profile || !subject || subject.isSelf) return;
    const prev = readLocal<Baseline | null>(uid, 'baseline', null);
    const current: Baseline = { subject: subject.uid, periods: {}, logsSeenAt: prev?.logsSeenAt ?? 0 };
    for (const p of periods) current.periods[p.id] = p.end;
    let latestLog = 0;
    logs.forEach((l) => {
      if (l.updatedAt && l.updatedAt > latestLog) latestLog = l.updatedAt;
    });

    if (prev && prev.subject === subject.uid) {
      const name = subject.name || 'パートナー';
      for (const p of periods) {
        const before = prev.periods[p.id];
        if (before === undefined && diffDays(p.start, status.today) <= 7 && profile.notify.start) {
          // 新しく追加された開始記録（古い日付の追加入力は除外）
          if (!p.end) push(`start:${p.id}`, `${name}さんの生理が始まりました`, `${formatJa(p.start)}から`);
        } else if (before === null && p.end && profile.notify.end) {
          push(`end:${p.id}:${p.end}`, `${name}さんの生理が終わりました`, `${formatJa(p.end)}まで`);
        }
      }
      if (latestLog > prev.logsSeenAt && prev.logsSeenAt > 0 && profile.notify.partnerUpdate) {
        push(`log:${latestLog}`, `${name}さんの体調記録が更新されました`, 'ホーム画面で確認できます。');
      }
    }
    current.logsSeenAt = Math.max(latestLog, prev?.subject === subject.uid ? prev.logsSeenAt : 0) || 1;
    writeLocal(uid, 'baseline', current);
  }, [dataLoading, uid, profile, subject, periods, logs, status.today, push]);

  const markAllRead = useCallback(() => {
    const next = itemsRef.current.map((n) => ({ ...n, read: true }));
    setItems(next);
    if (uid) writeLocal(uid, 'notifications', next);
  }, [uid]);

  const clear = useCallback(() => {
    setItems([]);
    if (uid) writeLocal(uid, 'notifications', []);
  }, [uid]);

  const requestPermission = useCallback(async () => {
    if (!supportsNotification()) return;
    const result = await Notification.requestPermission();
    setPermission(result);
  }, []);

  const value = useMemo<NotificationsValue>(
    () => ({
      items,
      unread: items.filter((n) => !n.read).length,
      markAllRead,
      clear,
      permission,
      requestPermission,
      pushState,
      refreshPushState,
      toast,
      dismissToast: () => setToast(null),
    }),
    [items, markAllRead, clear, permission, requestPermission, pushState, refreshPushState, toast],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useNotifications(): NotificationsValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useNotifications must be used within NotificationsProvider');
  return v;
}
