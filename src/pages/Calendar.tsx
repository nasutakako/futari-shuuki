import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useAppData } from '../state/appData';
import { useFeedback } from '../components/feedback';
import { Banner, Button, Card, PageHeader, Sheet } from '../components/ui';
import { LogSummary } from '../components/LogSummary';
import { classifyDays, validatePeriod, type DayKind } from '../lib/cycle';
import { WEEKDAYS_JA, addDays, daysInMonth, formatJaFull, makeDate, parts, weekday, type ISODate } from '../lib/date';
import { hasLogContent } from '../data';

export function CalendarPage() {
  const { periods, settings, logs, today, subject, profile } = useAppData();
  const navigate = useNavigate();
  const [cursor, setCursor] = useState(() => {
    const { year, month } = parts(today);
    return { year, month };
  });
  const [selected, setSelected] = useState<ISODate | null>(null);

  const first = makeDate(cursor.year, cursor.month, 1);
  const gridStart = addDays(first, -weekday(first));
  const last = makeDate(cursor.year, cursor.month, daysInMonth(cursor.year, cursor.month));
  const weeks = Math.ceil((weekday(first) + daysInMonth(cursor.year, cursor.month)) / 7);
  const gridEnd = addDays(gridStart, weeks * 7 - 1);

  const canSeePeriods = !!subject?.scopes.periods;
  const kinds = useMemo(
    () => (canSeePeriods ? classifyDays(periods, settings, today, gridStart, gridEnd) : new Map<ISODate, DayKind>()),
    [canSeePeriods, periods, settings, today, gridStart, gridEnd],
  );

  const move = (delta: number) => {
    setCursor((c) => {
      const m = c.month + delta;
      if (m < 1) return { year: c.year - 1, month: 12 };
      if (m > 12) return { year: c.year + 1, month: 1 };
      return { year: c.year, month: m };
    });
  };

  if (profile?.role === 'partner' && !subject) {
    return (
      <main className="page">
        <PageHeader title="カレンダー" />
        <Banner>パートナーと連携すると、共有された記録が表示されます。</Banner>
      </main>
    );
  }

  const days: ISODate[] = [];
  for (let i = 0; i < weeks * 7; i++) days.push(addDays(gridStart, i));

  return (
    <main className="page">
      <PageHeader title="カレンダー" sub={subject && !subject.isSelf ? `${subject.name || 'パートナー'}さんの記録` : undefined} />
      <div className="stack">
        <Card>
          <div className="cal-head">
            <button type="button" className="icon-btn" onClick={() => move(-1)} aria-label="前の月">
              <ChevronLeft aria-hidden />
            </button>
            <button type="button" className="btn btn-ghost cal-month" onClick={() => setCursor(parts(today))} aria-label="今月に戻る">
              {cursor.year}年{cursor.month}月
            </button>
            <button type="button" className="icon-btn" onClick={() => move(1)} aria-label="次の月">
              <ChevronRight aria-hidden />
            </button>
          </div>
          <div className="cal-grid" role="grid" aria-label={`${cursor.year}年${cursor.month}月`}>
            {WEEKDAYS_JA.map((w) => (
              <div key={w} className="cal-wd" role="columnheader">
                {w}
              </div>
            ))}
            {days.map((d) => {
              const k = kinds.get(d);
              const inMonth = d >= first && d <= last;
              const hasLog = hasLogContent(logs.get(d));
              const cls = [
                'cal-day',
                inMonth ? '' : 'out',
                k?.actualPeriod ? 'actual' : '',
                k?.predictedPeriod ? 'predicted' : '',
                k?.fertile && !k.predictedPeriod ? 'fertile' : '',
                k?.ovulation ? 'ovulation' : '',
                d === today ? 'today' : '',
                d === selected ? 'selected' : '',
              ]
                .filter(Boolean)
                .join(' ');
              const desc = [
                k?.actualPeriod ? '生理（記録）' : '',
                k?.predictedPeriod ? '生理予定' : '',
                k?.ovulation ? '排卵予測日' : '',
                k?.fertile ? '妊娠しやすい期間（推定）' : '',
                hasLog ? '体調記録あり' : '',
              ]
                .filter(Boolean)
                .join('、');
              return (
                <button key={d} type="button" className={cls} onClick={() => setSelected(d)} aria-label={`${formatJaFull(d)}${desc ? `、${desc}` : ''}`}>
                  <span className="num">{parts(d).day}</span>
                  {hasLog ? <span className="dot" aria-hidden /> : null}
                </button>
              );
            })}
          </div>
        </Card>

        <Card>
          <div className="legend">
            <span>
              <i className="l-actual" />
              生理（記録）
            </span>
            <span>
              <i className="l-predicted" />
              生理予定
            </span>
            <span>
              <i className="l-ovulation" />
              排卵予測日
            </span>
            <span>
              <i className="l-fertile" />
              妊娠しやすい期間（推定）
            </span>
            <span>
              <i className="l-log" />
              体調記録あり
            </span>
          </div>
          <p className="small faint" style={{ margin: '10px 0 0' }}>
            予測は推定値です。避妊や妊娠の可否の判断には使用できません。
          </p>
        </Card>
      </div>

      <DaySheet date={selected} kind={selected ? kinds.get(selected) : undefined} onClose={() => setSelected(null)} onRecord={(d) => navigate('/record', { state: { date: d } })} />
    </main>
  );
}

