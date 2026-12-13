import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  Angry,
  BatteryLow,
  Brain,
  Check,
  ChevronLeft,
  ChevronRight,
  CloudRain,
  Droplet,
  Droplets,
  Frown,
  Leaf,
  Moon,
  PersonStanding,
  Smile,
  Waves,
  type LucideIcon,
} from 'lucide-react';
import { useAppData } from '../state/appData';
import { useFeedback } from '../components/feedback';
import { OfflineBanner } from '../components/feedback';
import { Banner, Button, Card, Chip, ConfirmSheet, PageHeader, Sheet } from '../components/ui';
import { LogSummary } from '../components/LogSummary';
import { addDays, diffDays, formatJa, formatJaFull, isISODate, type ISODate } from '../lib/date';
import { validatePeriod } from '../lib/cycle';
import {
  APPETITES,
  FLOWS,
  MAX_MOODS,
  MEMO_MAX,
  MOODS,
  SYMPTOMS,
  SYMPTOM_LEVEL_LABEL,
  type AppetiteKey,
  type FlowKey,
  type MoodKey,
  type SymptomKey,
  type SymptomLevel,
} from '../lib/symptoms';
import { emptyLog, type DailyLog, type LogPatch, type StoredPeriod } from '../data';

const SYMPTOM_ICONS: Record<SymptomKey, LucideIcon> = {
  cramps: Waves,
  headache: Brain,
  backache: PersonStanding,
  sleepy: Moon,
  fatigue: BatteryLow,
};

const MOOD_ICONS: Record<MoodKey, LucideIcon> = {
  good: Smile,
  calm: Leaf,
  irritable: Angry,
  down: Frown,
  anxious: CloudRain,
  sensitive: Droplet,
};

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

export function RecordPage() {
  const { subject, profile, logs, today } = useAppData();
  const location = useLocation();
  const initial = (location.state as { date?: string } | null)?.date;
  const [date, setDate] = useState<ISODate>(initial && isISODate(initial) && initial <= today ? initial : today);

  if (profile?.role === 'partner') {
    return (
      <main className="page">
        <PageHeader title="記録" />
        <div className="stack">
          <Banner>記録は本人のみが行えます。パートナーは共有された記録を閲覧できます。</Banner>
          {subject ? (
            <>
              <DateSwitcher date={date} onChange={setDate} max={today} />
              <Card title={`${subject.name || 'パートナー'}さんの記録`}>
                <LogSummary log={logs.get(date)} scopes={subject.scopes} />
              </Card>
            </>
          ) : null}
        </div>
      </main>
    );
  }

  return (
    <main className="page">
      <PageHeader title="記録" sub="タップするだけで保存されます" />
      <OfflineBanner />
      <div className="stack">
        <DateSwitcher date={date} onChange={setDate} max={today} />
        <PeriodSection date={date} />
        <LogEditor key={date} date={date} />
        <PeriodHistory />
      </div>
    </main>
  );
}

function DateSwitcher({ date, onChange, max }: { date: ISODate; onChange: (d: ISODate) => void; max: ISODate }) {
  return (
    <div className="date-switcher">
      <button type="button" className="icon-btn" aria-label="前の日" onClick={() => onChange(addDays(date, -1))}>
        <ChevronLeft aria-hidden />
      </button>
      <div className="label">
        {formatJa(date)}
        {date === max ? <span className="small muted">（今日）</span> : null}
      </div>
      <button type="button" className="icon-btn" aria-label="次の日" onClick={() => onChange(addDays(date, 1))} disabled={date >= max} style={{ opacity: date >= max ? 0.3 : 1 }}>
        <ChevronRight aria-hidden />
      </button>
    </div>
  );
}

