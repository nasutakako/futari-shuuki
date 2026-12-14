// Web Push 用の VAPID 鍵ペアを生成する（秘密鍵は Cloudflare の secret にのみ登録すること）
import { createECDH } from 'node:crypto';

const ecdh = createECDH('prime256v1');
ecdh.generateKeys();
const b64url = (b) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
console.log('VAPID_PUBLIC_KEY  =', b64url(ecdh.getPublicKey()));
console.log('VAPID_PRIVATE_KEY =', b64url(ecdh.getPrivateKey()));
console.log('\n公開鍵は wrangler.toml とアプリの VITE_VAPID_PUBLIC_KEY に、秘密鍵は `npx wrangler secret put VAPID_PRIVATE_KEY` で登録してください。');
