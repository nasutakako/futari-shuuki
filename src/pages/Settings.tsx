import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, FileText, LogOut, Shield } from 'lucide-react';
import { useAppData } from '../state/appData';
import { useAuth } from '../state/auth';
import { useNotifications } from '../state/notifications';
import { OfflineBanner, useFeedback, useOnline } from '../components/feedback';
import { Banner, Button, Card, ConfirmSheet, PageHeader, Segmented, Stepper, Switch } from '../components/ui';
import { PartnerLinkSection, RecorderPartnerSection } from '../components/PartnerSection';
import { AiConsentSection } from '../components/AiInsight';
import { CYCLE_LIMITS, PERIOD_LIMITS } from '../lib/cycle';
import type { NotifyPrefs, Profile, Role, ThemePref } from '../data';
import { appMode, isPushConfigured } from '../config/firebase';
import { disablePush, enablePush } from '../lib/pushClient';

const NOTIFY_ITEMS: { key: keyof NotifyPrefs; label: string; desc?: string; partnerOnly?: boolean }[] = [
  { key: 'before3', label: '生理予定日の3日前' },
  { key: 'before1', label: '生理予定日の前日' },
  { key: 'ovulation3', label: '排卵予測日の3日前', desc: '予測は目安です（避妊・妊娠の判断には使えません）' },
  { key: 'ovulation', label: '排卵予測日', desc: '予測は目安です（避妊・妊娠の判断には使えません）' },
  { key: 'start', label: '生理開始時', desc: 'パートナーが開始日を記録したとき', partnerOnly: true },
  { key: 'end', label: '生理終了時', desc: 'パートナーが終了日を記録したとき', partnerOnly: true },
  { key: 'partnerUpdate', label: 'パートナーの記録の更新時', desc: '体調・気分・メモ（共有されている項目のみ）', partnerOnly: true },
];

export function SettingsPage() {
  const { profile, saveProfile } = useAppData();
  const { user, signOut } = useAuth();
  const { show } = useFeedback();
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  if (!profile) return null;
  const isRecorder = profile.role === 'recorder';

  const update = async (patch: Partial<Profile>, ok?: string) => {
    try {
      await saveProfile({ ...profile, ...patch });
      if (ok) show(ok);
    } catch (e) {
      show(e instanceof Error ? e.message : '保存に失敗しました。', 'error');
    }
  };

  return (
    <main className="page">
      <PageHeader title="設定" sub={user?.email ?? (appMode === 'demo' ? 'デモモード' : undefined)} />
      <OfflineBanner />
      <div className="stack">
        <ProfileSection />

        <div className="section-label">パートナー連携</div>
        {isRecorder ? <RecorderPartnerSection /> : <PartnerLinkSection />}

        {isRecorder ? <CycleSection /> : null}

        {isRecorder ? (
          <>
            <div className="section-label">AI分析</div>
            <AiConsentSection />
          </>
        ) : null}

        <div className="section-label">通知</div>
        <NotificationSection />

        <div className="section-label">表示</div>
        <Card>
          <Segmented<ThemePref>
            label="テーマ"
            value={profile.theme}
            onChange={(theme) => update({ theme })}
            options={[
              { value: 'system', label: '自動' },
              { value: 'light', label: 'ライト' },
              { value: 'dark', label: 'ダーク' },
            ]}
          />
        </Card>

        <div className="section-label">データ</div>
        <DataSection />

        <div className="section-label">このアプリについて</div>
        <div className="list">
          <Link to="/privacy" className="list-item">
            <Shield aria-hidden />
            <span className="grow">プライバシーポリシー</span>
            <ChevronRight size={18} className="faint" aria-hidden />
          </Link>
          <Link to="/terms" className="list-item">
            <FileText aria-hidden />
            <span className="grow">利用規約</span>
            <ChevronRight size={18} className="faint" aria-hidden />
          </Link>
          <div className="list-item">
            <span className="grow">
              動作モード
              <span className="desc">{appMode === 'firebase' ? '本番モード（Firebase）' : 'デモモード（端末内保存のみ）'}</span>
            </span>
            <span className="small faint">v{__APP_VERSION__}</span>
          </div>
        </div>

        {appMode === 'firebase' ? (
          <Button variant="outline" block onClick={() => setConfirmSignOut(true)}>
            <LogOut aria-hidden /> ログアウト
          </Button>
        ) : null}
      </div>
      <ConfirmSheet
        open={confirmSignOut}
        title="ログアウトしますか？"
        message="この端末に保存されたキャッシュと通知履歴を消去してログアウトします。記録はサーバーに保存されています。"
        confirmLabel="ログアウト"
        onClose={() => setConfirmSignOut(false)}
        onConfirm={signOut}
      />
    </main>
  );
}