/** 生理開始・終了の記録 */
function PeriodSection({ date }: { date: ISODate }) {
  const { periods, repo, uid, today } = useAppData();
  const { show } = useFeedback();
  const [busy, setBusy] = useState(false);

  // 選択日を含む／選択日以前で未終了の記録
  const open = [...periods].reverse().find((p) => !p.end && p.start <= date && diffDays(p.start, date) < 15);
  const containing = periods.find((p) => p.end && date >= p.start && date <= p.end);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      show(ok);
    } catch (e) {
      show(e instanceof Error ? e.message : '保存に失敗しました。', 'error');
    } finally {
      setBusy(false);
    }
  };

  if (containing) {
    return (
      <Card>
        <div className="period-action">
          <span className="ic">
            <Droplets aria-hidden />
          </span>
          <div className="grow" style={{ flex: 1 }}>
            <strong>生理 {diffDays(containing.start, date) + 1}日目</strong>
            <div className="small muted">
              {formatJa(containing.start)}〜{formatJa(containing.end!)}
            </div>
          </div>
        </div>
      </Card>
    );
  }

  if (open) {
    const day = diffDays(open.start, date) + 1;
    return (
      <Card>
        <div className="period-action">
          <span className="ic">
            <Droplets aria-hidden />
          </span>
          <div style={{ flex: 1 }}>
            <strong>生理 {day}日目</strong>
            <div className="small muted">{formatJa(open.start)}から記録中</div>
          </div>
          <Button
            variant="primary"
            small
            loading={busy}
            onClick={() => {
              const others = periods.filter((p) => p.id !== open.id);
              const err = validatePeriod({ start: open.start, end: date }, others, today);
              if (err) return show(err, 'error');
              void run(() => repo.updatePeriod(uid, open.id, open.start, date), '生理終了日を記録しました');
            }}
          >
            この日で終了
          </Button>
        </div>
      </Card>
    );
  }

  return (
    <Card>
      <div className="period-action">
        <span className="ic">
          <Droplets aria-hidden />
        </span>
        <div style={{ flex: 1 }}>
          <strong>生理が始まった</strong>
          <div className="small muted">{formatJa(date)}を開始日として記録</div>
        </div>
        <Button
          variant="primary"
          small
          loading={busy}
          onClick={() => {
            const err = validatePeriod({ start: date, end: null }, periods, today);
            if (err) return show(err, 'error');
            void run(() => repo.addPeriod(uid, date, null), '生理開始日を記録しました');
          }}
        >
          記録する
        </Button>
      </div>
    </Card>
  );
}

