import { expect, test, type Browser, type Page } from '@playwright/test';

const PW = 'test-password-123';
const FIRESTORE = 'http://127.0.0.1:8080/v1/projects/demo-futari/databases/(default)/documents';

function iso(offsetDays: number) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function signUp(browser: Browser, email: string): Promise<Page> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('[pageerror]', String(e)));
  await page.goto('/');
  await page.getByRole('button', { name: 'メールアドレスでログイン' }).click();
  await page.getByRole('button', { name: '新規登録はこちら' }).click();
  await page.fill('#email', email);
  await page.fill('#password', PW);
  await page.getByRole('button', { name: '新規登録' }).click();
  await expect(page.getByRole('heading', { name: 'はじめに' })).toBeVisible();
  return page;
}

/** ルールを無視できるエミュレータの管理者権限でドキュメント数を数える */
async function countDocs(path: string): Promise<number> {
  const res = await fetch(`${FIRESTORE}/${path}`, { headers: { Authorization: 'Bearer owner' } });
  const json = (await res.json()) as { documents?: unknown[] };
  return json.documents?.length ?? 0;
}

test.beforeAll(async () => {
  await fetch('http://127.0.0.1:8080/emulator/v1/projects/demo-futari/databases/(default)/documents', { method: 'DELETE' });
  await fetch('http://127.0.0.1:9099/emulator/v1/projects/demo-futari/accounts', { method: 'DELETE' });
});

