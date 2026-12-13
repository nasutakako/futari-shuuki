/** パートナー連携（招待コードの発行・入力、承認、共有項目、解除） */
import { useEffect, useState } from 'react';
import { Copy, KeyRound, ShieldCheck, Unlink, UserCheck } from 'lucide-react';
import { useAppData } from '../state/appData';
import { useFeedback, useOnline } from './feedback';
import { Banner, Button, Card, ConfirmSheet, Switch } from './ui';
import { CODE_LENGTH, formatInviteCode, isValidInviteCode, normalizeInviteCode } from '../lib/inviteCode';
import { formatDateTimeJa } from '../lib/date';
import { DEFAULT_SCOPES, type Share, type ShareScopes } from '../data';
import { readLocal, writeLocal } from '../state/localState';

const SCOPE_ITEMS: { key: keyof ShareScopes; label: string; desc: string }[] = [
  { key: 'periods', label: '生理日・予測', desc: '生理の記録、予定日、排卵予測日、周期の段階' },
  { key: 'symptoms', label: '経血量・症状', desc: '経血量、腹痛・頭痛・腰痛・眠気・倦怠感' },
  { key: 'mood', label: '気分・食欲', desc: '気分の変化、食欲' },
  { key: 'memo', label: 'メモ', desc: '自由記述のメモ' },
];

function ScopeEditor({ value, onChange, disabled }: { value: ShareScopes; onChange: (s: ShareScopes) => void; disabled?: boolean }) {
  return (
    <div className="list">
      {SCOPE_ITEMS.map((it) => (
        <div key={it.key} className="list-item">
          <span className="grow">
            {it.label}
            <span className="desc">{it.desc}</span>
          </span>
          <Switch label={`${it.label}を共有`} checked={value[it.key]} disabled={disabled} onChange={(v) => onChange({ ...value, [it.key]: v })} />
        </div>
      ))}
    </div>
  );
}