/** 体調・気分・メモの記録（タップで即保存） */
function LogEditor({ date }: { date: ISODate }) {
  const { logs, repo, uid } = useAppData();
  const remote = logs.get(date) ?? emptyLog(date);
  const [log, setLog] = useState<DailyLog>(remote);
  const [state, setState] = useState<SaveState>('idle');
  const [memo, setMemo] = useState(remote.memo);
  const memoDirty = useRef(false);
  const timers = useRef<Record<string, number>>({});

  // 他端末での更新を反映（編集中のメモは上書きしない）
  useEffect(() => {
    setLog((l) => ({ ...remote, memo: l.memo }));
    if (!memoDirty.current) setMemo(remote.memo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remote.updatedAt]);

  const pending = useRef<Partial<Record<LogPatch['kind'], LogPatch>>>({});

  const save = useCallback(
    (patch: LogPatch, delay = 0) => {
      window.clearTimeout(timers.current[patch.kind]);
      pending.current[patch.kind] = patch;
      setState('saving');
      timers.current[patch.kind] = window.setTimeout(async () => {
        delete pending.current[patch.kind];
        try {
          await repo.saveLog(uid, date, patch);
          if (patch.kind === 'memo') memoDirty.current = false;
          setState('saved');
        } catch {
          // 記録内容はログに出さない
          setState('error');
        }
      }, delay);
    },
    [repo, uid, date],
  );

  // 画面を離れる・日付を切り替える前に、保留中の書き込みを即時保存する
  useEffect(() => {
    const t = timers.current;
    const p = pending.current;
    return () => {
      Object.values(t).forEach((id) => window.clearTimeout(id));
      Object.values(p).forEach((patch) => {
        if (patch) repo.saveLog(uid, date, patch).catch(() => undefined);
      });
    };
  }, [repo, uid, date]);

  const updateBody = (flow: FlowKey | null, symptoms: DailyLog['symptoms']) => {
    setLog((l) => ({ ...l, flow, symptoms }));
    save({ kind: 'body', data: { flow, symptoms } });
  };

  const updateMood = (moods: MoodKey[], appetite: AppetiteKey | null) => {
    setLog((l) => ({ ...l, moods, appetite }));
    save({ kind: 'mood', data: { moods, appetite } });
  };

  const cycleSymptom = (k: SymptomKey) => {
    const cur = log.symptoms[k] ?? 0;
    const next = ((cur + 1) % 3) as SymptomLevel;
    const symptoms = { ...log.symptoms };
    if (next === 0) delete symptoms[k];
    else symptoms[k] = next;
    updateBody(log.flow, symptoms);
  };

  const toggleMood = (k: MoodKey) => {
    const has = log.moods.includes(k);
    if (!has && log.moods.length >= MAX_MOODS) return;
    updateMood(has ? log.moods.filter((m) => m !== k) : [...log.moods, k], log.appetite);
  };

  return (
    <>
      <div className="row between" style={{ marginTop: 4 }}>
        <span className="section-label" style={{ margin: '0 4px' }}>
          体調
        </span>
        <span className="save-indicator" aria-live="polite">
          {state === 'saving' ? (
            <>
              <span className="spinner sm" aria-hidden /> 保存中
            </>
          ) : state === 'saved' ? (
            <>
              <Check aria-hidden /> 保存しました
            </>
          ) : state === 'error' ? (
            <span style={{ color: 'var(--danger)' }}>保存できませんでした</span>
          ) : null}
        </span>
      </div>

      <Card title="経血量">
        <div className="chips" role="group" aria-label="経血量">
          {FLOWS.map((f) => (
            <Chip key={f.key} pressed={log.flow === f.key} onClick={() => updateBody(log.flow === f.key ? null : f.key, log.symptoms)}>
              {f.label}
            </Chip>
          ))}
        </div>
      </Card>

      <Card title="症状" action={<span className="small faint">タップで 軽い→つらい→なし</span>}>
        <div className="tiles" role="group" aria-label="症状">
          {SYMPTOMS.map((s) => {
            const Icon = SYMPTOM_ICONS[s.key];
            const level = log.symptoms[s.key] ?? 0;
            return (
              <button
                key={s.key}
                type="button"
                className="tile"
                data-level={level}
                onClick={() => cycleSymptom(s.key)}
                aria-label={`${s.label}: ${SYMPTOM_LEVEL_LABEL[level]}`}
              >
                <Icon aria-hidden />
                <span>{s.label}</span>
                <span className="tile-level">{level ? SYMPTOM_LEVEL_LABEL[level] : ''}</span>
              </button>
            );
          })}
        </div>
      </Card>

      <Card title="気分" action={<span className="small faint">{MAX_MOODS}つまで</span>}>
        <div className="chips" role="group" aria-label="気分">
          {MOODS.map((m) => {
            const Icon = MOOD_ICONS[m.key];
            const pressed = log.moods.includes(m.key);
            return (
              <Chip key={m.key} pressed={pressed} onClick={() => toggleMood(m.key)} disabled={!pressed && log.moods.length >= MAX_MOODS}>
                <Icon aria-hidden />
                {m.label}
              </Chip>
            );
          })}
        </div>
      </Card>

      <Card title="食欲">
        <div className="chips" role="group" aria-label="食欲">
          {APPETITES.map((a) => (
            <Chip key={a.key} pressed={log.appetite === a.key} onClick={() => updateMood(log.moods, log.appetite === a.key ? null : a.key)}>
              {a.label}
            </Chip>
          ))}
        </div>
      </Card>

      <Card title="メモ" action={<span className="small faint">{memo.length}/{MEMO_MAX}</span>}>
        <textarea
          className="textarea"
          aria-label="メモ"
          value={memo}
          maxLength={MEMO_MAX}
          placeholder="自由に記録できます（共有するかは設定で選べます）"
          onChange={(e) => {
            const text = e.target.value.slice(0, MEMO_MAX);
            memoDirty.current = true;
            setMemo(text);
            setLog((l) => ({ ...l, memo: text }));
            save({ kind: 'memo', data: { text } }, 800);
          }}
          onBlur={() => {
            if (memoDirty.current) save({ kind: 'memo', data: { text: memo } });
          }}
        />
      </Card>
    </>
  );
}

/** 生理記録の一覧・編集 */
function PeriodHistory() {
  const { periods } = useAppData();
  const [editing, setEditing] = useState<StoredPeriod | null>(null);
  const [showAll, setShowAll] = useState(false);
  const list = [...periods].reverse();
  const visible = showAll ? list : list.slice(0, 6);
  return (
    <>
      <div className="section-label">生理の記録</div>
      {list.length === 0 ? (
        <p className="small muted" style={{ margin: '0 4px' }}>
          まだ記録がありません。
        </p>
      ) : (
        <div className="list">
          {visible.map((p, i) => {
            const prev = list[i + 1];
            const cycle = prev ? diffDays(prev.start, p.start) : null;
            return (
              <button key={p.id} type="button" className="list-item" onClick={() => setEditing(p)}>
                <Droplets aria-hidden />
                <span className="grow">
                  {formatJa(p.start)} 〜 {p.end ? formatJa(p.end) : '記録中'}
                  <span className="desc">
                    {p.end ? `${diffDays(p.start, p.end) + 1}日間` : ''}
                    {cycle ? `${p.end ? ' ・ ' : ''}周期 ${cycle}日` : ''}
                  </span>
                </span>
                <ChevronRight size={18} className="faint" aria-hidden />
              </button>
            );
          })}
        </div>
      )}
      {list.length > 6 ? (
        <Button variant="ghost" small onClick={() => setShowAll(!showAll)}>
          {showAll ? '閉じる' : `すべて表示（${list.length}件）`}
        </Button>
      ) : null}
      <PeriodEditSheet period={editing} onClose={() => setEditing(null)} />
    </>
  );
}

function PeriodEditSheet({ period, onClose }: { period: StoredPeriod | null; onClose: () => void }) {
  const { periods, repo, uid, today } = useAppData();
  const { show } = useFeedback();
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (period) {
      setStart(period.start);
      setEnd(period.end ?? '');
      setError(null);
    }
  }, [period]);

  if (!period) return null;

  const save = async () => {
    if (!isISODate(start)) return setError('開始日を正しく入力してください。');
    if (end && !isISODate(end)) return setError('終了日を正しく入力してください。');
    const err = validatePeriod({ start, end: end || null }, periods.filter((p) => p.id !== period.id), today);
    if (err) return setError(err);
    setBusy(true);
    try {
      await repo.updatePeriod(uid, period.id, start, end || null);
      show('更新しました');
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存に失敗しました。');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Sheet open={!!period && !confirmDelete} onClose={onClose} title="生理の記録を編集">
        <div className="stack">
          <div className="field">
            <label htmlFor="p-start">開始日</label>
            <input id="p-start" className="input" type="date" value={start} max={today} onChange={(e) => setStart(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="p-end">終了日（未定の場合は空欄）</label>
            <input id="p-end" className="input" type="date" value={end} min={start} max={today} onChange={(e) => setEnd(e.target.value)} />
          </div>
          {error ? <Banner kind="danger">{error}</Banner> : null}
          <Button variant="primary" block loading={busy} onClick={save}>
            保存
          </Button>
          <Button variant="danger" block onClick={() => setConfirmDelete(true)} disabled={busy}>
            この記録を削除
          </Button>
        </div>
      </Sheet>
      <ConfirmSheet
        open={confirmDelete}
        title="記録を削除しますか？"
        message={`${formatJaFull(period.start)}からの生理の記録を削除します。この操作は取り消せません。`}
        confirmLabel="削除する"
        danger
        onClose={() => setConfirmDelete(false)}
        onConfirm={async () => {
          await repo.deletePeriod(uid, period.id);
          show('削除しました');
          onClose();
        }}
      />
    </>
  );
}
