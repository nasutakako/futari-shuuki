/**
 * 招待コード
 *
 * - 紛らわしい文字（0/O, 1/I/L など）を除いた 31 文字から 12 文字を暗号学的乱数で生成（約 59 bit）
 * - データベースにはコードそのものではなく SHA-256 ハッシュをドキュメント ID として保存する
 *   （DB の内容を見てもコードは分からず、総当たりは 2^59 通りの推測が必要）
 * - 有効期限と使用回数は Firestore Security Rules 側でも検証する
 */
export const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const CODE_LENGTH = 12;
export const INVITE_TTL_MS = 24 * 60 * 60 * 1000;
export const INVITE_MAX_USES = 1;

export function generateInviteCode(random: (n: number) => Uint8Array = secureRandom): string {
  const out: string[] = [];
  // 偏りを避けるため、alphabet 長の倍数を超える値は棄却する
  const limit = 256 - (256 % CODE_ALPHABET.length);
  while (out.length < CODE_LENGTH) {
    const bytes = random(CODE_LENGTH * 2);
    for (const b of bytes) {
      if (b < limit && out.length < CODE_LENGTH) out.push(CODE_ALPHABET[b % CODE_ALPHABET.length]);
    }
  }
  return out.join('');
}

function secureRandom(n: number): Uint8Array {
  const arr = new Uint8Array(n);
  crypto.getRandomValues(arr);
  return arr;
}

/** 入力された文字列をコード形式に正規化（全角→半角、大文字化、ハイフン・空白除去） */
export function normalizeInviteCode(input: string): string {
  return input
    .replace(/[０-９Ａ-Ｚａ-ｚ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .toUpperCase()
    .replace(/[\s\-‐－ー―]/g, '')
    .slice(0, 64);
}

export function isValidInviteCode(code: string): boolean {
  if (code.length !== CODE_LENGTH) return false;
  for (const c of code) if (!CODE_ALPHABET.includes(c)) return false;
  return true;
}

export function formatInviteCode(code: string): string {
  return code.replace(/(.{4})(?=.)/g, '$1-');
}

export async function hashInviteCode(code: string): Promise<string> {
  const data = new TextEncoder().encode(`futari-invite:v1:${code}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