test('パートナー連携・共有項目・解除・アカウント削除', async ({ browser }) => {
  const stamp = Date.now();
  // ---- 記録する人 ----
  const a = await signUp(browser, `a${stamp}@example.com`);
  await a.getByRole('button', { name: /自分の周期を記録する/ }).click();
  await a.fill('#name', 'みさき');
  await a.fill('#last', iso(-1));
  await a.getByRole('button', { name: 'はじめる' }).click();
  await expect(a.getByText('生理中')).toBeVisible();

  await a.getByRole('link', { name: '記録' }).click();
  await a.getByRole('button', { name: /^腹痛/ }).click();
  await a.getByLabel('メモ').fill('ひみつのメモ');
  await a.getByLabel('メモ').blur();
  await expect(a.getByText('保存しました', { exact: true })).toBeVisible();

  await a.getByRole('link', { name: '設定' }).click();
  await a.getByRole('button', { name: '招待コードを発行' }).click();
  const code = (await a.locator('.code-display').innerText()).trim();
  expect(code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);

  // ---- パートナー ----
  const b = await signUp(browser, `b${stamp}@example.com`);
  await b.getByRole('button', { name: /パートナーの記録を見る/ }).click();
  await b.fill('#name', 'ゆうと');
  await b.getByRole('button', { name: 'はじめる' }).click();
  await expect(b.getByText('パートナーと連携していません')).toBeVisible();

  // 誤ったコードは拒否される
  await b.getByRole('link', { name: '設定' }).click();
  await b.getByLabel('招待コード').fill('AAAA-BBBB-CCCC');
  await b.getByRole('button', { name: '連携を申請' }).click();
  await expect(b.getByText('招待コードが無効か')).toBeVisible();

  await b.getByLabel('招待コード').fill(code.toLowerCase());
  await b.getByRole('button', { name: '連携を申請' }).click();
  await expect(b.getByText('承認待ち')).toBeVisible();

  // 承認前はパートナーから記録を読めない
  await b.getByRole('link', { name: 'ホーム' }).click();
  await expect(b.getByText('みさきさんの承認待ちです')).toBeVisible();

  // ---- 記録する人が承認（メモは共有しない既定） ----
  await expect(a.getByText('連携の申請があります')).toBeVisible();
  await expect(a.getByText('ゆうと')).toBeVisible();
  await a.getByRole('button', { name: '承認して共有を開始' }).click();
  await expect(a.getByText('パートナーと連携中')).toBeVisible();

  // 記録すると送信サーバーへ通知を依頼する（送るのは種類と項目名・ID トークンのみ）
  const notifyCalls: { auth: string | null; body: string }[] = [];
  await a.context().route('https://push-api.test/**', async (route) => {
    const req = route.request();
    if (req.method() === 'POST') notifyCalls.push({ auth: req.headers()['authorization'] ?? null, body: req.postData() ?? '' });
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type' }, body: '{"sent":1}' });
  });

  // ---- パートナーが閲覧（リアルタイム反映） ----
  await expect(b.getByText('みさきさん・生理中')).toBeVisible();
  await expect(b.getByText('腹痛（軽い）')).toBeVisible();
  await expect(b.getByText('接し方のヒント')).toBeVisible();
  await expect(b.getByText('ひみつのメモ')).toHaveCount(0);

  // パートナーは記録できない
  await b.getByRole('link', { name: '記録' }).click();
  await expect(b.getByText('記録は本人のみが行えます')).toBeVisible();
  await b.getByRole('link', { name: 'ホーム' }).click();

  // ---- 共有項目の変更: 症状を OFF、メモを ON ----
  await a.getByRole('switch', { name: '経血量・症状を共有' }).click();
  await a.getByRole('switch', { name: 'メモを共有' }).click();
  await a.getByRole('button', { name: '共有項目を保存' }).click();
  await expect(b.getByText('腹痛（軽い）')).toHaveCount(0);
  await expect(b.getByText('ひみつのメモ')).toBeVisible();

  // ---- 記録の更新がリアルタイムで届く ----
  await a.getByRole('link', { name: '記録' }).click();
  await a.getByRole('button', { name: '不安' }).click();
  await expect(b.getByText('不安', { exact: true })).toBeVisible();
  // 画面を離れると、まとめて 1 回だけ依頼される
  await a.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(() => notifyCalls.length).toBe(1);
  expect(notifyCalls[0].auth).toMatch(/^Bearer .+/);
  expect(JSON.parse(notifyCalls[0].body)).toEqual({ kind: 'update', scopes: ['mood'] });
  await a.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  });
  // 生理終了の記録は即時に依頼される
  await a.getByRole('button', { name: 'この日で終了' }).click();
  await expect.poll(() => notifyCalls.some((c) => JSON.parse(c.body).kind === 'end')).toBe(true);
  expect(notifyCalls.every((c) => !c.body.includes('ひみつ'))).toBe(true);

  // プッシュ通知の設定欄が表示される（ヘッドレス環境では購読自体は行わない）
  await a.getByRole('link', { name: '設定' }).click();
  await expect(a.getByRole('switch', { name: 'プッシュ通知' })).toBeVisible();

  // ---- 連携解除 ----
  await a.getByRole('button', { name: '連携を解除' }).click();
  await a.getByRole('button', { name: '解除する' }).click();
  await expect(a.getByText('パートナーを招待')).toBeVisible();
  await expect(b.getByText('パートナーと連携していません')).toBeVisible();
  await expect(b.getByText('ひみつのメモ')).toHaveCount(0);

  // ---- アカウント削除（パートナー） ----
  await b.getByRole('link', { name: '設定' }).click();
  await b.getByRole('button', { name: 'アカウントを削除' }).click();
  await b.fill('#typed', '削除');
  await b.fill('#pw', PW);
  await b.getByRole('button', { name: '完全に削除する' }).click();
  await expect(b.getByRole('button', { name: /Google でログイン/ })).toBeVisible();

  // ---- アカウント削除（記録する人）: サーバー上のデータが消えることを確認 ----
  // パートナーは削除済みのため、残っているユーザーは記録する人のみ
  const res = await fetch(`${FIRESTORE}/users`, { headers: { Authorization: 'Bearer owner' } });
  const users = ((await res.json()) as { documents?: { name: string }[] }).documents ?? [];
  expect(users).toHaveLength(1);
  const uidA = users[0].name.split('/').pop();
  expect(uidA).toBeTruthy();
  expect(await countDocs(`users/${uidA}/periods`)).toBe(1);
  await a.getByRole('button', { name: 'アカウントを削除' }).click();
  await a.fill('#typed', '削除');
  await a.fill('#pw', PW);
  await a.getByRole('button', { name: '完全に削除する' }).click();
  await expect(a.getByRole('button', { name: /Google でログイン/ })).toBeVisible();
  for (const sub of ['periods', 'body', 'mood', 'memo', 'meta']) {
    expect(await countDocs(`users/${uidA}/${sub}`)).toBe(0);
  }
  expect(await countDocs('shares')).toBe(0);
  expect(await countDocs('invites')).toBe(0);
  expect(await countDocs('users')).toBe(0);
});
