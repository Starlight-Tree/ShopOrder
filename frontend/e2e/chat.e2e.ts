import { expect, test, type Page } from '@playwright/test';
import { asCustomer } from './support/accounts';

// チャットの通し: 店を選ぶ → 話して頼む → 確認カードのボタンで確定 → 支払いの画面。
// 画面（useChat）↔ Route Handler ↔ API の SSE が、本物でつながることを確かめる（AI は模擬）。
const log = (page: Page) => page.getByRole('log', { name: '会話' });

async function startChat(page: Page, user: string): Promise<void> {
  await asCustomer(page, user);
  await page.goto('/chat');
  await page.getByRole('button', { name: '居住区本店で相談を始める' }).click();
  await expect(page.getByLabel('メッセージ')).toBeVisible();
}

async function say(page: Page, text: string): Promise<void> {
  await page.getByLabel('メッセージ').fill(text);
  await page.getByRole('button', { name: '送信' }).click();
}

const orderCount = async (page: Page): Promise<number> => {
  await page.goto('/orders');
  await expect(page.getByRole('heading', { name: '注文履歴' })).toBeVisible();
  return page.locator('.shop-order-list > li').count();
};

test('チャットで頼み、確認カードのボタンで注文が確定する。「はい」では確定しない', async ({ page }) => {
  await startChat(page, 'e2e-chat');
  await say(page, 'オアシスブレンドのSをホットで1つ');
  await expect(log(page).getByRole('region', { name: '今のカート' })).toContainText('S サイズ・ホット・380 ルミ');
  await expect(page.getByRole('link', { name: /カート.*（1 点）/ })).toBeVisible();

  await page.getByRole('button', { name: '注文内容を確認する' }).click();
  const confirm = log(page).getByRole('button', { name: '注文を確定する' });
  await expect(confirm).toBeEnabled();

  await say(page, 'はい');
  await expect(log(page).getByText(/「はい」のお返事では、ご注文は確定されません/)).toBeVisible();
  expect(await orderCount(page)).toBe(0);

  // 読み直しても、会話と確認カードが残る
  await page.goto('/chat');
  await confirm.click();
  await page.waitForURL(/\/orders\/[A-Z0-9]+/);
  await expect(page.getByText('お支払いをお待ちしています')).toBeVisible();
  const orderUrl = page.url();

  // 会話に戻ると、確認カードは「注文済み」になっていて、もう押せない
  await page.goto('/chat');
  await expect(log(page).getByRole('region', { name: 'ご注文内容の確認（注文済み）' })).toBeVisible();
  await expect(confirm).toHaveCount(0);
  await log(page).getByRole('link', { name: '注文の画面を開く' }).click();
  await expect(page).toHaveURL(orderUrl);
  expect(await orderCount(page)).toBe(1);
});

test('チャットで宅配を頼むと、登録した住所と選んだ時間枠で注文できる', async ({ page }) => {
  await asCustomer(page, 'e2e-chat-delivery');
  await page.goto('/addresses');
  await page.getByLabel(/ラベル/).fill('自宅');
  await page.locator('#address-area').selectOption({ label: '居住区' });
  await page.locator('#address-line').fill('アルカ市居住区2-1-5 305');
  await page.getByRole('button', { name: '住所を登録する' }).click();
  await expect(page.getByText('住所を登録しました')).toBeVisible();

  await startChat(page, 'e2e-chat-delivery');
  await say(page, 'オアシスブレンドのSをホットで2つ');
  await expect(log(page).getByRole('region', { name: '今のカート' })).toBeVisible();
  await say(page, '明日、宅配でお願いします'); // 今日の枠は、夜に流すと残っていない
  await expect(log(page).getByText(/お届けの時間をお選びください/)).toBeVisible();
  await say(page, '1番');
  await expect(log(page).getByText(/お届けの時間を .+ にしました/)).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'この会話の店' })).toContainText('宅配');
  await page.getByRole('button', { name: '注文内容を確認する' }).last().click();
  const card = log(page).getByRole('article', { name: 'ご注文内容の確認' });
  await expect(card).toContainText('自宅（居住区）');
  await expect(log(page).getByText('2-1-5 305')).toHaveCount(0); // 番地は、会話に出ない
  await card.getByRole('button', { name: '注文を確定する' }).click();
  await page.waitForURL(/\/orders\/[A-Z0-9]+/);
  await expect(page.getByText('宅配（お届け）')).toBeVisible();
});

test('幅 390px でも横にはみ出さない。新しい会話で、店を選ぶ画面に戻る', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await startChat(page, 'e2e-chat-narrow');
  await say(page, 'ラテをお願いします');
  await expect(log(page).getByRole('region', { name: 'メニューの候補' })).toBeVisible();
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(await overflow()).toBe(0);
  await log(page).getByRole('button', { name: /カフェラテ（M サイズ・ホット）を 1 つ頼む/ }).click();
  await expect(log(page).getByRole('region', { name: '今のカート' })).toContainText('カフェラテ');
  await page.getByRole('button', { name: '注文内容を確認する' }).click();
  await expect(log(page).getByRole('button', { name: '注文を確定する' })).toBeVisible();
  expect(await overflow()).toBe(0);

  await page.getByRole('button', { name: '新しい会話' }).click();
  await expect(page.getByRole('heading', { name: '相談する店を選ぶ' })).toBeVisible();
  expect(await overflow()).toBe(0);
});

test('ほかの利用者の会話は開けない', async ({ page }) => {
  await startChat(page, 'e2e-chat-owner');
  await say(page, 'ラテをお願いします');
  await expect(log(page).getByRole('region', { name: 'メニューの候補' })).toBeVisible();
  await asCustomer(page, 'e2e-chat-other'); // 会話の Cookie は残したまま、利用者だけ変える
  await page.goto('/chat');
  await expect(page.getByRole('heading', { name: '相談する店を選ぶ' })).toBeVisible();
  await expect(page.getByText('ラテをお願いします')).toHaveCount(0);
});
