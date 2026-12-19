import { aiConfigured, setAiConsent } from '../lib/aiClient';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  EmailAuthProvider,
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  deleteUser,
  onAuthStateChanged,
  reauthenticateWithCredential,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut as fbSignOut,
  type User,
} from 'firebase/auth';
import { appMode, getFirebase } from '../config/firebase';
import { toAppError } from '../data/errors';
import { getRepository } from '../data';
import { clearAppLocalState } from './localState';
import { disablePush } from '../lib/pushClient';

export interface AppUser {
  uid: string;
  displayName: string;
  email: string | null;
  providers: string[];
  isDemo: boolean;
}

interface AuthValue {
  user: AppUser | null;
  initializing: boolean;
  signInWithGoogle(): Promise<void>;
  signInWithEmail(email: string, password: string): Promise<void>;
  signUpWithEmail(email: string, password: string): Promise<void>;
  resetPassword(email: string): Promise<void>;
  signOut(): Promise<void>;
  /** 再認証 → 全データ削除 → 認証アカウント削除 */
  deleteAccount(password?: string): Promise<void>;
}

const RECENT_LOGIN_MS = 4.5 * 60 * 1000;

const AuthContext = createContext<AuthValue | null>(null);

const DEMO_USER: AppUser = { uid: 'demo-user', displayName: '', email: null, providers: [], isDemo: true };

function toAppUser(u: User): AppUser {
  return {
    uid: u.uid,
    displayName: u.displayName ?? '',
    email: u.email,
    providers: u.providerData.map((p) => p.providerId),
    isDemo: false,
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AppUser | null>(appMode === 'demo' ? DEMO_USER : null);
  const [initializing, setInitializing] = useState(appMode !== 'demo');

  useEffect(() => {
    if (appMode === 'demo') return;
    const { auth } = getFirebase();
    return onAuthStateChanged(auth, (u) => {
      setUser(u ? toAppUser(u) : null);
      setInitializing(false);
    });
  }, []);

  const signInWithGoogle = useCallback(async () => {
    const { auth } = getFirebase();
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try {
      await signInWithPopup(auth, provider);
    } catch (e) {
      const err = toAppError(e, 'ログインに失敗しました。');
      // ポップアップが使えない環境（一部のアプリ内ブラウザ等）ではリダイレクトで再試行
      if (err.code === 'auth/popup-blocked' || err.code === 'auth/operation-not-supported-in-this-environment') {
        await signInWithRedirect(auth, provider);
        return;
      }
      throw err;
    }
  }, []);

  const signInWithEmail = useCallback(async (email: string, password: string) => {
    try {
      await signInWithEmailAndPassword(getFirebase().auth, email.trim(), password);
    } catch (e) {
      throw toAppError(e, 'ログインに失敗しました。');
    }
  }, []);

  const signUpWithEmail = useCallback(async (email: string, password: string) => {
    if (password.length < 8) throw toAppError({ code: 'auth/weak-password' });
    try {
      await createUserWithEmailAndPassword(getFirebase().auth, email.trim(), password);
    } catch (e) {
      throw toAppError(e, '登録に失敗しました。');
    }
  }, []);

  const resetPassword = useCallback(async (email: string) => {
    try {
      await sendPasswordResetEmail(getFirebase().auth, email.trim());
    } catch (e) {
      const err = toAppError(e);
      // アカウントの存在有無を推測されないよう、未登録でも成功として扱う
      if (err.code === 'auth/user-not-found') return;
      throw err;
    }
  }, []);

  const signOut = useCallback(async () => {
    const repo = getRepository();
    if (appMode === 'demo') return;
    if (user) {
      // この端末にプッシュ通知が届かないよう、購読も解除する
      await disablePush(user.uid).catch(() => undefined);
      clearAppLocalState(user.uid);
    }
    await fbSignOut(getFirebase().auth).catch(() => undefined);
    // 端末に残るキャッシュ（IndexedDB）を消去し、初期状態から読み込み直す
    await repo.clearLocalCache();
    window.location.replace(window.location.pathname);
  }, [user]);

  const deleteAccount = useCallback(
    async (password?: string) => {
      const repo = getRepository();
      if (appMode === 'demo') {
        await repo.deleteAllUserData('demo-user');
        clearAppLocalState('demo-user');
        window.location.replace(window.location.pathname);
        return;
      }
      const { auth } = getFirebase();
      const current = auth.currentUser;
      if (!current) throw toAppError({ code: 'auth/requires-recent-login' });
      // 削除前に本人確認（第三者による端末操作での削除を防ぎ、deleteUser の「直近のログイン」要件も満たす）
      const isPassword = current.providerData.some((p) => p.providerId === 'password');
      if (isPassword) {
        try {
          if (!password) throw toAppError({ code: 'auth/invalid-credential' });
          await reauthenticateWithCredential(current, EmailAuthProvider.credential(current.email ?? '', password));
        } catch (e) {
          throw toAppError(e, '本人確認に失敗しました。');
        }
      } else {
        // Google: iPhone の Safari ではポップアップでの再認証が戻ってこないことがあるため、
        // 直近（5分以内）にログインしていることを本人確認とする。古ければログインし直してもらう。
        const authTime = Date.parse((await current.getIdTokenResult()).authTime);
        if (!(Date.now() - authTime < RECENT_LOGIN_MS)) {
          throw toAppError({ code: 'auth/requires-recent-login' });
        }
      }
      await disablePush(current.uid).catch(() => undefined);
      // AI 分析の同意と結果（サーバー側のみに保存）も削除
      if (aiConfigured) await setAiConsent(false).catch(() => undefined);
      await repo.deleteAllUserData(current.uid);
      try {
        await deleteUser(current);
      } catch (e) {
        throw toAppError(e, 'アカウントの削除に失敗しました。');
      }
      clearAppLocalState(current.uid);
      await repo.clearLocalCache();
      window.location.replace(window.location.pathname);
    },
    [],
  );

  const value = useMemo<AuthValue>(
    () => ({ user, initializing, signInWithGoogle, signInWithEmail, signUpWithEmail, resetPassword, signOut, deleteAccount }),
    [user, initializing, signInWithGoogle, signInWithEmail, signUpWithEmail, resetPassword, signOut, deleteAccount],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const v = useContext(AuthContext);
  if (!v) throw new Error('useAuth must be used within AuthProvider');
  return v;
}
