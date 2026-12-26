import { expect, test, type Page } from '@playwright/test';
import { MANAGER_EMAIL, login, newPage } from './support/accounts';
import { expectNoSideScroll } from './support/screen';

// 店長の「個別の顧客」: 区分 → 理由 → 一覧 → 1 人 → 操作履歴。仮名 ID だけで、開くたびに操作履歴が残る。
const VIEW_URL = /\/manager\/customers\/views\/[0-9a-f-]{36}$/;
const PERSON_URL = /\/manager\/customers\/views\/[0-9a-f-]{36}\/[0-9a-f]{32}$/;

const logRows = (page: Page) => page.getByRole('table', { name: '操作履歴' }).locator('tbody tr');

async function openLog(page: Page): Promise<number> {
  await page.goto('/manager/customers/log');
  await expect(page.getByRole('heading', { name: '操作履歴' })).toBeVisible();
  return logRows(page).count();
}

/** 開ける区分のうち、最初の 1 つの一覧を開く */
async function openFirstSegment(page: Page): Promise<void> {
  await page.goto('/manager/customers');
  await page.getByRole('button', { name: /の一覧を見る$/ }).first().click();
  const submit = page.getByRole('button', { name: '履歴に残して一覧を開く' });
  await expect(submit).toBeDisabled(); // 理由を選ぶまで開けない
  await page.getByLabel('商品の提案を考える').check();
  await submit.click();
  await page.waitForURL(VIEW_URL);
}

test('理由を選んで一覧と 1 人を開くと、操作履歴に 2 行残る。読み直しや一覧へ戻るだけでは増えない', async ({ page }) => {
  await login(page, '/manager/login', MANAGER_EMAIL);
  const before = await openLog(page);

  await page.goto('/manager/customers');
  for (const hidden of await page.getByRole('button', { name: /は開けません$/ }).all()) await expect(hidden).toBeDisabled();
  await openFirstSegment(page);
  const viewUrl = page.url();
  await expect(page.getByRole('heading', { name: /の顧客（\d+ 人）$/ })).toBeVisible();
  await expect(page.getByText('選んだ理由: 商品の提案を考える')).toBeVisible();
  const people = page.getByRole('link', { name: /^顧客 [0-9a-f]{4}-[0-9a-f]{4} を開く$/ });
  expect(await people.count()).toBeGreaterThanOrEqual(5); // 5 人未満の区分は開けない
  await page.waitForLoadState('networkidle'); // 先読みがあれば、ここで操作履歴が増える（下で 2 行だけなのを確かめる）

  const name = (await people.first().getAttribute('aria-label'))!.replace(' を開く', '');
  await people.first().click();
  await page.waitForURL(PERSON_URL);
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  expect(await page.getByRole('table', { name: '注文の履歴' }).locator('tbody tr').count()).toBeGreaterThan(0);
  await expect(page.locator('main')).not.toContainText('@'); // メールアドレスは出ない

  await page.getByRole('link', { name: 'すべての操作履歴' }).click();
  await expect(logRows(page)).toHaveCount(before + 2);
  await expect(logRows(page).nth(0)).toContainText(name);
  await expect(logRows(page).nth(0)).toContainText('商品の提案を考える');
  await expect(logRows(page).nth(1)).toContainText('の一覧');

  await page.goto(viewUrl);
  await expect(people.first()).toBeVisible();
  expect(await openLog(page)).toBe(before + 2);
});

test('幅 390px でも横にはみ出さない', async ({ browser }) => {
  const page = await newPage(browser, { viewport: { width: 390, height: 844 } });
  await login(page, '/manager/login', MANAGER_EMAIL);
  await page.goto('/manager/customers');
  await page.getByRole('button', { name: /の一覧を見る$/ }).first().click();
  await expect(page.getByLabel('商品の提案を考える')).toBeVisible();
  await expectNoSideScroll(page);
  await openFirstSegment(page);
  await expectNoSideScroll(page);
  await page.getByRole('link', { name: /を開く$/ }).first().click();
  await page.waitForURL(PERSON_URL);
  await expectNoSideScroll(page);
  await openLog(page);
  await expectNoSideScroll(page);
});
