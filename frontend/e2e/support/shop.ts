import { expect, type Page } from '@playwright/test';

/**
 * 店を選び、品をカートに入れる。カートへの追加（サーバーアクション）が終わるまで待つ（ヘッダーの「カート（N 点）」が変わるまで）。
 * 待たずに /cart へ移ると、書き込みと読み込みが競合して、空のカートを見ることがある。
 */
export async function addToCart(page: Page, store: string, itemLabel: string): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: `${store}を選ぶ` }).click();
  await page.getByRole('button', { name: itemLabel }).click();
  await expect(page.getByRole('link', { name: /カート.*（1 点）/ })).toBeVisible();
}

/** カートの品を確定して、支払う（模擬）。注文の画面の URL と、受け取り番号（スタッフの画面でカードを見分ける）を返す */
export async function placeAndPay(page: Page): Promise<{ url: string; no: string }> {
  await page.goto('/cart');
  await page.getByText('注文内容を確認する').click();
  await page.getByRole('button', { name: '注文を確定する' }).click();
  await page.waitForURL(/\/orders\/[A-Z0-9]+/);
  await page.getByRole('button', { name: '支払う（模擬）' }).click();
  await expect(page.locator('.shop-status')).toContainText('お支払いを確認しました');
  return { url: page.url(), no: (await page.locator('.shop-pickup-no').innerText()).trim() };
}

/** 住所を登録して、カートを宅配にする（明日の最後の枠。理由は delivery.e2e.ts）。宅配の最低注文額に届くよう、品を 2 つにする */
export async function chooseDelivery(page: Page, itemName: string): Promise<void> {
  await page.goto('/addresses');
  await page.getByLabel(/ラベル/).fill('自宅');
  await page.locator('#address-area').selectOption({ label: '居住区' });
  await page.locator('#address-line').fill('アルカ市居住区2-1-5 305');
  await page.getByRole('button', { name: '住所を登録する' }).click();
  await expect(page.getByText('住所を登録しました')).toBeVisible();
  await page.goto('/cart');
  await page.getByRole('button', { name: `${itemName}を 1 つ増やす` }).click();
  await expect(page.getByRole('group', { name: `${itemName}の数量` })).toContainText('2');
  await page.getByRole('button', { name: '受け取り方法を宅配にする' }).click();
  await page.getByRole('button', { name: '自宅をお届け先にする' }).click();
  await page.getByRole('navigation', { name: 'お届けの日付' }).getByRole('link', { name: /^明日/ }).click();
  await expect(page).toHaveURL(/date=/);
  await page.locator('.shop-slots button:not([disabled])').last().click();
  await expect(page.getByText('お届けの時間枠を選んでください。')).toHaveCount(0);
}