function ProfileSection() {
  const { profile, saveProfile, ownShare, partnerShares, repo, uid } = useAppData();
  const { show } = useFeedback();
  const [name, setName] = useState(profile?.displayName ?? '');
  const [roleTarget, setRoleTarget] = useState<Role | null>(null);
  useEffect(() => setName(profile?.displayName ?? ''), [profile?.displayName]);
  if (!profile) return null;
  const trimmed = name.trim();
  const linked = profile.role === 'recorder' ? !!ownShare : partnerShares.length > 0;

  return (
    <>
      <div className="section-label">プロフィール</div>
      <Card>
        <div className="stack">
          <div className="field">
            <label htmlFor="displayName">表示名（パートナーに表示されます）</label>
            <div className="row">
              <input id="displayName" className="input" value={name} maxLength={20} onChange={(e) => setName(e.target.value)} />
              <Button
                small
                variant="outline"
                disabled={!trimmed || trimmed === profile.displayName}
                onClick={async () => {
                  try {
                    await saveProfile({ ...profile, displayName: trimmed });
                    show('保存しました');
                  } catch (e) {
                    show(e instanceof Error ? e.message : '保存に失敗しました。', 'error');
                  }
                }}
              >
                保存
              </Button>
            </div>
            <span className="small faint">連携済みの相手に表示される名前は、連携・承認時点のものです。</span>
          </div>
          <div className="field">
            <label>使い方</label>
            <Segmented<Role>
              label="使い方"
              value={profile.role ?? 'recorder'}
              onChange={(r) => r !== profile.role && setRoleTarget(r)}
              options={[
                { value: 'recorder', label: '自分の周期を記録' },
                ...(appMode === 'firebase' ? [{ value: 'partner' as Role, label: 'パートナーの記録を見る' }] : []),
              ]}
            />
          </div>
        </div>
      </Card>
      <ConfirmSheet
        open={!!roleTarget}
        title="使い方を切り替えますか？"
        message={
          linked
            ? '切り替えると、現在の連携（または申請）は解除されます。記録データは削除されません。'
            : '記録データは削除されません。いつでも元に戻せます。'
        }
        confirmLabel="切り替える"
        onClose={() => setRoleTarget(null)}
        onConfirm={async () => {
          if (!roleTarget) return;
          if (profile.role === 'recorder' && ownShare) await repo.deleteShare(uid);
          if (profile.role === 'partner') for (const s of partnerShares) await repo.deleteShare(s.ownerUid);
          await saveProfile({ ...profile, role: roleTarget });
          show('切り替えました');
        }}
      />
    </>
  );
}

