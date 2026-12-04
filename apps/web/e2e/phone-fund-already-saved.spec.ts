import { expect, type Page, test } from '@playwright/test';
import { openAccount, openWalletAccount } from './accounts';
import { pickSinkingFund } from './bill-form';
import { openCapFromAdd } from './budget';
import { openWorkspacePage } from './workspace-page';

/*
 * Already saved on a budget's sinking fund, and the fund before its first mark (owner, 3 Dec 2026, mockup "Sinking fund
 * flow"). Health insurance: 1.200.000 a year, paid in March, set up on 3 December in City Savings. With 500.000 already
 * in the account for it, that is reserved at once and the months cover the rest: 233.334 until March, then 100.000. With
 * nothing saved, the fund's row says when it starts instead of an empty bar. Invented bank and figures.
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

/** The insurance's budget, once a year in March, from Plan › ＋ Add, its Sinking fund in City Savings. Returns the sheet. */
async function insuranceSheet(page: Page) {
  await page.goto('/budget');
  const sheet = await openCapFromAdd(page, HEALTH);
  await sheet.getByLabel('Amount', { exact: true }).fill('1200000');
  await sheet.getByLabel('Every', { exact: true }).selectOption('yearly');
  await sheet.getByLabel('Starts in').selectOption('2027-03');
  // No account, no Already saved.
  await expect(sheet.getByTestId('fund-already-saved')).toHaveCount(0);
  await pickSinkingFund(page, CITY, sheet);
  const again = page.getByRole('dialog', { name: HEALTH });
  await expect(again.getByTestId('sinking-fund-row')).toContainText(CITY);
  return again;
}

test('Already saved is reserved in the account at once, and the months cover only the rest', async ({ page }) => {
  await page.clock.setSystemTime(at('2026-12-03'));
  await openAccount(page, { subtype: 'savings', name: CITY, balance: '3000000', opened: '2026-11-01' });
  const sheet = await insuranceSheet(page);
  // Nothing saved yet: the first mark is on 1 January.
  await expect(sheet.getByTestId('fund-line')).toHaveText('Starts 1 Jan · 400.000 a month until March, then 100.000 a month');
  const saved = sheet.getByTestId('fund-already-saved');
  await expect(saved).toBeVisible();
  await expect(sheet.getByText('Reserved today, not counted in a budget.')).toBeVisible();
  await saved.fill('500000');
  await expect(saved).toHaveValue('500.000');
  // 700.000 still needed over January, February and March.
  await expect(sheet.getByTestId('fund-line')).toHaveText('233.334 a month until March, then 100.000 a month');
  await saved.evaluate((node) => (node as HTMLInputElement).blur());
  await shot(page, '1-sheet-already-saved');

  // More than the amount is refused, in words.
  await saved.fill('1300000');
  await sheet.getByRole('button', { name: 'Save budget' }).click();
  await expect(sheet.getByText('Already saved cannot be more than the amount')).toBeVisible();
  await saved.fill('500000');
  await sheet.getByRole('button', { name: 'Save budget' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // The account reserves it the same day: 500.000 of 1.200.000, with its bar.
  await openWalletAccount(page, CITY);
  const fund = page.getByTestId(`fund-row-${HEALTH}`);
  await expect(fund.getByTestId('fund-words')).toHaveText('500.000 of 1.200.000 · paid in March');
  await expect(fund.getByTestId('fund-bar')).toBeVisible();
  await expect(page.getByTestId('set-aside-reserved')).toContainText('500.000');
  await fund.scrollIntoViewIfNeeded();
  await shot(page, '2-account-reserved');

  // The sheet opens again on what was saved, its line from the stored fund.
  await page.goto('/budget?tab=plan');
  const heading = page.getByTestId('budget-group-Protection');
  if ((await heading.count()) > 0 && (await heading.getAttribute('aria-expanded')) !== 'true') await heading.click();
  await page.getByTestId(`plan-budget-${HEALTH}`).click();
  const stored = page.getByRole('dialog', { name: HEALTH });
  await expect(stored.getByTestId('fund-already-saved')).toHaveValue('500.000');
  await expect(stored.getByTestId('fund-line')).toHaveText('233.334 a month until March, then 100.000 a month');
});

test('without money already saved, the fund says when it starts — the first day of the next budget month', async ({ page }) => {
  await page.clock.setSystemTime(at('2026-12-03'));
  await openAccount(page, { subtype: 'savings', name: CITY, balance: '3000000', opened: '2026-11-01' });
  // Months from the 25th: December is 25 Nov – 24 Dec, so January's first mark is on 25 December.
  await openWorkspacePage(page, 'Personal');
  await page.getByTestId('ws-month-start-row').click();
  await page.getByTestId('month-start-25').click();
  await expect(page.getByTestId('month-start-25')).toHaveAttribute('aria-checked', 'true');

  const sheet = await insuranceSheet(page);
  await expect(sheet.getByTestId('fund-line')).toHaveText('Starts 25 Dec · 400.000 a month until March, then 100.000 a month');
  await shot(page, '0-sheet-starts');
  await sheet.getByRole('button', { name: 'Save budget' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await openWalletAccount(page, CITY);
  const fund = page.getByTestId(`fund-row-${HEALTH}`);
  await expect(fund.getByTestId('fund-words')).toHaveText('Starts 25 Dec · 400.000 a month · paid in March');
  await expect(fund.getByTestId('fund-bar')).toHaveCount(0);
  await fund.scrollIntoViewIfNeeded();
  await shot(page, '3-account-starts');

  // From 25 December it has marked: the bar is back.
  await page.clock.setSystemTime(at('2026-12-26'));
  await openWalletAccount(page, CITY);
  await expect(page.getByTestId(`fund-row-${HEALTH}`).getByTestId('fund-words')).toHaveText('400.000 of 1.200.000 · paid in March');
  await expect(page.getByTestId(`fund-row-${HEALTH}`).getByTestId('fund-bar')).toBeVisible();
});
