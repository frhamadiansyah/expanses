import { expect, type Page, test } from '@playwright/test';
import { openAccount, openWalletAccount } from './accounts';
import { addTransaction } from './add-transaction';
import { pickBillCategory, pickBillPaidFrom, pickSinkingFund, showRepeating } from './bill-form';
import { budgetTab, openCapFromAdd, openDrawer } from './budget';

/*
 * A budget's sinking fund (owner, 27 Nov 2026, mockup "Sinking funds"), the whole circle on a phone. After school club
 * costs 1.500.000 every 6 months, paid in January and July. On 27 November its Sinking fund is set to Tabungan Tagihan:
 * 750.000 is marked on 1 December and 1 January, then 250.000 a month for July. On Budget each month's mark is its
 * budget, used; the January payment comes out of the fund and is not counted again. Invented banks and figures.
 */

const SHOTS = process.env.SHOTS_DIR;
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  // A page that slid in, or scrolled, settles before it is drawn.
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

const at = (date: string) => new Date(`${date}T10:00:00`);
const CLUB = 'After school club';
const TAGIHAN = 'Tabungan Tagihan';

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

/** The club's budget, every 6 months from January, with its Sinking fund set in `account` from Plan › ＋ Add. */
async function setUpClub(page: Page, account: string, look = false) {
  await page.goto('/budget');
  const sheet = await openCapFromAdd(page, CLUB);
  await sheet.getByLabel('Amount', { exact: true }).fill('1500000');
  // An amount every month has no Sinking fund: it is spent every month anyway.
  await expect(sheet.getByTestId('sinking-fund-row')).toHaveCount(0);
  await sheet.getByLabel('Every', { exact: true }).selectOption('months-6');
  await sheet.getByLabel('Starts in').selectOption('2027-01');
  await expect(sheet.getByTestId('sinking-fund-row')).toContainText('None');
  await expect(sheet.getByTestId('fund-line')).toHaveCount(0);
  if (look) {
    await page.locator('input:focus').evaluate((node) => (node as HTMLInputElement).blur()).catch(() => undefined);
    await shot(page, '1-budget-sheet-none');
    await sheet.getByTestId('sinking-fund-row').getByRole('button').first().click();
    const list = page.getByRole('dialog', { name: 'Sinking fund', exact: true });
    await expect(list.getByTestId('fund-none')).toContainText('None');
    await expect(list.getByText('Reserved in', { exact: true })).toBeVisible();
    await expect(list.getByTestId(`fund-account-${TAGIHAN}`)).toContainText('Free 6.400.000');
    await expect(list.getByTestId('fund-account-BCA Tahapan')).toContainText('Free 12.400.000');
    await shot(page, '2-picker');
    await list.getByTestId(`fund-account-${account}`).click();
    await expect(list).toHaveCount(0);
  } else {
    await pickSinkingFund(page, account, sheet);
  }
  const again = page.getByRole('dialog', { name: CLUB });
  await expect(again.getByTestId('sinking-fund-row')).toContainText(account);
  // Only two months are left until January: 750.000 a month, then 250.000. Nothing is reserved before the first mark,
  // so the line says when it starts (option 1, owner 3 Dec 2026).
  await expect(again.getByTestId('fund-line')).toHaveText('Starts 1 Dec · 750.000 a month until January, then 250.000 a month');
  if (look) await shot(page, '3-budget-sheet-fund');
  await again.getByRole('button', { name: 'Save budget' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/** The club's row on the Spending tab of `month`. */
async function clubRow(page: Page, month: string) {
  await page.goto(`/budget?month=${month}`);
  await openDrawer(page, 'Education');
  const row = page.getByTestId(`line-${CLUB}`);
  await row.scrollIntoViewIfNeeded();
  return row;
}

test('a budget with a sinking fund: set up, marked on the 1st, monthly on Budget, the payment not counted twice', async ({ page }) => {
  await page.clock.setSystemTime(at('2026-11-27'));
  await openAccount(page, { subtype: 'savings', name: TAGIHAN, balance: '6400000', opened: '2026-11-01' });
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '12400000', opened: '2026-11-01' });
  await setUpClub(page, TAGIHAN, true);

  // The sheet opens again on the fund, its line from the stored fund.
  await page.goto('/budget?tab=plan');
  // Plan: the month's set-aside, exact — the first round's 750.000, no ≈ — under Set aside (owner, 3 Dec 2026), with
  // how it is set, its months and where it is kept.
  const plan = page.getByTestId(`plan-set-aside-${CLUB}`);
  await expect(plan).toContainText(`1.500.000 every 6 months · Jan, Jul · Kept in ${TAGIHAN}`);
  await expect(plan.getByTestId('budget-figure')).toHaveText('750.000');
  await expect(plan.getByTestId('budget-approx')).toHaveCount(0);
  await expect(page.getByTestId('set-aside-line')).toContainText('750.000');
  await expect(plan.getByTestId('budget-figure')).toHaveText('750.000');
  await expect(plan.getByTestId('budget-approx')).toHaveCount(0);

  // 1 December: 750.000 marked. Budget reads it as the month's budget, used: 0 left.
  await page.clock.setSystemTime(at('2026-12-01'));
  const december = await clubRow(page, '2026-12');
  await expect(december).toHaveAttribute('aria-label', /, 750\.000 reserved/);
  await expect(december.getByTestId('budget-figure')).toHaveText('0');
  await shot(page, '4-spending-december');

  // The account marks it: Set aside 750.000, free still 6.400.000 less it, and the fund listed with its bar.
  await openWalletAccount(page, TAGIHAN);
  const fund = page.getByTestId(`fund-row-${CLUB}`);
  await expect(page.getByText('Sinking funds', { exact: true })).toBeVisible();
  await expect(page.getByText('Saving for bills')).toHaveCount(0);
  await expect(fund.getByTestId('fund-words')).toHaveText('750.000 of 1.500.000 · paid in January');
  await expect(fund.getByTestId('fund-bar-missing')).toHaveCount(0);
  await expect(page.getByText(/Short by|Covered/)).toHaveCount(0);
  await fund.scrollIntoViewIfNeeded();
  await shot(page, '4b-account-december');

  // 8 January: the club paid from the fund's account, 1.500.000. Budget still reads 750.000 set aside, 0 left.
  await page.clock.setSystemTime(at('2027-01-08'));
  await page.goto('/wallet');
  await addTransaction(page, { description: 'After school club', paidWith: TAGIHAN, category: CLUB, amount: '1500000' });
  const january = await clubRow(page, '2027-01');
  await expect(january).toHaveAttribute('aria-label', /, 750\.000 reserved/);
  await expect(january.getByTestId('budget-figure')).toHaveText('0');
  await expect(page.getByTestId('budget-page').getByText(/Over by/)).toHaveCount(0);
  await shot(page, '5-spending-january');

  // The fund paid it and starts again for July: nothing held now.
  await openWalletAccount(page, TAGIHAN);
  await expect(page.getByTestId(`fund-row-${CLUB}`).getByTestId('fund-words')).toHaveText('0 of 1.500.000 · paid in July');

  // Plan, from February: 250.000 a month, exact.
  await page.clock.setSystemTime(at('2027-02-02'));
  await page.goto('/budget?tab=plan');
  await expect(plan.getByTestId('budget-figure')).toHaveText('250.000');
  await expect(plan.getByTestId('budget-approx')).toHaveCount(0);
  await plan.scrollIntoViewIfNeeded();
  await shot(page, '6-plan');
  await budgetTab(page, 'Spending');
  const february = await clubRow(page, '2027-02');
  await expect(february).toHaveAttribute('aria-label', /, 250\.000 reserved/);
});

test('set back to None, the marked money is let go and the budget reads every 6 months again', async ({ page }) => {
  await page.clock.setSystemTime(at('2026-11-27'));
  await openAccount(page, { subtype: 'savings', name: TAGIHAN, balance: '6400000', opened: '2026-11-01' });
  await setUpClub(page, TAGIHAN);
  await page.clock.setSystemTime(at('2026-12-03'));
  await (await clubRow(page, '2026-12')).click();
  const sheet = page.getByRole('dialog', { name: CLUB });
  await expect(sheet.getByTestId('sinking-fund-row')).toContainText(TAGIHAN);
  await pickSinkingFund(page, null, sheet);
  await expect(sheet.getByTestId('sinking-fund-row')).toContainText('None');
  await sheet.getByRole('button', { name: 'Save budget' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await openWalletAccount(page, TAGIHAN);
  await expect(page.getByTestId(`fund-row-${CLUB}`)).toHaveCount(0);
  // With no fund it is the Yearly budget's (owner, 3 Dec 2026): off the monthly page.
  await page.goto('/budget?month=2027-01');
  await expect(page.getByTestId('left-to-spend')).toBeVisible();
  await expect(page.getByTestId(`line-${CLUB}`)).toHaveCount(0);
  await page.getByTestId('budget-page-switch').click();
  await budgetTab(page, 'Plan');
  await expect(page.getByTestId(`yearly-plan-row-${CLUB}`)).toContainText('3.000.000');
});

test('the account lists budgets\' and bills\' funds together, a short one with its missing part in red', async ({ page }) => {
  await page.clock.setSystemTime(at('2026-11-27'));
  await openAccount(page, { subtype: 'savings', name: TAGIHAN, balance: '1000000', opened: '2026-11-01' });
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '12400000', opened: '2026-11-01' });

  // A bill saving up: Car insurance, 4.500.000 every year, due in June. One Sinking fund row in its settings.
  await page.goto('/bills/new');
  await page.getByLabel('Name', { exact: true }).fill('Car insurance');
  await page.getByLabel('Amount', { exact: true }).fill('4500000');
  await pickBillCategory(page);
  await pickBillPaidFrom(page, 'BCA Tahapan');
  await page.getByLabel('Repeats').selectOption('yearly');
  await page.getByLabel('Month', { exact: true }).selectOption('6');
  await page.getByLabel('Due by').selectOption('15');
  await expect(page.getByTestId('sinking-fund-row')).toContainText('None');
  await expect(page.getByRole('checkbox', { name: 'Save up for it' })).toHaveCount(0);
  await expect(page.getByTestId('fund-already-saved')).toHaveCount(0);
  await pickSinkingFund(page, TAGIHAN);
  await expect(page.getByTestId('fund-line')).toHaveText('642.858 a month · paid in June');
  await page.getByTestId('sinking-fund-row').scrollIntoViewIfNeeded();
  await shot(page, '7-bill-settings');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/bills$/);

  // Its page: three rows — the fund with its bar and grey line, History, Reserve.
  await showRepeating(page);
  await page.getByTestId('yearly-bill-row').filter({ hasText: 'Car insurance' }).click();
  const billFund = page.getByTestId('sinking-saved');
  await expect(billFund).toContainText(TAGIHAN);
  await expect(billFund.getByTestId('fund-words')).toHaveText('642.858 of 4.500.000 · 642.858 a month · paid in June');
  await expect(page.getByTestId('sinking-history')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reserve', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Reserve', exact: true }).scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, 120));
  await shot(page, '8-bill-page');

  // The club's fund in the same account; on 1 December the two promise more than the account holds.
  await setUpClub(page, TAGIHAN);
  await page.clock.setSystemTime(at('2026-12-02'));
  await openWalletAccount(page, TAGIHAN);
  await expect(page.getByText('Sinking funds', { exact: true })).toBeVisible();
  const club = page.getByTestId(`fund-row-${CLUB}`);
  const car = page.getByTestId('fund-row-Car insurance');
  await expect(club.getByTestId('fund-words')).toHaveText('750.000 of 1.500.000 · paid in January');
  await expect(car.getByTestId('fund-words')).toHaveText('1.285.716 of 4.500.000 · paid in June');
  // The shortage lands on the fund listed last: its missing part is red beside the green saved part. No "Short by".
  await expect(car.getByTestId('fund-bar-missing')).toBeVisible();
  await expect(car.getByTestId('fund-bar-saved')).toBeVisible();
  await expect(page.getByText(/Short by/)).toHaveCount(0);
  const red = await car.getByTestId('fund-bar-missing').evaluate((node) => getComputedStyle(node).backgroundColor);
  expect(red).toMatch(/^rgb\(255, 59, 48\)$/);
  await car.scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, 120));
  await shot(page, '9-account-funds');
});

