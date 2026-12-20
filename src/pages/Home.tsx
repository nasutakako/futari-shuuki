import { Link, useNavigate } from 'react-router-dom';
import { Bell, BookOpen, CalendarClock, HeartHandshake, Info, Leaf, Lightbulb, Sparkles, UserPlus } from 'lucide-react';
import { useAppData } from '../state/appData';
import { useNotifications } from '../state/notifications';
import { Banner, Button, Card, PageHeader } from '../components/ui';
import { OfflineBanner } from '../components/feedback';
import { LogSummary } from '../components/LogSummary';
import { AiInsightCard } from '../components/AiInsight';
import { PHASES, hintsFromLog, learnOfDay } from '../lib/phases';
import type { Phase } from '../lib/cycle';
import { formatDateTimeJa, formatJa } from '../lib/date';
import type { CycleStatus } from '../lib/cycle';
import { appMode } from '../config/firebase';

const RELIABILITY_LABEL = {
  settings: { text: '初期設定にもとづく予測', cls: 'tag' },
  high: { text: '予測の目安: 安定', cls: 'tag tag-slate' },
  medium: { text: '予測の目安: やや不安定', cls: 'tag tag-warn' },
  low: { text: '周期のばらつきが大きく、予測精度は低めです', cls: 'tag tag-warn' },
} as const;

function HeroCard({ status, name, isSelf }: { status: CycleStatus; name: string; isSelf: boolean }) {
  const prefix = isSelf ? '' : `${name || 'パートナー'}さん・`;
  if (status.phase === 'unknown') {
    return (
      <Card className="hero">
        <div className="hero-label">{prefix}次の生理予定</div>
        <div className="hero-value" style={{ fontSize: 24 }}>
          {isSelf ? '生理開始日を記録しましょう' : 'まだ記録がありません'}
        </div>
        <p className="small muted" style={{ margin: 0 }}>
          {isSelf ? '記録すると予定日や周期の段階が表示されます。' : '相手が生理開始日を記録すると表示されます。'}
        </p>
      </Card>
    );
  }
  const reliability = RELIABILITY_LABEL[status.stats.reliability];
  return (
    <Card className="hero">
      {status.periodDay ? (
        <>
          <div className="hero-label">{prefix}生理中</div>
          <div className="hero-value">
            {status.periodDay}
            <small>日目</small>
          </div>
        </>
      ) : status.daysUntilNext !== null && status.daysUntilNext < 0 ? (
        <>
          <div className="hero-label">{prefix}生理予定日から</div>
          <div className="hero-value">
            {-status.daysUntilNext}
            <small>日経過</small>
          </div>
        </>
      ) : status.daysUntilNext === 0 ? (
        <>
          <div className="hero-label">{prefix}次の生理</div>
          <div className="hero-value">今日ごろ</div>
        </>
      ) : (
        <>
          <div className="hero-label">{prefix}次の生理まで</div>
          <div className="hero-value">
            あと {status.daysUntilNext}
            <small>日</small>
          </div>
        </>
      )}
      {status.nextStart ? (
        <div className="muted" style={{ fontSize: 14 }}>
          次回予定日 {formatJa(status.nextStart)}ごろ
        </div>
      ) : null}
      <div style={{ marginTop: 10 }}>
        <span className={reliability.cls}>{reliability.text}</span>
      </div>
    </Card>
  );
}

/** 今日の豆知識（読みながら少し学べる） */
function LearnBox({ phaseKey, cycleDay }: { phaseKey: Phase; cycleDay: number | null }) {
  const today = learnOfDay(phaseKey, cycleDay);
  const others = PHASES[phaseKey].learn.filter((l) => l.term !== today.term);
  return (
    <div className="learn-box">
      <div className="learn-label">
        <BookOpen size={14} aria-hidden /> 今日の豆知識
      </div>
      <div className="learn-term">{today.term}</div>
      <p className="learn-desc">{today.desc}</p>
      {others.length ? (
        <details className="learn-more">
          <summary>この時期の用語をもっと見る（{others.length}）</summary>
          {others.map((l) => (
            <div key={l.term} style={{ marginTop: 10 }}>
              <div className="learn-term">{l.term}</div>
              <p className="learn-desc">{l.desc}</p>
            </div>
          ))}
        </details>
      ) : null}
      <p className="small faint" style={{ margin: '8px 0 0' }}>一般的な情報です。気になる症状があるときは医療機関に相談してください。</p>
    </div>
  );
}

function PartnerEmptyState() {
  const { partnerShares } = useAppData();
  const pending = partnerShares.find((s) => s.status === 'pending');
  return (
    <Card>
      <div className="stack" style={{ alignItems: 'center', textAlign: 'center', padding: '12px 0' }}>
        <UserPlus size={34} className="muted" aria-hidden />
        {pending ? (
          <>
            <strong>{pending.ownerName || '相手'}さんの承認待ちです</strong>
            <p className="small muted" style={{ margin: 0 }}>
              相手が共有を承認すると、ここに情報が表示されます。
            </p>
          </>
        ) : (
          <>
            <strong>パートナーと連携していません</strong>
            <p className="small muted" style={{ margin: 0 }}>
              相手から受け取った招待コードを入力して連携を申請してください。
            </p>
            <Link to="/settings" className="btn btn-primary">
              招待コードを入力
            </Link>
          </>
        )}
      </div>
    </Card>
  );
}

