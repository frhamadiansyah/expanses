import { expect, type Page, test } from '@playwright/test';
import { openAccount, openWalletAccount } from './accounts';
import { pickBillCategory, pickBillPaidFrom, pickSinkingFund } from './bill-form';
import { openCapFromAdd } from './budget';

/*
 * A sinking fund in one place: the bill (owner, 4 Dec 2026, mockup "Sinking fund in one place", 1A 2A 3A). Health
 * insurance: 1.200.000 a year, paid 15 March, its fund in City Savings set up on 3 December with 500.000 already there.
 * Reserved is set once in the bill's Settings, and the months cover the rest: 233.334 until March, then 100.000. Budget ›
 * Plan shows the bill under Set aside at that 233.334, not 1.200.000 ÷ 12. A budget sheet has no Sinking fund: one grey
 * line points to the bill or a goal. Invented banks and figures.
 */

const SHOTS = process.env.SHOTS_DIR;
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

const at = (date: string) => new Date(`${date}T10:00:00`);
const HEALTH = 'Health insurance';
const CITY = 'City Savings';

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

test("Reserved in a bill's Settings is reserved at once, the months cover the rest, and Plan sets aside the same", async ({ page }) => {
  await page.clock.setSystemTime(at('2026-12-03'));
  await openAccount(page, { subtype: 'savings', name: CITY, balance: '3000000', opened: '2026-11-01' });
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '10000000', opened: '2026-11-01' });

  await page.goto('/bills/new');
  await page.getByLabel('Name', { exact: true }).fill(HEALTH);
  await page.getByLabel('Amount', { exact: true }).fill('1200000');
  await pickBillCategory(page, HEALTH);
  await pickBillPaidFrom(page, 'Bank Contoh');
  await page.getByLabel('Repeats').selectOption('yearly');
  await page.getByLabel('Month', { exact: true }).selectOption('3');
  await page.getByLabel('Due by').selectOption('15');
  // No fund, no Reserved.
  await expect(page.getByTestId('fund-already-saved')).toHaveCount(0);
  await pickSinkingFund(page, CITY);
  await expect(page.getByTestId('fund-line')).toHaveText('400.000 a month until March · on the Monthly budget');
  const reserved = page.getByTestId('fund-already-saved');
  await expect(reserved).toBeVisible();
  await expect(page.getByText(`In ${CITY} now · not counted in a budget.`)).toBeVisible();
  await reserved.fill('500000');
  await expect(reserved).toHaveValue('500.000');
  // 700.000 still needed over December, January and February.
  await expect(page.getByTestId('fund-line')).toHaveText('233.334 a month until March · on the Monthly budget');
  await reserved.evaluate((node) => (node as HTMLInputElement).blur());
  await page.getByTestId('sinking-fund-row').scrollIntoViewIfNeeded();
  await shot(page, '1-bill-settings-reserved');

  // More than the amount is refused, in the budget sheet's words.
  await reserved.fill('1300000');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Reserved cannot be more than the amount')).toBeVisible();
  await reserved.fill('500000');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/bills$/);

  // The account reserves it the same day, with December's 233.334 on top.
  await openWalletAccount(page, CITY);
  await expect(page.getByTestId(`fund-row-${HEALTH}`).getByTestId('set-aside-figure')).toHaveText(/733\.334$/);
  await expect(page.getByTestId(`fund-row-${HEALTH}`)).toContainText('· March');

  // Plan: under Sinking funds at 233.334 — what the fund puts aside this month — with the month it is paid and where.
  await page.goto('/budget?tab=plan');
  const row = page.getByTestId(`plan-set-aside-${HEALTH}`);
  await expect(row).toContainText('233.334');
  await expect(row).toContainText(`March · ${CITY}`);
  await expect(page.getByTestId('set-aside-line')).toContainText('233.334');
  await expect(page.getByTestId(`plan-bill-${HEALTH}`)).toHaveCount(0);
  await row.scrollIntoViewIfNeeded();
  await shot(page, '3-plan-set-aside');
});

test('a budget sheet every year has no Sinking fund: one grey line points to the bill or a new goal', async ({ page }) => {
  await page.clock.setSystemTime(at('2026-12-03'));
  await page.goto('/budget');
  const sheet = await openCapFromAdd(page, HEALTH);
  await sheet.getByLabel('Amount', { exact: true }).fill('3000000');
  // A month's amount: nothing said.
  await expect(sheet.getByTestId('fund-pointer')).toHaveCount(0);
  await sheet.getByLabel('Every', { exact: true }).selectOption('yearly');
  await sheet.getByLabel('Starts in').selectOption('2027-06');
  await expect(sheet.getByTestId('sinking-fund-row')).toHaveCount(0);
  await expect(sheet.getByTestId('fund-already-saved')).toHaveCount(0);
  await expect(sheet.getByTestId('fund-pointer')).toHaveText('Saving up for it? Set a sinking fund on its bill, or make a goal.');
  await page.locator('input:focus').evaluate((node) => (node as HTMLInputElement).blur()).catch(() => undefined);
  await shot(page, '2-budget-sheet-pointer');
  await sheet.getByTestId('fund-pointer-goal').click();
  await expect(page).toHaveURL(/\/goals\/new$/);
});
