import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../state/auth';
import { Banner, Button } from '../components/ui';
import { OfflineBanner } from '../components/feedback';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden width="18" height="18">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

export function LoginPage() {
  const { signInWithGoogle, signInWithEmail, signUpWithEmail, resetPassword } = useAuth();
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [showEmail, setShowEmail] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    setInfo(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'エラーが発生しました。');
    } finally {
      setBusy(null);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!EMAIL_RE.test(email.trim())) return setError('メールアドレスの形式が正しくありません。');
    if (mode === 'signup' && password.length < 8) return setError('パスワードは8文字以上で設定してください。');
    if (!password) return setError('パスワードを入力してください。');
    void run('email', () => (mode === 'signin' ? signInWithEmail(email, password) : signUpWithEmail(email, password)));
  };

  return (
    <main className="page no-nav">
      <OfflineBanner />
      <div className="brand">
        <img src={`${import.meta.env.BASE_URL}icons/icon-192.png`} alt="" />
        <h1>ふたり周期</h1>
        <p className="muted" style={{ margin: 0 }}>
          ふたりで、からだのリズムをやさしく共有。
        </p>
      </div>

      <div className="stack">
        {error ? <Banner kind="danger">{error}</Banner> : null}
        {info ? <Banner>{info}</Banner> : null}

        <Button block variant="outline" loading={busy === 'google'} disabled={!!busy} onClick={() => run('google', signInWithGoogle)}>
          <GoogleMark /> Google でログイン
        </Button>

        {!showEmail ? (
          <Button block variant="ghost" onClick={() => setShowEmail(true)}>
            メールアドレスでログイン
          </Button>
        ) : (
          <>
            <div className="divider">メールアドレス</div>
            <form className="stack" onSubmit={submit} noValidate>
              <div className="field">
                <label htmlFor="email">メールアドレス</label>
                <input id="email" className="input" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} />
              </div>
              <div className="field">
                <label htmlFor="password">パスワード{mode === 'signup' ? '（8文字以上）' : ''}</label>
                <input
                  id="password"
                  className="input"
                  type="password"
                  autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  maxLength={128}
                />
              </div>
              <Button type="submit" variant="primary" block loading={busy === 'email'} disabled={!!busy}>
                {mode === 'signin' ? 'ログイン' : '新規登録'}
              </Button>
              <div className="row between small">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMode(mode === 'signin' ? 'signup' : 'signin')}>
                  {mode === 'signin' ? '新規登録はこちら' : 'ログインはこちら'}
                </button>
                {mode === 'signin' ? (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={!!busy}
                    onClick={() => {
                      if (!EMAIL_RE.test(email.trim())) return setError('パスワード再設定にはメールアドレスを入力してください。');
                      void run('reset', async () => {
                        await resetPassword(email);
                        setInfo('登録されている場合、パスワード再設定用のメールを送信しました。');
                      });
                    }}
                  >
                    パスワードを忘れた
                  </button>
                ) : null}
              </div>
            </form>
          </>
        )}

        <p className="small muted center" style={{ marginTop: 16 }}>
          続行すると<Link to="/terms">利用規約</Link>と<Link to="/privacy">プライバシーポリシー</Link>に同意したものとみなします。
        </p>
      </div>
    </main>
  );
}