test('a budget copied from a bill that saves up takes its fund over and reads monthly; the bill shows the same fund', async ({ page }) => {
  await page.clock.setSystemTime(at('2026-11-27'));
  await openAccount(page, { subtype: 'savings', name: TAGIHAN, balance: '6400000', opened: '2026-11-01' });
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '12400000', opened: '2026-11-01' });
  // The club as a bill, every 6 months from January, saving up in Tabungan Tagihan: 750.000 in November and December.
  await page.goto('/bills/new');
  await page.getByLabel('Name', { exact: true }).fill(CLUB);
  await page.getByLabel('Amount', { exact: true }).fill('1500000');
  await pickBillCategory(page, CLUB);
  await pickBillPaidFrom(page, 'BCA Tahapan');
  await page.getByLabel('Repeats').selectOption({ label: 'Every few months' });
  await page.getByLabel('Months', { exact: true }).selectOption('6');
  await page.getByLabel('Starting').selectOption('1');
  await page.getByLabel('Due by').selectOption('8');
  await pickSinkingFund(page, TAGIHAN);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/bills$/);

  // The budget, copied from the bill over the keyboard: its Sinking fund row shows the bill's fund, one fund per cost.
  await page.goto('/budget');
  const sheet = await openCapFromAdd(page, CLUB);
  await sheet.getByLabel('Amount', { exact: true }).click();
  await page.getByRole('listbox', { name: 'Figures to use' }).getByTestId('strip-suggestions').getByRole('option', { name: new RegExp(`^${CLUB},`) }).click();
  await expect(sheet.getByTestId('sinking-fund-row')).toContainText(TAGIHAN);
  // From what the bill saved (750.000): 375.000 in December and January.
  await expect(sheet.getByTestId('fund-line')).toHaveText('375.000 a month until January, then 250.000 a month');
  await sheet.getByRole('button', { name: 'Save budget' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Budget reads it monthly.
  await page.clock.setSystemTime(at('2026-12-02'));
  const december = await clubRow(page, '2026-12');
  await expect(december).toHaveAttribute('aria-label', /, 375\.000 reserved/);
  await expect(december.getByTestId('budget-figure')).toHaveText('0');

  // The bill's page shows the same fund: its account, bar and words. Its own History is gone with its own fund.
  await page.goto('/bills');
  await showRepeating(page);
  await page.getByTestId('yearly-bill-row').filter({ hasText: CLUB }).click();
  const fund = page.getByTestId('sinking-saved');
  await expect(fund).toContainText(TAGIHAN);
  await expect(fund.getByTestId('fund-words')).toHaveText('1.125.000 of 1.500.000 · 375.000 a month · paid in January');
  await expect(page.getByTestId('sinking-history')).toHaveCount(0);
  await fund.scrollIntoViewIfNeeded();
  await shot(page, '10-bill-page-budget-fund');
  // Its settings set that one fund.
  await page.getByRole('group', { name: 'Actions' }).getByRole('link', { name: 'Edit' }).click();
  await expect(page.getByTestId('sinking-fund-row')).toContainText(TAGIHAN);
  await expect(page.getByTestId('fund-line')).toHaveText('375.000 a month until January, then 250.000 a month');
  // The account lists one fund, not two.
  await openWalletAccount(page, TAGIHAN);
  await expect(page.locator('[data-testid^=fund-row-]')).toHaveCount(1);
  await expect(page.getByTestId(`fund-row-${CLUB}`).getByTestId('fund-words')).toHaveText('1.125.000 of 1.500.000 · paid in January');
});
