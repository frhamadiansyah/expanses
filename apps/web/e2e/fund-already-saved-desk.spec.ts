import { expect, test } from '@playwright/test';
import { openAccount, openWalletAccount } from './accounts';
import { pickSinkingFund } from './bill-form';
import { addCap, openPlan } from './budget';

/*
 * Reserved on a budget's sinking fund, on the Mac Budget (`phone-fund-already-saved.spec.ts` is the phone's): a
 * budget's row on the Plan opens the same budget sheet, with Reserved under its Sinking fund row; the money is reserved in the
 * account at once and the months cover only the rest. Health insurance: 1.200.000 a year, paid in March, set up on
 * 3 December in City Savings, 500.000 already saved. Invented bank and figures.
 */

const at = (date: string) => new Date(`${date}T10:00:00`);
const HEALTH = 'Health insurance';
const CITY = 'City Savings';

test('the Mac Budget’s sheet takes Reserved: reserved in the account at once, the months covering the rest', async ({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
  await page.clock.setSystemTime(at('2026-12-03'));
  await openAccount(page, { subtype: 'savings', name: CITY, balance: '3000000', opened: '2026-11-01' });
  await page.goto('/budget');
  await expect(page.getByTestId('budget-page')).toHaveAttribute('data-desk', 'true');
  // The yearly budget set on Edit plan, as the Mac sets every budget. With no sinking fund it is the Yearly budget's
  // (owner, 3 Dec 2026): its sheet opens from its row there, and the fund set on it makes it the month's, as Set aside.
  await addCap(page, { option: HEALTH, amount: '1200000', every: 'yearly' });
  await page.getByTestId('budget-page-switch').click();
  await page.getByTestId(`yearly-plan-row-${HEALTH}`).click();
  const sheet = page.getByRole('dialog', { name: HEALTH });
  await expect(sheet.getByLabel('Amount', { exact: true })).toHaveValue('1.200.000');
  await expect(sheet.getByLabel('Every', { exact: true })).toHaveValue('yearly');
  await sheet.getByLabel('Starts in').selectOption('2027-03');
  await expect(sheet.getByTestId('fund-already-saved')).toHaveCount(0);
  await pickSinkingFund(page, CITY, sheet);
  const again = page.getByRole('dialog', { name: HEALTH });
  await expect(again.getByTestId('sinking-fund-row')).toContainText(CITY);

  // Nothing saved yet: the first mark is on 1 January. Then 500.000 already saved: 700.000 over January to March.
  await expect(again.getByTestId('fund-line')).toHaveText('Starts 1 Jan · 400.000 a month until March, then 100.000 a month');
  const saved = again.getByTestId('fund-already-saved');
  await expect(again.getByText(`In ${CITY} now · not counted in a budget.`)).toBeVisible();
  await saved.fill('500000');
  await expect(saved).toHaveValue('500.000');
  await expect(again.getByTestId('fund-line')).toHaveText('233.334 a month until March, then 100.000 a month');
  await again.getByRole('button', { name: 'Save budget' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // The account's Mac page reserves it the same day.
  await openWalletAccount(page, CITY);
  await expect(page.getByTestId('account-desk')).toBeVisible();
  const fund = page.getByTestId(`fund-row-${HEALTH}`);
  await expect(fund.getByTestId('fund-words')).toHaveText('500.000 of 1.200.000 · paid in March');
  await expect(page.getByTestId('set-aside-reserved')).toContainText('500.000');

  // Back on the monthly page (the Mac keeps the page last chosen), the Plan's Set aside row opens the sheet again on what
  // was saved.
  await page.goto('/budget');
  await page.getByTestId('budget-page-switch').click();
  await expect(page.getByRole('heading', { name: 'Monthly budget', exact: true })).toBeVisible();
  await openPlan(page);
  await page.getByTestId(`plan-set-aside-${HEALTH}`).click();
  const stored = page.getByRole('dialog', { name: HEALTH });
  await expect(stored.getByTestId('fund-already-saved')).toHaveValue('500.000');
  await expect(stored.getByTestId('fund-line')).toHaveText('233.334 a month until March, then 100.000 a month');
});
