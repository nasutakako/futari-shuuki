import { expect, test } from '@playwright/test';

test('デモモード: 初期設定・記録・カレンダー・削除', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/');

  await expect(page.getByText('デモモードです')).toBeVisible();
  // デモモードではパートナー役は選べない
  await expect(page.getByRole('button', { name: /パートナーの記録を見る/ })).toBeDisabled();
  await page.fill('#name', 'テスト');
  await page.getByRole('button', { name: 'はじめる' }).click();

  await expect(page.getByText('生理開始日を記録しましょう')).toBeVisible();
  await page.getByRole('link', { name: '記録' }).click();
  await page.getByRole('button', { name: '記録する' }).click();
  await expect(page.getByText('生理 1日目')).toBeVisible();
  await page.getByRole('button', { name: /^頭痛/ }).click();
  await expect(page.getByRole('button', { name: '頭痛: 軽い' })).toBeVisible();
  await expect(page.getByText('保存しました', { exact: true })).toBeVisible();

  await page.getByRole('link', { name: 'ホーム' }).click();
  await expect(page.getByText('生理中')).toBeVisible();
  await expect(page.getByText('頭痛（軽い）')).toBeVisible();

  await page.getByRole('link', { name: 'カレンダー' }).click();
  await expect(page.locator('.cal-day.actual')).toHaveCount(1);
  await expect(page.locator('.cal-day.predicted').first()).toBeVisible();

  // 再読み込み後も保持
  await page.reload();
  await expect(page.locator('.cal-day.actual')).toHaveCount(1);

  // 共有はデモでは利用不可と明示
  await page.getByRole('link', { name: '設定' }).click();
  await expect(page.getByText('デモモードではパートナー共有を利用できません')).toBeVisible();

  await page.getByRole('button', { name: '記録データをすべて削除' }).click();
  await page.getByRole('button', { name: 'すべて削除する' }).click();
  await page.getByRole('link', { name: 'ホーム' }).click();
  await expect(page.getByText('生理開始日を記録しましょう')).toBeVisible();
  expect(errors).toEqual([]);
});