// ---------------- 記録する人 ----------------
export function RecorderPartnerSection() {
  const { repo, uid, ownShare, invites, profile } = useAppData();
  const online = useOnline();
  const { show } = useFeedback();
  const [issued, setIssued] = useState<{ code: string; expiresAt: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [scopes, setScopes] = useState<ShareScopes>(DEFAULT_SCOPES);
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const [confirmReject, setConfirmReject] = useState(false);

  useEffect(() => {
    if (ownShare?.status === 'active') setScopes(ownShare.scopes);
  }, [ownShare?.status, ownShare?.scopes]);

  const validInvites = invites.filter((i) => i.expiresAt > Date.now() && i.useCount < i.maxUses);

  if (!repo.supportsSharing) {
    return <Banner>デモモードではパートナー共有を利用できません。Firebase を設定した本番モードで利用できます。</Banner>;
  }

  const issue = async () => {
    setBusy(true);
    try {
      // 古い招待は無効化してから新しく発行
      await Promise.all(invites.map((i) => repo.revokeInvite(uid, i.id).catch(() => undefined)));
      const res = await repo.createInvite(uid, profile?.displayName ?? '');
      setIssued(res);
    } catch (e) {
      show(e instanceof Error ? e.message : '発行に失敗しました。', 'error');
    } finally {
      setBusy(false);
    }
  };

  // 承認待ち
  if (ownShare?.status === 'pending') {
    return (
      <Card title="連携の申請があります" icon={<UserCheck aria-hidden />}>
        <div className="stack">
          <p style={{ margin: 0 }}>
            <strong>{ownShare.partnerName || '（名前未設定）'}</strong> さんから連携の申請が届いています。共有する項目を選んで承認してください。
          </p>
          <p className="small muted" style={{ margin: 0 }}>
            心当たりがない場合は拒否してください。申請日時: {formatDateTimeJa(ownShare.createdAt)}
          </p>
          <ScopeEditor value={scopes} onChange={setScopes} />
          <Button
            variant="primary"
            block
            loading={busy}
            disabled={!online}
            onClick={async () => {
              setBusy(true);
              try {
                await repo.approveShare(uid, scopes, profile?.displayName ?? '');
                setIssued(null);
                show('共有を開始しました');
              } catch (e) {
                show(e instanceof Error ? e.message : '承認に失敗しました。', 'error');
              } finally {
                setBusy(false);
              }
            }}
          >
            承認して共有を開始
          </Button>
          <Button variant="ghost" block onClick={() => setConfirmReject(true)} disabled={busy || !online}>
            拒否する
          </Button>
        </div>
        <ConfirmSheet
          open={confirmReject}
          title="申請を拒否しますか？"
          message="この申請を削除します。相手には何も共有されません。"
          confirmLabel="拒否する"
          danger
          onClose={() => setConfirmReject(false)}
          onConfirm={async () => {
            await repo.deleteShare(uid);
            show('申請を拒否しました');
          }}
        />
      </Card>
    );
  }

  // 連携中
  if (ownShare?.status === 'active') {
    const changed = SCOPE_ITEMS.some((it) => scopes[it.key] !== ownShare.scopes[it.key]);
    return (
      <Card title="パートナーと連携中" icon={<ShieldCheck aria-hidden />}>
        <div className="stack">
          <p style={{ margin: 0 }}>
            <strong>{ownShare.partnerName || '（名前未設定）'}</strong> さんに共有しています。
            <span className="small muted" style={{ display: 'block' }}>
              連携開始: {formatDateTimeJa(ownShare.approvedAt)}
            </span>
          </p>
          <div className="small muted">共有する項目（パートナーは閲覧のみ）</div>
          <ScopeEditor value={scopes} onChange={setScopes} disabled={!online} />
          {changed ? (
            <Button
              variant="primary"
              block
              loading={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await repo.updateScopes(uid, scopes);
                  show('共有項目を更新しました');
                } catch (e) {
                  show(e instanceof Error ? e.message : '更新に失敗しました。', 'error');
                } finally {
                  setBusy(false);
                }
              }}
            >
              共有項目を保存
            </Button>
          ) : null}
          <Button variant="danger" block onClick={() => setConfirmUnlink(true)} disabled={!online}>
            <Unlink aria-hidden /> 連携を解除
          </Button>
        </div>
        <ConfirmSheet
          open={confirmUnlink}
          title="連携を解除しますか？"
          message="解除するとすぐに、パートナーはあなたの記録を一切閲覧できなくなります。再度共有するには新しい招待コードが必要です。"
          confirmLabel="解除する"
          danger
          onClose={() => setConfirmUnlink(false)}
          onConfirm={async () => {
            await repo.deleteShare(uid);
            show('連携を解除しました');
          }}
        />
      </Card>
    );
  }

  // 未連携: 招待コードの発行
  return (
    <Card title="パートナーを招待" icon={<KeyRound aria-hidden />}>
      <div className="stack">
        <p className="small muted" style={{ margin: 0 }}>
          招待コードを相手に伝え、相手のアプリで入力してもらいます。申請が届いたら、あなたが承認するまで共有は始まりません。コードは24時間有効・1回限りです。
        </p>
        {issued && issued.expiresAt > Date.now() && validInvites.length > 0 ? (
          <>
            <div className="code-display" aria-label="招待コード">
              {formatInviteCode(issued.code)}
            </div>
            <div className="small muted center">有効期限: {formatDateTimeJa(issued.expiresAt)}</div>
            <Button
              variant="outline"
              block
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(formatInviteCode(issued.code));
                  show('コピーしました');
                } catch {
                  show('コピーできませんでした。手動で入力してください。', 'error');
                }
              }}
            >
              <Copy aria-hidden /> コードをコピー
            </Button>
            <p className="small faint" style={{ margin: 0 }}>
              コードは画面を閉じると再表示できません。紛失した場合は新しく発行してください（古いコードは無効になります）。
            </p>
          </>
        ) : validInvites.length > 0 ? (
          <Banner>有効な招待コードが発行済みです（{formatDateTimeJa(validInvites[0].expiresAt)}まで）。コードを紛失した場合は再発行してください。</Banner>
        ) : null}
        <Button variant={issued ? 'ghost' : 'primary'} block loading={busy} disabled={!online} onClick={issue}>
          {validInvites.length ? '招待コードを再発行' : '招待コードを発行'}
        </Button>
        {validInvites.length ? (
          <Button
            variant="ghost"
            small
            onClick={async () => {
              await Promise.all(validInvites.map((i) => repo.revokeInvite(uid, i.id).catch(() => undefined)));
              setIssued(null);
              show('招待コードを無効にしました');
            }}
          >
            発行済みのコードを無効にする
          </Button>
        ) : null}
      </div>
    </Card>
  );
}

