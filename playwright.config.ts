import { defineConfig, devices } from '@playwright/test';

/**
 * E2E テスト
 * - demo.spec.ts: Firebase 未設定のデモモード
 * - partner.spec.ts: Firebase エミュレータ（Auth / Firestore）に接続した本番モード
 * 実行: npm run test:e2e （エミュレータを起動して実行）
 */
const emulatorEnv = {
  VITE_FIREBASE_API_KEY: 'demo-api-key',
  VITE_FIREBASE_AUTH_DOMAIN: 'demo-futari.firebaseapp.com',
  VITE_FIREBASE_PROJECT_ID: 'demo-futari',
  VITE_FIREBASE_APP_ID: '1:000000000000:web:demo',
  VITE_USE_FIREBASE_EMULATORS: 'true',
  // 送信サーバーはテスト内でリクエストを捕捉する（実際には送信しない）
  VITE_PUSH_API_URL: 'https://push-api.test',
  VITE_VAPID_PUBLIC_KEY: 'BLhGdA44EE31hpHdKgE5YMUXW_edAEyw1EZBYFCM0a_Hsa2UC431jhRcvdi5PkVtWiLgpsv6eaQmvk_WtXOrMlE',
};

export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: { ...devices['Pixel 7'], trace: 'off' },
  projects: [
    { name: 'demo', testMatch: /demo\.spec\.ts/, use: { baseURL: 'http://localhost:5174' } },
    { name: 'firebase-emulator', testMatch: /partner\.spec\.ts/, use: { baseURL: 'http://localhost:5175' } },
  ],
  webServer: [
    { command: 'npx vite --port 5174 --strictPort --bypass-lock', url: 'http://localhost:5174', reuseExistingServer: false },
    {
      command: 'npx vite --port 5175 --strictPort --bypass-lock',
      url: 'http://localhost:5175',
      reuseExistingServer: false,
      env: emulatorEnv,
    },
  ],
});