function DaySheet({ date, kind, onClose, onRecord }: { date: ISODate | null; kind: DayKind | undefined; onClose: () => void; onRecord: (d: ISODate) => void }) {
  const { logs, subject, periods, repo, uid, today } = useAppData();
  const { show } = useFeedback();
  const [busy, setBusy] = useState(false);
  if (!date) return null;
  const isSelf = !!subject?.isSelf;
  const log = logs.get(date);
  const containing = periods.find((p) => date >= p.start && date <= (p.end ?? addDays(p.start, 13)));
  const openBefore = [...periods].reverse().find((p) => !p.end && p.start <= date);

  const run = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      show(ok);
      onClose();
    } catch (e) {
      show(e instanceof Error ? e.message : '保存に失敗しました。', 'error');
    } finally {
      setBusy(false);
    }
  };

  const markStart = () => {
    const err = validatePeriod({ start: date, end: null }, periods, today);
    if (err) return show(err, 'error');
    void run(async () => {
      await repo.addPeriod(uid, date, null);
    }, '生理開始日を記録しました');
  };

  const markEnd = () => {
    if (!openBefore) return;
    const others = periods.filter((p) => p.id !== openBefore.id);
    const err = validatePeriod({ start: openBefore.start, end: date }, others, today);
    if (err) return show(err, 'error');
    void run(() => repo.updatePeriod(uid, openBefore.id, openBefore.start, date), '生理終了日を記録しました');
  };

  return (
    <Sheet open={!!date} onClose={onClose} title={formatJaFull(date)}>
      <div className="stack">
        <div className="summary-line">
          {kind?.actualPeriod ? <span className="tag tag-accent">生理（記録）</span> : null}
          {kind?.predictedPeriod ? <span className="tag tag-accent">生理予定（予測）</span> : null}
          {kind?.ovulation ? <span className="tag tag-slate">排卵予測日（推定）</span> : null}
          {kind?.fertile ? <span className="tag tag-slate">妊娠しやすい期間（推定）</span> : null}
          {!kind?.actualPeriod && !kind?.predictedPeriod && !kind?.ovulation && !kind?.fertile ? <span className="tag">周期の記録・予測なし</span> : null}
        </div>
        <Card title="体調・気分">
          <LogSummary log={log} scopes={subject?.scopes} />
        </Card>
        {isSelf ? (
          <div className="stack" style={{ gap: 8 }}>
            <Button variant="primary" block onClick={() => onRecord(date)}>
              この日の体調を記録
            </Button>
            {date <= today && !containing ? (
              <Button variant="outline" block onClick={markStart} loading={busy}>
                この日を生理開始日にする
              </Button>
            ) : null}
            {date <= today && openBefore && date >= openBefore.start ? (
              <Button variant="outline" block onClick={markEnd} loading={busy}>
                この日を生理終了日にする
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </Sheet>
  );
}
