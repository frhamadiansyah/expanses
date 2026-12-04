import { expect, test } from '@playwright/test';
import { openAccount, openWalletAccount } from './accounts';
import { pickBillCategory, pickBillPaidFrom, pickSinkingFund } from './bill-form';
import { addCap } from './budget';

/*
 * A sinking fund in one place, the bill (owner, 4 Dec 2026, 1A 3A), on the Mac (`phone-fund-already-saved.spec.ts` is the
 * phone's): Reserved sits under the bill's Sinking fund in its Settings, the money is reserved in the account at once and
 * the months cover only the rest; a budget's sheet on the Mac has no Sinking fund, one grey line pointing to the bill or a
 * goal. Health insurance: 1.200.000 a year, paid 15 March, set up on 3 December in City Savings, 500.000 already saved.
 * Invented banks and figures.
 */

const at = (date: string) => new Date(`${date}T10:00:00`);
const HEALTH = 'Health insurance';
const CITY = 'City Savings';

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

test('the Mac bill Settings take Reserved: reserved in the account at once, the months covering the rest', async ({ page }) => {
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
  // None: paid whole in March, from the Yearly budget; no Reserved.
  await expect(page.getByTestId('fund-line')).toHaveText('Paid whole in March · on the Yearly budget');
  await expect(page.getByTestId('fund-already-saved')).toHaveCount(0);
  await pickSinkingFund(page, CITY);
  await expect(page.getByTestId('fund-line')).toHaveText('400.000 a month until March · on the Monthly budget');
  const reserved = page.getByTestId('fund-already-saved');
  await expect(page.getByText(`In ${CITY} now · not counted in a budget.`)).toBeVisible();
  await reserved.fill('500000');
  await expect(reserved).toHaveValue('500.000');
  await expect(page.getByTestId('fund-line')).toHaveText('233.334 a month until March · on the Monthly budget');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/bills$/);

  // The account's Mac page reserves it the same day, with December's 233.334 on top.
  await openWalletAccount(page, CITY);
  await expect(page.getByTestId('account-desk')).toBeVisible();
  await expect(page.getByTestId(`fund-row-${HEALTH}`).getByTestId('fund-words')).toContainText('733.334 of 1.200.000');
});

test('a Mac budget sheet every year has no Sinking fund: one grey line points to the bill or a new goal', async ({ page }) => {
  await page.clock.setSystemTime(at('2026-12-03'));
  await page.goto('/budget');
  await expect(page.getByTestId('budget-page')).toHaveAttribute('data-desk', 'true');
  // The yearly budget set on Edit plan, as the Mac sets every budget: the Yearly budget's, its sheet opened from its row there.
  await addCap(page, { option: HEALTH, amount: '1200000', every: 'yearly' });
  await page.getByTestId('budget-page-switch').click();
  await page.getByTestId(`yearly-plan-row-${HEALTH}`).click();
  const sheet = page.getByRole('dialog', { name: HEALTH });
  await expect(sheet.getByLabel('Every', { exact: true })).toHaveValue('yearly');
  // Spread over the months says nothing; a month it is paid in points to the bill or a goal.
  await expect(sheet.getByTestId('fund-pointer')).toHaveCount(0);
  await sheet.getByLabel('Starts in').selectOption('2027-03');
  await expect(sheet.getByTestId('sinking-fund-row')).toHaveCount(0);
  await expect(sheet.getByTestId('fund-already-saved')).toHaveCount(0);
  await expect(sheet.getByTestId('fund-pointer')).toHaveText('Saving up for it? Set a sinking fund on its bill, or make a goal.');
  await sheet.getByTestId('fund-pointer-goal').click();
  await expect(page).toHaveURL(/\/goals\/new$/);
});
