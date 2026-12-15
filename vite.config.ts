import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

// GitHub Pages のプロジェクトページ（https://<user>.github.io/<repo>/）では BASE_PATH=/<repo>/ を指定する
const base = process.env.BASE_PATH ?? '/';

const emulatorCsp = 'http://127.0.0.1:9099 http://127.0.0.1:8080 ws://127.0.0.1:8080';

/** CSP の connect-src に追加する接続先（.env.* ファイルの値も含めて判定する） */
function extraConnectFor(mode: string): string {
  const env = { ...loadEnv(mode, process.cwd(), 'VITE_'), ...process.env };
  // エミュレータ利用時のみ、ローカルのエミュレータ接続先を追加する
  const useEmulators = env.VITE_USE_FIREBASE_EMULATORS === 'true';
  // プッシュ通知サーバー（Cloudflare Workers）の接続先
  let pushOrigin = '';
  try {
    if (env.VITE_PUSH_API_URL) pushOrigin = new URL(env.VITE_PUSH_API_URL).origin;
  } catch {
    pushOrigin = '';
  }
  return [useEmulators ? emulatorCsp : '', pushOrigin].filter(Boolean).join(' ');
}

export default defineConfig(({ mode }) => ({
  base,
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  build: {
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
  },
  plugins: [
    {
      name: 'csp-emulator-hosts',
      transformIndexHtml: (html) => html.replace('__CSP_EXTRA_CONNECT__', extraConnectFor(mode)),
    },
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      includeAssets: ['icons/*.png', 'icons/*.svg'],
      manifest: {
        name: 'ふたり周期',
        short_name: 'ふたり周期',
        description: 'カップルで生理周期と体調をやさしく共有するアプリ',
        lang: 'ja',
        start_url: '.',
        scope: '.',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#f6f3ee',
        theme_color: '#f6f3ee',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,ico,webmanifest}'],
        navigateFallback: 'index.html',
        // 通知タップ時の処理（アプリを前面に表示）
        importScripts: ['sw-notify.js'],
        // Firebase / Google の API はキャッシュしない（認証・同期は Firestore SDK が管理）
        navigateFallbackDenylist: [/^\/__\//],
        cleanupOutdatedCaches: true,
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
      },
    }),
  ],
}));