function CycleSection() {
  const { settings, hasCustomSettings, status, repo, uid } = useAppData();
  const { show } = useFeedback();
  const [cycle, setCycle] = useState(settings.cycleLength);
  const [period, setPeriod] = useState(settings.periodLength);
  useEffect(() => {
    setCycle(settings.cycleLength);
    setPeriod(settings.periodLength);
  }, [settings.cycleLength, settings.periodLength]);
  const changed = cycle !== settings.cycleLength || period !== settings.periodLength || !hasCustomSettings;
  const st = status.stats;

  return (
    <>
      <div className="section-label">周期の設定</div>
      <Card>
        <div className="stack">
          <div className="row between">
            <span>平均周期</span>
            <Stepper label="平均周期" value={cycle} min={CYCLE_LIMITS.min} max={CYCLE_LIMITS.max} unit="日" onChange={setCycle} />
          </div>
          <div className="row between">
            <span>平均生理期間</span>
            <Stepper label="平均生理期間" value={period} min={PERIOD_LIMITS.min} max={PERIOD_LIMITS.max} unit="日" onChange={setPeriod} />
          </div>
          {changed ? (
            <Button
              variant="primary"
              block
              onClick={async () => {
                try {
                  await repo.saveCycleSettings(uid, { cycleLength: cycle, periodLength: period });
                  show('保存しました');
                } catch (e) {
                  show(e instanceof Error ? e.message : '保存に失敗しました。', 'error');
                }
              }}
            >
              保存
            </Button>
          ) : null}
          <div className="small muted">
            {st.source === 'history' ? (
              <>
                現在の予測は、直近{st.sampleCount}周期の記録から計算した平均周期 <strong>{st.cycleLength}日</strong>
                （{st.minCycle}〜{st.maxCycle}日）を使用しています。上の設定値は記録が少ないときに使われます。
                {st.reliability === 'low' ? <div style={{ color: 'var(--warn)', marginTop: 4 }}>周期のばらつきが大きいため、予測精度は低めです。</div> : null}
              </>
            ) : (
              <>記録が2周期分以上たまると、実際の記録から平均周期を計算して予測に反映します。</>
            )}
          </div>
        </div>
      </Card>
    </>
  );
}

function NotificationSection() {
  const { profile, saveProfile } = useAppData();
  const { permission, requestPermission } = useNotifications();
  const { show } = useFeedback();
  if (!profile) return null;
  const isPartner = profile.role === 'partner';

  const set = async (patch: Partial<Profile>) => {
    try {
      await saveProfile({ ...profile, ...patch });
    } catch (e) {
      show(e instanceof Error ? e.message : '保存に失敗しました。', 'error');
    }
  };

  return (
    <div className="stack">
      <div className="list">
        {NOTIFY_ITEMS.filter((it) => !it.partnerOnly || isPartner).map((it) => (
          <div key={it.key} className="list-item">
            <span className="grow">
              {it.label}
              {it.desc ? <span className="desc">{it.desc}</span> : null}
            </span>
            <Switch label={it.label} checked={profile.notify[it.key]} onChange={(v) => set({ notify: { ...profile.notify, [it.key]: v } })} />
          </div>
        ))}
        <div className="list-item">
          <span className="grow">
            プライバシーモード
            <span className="desc">端末の通知（ロック画面など）に生理に関する内容を表示せず「新しいお知らせがあります」とだけ表示します</span>
          </span>
          <Switch label="プライバシーモード" checked={profile.privacyMode} onChange={(v) => set({ privacyMode: v })} />
        </div>
      </div>
      {isPushConfigured ? <PushCard /> : (
      <Card>
        <div className="stack" style={{ gap: 8 }}>
          <div className="row between">
            <span>端末の通知</span>
            <span className="small muted">
              {permission === 'granted' ? '許可済み' : permission === 'denied' ? 'ブロック中' : permission === 'unsupported' ? '非対応' : '未設定'}
            </span>
          </div>
          {permission === 'default' ? (
            <Button variant="outline" small onClick={requestPermission}>
              通知を許可する
            </Button>
          ) : null}
          <p className="small faint" style={{ margin: 0 }}>
            通知はアプリ内（右上のベル）に届きます。端末通知はアプリを開いている間・バックグラウンドで動作している間に表示されます。
            {appMode === 'firebase' ? 'アプリを閉じている間の通知を使うには、プッシュ通知サーバーの設定が必要です（管理者向け: docs/PUSH_SETUP.md）。' : ''}
          </p>
        </div>
      </Card>
      )}
    </div>
  );
}

