import { expect, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { pickBillCategory, pickBillPaidFrom, pickSinkingFund, showRepeating } from './bill-form';
import { todayIn } from './today';

/*
 * A bill's sinking fund on a phone (owner, 27 Nov 2026, mockup "Sinking funds"): one Sinking fund row in its settings,
 * worked out only; money already saved goes in with Reserve. Invented banks and figures.
 */

/** A yearly bill about five months ahead, saving up in BCA Savings. */
async function addFundedBill(page: Page, name: string, amount = '600000') {
  const [y, m, d] = (await todayIn(page)).split('-').map(Number) as [number, number, number];
  const at = new Date(y, m - 1, d + 150);
  await page.goto('/bills/new');
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Amount', { exact: true }).fill(amount);
  await pickBillCategory(page);
  await pickBillPaidFrom(page, 'BCA Tahapan');
  await page.getByLabel('Repeats').selectOption('yearly');
  await page.getByLabel('Month', { exact: true }).selectOption(String(at.getMonth() + 1));
  await page.getByLabel('Due by').selectOption(String(at.getDate()));
  await pickSinkingFund(page, 'BCA Savings');
  await expect(page.getByTestId('fund-line')).toContainText(/ a month until \w+ · on the Monthly budget$/);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
}

test.beforeEach(async ({ page }) => {
  await openAccount(page, { subtype: 'savings', name: 'BCA Savings', balance: '1000000' });
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '5000000' });
});

test('on a phone, a fund shows its account, bar and grey line, History, and Reserve recalculates; a month can be skipped', async ({ page }) => {
  await addFundedBill(page, 'Land tax');
  await expect(page).toHaveURL(/\/bills$/);
  await showRepeating(page);
  await page.getByTestId('yearly-bill-row').filter({ hasText: 'Land tax' }).click();

  // Three rows: the fund (its account, bar, "X of Y · Z a month · paid in Month"), History, Reserve.
  const fund = page.getByTestId('sinking-saved');
  await expect(fund).toContainText('BCA Savings');
  await expect(fund.getByTestId('fund-words')).toContainText(/^[\d.]+ of 600\.000 · [\d.]+ a month · paid in \w+$/);
  await expect(fund.getByTestId('fund-bar-missing')).toHaveCount(0);
  await expect(page.getByTestId('sinking-monthly')).toHaveCount(0);
  await expect(page.getByText('Reserved in', { exact: true })).toHaveCount(0);
  await expect(page.getByTestId('sinking-history')).toContainText('1 entry');
  const before = await fund.getByTestId('fund-words').innerText();

  // Reserve (money already saved): the sheet shows what it leaves, and the monthly figure falls. No figure to keep.
  await page.getByRole('button', { name: 'Reserve', exact: true }).click();
  const extra = page.getByRole('dialog', { name: 'Reserve', exact: true });
  await extra.getByLabel(/^Amount/).fill('100000');
  await expect(extra.getByTestId('extra-after-monthly')).toContainText('was');
  await expect(extra.getByText(/^Keep each month/)).toHaveCount(0);
  await extra.getByRole('button', { name: 'Reserve', exact: true }).click();
  await expect(extra).toHaveCount(0);
  await expect(page.getByTestId('sinking-history')).toContainText('2 entries');
  await expect(fund.getByTestId('fund-words')).not.toHaveText(before);

  // History: newest first, the running month marked, and the month can be skipped.
  await page.getByTestId('sinking-history').click();
  await expect(page.getByRole('heading', { name: 'History' })).toBeVisible();
  await expect(page.getByTestId('history-extra')).toHaveText(/Reserved/);
  const month = page.locator('[data-testid^=history-month-]').first();
  await expect(month).toContainText('now');
  await expect(month).toContainText('Month 1 of');
  await month.click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Skip this month' }).click();
  await expect(month).toContainText('Skipped');
  await month.click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Add this month again' }).click();
  await expect(month).toContainText('Month 1 of');
});

test('on a phone, a fund the account cannot hold is refused when saved, and so is an extra', async ({ page }) => {
  // 30.000.000 over five months: the first month's share is more than BCA Savings holds.
  await addFundedBill(page, 'Land tax', '30000000');
  await expect(page.getByRole('alert')).toContainText(/BCA Savings has Rp\s.* free\. This fund needs Rp\s.* now\./);
  await expect(page).toHaveURL(/\/bills\/new/);

  await page.getByLabel('Amount', { exact: true }).fill('3000000');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/bills$/);
  await showRepeating(page);
  await page.getByTestId('yearly-bill-row').filter({ hasText: 'Land tax' }).click();

  await page.getByRole('button', { name: 'Reserve', exact: true }).click();
  const extra = page.getByRole('dialog', { name: 'Reserve', exact: true });
  await extra.getByLabel(/^Amount/).fill('900000');
  await expect(extra.getByTestId('extra-short')).toContainText(/BCA Savings has Rp\s.* free\. This fund needs Rp\s900\.000 now\./);
  await expect(extra.getByRole('button', { name: 'Reserve', exact: true })).toBeDisabled();
});
