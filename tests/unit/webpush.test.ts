import { describe, expect, it } from 'vitest';
import { createECDH, createVerify, randomBytes } from 'node:crypto';
import * as eceMod from 'http_ece';
const ece = ((eceMod as unknown as { default?: unknown }).default ?? eceMod) as { decrypt: (b: Buffer, o: unknown) => Buffer };
import { encryptPayload, vapidAuthorization, sendPush } from '../../worker/src/webpush';
import { b64urlDecode, b64urlEncode } from '../../worker/src/encoding';

function makeSubscriber() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return {
    ecdh,
    keys: { p256dh: b64urlEncode(ecdh.getPublicKey()), auth: b64urlEncode(auth) },
    auth,
  };
}

function makeVapid() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return { publicKey: b64urlEncode(ecdh.getPublicKey()), privateKey: b64urlEncode(ecdh.getPrivateKey()), subject: 'mailto:test@example.com' };
}

describe('Web Push', () => {
  it('RFC 8291 で暗号化したペイロードを独立実装（http_ece）で復号できる', async () => {
    const s = makeSubscriber();
    const msg = JSON.stringify({ title: 'ルナリズム', body: '新しいお知らせがあります', tag: 't' });
    const body = await encryptPayload(s.keys, new TextEncoder().encode(msg));
    const plain = ece.decrypt(Buffer.from(body), { version: 'aes128gcm', privateKey: s.ecdh, authSecret: s.auth });
    expect(plain.toString('utf8')).toBe(msg);
  });

  it('VAPID の JWT が公開鍵で検証できる', async () => {
    const v = makeVapid();
    const header = await vapidAuthorization('https://fcm.googleapis.com/fcm/send/abc', v, 1_700_000_000);
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header)!;
    expect(m).toBeTruthy();
    const claims = JSON.parse(Buffer.from(b64urlDecode(m[2])).toString());
    expect(claims).toMatchObject({ aud: 'https://fcm.googleapis.com', sub: 'mailto:test@example.com' });
    expect(m[4]).toBe(v.publicKey);
    // P1363 (r||s) 形式の署名を Node で検証
    const pub = b64urlDecode(v.publicKey);
    const jwk = { kty: 'EC', crv: 'P-256', x: b64urlEncode(pub.slice(1, 33)), y: b64urlEncode(pub.slice(33)) };
    const verifier = createVerify('SHA256');
    verifier.update(`${m[1]}.${m[2]}`);
    expect(verifier.verify({ key: jwk, format: 'jwk', dsaEncoding: 'ieee-p1363' }, Buffer.from(b64urlDecode(m[3])))).toBe(true);
  });

  it('410 は購読無効として扱う', async () => {
    const s = makeSubscriber();
    const fake = (async () => new Response(null, { status: 410 })) as unknown as typeof fetch;
    expect(await sendPush({ endpoint: 'https://push.example.com/x', ...s.keys }, { title: 'a', body: 'b', tag: 'c' }, makeVapid(), fake)).toBe('gone');
    const ok = (async () => new Response(null, { status: 201 })) as unknown as typeof fetch;
    expect(await sendPush({ endpoint: 'https://push.example.com/x', ...s.keys }, { title: 'a', body: 'b', tag: 'c' }, makeVapid(), ok)).toBe('ok');
    expect(await sendPush({ endpoint: 'http://insecure.example.com/x', ...s.keys }, { title: 'a', body: 'b', tag: 'c' }, makeVapid(), ok)).toBe('gone');
  });
});

describe('Firebase ID トークン検証', async () => {
  const { generateKeyPairSync, createSign } = await import('node:crypto');
  const { verifyIdToken } = await import('../../worker/src/google');
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
  const jwksFetch = (async () => new Response(JSON.stringify({ keys: [jwk] }), { headers: { 'cache-control': 'max-age=60' } })) as unknown as typeof fetch;
  const NOW = 1_800_000_000;
  const sign = (payload: Record<string, unknown>, kid = 'k1') => {
    const h = b64urlEncode(JSON.stringify({ alg: 'RS256', kid }));
    const p = b64urlEncode(JSON.stringify(payload));
    const s = createSign('RSA-SHA256').update(`${h}.${p}`).sign(privateKey);
    return `${h}.${p}.${b64urlEncode(s)}`;
  };
  const good = { aud: 'proj', iss: 'https://securetoken.google.com/proj', sub: 'uid1', iat: NOW - 10, exp: NOW + 3000 };

  it('正しいトークンの uid を返す', async () => {
    expect(await verifyIdToken(sign(good), 'proj', jwksFetch, NOW)).toBe('uid1');
  });
  it('別プロジェクト・期限切れ・改ざんは拒否', async () => {
    await expect(verifyIdToken(sign({ ...good, aud: 'other' }), 'proj', jwksFetch, NOW)).rejects.toThrow();
    await expect(verifyIdToken(sign({ ...good, exp: NOW - 3600 }), 'proj', jwksFetch, NOW)).rejects.toThrow();
    const t = sign(good).split('.');
    const tampered = `${t[0]}.${b64urlEncode(JSON.stringify({ ...good, sub: 'attacker' }))}.${t[2]}`;
    await expect(verifyIdToken(tampered, 'proj', jwksFetch, NOW)).rejects.toThrow();
    await expect(verifyIdToken('a.b', 'proj', jwksFetch, NOW)).rejects.toThrow();
  });
});
