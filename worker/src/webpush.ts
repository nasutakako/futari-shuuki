/**
 * Web Push 送信（RFC 8030 / RFC 8291 aes128gcm / RFC 8292 VAPID）
 * 外部ライブラリを使わず WebCrypto のみで実装（Cloudflare Workers・Node で動作）。
 * ペイロードは端末ごとの鍵で暗号化され、Push サービス（Apple / Google / Mozilla）からは読めない。
 */
import { b64urlDecode, b64urlEncode, concat, utf8 } from './encoding';

export interface PushSubscriptionKeys {
  endpoint: string;
  p256dh: string; // base64url, 65 bytes
  auth: string; // base64url, 16 bytes
}

export interface VapidKeys {
  publicKey: string; // base64url, 65 bytes (uncompressed P-256)
  privateKey: string; // base64url, 32 bytes (d)
  subject: string; // mailto: または https: URL
}

async function hmac(key: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}

/** RFC 8291 に従いペイロードを暗号化し、リクエストボディを返す */
export async function encryptPayload(
  sub: Pick<PushSubscriptionKeys, 'p256dh' | 'auth'>,
  payload: Uint8Array<ArrayBuffer>,
  opts: { salt?: Uint8Array<ArrayBuffer>; asKeyPair?: CryptoKeyPair } = {},
): Promise<Uint8Array<ArrayBuffer>> {
  const uaPublic = b64urlDecode(sub.p256dh);
  const authSecret = b64urlDecode(sub.auth);
  if (uaPublic.length !== 65 || authSecret.length !== 16) throw new Error('invalid subscription keys');

  const asKeys =
    opts.asKeyPair ?? ((await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', asKeys.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, asKeys.privateKey, 256));

  // IKM = HKDF(auth_secret, ecdh_secret, "WebPush: info" || 0x00 || ua_public || as_public, 32)
  const prkKey = await hmac(authSecret, ecdhSecret);
  const keyInfo = concat(utf8('WebPush: info'), new Uint8Array([0]), uaPublic, asPublic, new Uint8Array([1]));
  const ikm = await hmac(prkKey, keyInfo);

  const salt = opts.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, concat(utf8('Content-Encoding: aes128gcm'), new Uint8Array([0, 1])))).slice(0, 16);
  const nonce = (await hmac(prk, concat(utf8('Content-Encoding: nonce'), new Uint8Array([0, 1])))).slice(0, 12);

  const plaintext = concat(payload, new Uint8Array([2])); // 最終レコード区切り
  const aesKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, plaintext));

  const rs = 4096;
  const header = concat(salt, new Uint8Array([(rs >>> 24) & 255, (rs >>> 16) & 255, (rs >>> 8) & 255, rs & 255, 65]), asPublic);
  return concat(header, ciphertext);
}

/** VAPID の Authorization ヘッダ値を作る */
export async function vapidAuthorization(endpoint: string, vapid: VapidKeys, nowSec = Math.floor(Date.now() / 1000)): Promise<string> {
  const pub = b64urlDecode(vapid.publicKey);
  if (pub.length !== 65) throw new Error('invalid VAPID public key');
  const jwk: JsonWebKey = {
    kty: 'EC',
    crv: 'P-256',
    x: b64urlEncode(pub.slice(1, 33)),
    y: b64urlEncode(pub.slice(33, 65)),
    d: vapid.privateKey,
    ext: true,
  };
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const header = b64urlEncode(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64urlEncode(
    JSON.stringify({ aud: new URL(endpoint).origin, exp: nowSec + 12 * 3600, sub: vapid.subject }),
  );
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8(`${header}.${claims}`));
  return `vapid t=${header}.${claims}.${b64urlEncode(sig)}, k=${vapid.publicKey}`;
}

export interface PushMessage {
  title: string;
  body: string;
  tag: string;
}

export type SendResult = 'ok' | 'gone' | 'error';

/** 1 端末に送信。410/404 は購読が無効（削除対象）として 'gone' を返す */
export async function sendPush(
  sub: PushSubscriptionKeys,
  message: PushMessage,
  vapid: VapidKeys,
  fetchImpl: typeof fetch = fetch,
): Promise<SendResult> {
  let url: URL;
  try {
    url = new URL(sub.endpoint);
  } catch {
    return 'gone';
  }
  if (url.protocol !== 'https:') return 'gone';
  const body = await encryptPayload(sub, utf8(JSON.stringify(message)));
  const res = await fetchImpl(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidAuthorization(sub.endpoint, vapid),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(24 * 3600),
      Urgency: 'normal',
    },
    body,
  });
  if (res.status === 404 || res.status === 410) return 'gone';
  return res.ok ? 'ok' : 'error';
}
