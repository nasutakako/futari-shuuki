import { AppError } from './repository';

/** Firebase のエラーを利用者向けの日本語メッセージに変換する（詳細はログに出さない） */
export function toAppError(e: unknown, fallback = 'エラーが発生しました。時間をおいて再度お試しください。'): AppError {
  if (e instanceof AppError) return e;
  const code = typeof e === 'object' && e && 'code' in e ? String((e as { code: unknown }).code) : 'unknown';
  const map: Record<string, string> = {
    'permission-denied': 'この操作を行う権限がありません。',
    unavailable: 'サーバーに接続できません。通信環境を確認してください。',
    'failed-precondition': '操作を完了できませんでした。ページを再読み込みしてください。',
    'deadline-exceeded': '通信がタイムアウトしました。',
    'resource-exhausted': '利用上限に達しました。時間をおいて再度お試しください。',
    'auth/popup-closed-by-user': 'ログインがキャンセルされました。',
    'auth/cancelled-popup-request': 'ログインがキャンセルされました。',
    'auth/popup-blocked': 'ポップアップがブロックされました。ブラウザの設定を確認してください。',
    'auth/network-request-failed': '通信に失敗しました。通信環境を確認してください。',
    'auth/invalid-credential': 'メールアドレスまたはパスワードが正しくありません。',
    'auth/invalid-email': 'メールアドレスの形式が正しくありません。',
    'auth/user-not-found': 'メールアドレスまたはパスワードが正しくありません。',
    'auth/wrong-password': 'メールアドレスまたはパスワードが正しくありません。',
    'auth/email-already-in-use': 'このメールアドレスはすでに登録されています。',
    'auth/weak-password': 'パスワードは8文字以上で設定してください。',
    'auth/too-many-requests': '試行回数が多すぎます。しばらくしてから再度お試しください。',
    'auth/requires-recent-login': '安全のため、一度ログアウトしてもう一度ログインし、5分以内に操作してください。',
    'auth/operation-not-allowed': 'このログイン方法は現在利用できません。',
    'auth/unauthorized-domain': 'このドメインからのログインは許可されていません（Firebase の承認済みドメイン設定を確認してください）。',
  };
  return new AppError(map[code] ?? fallback, code);
}
