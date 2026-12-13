import { APPETITES, FLOWS, MOODS, SYMPTOMS, SYMPTOM_LEVEL_LABEL, labelOf } from '../lib/symptoms';
import { hasLogContent, type DailyLog, type ShareScopes } from '../data';

/** 1日の記録の要約表示 */
export function LogSummary({ log, scopes, emptyText = '記録はありません' }: { log: DailyLog | null | undefined; scopes?: ShareScopes; emptyText?: string }) {
  if (!log || !hasLogContent(log)) return <p className="muted small" style={{ margin: 0 }}>{emptyText}</p>;
  const symptoms = SYMPTOMS.filter((s) => (log.symptoms[s.key] ?? 0) > 0);
  const moods = MOODS.filter((m) => log.moods.includes(m.key));
  return (
    <div className="stack" style={{ gap: 8 }}>
      {log.flow || symptoms.length ? (
        <div className="summary-line">
          {log.flow ? <span className="tag tag-accent">経血量: {labelOf(FLOWS, log.flow)}</span> : null}
          {symptoms.map((s) => (
            <span key={s.key} className="tag">
              {s.label}（{SYMPTOM_LEVEL_LABEL[log.symptoms[s.key] ?? 0]}）
            </span>
          ))}
        </div>
      ) : null}
      {moods.length || log.appetite ? (
        <div className="summary-line">
          {moods.map((m) => (
            <span key={m.key} className="tag tag-slate">
              {m.label}
            </span>
          ))}
          {log.appetite ? <span className="tag">食欲: {labelOf(APPETITES, log.appetite)}</span> : null}
        </div>
      ) : null}
      {log.memo && (!scopes || scopes.memo) ? <div className="memo-text muted">{log.memo}</div> : null}
    </div>
  );
}
