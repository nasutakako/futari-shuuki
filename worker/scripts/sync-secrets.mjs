// Cloudflare のビルド時に、ビルド用の変数として登録されたシークレットを
// 実行時のシークレットへ登録する（ダッシュボードで実行時側に入れ直さなくてよいように）。
// 値は標準入力で渡し、ログには名前と結果だけを出す。失敗してもデプロイは止めない。
import { spawnSync } from 'node:child_process';

const NAMES = ['VAPID_PRIVATE_KEY', 'GOOGLE_SERVICE_ACCOUNT', 'ANTHROPIC_API_KEY'];

if (!process.env.CLOUDFLARE_API_TOKEN) {
  // ローカル実行・テスト時は何もしない
  process.exit(0);
}
for (const name of NAMES) {
  const value = process.env[name];
  if (!value) continue;
  const r = spawnSync('npx', ['wrangler', 'secret', 'put', name], {
    input: value,
    stdio: ['pipe', 'ignore', 'ignore'],
    env: { ...process.env, [name]: '' },
  });
  console.log(`sync-secrets: ${name} ${r.status === 0 ? 'ok' : 'failed'}`);
}
