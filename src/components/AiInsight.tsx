import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Wand2 } from 'lucide-react';
import { Banner, Card, ConfirmSheet, Spinner, Switch } from './ui';
import { useFeedback } from './feedback';
import { useAuth } from '../state/auth';
import { aiConfigured, fetchInsight, getAiConsent, setAiConsent, type InsightResponse } from '../lib/aiClient';

/** ホーム: AI からのヒント（本番モードかつサーバー設定済みのときだけ表示） */
export function AiInsightCard({ isPartner, partnerName }: { isPartner: boolean; partnerName: string }) {
  const { user } = useAuth();
  const [res, setRes] = useState<InsightResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const uid = user && !user.isDemo ? user.uid : null;

  useEffect(() => {
    if (!uid || !aiConfigured) return;
    let alive = true;
    fetchInsight(uid)
      .then((r) => alive && setRes(r))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [uid]);

  if (!uid || !aiConfigured) return null;
  if (res?.status === 'unavailable' || res?.status === 'noshare') return null;

  const title = isPartner ? `AIからのヒント（${partnerName || 'パートナー'}さんへの接し方）` : 'AIからのヒント';
  let body;
  if (failed || res?.status === 'error') {
    body = <p className="muted" style={{ margin: 0 }}>いまはヒントを作れませんでした。しばらくしてから開き直してください。</p>;
  } else if (!res) {
    body = (
      <div className="row" style={{ gap: 8 }}>
        <Spinner small /> <span className="muted small">分析中…</span>
      </div>
    );
  } else if (res.status === 'disabled') {
    body = isPartner ? (
      <p className="muted" style={{ margin: 0 }}>相手が設定で「AI分析」をオンにすると、記録にもとづいたヒントが表示されます。</p>
    ) : (
      <p className="muted" style={{ margin: 0 }}>
        設定で「AI分析」をオンにすると、記録の傾向から自分とパートナー向けのヒントを表示します。{' '}
        <Link to="/settings">設定へ</Link>
      </p>
    );
  } else if (res.status === 'nodata') {
    body = <p className="muted" style={{ margin: 0 }}>体調や気分の記録がたまると、ヒントが表示されます。</p>;
  } else if (res.status === 'ok') {
    body = (
      <div className="stack" style={{ gap: 8 }}>
        <p style={{ margin: 0, fontWeight: 600 }}>{res.advice.summary}</p>
        <ul className="ai-tips">
          {res.advice.tips.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </div>
    );
  } else {
    return null;
  }
  return (
    <Card title={title} icon={<Wand2 aria-hidden />} className="ai-card">
      {body}
      <p className="small faint" style={{ margin: '8px 0 0' }}>
        AIによる参考情報です。医療的な判断には使えません。
      </p>
    </Card>
  );
}

/** 設定: AI 分析のオン/オフ（記録する人のみ） */
export function AiConsentSection() {
  const { user } = useAuth();
  const { show } = useFeedback();
  const [state, setState] = useState<{ enabled: boolean; available: boolean } | null>(null);
  const [error, setError] = useState(false);
  const [confirmOn, setConfirmOn] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const uid = user && !user.isDemo ? user.uid : null;

  useEffect(() => {
    if (!uid || !aiConfigured) return;
    getAiConsent()
      .then(setState)
      .catch(() => setError(true));
  }, [uid]);

  if (!uid || !aiConfigured) {
    return (
      <Card>
        <p className="muted small" style={{ margin: 0 }}>AI分析はデモモードでは利用できません。</p>
      </Card>
    );
  }

  return (
    <Card>
      <div className="row between">
        <div>
          <strong>AI分析を使う</strong>
          <div className="small muted">記録の傾向から、自分とパートナー向けのヒントを1日1回作ります</div>
        </div>
        {state ? (
          <Switch
            label="AI分析を使う"
            checked={state.enabled}
            disabled={!state.available && !state.enabled}
            onChange={(v) => (v ? setConfirmOn(true) : setConfirmOff(true))}
          />
        ) : error ? null : (
          <Spinner small />
        )}
      </div>
      {error ? <Banner kind="warn">AI分析サーバーに接続できませんでした。</Banner> : null}
      {state && !state.available ? (
        <p className="small muted" style={{ margin: '8px 0 0' }}>現在、AI分析は準備中のため利用できません。</p>
      ) : null}

      <ConfirmSheet
        open={confirmOn}
        title="AI分析をオンにしますか？"
        confirmLabel="同意してオンにする"
        onClose={() => setConfirmOn(false)}
        onConfirm={async () => {
          await setAiConsent(true);
          setState((s) => (s ? { ...s, enabled: true } : s));
          show('AI分析をオンにしました');
        }}
        message={
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            <li>直近60日の記録（体調・気分・周期の段階）を、AIサービス提供者（Anthropic社）に送って分析します。</li>
            <li>パートナーと連携中は、共有している項目だけを使います。</li>
            <li>名前・メールアドレス・メモ・日付は送りません。</li>
            <li>結果は自分とパートナーのホームに表示されます。</li>
            <li>いつでもオフにでき、オフにすると分析結果も削除されます。</li>
          </ul>
        }
      />
      <ConfirmSheet
        open={confirmOff}
        title="AI分析をオフにしますか？"
        confirmLabel="オフにする"
        onClose={() => setConfirmOff(false)}
        onConfirm={async () => {
          await setAiConsent(false);
          setState((s) => (s ? { ...s, enabled: false } : s));
          show('AI分析をオフにしました');
        }}
        message="保存済みの分析結果も削除されます。パートナーの画面にも表示されなくなります。"
      />
    </Card>
  );
}