function PushCard() {
  const { uid } = useAppData();
  const { pushState, refreshPushState } = useNotifications();
  const { show } = useFeedback();
  const online = useOnline();
  const [busy, setBusy] = useState(false);

  const toggle = async (on: boolean) => {
    setBusy(true);
    try {
      if (on) {
        await enablePush(uid);
        show('プッシュ通知をオンにしました');
      } else {
        await disablePush(uid);
        show('この端末のプッシュ通知をオフにしました');
      }
    } catch (e) {
      show(e instanceof Error ? e.message : '設定できませんでした。', 'error');
    } finally {
      await refreshPushState();
      setBusy(false);
    }
  };

  return (
    <Card>
      <div className="stack" style={{ gap: 8 }}>
        <div className="row between">
          <span>
            プッシュ通知
            <span className="desc small muted" style={{ display: 'block' }}>
              アプリを閉じていてもこの端末に届きます
            </span>
          </span>
          <Switch
            label="プッシュ通知"
            checked={pushState === 'on'}
            disabled={busy || !online || pushState === 'unsupported' || pushState === 'not-installed' || pushState === 'denied'}
            onChange={toggle}
          />
        </div>
        {pushState === 'not-installed' ? (
          <Banner>iPhone では、Safari の共有ボタン →「ホーム画面に追加」から開いたアプリでのみ利用できます（iOS 16.4 以降）。</Banner>
        ) : null}
        {pushState === 'denied' ? <Banner kind="warn">通知がブロックされています。端末またはブラウザの設定から許可してください。</Banner> : null}
        {pushState === 'unsupported' ? <p className="small muted" style={{ margin: 0 }}>この環境はプッシュ通知に対応していません。</p> : null}
        <p className="small faint" style={{ margin: 0 }}>
          予定日のお知らせは朝9時ごろに届きます。上のプライバシーモードがオンのときは、ロック画面に「新しいお知らせがあります」とだけ表示されます。通知の内容に症状やメモは含まれません。
        </p>
      </div>
    </Card>
  );
}

function DataSection() {
  const { repo, uid } = useAppData();
  const { user, deleteAccount } = useAuth();
  const { show } = useFeedback();
  const online = useOnline();
  const [confirmRecords, setConfirmRecords] = useState(false);
  const [confirmAccount, setConfirmAccount] = useState(false);
  const [password, setPassword] = useState('');
  const [typed, setTyped] = useState('');
  const usesPassword = !!user?.providers.includes('password');

  return (
    <>
      <div className="stack" style={{ gap: 8 }}>
        {appMode === 'firebase' && !online ? <Banner kind="warn">データの削除にはインターネット接続が必要です。</Banner> : null}
        <Button variant="outline" block onClick={() => setConfirmRecords(true)} disabled={appMode === 'firebase' && !online}>
          記録データをすべて削除
        </Button>
        <Button variant="danger" block onClick={() => setConfirmAccount(true)} disabled={appMode === 'firebase' && !online}>
          {appMode === 'demo' ? 'デモデータをすべて削除' : 'アカウントを削除'}
        </Button>
      </div>
      <ConfirmSheet
        open={confirmRecords}
        title="記録データを削除しますか？"
        message="生理の記録・体調記録・周期の設定をすべて削除します。この操作は取り消せません。アカウントとパートナー連携は残ります。"
        confirmLabel="すべて削除する"
        danger
        onClose={() => setConfirmRecords(false)}
        onConfirm={async () => {
          await repo.deleteAllRecords(uid);
          show('記録データを削除しました');
        }}
      />
      <ConfirmSheet
        open={confirmAccount}
        title={appMode === 'demo' ? 'デモデータを削除しますか？' : 'アカウントを削除しますか？'}
        message={
          appMode === 'demo'
            ? 'この端末に保存されたすべてのデータを削除します。'
            : usesPassword
              ? 'すべての記録、パートナー連携、招待コード、アカウント情報を完全に削除します。この操作は取り消せません。本人確認のためパスワードを入力してください。'
              : 'すべての記録、パートナー連携、招待コード、アカウント情報を完全に削除します。この操作は取り消せません。安全のため、ログインから5分以上たっている場合は、一度ログアウトしてログインし直してから削除してください。'
        }
        confirmLabel="完全に削除する"
        danger
        confirmDisabled={typed !== '削除' || (usesPassword && !password)}
        onClose={() => {
          setConfirmAccount(false);
          setPassword('');
          setTyped('');
        }}
        onConfirm={() => deleteAccount(usesPassword ? password : undefined)}
      >
        <div className="field">
          <label htmlFor="typed">確認のため「削除」と入力してください</label>
          <input id="typed" className="input" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
        </div>
        {usesPassword ? (
          <div className="field">
            <label htmlFor="pw">パスワード</label>
            <input id="pw" className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
        ) : null}
      </ConfirmSheet>
    </>
  );
}
