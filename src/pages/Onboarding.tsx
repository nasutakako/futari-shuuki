import { useState } from 'react';
import { Eye, PenLine } from 'lucide-react';
import { useAppData } from '../state/appData';
import { useAuth } from '../state/auth';
import { Banner, Button, Stepper } from '../components/ui';
import { OfflineBanner } from '../components/feedback';
import { CYCLE_LIMITS, DEFAULT_SETTINGS, PERIOD_LIMITS, validatePeriod } from '../lib/cycle';
import { isISODate, today } from '../lib/date';
import { DEFAULT_PROFILE, type Role } from '../data';
import { appMode } from '../config/firebase';

export function OnboardingPage() {
  const { saveProfile, repo, uid, profile } = useAppData();
  const { user } = useAuth();
  const [role, setRole] = useState<Role | null>(appMode === 'demo' ? 'recorder' : null);
  const [name, setName] = useState(profile?.displayName || user?.displayName?.slice(0, 20) || '');
  const [cycle, setCycle] = useState(DEFAULT_SETTINGS.cycleLength);
  const [period, setPeriod] = useState(DEFAULT_SETTINGS.periodLength);
  const [lastStart, setLastStart] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    if (!role) return setError('使い方を選択してください。');
    const trimmed = name.trim();
    if (!trimmed) return setError('表示名を入力してください。');
    if (trimmed.length > 20) return setError('表示名は20文字以内で入力してください。');
    if (role === 'recorder' && lastStart) {
      if (!isISODate(lastStart)) return setError('日付の形式が正しくありません。');
      const err = validatePeriod({ start: lastStart, end: null }, [], today());
      if (err) return setError(err);
    }
    setBusy(true);
    try {
      if (role === 'recorder') {
        await repo.saveCycleSettings(uid, { cycleLength: cycle, periodLength: period });
        if (lastStart) await repo.addPeriod(uid, lastStart, null);
      }
      await saveProfile({ ...(profile ?? DEFAULT_PROFILE), role, displayName: trimmed });
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存に失敗しました。');
      setBusy(false);
    }
  };

  return (
    <main className="page no-nav">
      <OfflineBanner />
      <header className="page-header">
        <div>
          <h1 className="page-title">はじめに</h1>
          <div className="page-sub">あとから設定画面で変更できます。</div>
        </div>
      </header>

      <div className="stack">
        {appMode === 'demo' ? (
          <Banner kind="warn">デモモードです。記録はこの端末のブラウザ内にのみ保存され、ログイン・同期・パートナー共有は利用できません。</Banner>
        ) : null}

        <div className="section-label">使い方</div>
        <button type="button" className="choice" aria-pressed={role === 'recorder'} onClick={() => setRole('recorder')}>
          <PenLine aria-hidden />
          <span>
            <strong>自分の周期を記録する</strong>
            <span className="small muted" style={{ display: 'block' }}>
              生理日や体調を記録し、パートナーに共有できます。
            </span>
          </span>
        </button>
        <button
          type="button"
          className="choice"
          aria-pressed={role === 'partner'}
          onClick={() => setRole('partner')}
          disabled={appMode === 'demo'}
        >
          <Eye aria-hidden />
          <span>
            <strong>パートナーの記録を見る</strong>
            <span className="small muted" style={{ display: 'block' }}>
              招待コードで連携し、共有された情報を閲覧します。{appMode === 'demo' ? '（デモモードでは利用不可）' : ''}
            </span>
          </span>
        </button>

        <div className="field" style={{ marginTop: 8 }}>
          <label htmlFor="name">表示名（パートナーに表示されます）</label>
          <input id="name" className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={20} autoComplete="nickname" />
        </div>

        {role === 'recorder' ? (
          <>
            <div className="section-label">周期の初期設定</div>
            <div className="card stack">
              <div className="row between">
                <span>平均周期</span>
                <Stepper label="平均周期" value={cycle} min={CYCLE_LIMITS.min} max={CYCLE_LIMITS.max} unit="日" onChange={setCycle} />
              </div>
              <div className="row between">
                <span>平均生理期間</span>
                <Stepper label="平均生理期間" value={period} min={PERIOD_LIMITS.min} max={PERIOD_LIMITS.max} unit="日" onChange={setPeriod} />
              </div>
              <div className="field">
                <label htmlFor="last">直近の生理開始日（任意）</label>
                <input id="last" className="input" type="date" max={today()} value={lastStart} onChange={(e) => setLastStart(e.target.value)} />
              </div>
              <p className="small muted" style={{ margin: 0 }}>
                記録が2周期分以上たまると、実際の記録から平均周期を計算して予測に反映します。
              </p>
            </div>
          </>
        ) : null}

        {error ? <Banner kind="danger">{error}</Banner> : null}
        <Button variant="primary" block loading={busy} onClick={submit} style={{ marginTop: 8 }}>
          はじめる
        </Button>
      </div>
    </main>
  );
}