export function HomePage() {
  const { subject, status, logs, today, lastUpdated, dataLoading, dataError, profile, ownShare } = useAppData();
  const { unread } = useNotifications();
  const navigate = useNavigate();
  const isPartner = profile?.role === 'partner';

  const header = (
    <PageHeader
      title={formatJa(today)}
      sub={isPartner && subject ? `${subject.name || 'パートナー'}さんの周期` : 'ルナリズム'}
      right={
        <Link to="/notifications" className="icon-btn" aria-label={`お知らせ${unread ? `（未読${unread}件）` : ''}`}>
          <Bell aria-hidden />
          {unread ? <span className="badge-dot" /> : null}
        </Link>
      }
    />
  );

  if (isPartner && !subject) {
    return (
      <main className="page">
        {header}
        <OfflineBanner />
        <PartnerEmptyState />
      </main>
    );
  }

  if (dataLoading) {
    return (
      <main className="page">
        {header}
        <div className="stack" aria-busy="true">
          <div className="skeleton" style={{ height: 160 }} />
          <div className="skeleton" style={{ height: 90 }} />
          <div className="skeleton" style={{ height: 120 }} />
        </div>
      </main>
    );
  }

  const scopes = subject?.scopes;
  const canSeePeriods = !!scopes?.periods;
  const canSeeLog = !!(scopes?.symptoms || scopes?.mood || scopes?.memo);
  const todayLog = logs.get(today) ?? null;
  const phase = PHASES[canSeePeriods ? status.phase : 'unknown'];
  const logHints = hintsFromLog(todayLog);

  return (
    <main className="page">
      {header}
      <OfflineBanner />
      <div className="stack">
        {appMode === 'demo' ? (
          <Banner kind="warn">デモモード: 記録はこの端末内にのみ保存されます。共有・同期は利用できません。</Banner>
        ) : null}
        {dataError ? <Banner kind="danger">{dataError.message}</Banner> : null}

        {canSeePeriods ? (
          <HeroCard status={status} name={subject?.name ?? ''} isSelf={!!subject?.isSelf} />
        ) : (
          <Banner>生理日・予測は共有されていません。</Banner>
        )}

        {subject?.isSelf && status.staleOpenPeriod ? (
          <Banner kind="warn">
            {formatJa(status.staleOpenPeriod.start)}に始まった生理の終了日が未記録です。
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate('/record')}>
              記録する
            </button>
          </Banner>
        ) : null}

        {canSeePeriods && status.phase !== 'unknown' ? (
          <div className="grid-2">
            <Card title="周期の段階" icon={<Leaf aria-hidden />}>
              <div className="stat-value">{phase.label}</div>
              {status.cycleDay ? <div className="small muted">周期 {status.cycleDay}日目</div> : null}
            </Card>
            <Card title="排卵予測日" icon={<CalendarClock aria-hidden />}>
              <div className="stat-value">{status.ovulation ? formatJa(status.ovulation) : '—'}</div>
              <div className="small muted">推定値</div>
            </Card>
          </div>
        ) : null}

        {canSeeLog ? (
          <Card
            title={subject?.isSelf ? '今日の体調・気分' : `${subject?.name || 'パートナー'}さんの今日の体調・気分`}
            icon={<Sparkles aria-hidden />}
            action={
              subject?.isSelf ? (
                <Button small variant="ghost" onClick={() => navigate('/record')}>
                  記録する
                </Button>
              ) : null
            }
          >
            <LogSummary log={todayLog} scopes={scopes} emptyText={subject?.isSelf ? 'まだ記録していません' : '今日の記録はまだありません'} />
          </Card>
        ) : null}

        <AiInsightCard isPartner={isPartner} partnerName={subject?.name ?? ''} />

        <Card title={isPartner ? '接し方のヒント' : 'パートナーへのヒント'} icon={<HeartHandshake aria-hidden />}>
          <div className="stack" style={{ gap: 8 }}>
            {logHints.map((h) => (
              <p key={h} style={{ margin: 0 }}>
                {h}
              </p>
            ))}
            {canSeePeriods ? (
              <p style={{ margin: 0 }} className={logHints.length ? 'muted small' : ''}>
                {phase.hint}
              </p>
            ) : null}
            {!canSeePeriods && logHints.length === 0 ? (
              <p style={{ margin: 0 }} className="muted">
                気になることがあれば、本人に直接声をかけてみましょう。
              </p>
            ) : null}
            {!isPartner ? (
              <p className="small faint" style={{ margin: 0 }}>
                {ownShare?.status === 'active' ? 'このヒントはパートナーのホーム画面にも表示されます。' : 'パートナーと連携すると、相手のホーム画面に表示されます。'}
              </p>
            ) : null}
          </div>
        </Card>

        {canSeePeriods && status.phase !== 'unknown' ? (
          <Card title="この時期の一般的な傾向" icon={<Lightbulb aria-hidden />}>
            <p style={{ margin: 0 }}>{phase.tendency}</p>
            <p className="small muted" style={{ margin: '6px 0 0' }}>
              感じ方には個人差があります。{canSeeLog ? '実際の体調は記録を優先してください。' : ''}
            </p>
            <LearnBox phaseKey={status.phase} cycleDay={status.cycleDay} />
          </Card>
        ) : null}

        {canSeePeriods && status.phase !== 'unknown' ? (
          <p className="small faint" style={{ margin: '0 4px' }}>
            <Info size={12} aria-hidden /> 予定日・排卵日・妊娠しやすい期間は過去の記録にもとづく推定値です。避妊や妊娠の可否の判断には使用できません。
          </p>
        ) : null}

        <p className="small faint center">最終更新 {formatDateTimeJa(lastUpdated)}</p>
      </div>
    </main>
  );
}
