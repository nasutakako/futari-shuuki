/**
 * Google / Firebase 認証まわり
 * - Firebase ID トークンの検証（アプリからの通知依頼の送信者確認）
 * - サービスアカウントによる Firestore REST API 用アクセストークン取得
 */
import { b64urlDecode, b64urlEncode, utf8 } from './encoding';

const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

let jwksCache: { keys: JsonWebKey[]; expires: number } | null = null;

async function getJwks(fetchImpl: typeof fetch): Promise<JsonWebKey[]> {
  if (jwksCache && jwksCache.expires > Date.now()) return jwksCache.keys;
  const res = await fetchImpl(JWKS_URL);
  if (!res.ok) throw new Error('failed to fetch JWKS');
  const json = (await res.json()) as { keys: JsonWebKey[] };
  const maxAge = /max-age=(\d+)/.exec(res.headers.get('cache-control') ?? '')?.[1];
  jwksCache = { keys: json.keys, expires: Date.now() + (maxAge ? Number(maxAge) * 1000 : 3600_000) };
  return json.keys;
}

export class AuthError extends Error {}

/** Firebase ID トークンを検証し uid を返す */
export async function verifyIdToken(token: string, projectId: string, fetchImpl: typeof fetch = fetch, nowSec = Math.floor(Date.now() / 1000)): Promise<string> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new AuthError('malformed token');
  let header: { alg?: string; kid?: string };
  let payload: { aud?: string; iss?: string; sub?: string; exp?: number; iat?: number; auth_time?: number };
  try {
    header = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[0])));
    payload = JSON.parse(new TextDecoder().decode(b64urlDecode(parts[1])));
  } catch {
    throw new AuthError('malformed token');
  }
  if (header.alg !== 'RS256' || !header.kid) throw new AuthError('unsupported token');
  const jwk = (await getJwks(fetchImpl)).find((k) => (k as { kid?: string }).kid === header.kid);
  if (!jwk) throw new AuthError('unknown key');
  const key = await crypto.subtle.importKey('jwk', { ...jwk, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlDecode(parts[2]), utf8(`${parts[0]}.${parts[1]}`));
  if (!ok) throw new AuthError('bad signature');
  if (payload.aud !== projectId || payload.iss !== `https://securetoken.google.com/${projectId}`) throw new AuthError('wrong audience');
  if (!payload.exp || payload.exp < nowSec - 60) throw new AuthError('expired');
  if (!payload.iat || payload.iat > nowSec + 300) throw new AuthError('issued in future');
  if (!payload.sub || payload.sub.length > 128) throw new AuthError('no subject');
  return payload.sub;
}

export interface ServiceAccount {
  client_email: string;
  private_key: string;
}

let tokenCache: { token: string; expires: number } | null = null;

function pemToPkcs8(pem: string): Uint8Array<ArrayBuffer> {
  const body = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  return b64urlDecode(body.replace(/\+/g, '-').replace(/\//g, '_'));
}

/** サービスアカウントで OAuth アクセストークンを取得（Firestore 用） */
export async function getAccessToken(sa: ServiceAccount, fetchImpl: typeof fetch = fetch): Promise<string> {
  if (tokenCache && tokenCache.expires > Date.now() + 60_000) return tokenCache.token;
  const now = Math.floor(Date.now() / 1000);
  const header = b64urlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64urlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/datastore',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    }),
  );
  const key = await crypto.subtle.importKey('pkcs8', pemToPkcs8(sa.private_key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, utf8(`${header}.${claims}`));
  const res = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${header}.${claims}.${b64urlEncode(sig)}`,
  });
  if (!res.ok) throw new Error(`token exchange failed: ${res.status}`);
  const json = (await res.json()) as { access_token: string; expires_in: number };
  tokenCache = { token: json.access_token, expires: Date.now() + json.expires_in * 1000 };
  return json.access_token;
}
