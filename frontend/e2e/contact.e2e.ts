import { expect, test, type Page } from '@playwright/test';
import { MAIN_STAFF_EMAIL, asCustomer, login, newPage } from './support/accounts';
import { expectNoSideScroll } from './support/screen';
import { addToCart, chooseDelivery, placeAndPay } from './support/shop';

// お知らせと連絡の通し。顧客・店・配達員は、アカウントも Cookie も別の画面。
// 注文の画面を開いている間は自動で既読になるので、未読の数は、ほかの画面（注文履歴）で見る。
// 終わりに注文を片付ける（受け渡し・取消し）。ほかの E2E が、同じ店のボードの先頭のカードを使うため。
const COURIER_EMAIL = 'courier-residential-main-1@oasis-cafe.example';
const PHONE = { viewport: { width: 390, height: 844 } };

const bell = (page: Page) => page.getByRole('button', { name: /^お知らせ/ });
const panel = (page: Page) => page.getByRole('region', { name: 'お知らせ' });
const log = (page: Page) => page.getByRole('list', { name: '状態と連絡（古い順）' });
const card = (page: Page, no: string) => page.getByRole('article', { name: `受け取り番号 ${no}`, exact: true });

async function send(page: Page, text: string): Promise<void> {
  await page.getByLabel('連絡の文').fill(text);
  await page.getByRole('button', { name: '送る', exact: true }).click();
  await expect(log(page)).toContainText(text);
  await expect(page.getByLabel('連絡の文')).toHaveValue('');
}

/** 店のスタッフが、注文を進める（押したボタンが消えるまで待つ） */
async function advance(staff: Page, no: string, labels: string[]): Promise<void> {
  await staff.goto('/staff');
  for (const label of labels) {
    const button = card(staff, no).getByRole('button', { name: label, exact: true });
    await button.click();
    await expect(button).toHaveCount(0);
  }
}

test('店頭: 顧客が送ると店に届き、店が返すと顧客の未読が増え、開くと既読になる。準備完了でも未読が増える', async ({ page, browser }) => {
  await asCustomer(page, 'e2e-contact');
  await addToCart(page, '居住区本店', 'オアシスブレンド（S サイズ・ホット）をカートに入れる');
  const order = await placeAndPay(page);

  // 顧客: よく使う文は、欄に入るだけ（送らない）
  await page.getByRole('button', { name: '少し遅れても大丈夫です' }).click();
  await expect(page.getByLabel('連絡の文')).toHaveValue('少し遅れても大丈夫です');
  await expect(log(page)).not.toContainText('少し遅れても大丈夫です');
  await send(page, 'あと何分くらいでできますか');
  await page.goto('/orders');
  await expect(bell(page)).toHaveAccessibleName('お知らせ');

  // 店: カードの未読から開く。AI の返信案は、欄に入るだけ。直して送る
  const staff = await newPage(browser);
  await login(staff, '/staff/login', MAIN_STAFF_EMAIL);
  await card(staff, order.no).getByRole('link', { name: /^連絡.*未読 1 件/ }).click();
  await expect(staff.getByRole('heading', { name: `受け取り番号 ${order.no} の連絡` })).toBeVisible();
  await expect(log(staff)).toContainText('あと何分くらいでできますか');
  await staff.getByRole('button', { name: '要約と返信案を作る' }).click();
  await staff.getByRole('button', { name: '下の欄に入れる' }).click();
  await expect(staff.getByLabel('連絡の文')).not.toHaveValue('');
  await expect(log(staff).getByRole('listitem').filter({ hasText: '自分の店' })).toHaveCount(0);
  await send(staff, 'これからお作りします');
  // 開いた注文の未読は、店の側でも消える
  await staff.goto('/staff');
  await expect(card(staff, order.no).getByRole('link', { name: '連絡', exact: true })).toBeVisible();

  // 顧客: 未読が 1 件。押すと注文の画面へ進み、既読になる
  await page.reload();
  await expect(bell(page)).toHaveAccessibleName(/未読 1 件/);
  await bell(page).click();
  await panel(page).getByRole('link', { name: /お店から連絡が届きました/ }).click();
  await page.waitForURL(/\/orders\/[A-Z0-9]+/);
  await expect(log(page)).toContainText('これからお作りします');
  await expect(bell(page)).toHaveAccessibleName('お知らせ');
  await page.goto('/orders');
  await expect(bell(page)).toHaveAccessibleName('お知らせ');

  // 店が進めると、顧客の未読が増える（受付・調理開始・準備完了）
  await advance(staff, order.no, ['受ける', '調理開始', '準備完了']);
  await page.reload();
  await expect(bell(page)).toHaveAccessibleName(/未読 3 件/);
  await bell(page).click();
  await expect(panel(page).getByRole('link').first()).toContainText('受け取れます。お店のカウンターへどうぞ');
  await panel(page).getByRole('button', { name: 'すべて既読にする' }).click();
  await expect(bell(page)).toHaveAccessibleName('お知らせ');
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);

  // 受け渡しが済むと、読めるが送れない
  await advance(staff, order.no, ['渡した']);
  await page.goto(order.url);
  await expect(page.getByText('お渡しが済んだので、連絡は送れません')).toBeVisible();
  await expect(log(page)).toContainText('これからお作りします');
  await expect(page.getByLabel('連絡の文')).toHaveCount(0);
});