// ---------------- パートナー ----------------
const ATTEMPT_WINDOW_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;

export function PartnerLinkSection() {
  const { repo, uid, partnerShares, profile } = useAppData();
  const online = useOnline();
  const { show } = useFeedback();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unlinkTarget, setUnlinkTarget] = useState<Share | null>(null);

  if (!repo.supportsSharing) {
    return <Banner>デモモードではパートナー共有を利用できません。</Banner>;
  }

  const submit = async () => {
    setError(null);
    // 端末側でも試行回数を制限（総当たり対策の補助。主対策はコードの十分な長さとサーバー側の検証）
    const now = Date.now();
    const attempts = readLocal<number[]>(uid, 'inviteAttempts', []).filter((t) => now - t < ATTEMPT_WINDOW_MS);
    if (attempts.length >= MAX_ATTEMPTS) {
      setError('試行回数が上限に達しました。10分ほど待ってから再度お試しください。');
      return;
    }
    const normalized = normalizeInviteCode(code);
    if (!isValidInviteCode(normalized)) {
      setError(`招待コードは${CODE_LENGTH}文字です（ハイフンは不要）。`);
      return;
    }
    setBusy(true);
    try {
      const res = await repo.redeemInvite(uid, profile?.displayName ?? '', normalized);
      writeLocal(uid, 'inviteAttempts', []);
      setCode('');
      show(`${res.ownerName || '相手'}さんに連携を申請しました。承認をお待ちください。`);
    } catch (e) {
      writeLocal(uid, 'inviteAttempts', [...attempts, now]);
      setError(e instanceof Error ? e.message : '連携に失敗しました。');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      {partnerShares.map((s) => (
        <Card key={s.ownerUid} title={s.status === 'active' ? '連携中' : '承認待ち'} icon={s.status === 'active' ? <ShieldCheck aria-hidden /> : <UserCheck aria-hidden />}>
          <div className="stack">
            <p style={{ margin: 0 }}>
              <strong>{s.ownerName || '（名前未設定）'}</strong> さん
              <span className="small muted" style={{ display: 'block' }}>
                {s.status === 'active'
                  ? `共有中の項目: ${SCOPE_ITEMS.filter((it) => s.scopes[it.key]).map((it) => it.label).join('、') || 'なし'}`
                  : '相手が承認すると共有が始まります。'}
              </span>
            </p>
            <Button variant="danger" small onClick={() => setUnlinkTarget(s)} disabled={!online}>
              <Unlink aria-hidden /> {s.status === 'active' ? '連携を解除' : '申請を取り消す'}
            </Button>
          </div>
        </Card>
      ))}

      {partnerShares.length === 0 ? (
        <Card title="招待コードを入力" icon={<KeyRound aria-hidden />}>
          <div className="stack">
            <p className="small muted" style={{ margin: 0 }}>
              相手のアプリの「設定 → パートナー連携」で発行された招待コードを入力してください。
            </p>
            <input
              className="input code-input"
              aria-label="招待コード"
              placeholder="XXXX-XXXX-XXXX"
              value={code}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={20}
              onChange={(e) => setCode(e.target.value)}
            />
            {error ? <Banner kind="danger">{error}</Banner> : null}
            <Button variant="primary" block loading={busy} disabled={!online || !code.trim()} onClick={submit}>
              連携を申請
            </Button>
          </div>
        </Card>
      ) : null}

      <ConfirmSheet
        open={!!unlinkTarget}
        title={unlinkTarget?.status === 'active' ? '連携を解除しますか？' : '申請を取り消しますか？'}
        message="解除後は相手の記録を閲覧できなくなります。再度連携するには新しい招待コードが必要です。"
        confirmLabel="解除する"
        danger
        onClose={() => setUnlinkTarget(null)}
        onConfirm={async () => {
          if (!unlinkTarget) return;
          await repo.deleteShare(unlinkTarget.ownerUid);
          show('連携を解除しました');
        }}
      />
    </div>
  );
}