test('宅配: 配達員にも届き、配達員が返せる。幅 390px でも横にはみ出さない', async ({ browser }) => {
  const page = await newPage(browser, PHONE);
  await asCustomer(page, 'e2e-contact-delivery');
  await addToCart(page, '居住区本店', 'オアシスブレンド（S サイズ・ホット）をカートに入れる');
  await chooseDelivery(page, 'オアシスブレンド');
  const order = await placeAndPay(page);

  const staff = await newPage(browser, PHONE);
  await login(staff, '/staff/login', MAIN_STAFF_EMAIL);
  await advance(staff, order.no, ['受ける', '調理開始', '準備完了']);
  await staff.goto('/staff/dispatch');
  await card(staff, order.no).getByRole('button', { name: '割り当てる' }).click();
  await expect(card(staff, order.no).getByRole('button', { name: '付け替える' })).toBeVisible();

  await page.getByRole('button', { name: 'いまどのあたりですか' }).click();
  await page.getByRole('button', { name: '送る', exact: true }).click();
  await expect(log(page)).toContainText('いまどのあたりですか');
  await expectNoSideScroll(page);
  await expect(bell(page)).toHaveAccessibleName('お知らせ'); // ここまでの分（受付〜準備完了）が既読になるのを待つ
  await page.goto('/orders');

  // 配達員: カードの中で開いて返す
  const courier = await newPage(browser, PHONE);
  await login(courier, '/staff/login', COURIER_EMAIL);
  await card(courier, order.no).getByRole('button', { name: /^お客さま・店との連絡.*未読 1 件/ }).click();
  await expect(courier).toHaveURL(/contact=/);
  await expect(log(courier)).toContainText('いまどのあたりですか');
  await courier.getByRole('button', { name: 'あと 10 分ほどで着きます' }).click();
  await courier.getByRole('button', { name: '送る', exact: true }).click();
  await expect(log(courier)).toContainText('あと 10 分ほどで着きます');
  await expectNoSideScroll(courier);
  await bell(courier).click();
  await expect(panel(courier)).toContainText('配達が割り当てられました');
  await expectNoSideScroll(courier);

  // 顧客と店に、配達員の連絡が届く
  await page.reload();
  await expect(bell(page)).toHaveAccessibleName(/未読 1 件/);
  await bell(page).click();
  await expect(panel(page).getByRole('link').first()).toContainText('配達員から連絡が届きました');
  await expectNoSideScroll(page);
  await staff.reload();
  await card(staff, order.no).getByRole('link', { name: /^連絡/ }).click();
  await expect(log(staff)).toContainText('あと 10 分ほどで着きます');
  await expectNoSideScroll(staff);
  await bell(staff).click();
  await expect(panel(staff)).toBeVisible();
  await expectNoSideScroll(staff);

  // 片付け: 集荷の前に取消す（配達員の居場所と担当の件数を、元のままにする）。担当の配達員にも知らせが届く
  await staff.goto('/staff/dispatch');
  await card(staff, order.no).getByRole('button', { name: '取消し' }).click();
  await staff.getByLabel('取消しの理由（必須）').fill('E2E の片付け');
  await staff.getByRole('button', { name: '取消しを確定する' }).click();
  await expect(card(staff, order.no)).toHaveCount(0);
  await courier.goto('/staff/courier');
  await expect(card(courier, order.no)).toHaveCount(0);
  await bell(courier).click();
  await expect(panel(courier).getByRole('link').first()).toContainText('注文が取消されました');
  // 終わった配達のお知らせを押すと、その旨を出し、その注文のお知らせを既読にする
  await expect(bell(courier)).toHaveAccessibleName(/未読 1 件/);
  await panel(courier).getByRole('link', { name: /お客さまから連絡が届きました/ }).first().click();
  await expect(courier.getByText('この配達は担当を外れたか、終わりました。')).toBeVisible();
  await expect(bell(courier)).toHaveAccessibleName('お知らせ');
  await expectNoSideScroll(courier);
  await page.goto(order.url);
  await expect(page.getByText('注文が取消されたので、連絡は送れません')).toBeVisible();
});
