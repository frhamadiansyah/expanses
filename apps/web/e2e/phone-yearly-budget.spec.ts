import { expect, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';
import { pickBillCategory, pickBillPaidFrom } from './bill-form';
import { budgetTab, openCapFromAdd, openPlan } from './budget';
import { openCategory } from './categories';

/*
 * The Yearly budget on a phone (owner, 3 Dec 2026): yearly costs never mix into the monthly budget. Two pages, Monthly
 * budget and Yearly budget, switched by the round calendar at the top right (1 or 12). Invented bank, names and figures:
 * Life insurance 6.000.000 a year (March, paid 15 March), Health insurance 9.000.000 (June); Bonus & benefits 20.000.000
 * received 10 March. Today 20 April 2027.
 *
 * SHOTS_DIR=<dir> also saves the pages.
 */

const SHOTS = process.env.SHOTS_DIR;
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
};

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

/** A budget a year, due in `month` (YYYY-MM), set from the monthly Plan's ＋ Add: it goes to the Yearly budget. */
async function yearlyBudget(page: Page, category: string, amount: string, month: string) {
  const sheet = await openCapFromAdd(page, category);
  await sheet.getByLabel('Amount', { exact: true }).fill(amount);
  await sheet.getByLabel('Every', { exact: true }).selectOption('yearly');
  await sheet.getByLabel('Starts in').selectOption(month);
  await sheet.getByRole('button', { name: 'Save budget' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

const switchPage = (page: Page) => page.getByTestId('budget-page-switch');

test('Monthly and Yearly budget: the 1 | 12 switch, Y2 against yearly income, its Plan, and Yearly income Counted from', async ({ page }) => {
  await page.clock.setSystemTime(new Date('2027-03-01T10:00:00'));
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '100000000' });
  await page.clock.setSystemTime(new Date('2027-04-20T10:00:00'));
  await page.goto('/');
  await addTransaction(page, { mode: 'Income', description: 'Year-end bonus', paidWith: 'BCA Tahapan', category: 'Bonus & benefits', amount: '20000000', date: '2027-03-10' });
  await addTransaction(page, { description: 'Life cover', paidWith: 'BCA Tahapan', category: 'Life insurance', amount: '6000000', date: '2027-03-15' });

  // No Yearly income switch on the income category's own page any more (owner, 7 Dec 2026, W1).
  await openCategory(page, 'Bonus & benefits', 'income');
  await expect(page.getByTestId('category-hero')).toBeVisible();
  await expect(page.getByTestId('yearly-income-switch')).toHaveCount(0);
  await expect(page.getByText('Counted on the Yearly budget page.')).toHaveCount(0);

  // The monthly page: its title, and a calendar reading 1.
  await page.goto('/budget');
  await expect(page.getByRole('heading', { name: 'Monthly budget', exact: true })).toBeVisible();
  await expect(switchPage(page).getByTestId('budget-page-glyph')).toHaveAttribute('data-figure', '1');
  await yearlyBudget(page, 'Life insurance', '6000000', '2027-03');
  await yearlyBudget(page, 'Health insurance', '9000000', '2027-06');
  const groceries = await openCapFromAdd(page, 'Groceries');
  await groceries.getByLabel('Amount', { exact: true }).fill('3500000');
  await groceries.getByRole('button', { name: 'Save budget' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Nothing yearly on the monthly page: only Groceries is budgeted, and the insurance is in no list.
  await budgetTab(page, 'Spending');
  await expect(page.getByTestId('budget-gauge')).toBeVisible();
  await expect(page.getByTestId('left-to-spend')).toContainText('Rp 3.500.000');
  await expect(page.getByTestId('line-Life insurance')).toHaveCount(0);
  await expect(page.getByTestId('uncapped-Life insurance')).toHaveCount(0);
  await shot(page, '1-monthly-spending');

  // The yearly page: nothing counted yet, and its Spending says where to pick the categories.
  await switchPage(page).click();
  await expect(page.getByRole('heading', { name: 'Yearly budget', exact: true })).toBeVisible();
  await expect(page.getByTestId('yearly-income-none')).toHaveText('No income counted yet. Pick categories in Plan › Yearly income.');

  // Counted from (W1), on the Plan's Yearly income sheet: tick Bonus & benefits, back, and ✓ saves the tick alone with
  // no figure typed. ✕ first throws a tick away.
  await budgetTab(page, 'Plan');
  await page.getByTestId('yearly-income-line').click();
  let sheet = page.getByRole('dialog', { name: 'Yearly income' });
  await expect(sheet.getByTestId('counted-from-row')).toContainText('None');
  await expect(sheet.getByText('Income in these categories shows in the Yearly income list.')).toBeVisible();
  await sheet.getByTestId('counted-from-row').click();
  let counted = page.getByRole('dialog', { name: 'Counted from' });
  await expect(counted.getByText('Income categories. Tick each one that comes once a year.')).toBeVisible();
  await counted.getByTestId('counted-from-Bonus & benefits').click();
  await expect(counted.getByTestId('counted-from-Bonus & benefits')).toHaveAttribute('aria-checked', 'true');
  await counted.getByRole('button', { name: 'Yearly income', exact: true }).click();
  sheet = page.getByRole('dialog', { name: 'Yearly income' });
  await expect(sheet.getByTestId('counted-from-row')).toContainText('Bonus & benefits');
  await sheet.getByRole('button', { name: 'Close' }).click();
  await page.getByTestId('discard-changes').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByTestId('yearly-income-line').click();
  sheet = page.getByRole('dialog', { name: 'Yearly income' });
  await expect(sheet.getByTestId('counted-from-row')).toContainText('None');
  await sheet.getByTestId('counted-from-row').click();
  counted = page.getByRole('dialog', { name: 'Counted from' });
  await counted.getByTestId('counted-from-Bonus & benefits').click();
  await counted.getByRole('button', { name: 'Yearly income', exact: true }).click();
  sheet = page.getByRole('dialog', { name: 'Yearly income' });
  await sheet.getByRole('button', { name: 'Save yearly income' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await budgetTab(page, 'Spending');

  // Y2: 20.000.000 received − 6.000.000 paid − 9.000.000 still to pay = 5.000.000.
  await expect(switchPage(page).getByTestId('budget-page-glyph')).toHaveAttribute('data-figure', '12');
  await expect(page.getByTestId('yearly-year')).toHaveText('2027');
  const card = page.getByTestId('yearly-left-card');
  await expect(card.getByTestId('gauge-figure')).toHaveText('Rp 5.000.000');
  await expect(card).toContainText('Left after yearly costs');
  await expect(card).toContainText('Rp 20.000.000');
  await expect(card).toContainText('Yearly income');
  await expect(card).toContainText('Rp 6.000.000');
  await expect(card).toContainText('8 months');
  await expect(page.getByTestId('yearly-from-received')).toHaveText('From income received');
  await expect(page.getByTestId('yearly-paid-of')).toHaveText('6.000.000 of 15.000.000');
  await expect(page.getByTestId('yearly-row-Life insurance')).toContainText('6.000.000 a year');
  await expect(page.getByTestId('yearly-row-Life insurance')).toContainText('Paid 15 Mar');
  await expect(page.getByTestId('yearly-row-Health insurance')).toContainText('Jun');
  await expect(page.getByTestId('yearly-received-of')).toHaveText('20.000.000 of 20.000.000');
  await expect(page.getByTestId('yearly-income-Bonus & benefits')).toContainText('10 Mar');
  await shot(page, '2-yearly-spending');

  // Its Plan: the yearly income typed like the take-home.
  await budgetTab(page, 'Plan');
  await page.getByTestId('yearly-income-line').click();
  const income = page.getByRole('dialog', { name: 'Yearly income' });
  await income.getByLabel('Yearly income', { exact: true }).fill('35000000');
  await income.getByRole('button', { name: 'Save yearly income' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('yearly-income-figure')).toHaveText('Rp 35.000.000');
  await expect(page.getByTestId('yearly-plan-budgets')).toContainText('15.000.000');
  await expect(page.getByTestId('yearly-plan-unplanned')).toContainText('20.000.000');
  await expect(page.getByTestId('yearly-plan-row-Health insurance')).toContainText('Jun');
  await expect(page.getByTestId('yearly-plan-row-Health insurance')).toContainText('9.000.000');

  // ＋ Add budget sets a yearly one: a year from this month, through the budget's own sheet.
  await page.getByTestId('yearly-add-budget').click();
  const add = page.getByRole('dialog', { name: 'Add a yearly budget' });
  await add.getByTestId('add-row-Critical insurance').click();
  const critical = page.getByRole('dialog', { name: 'Critical insurance' });
  await expect(critical.getByLabel('Every', { exact: true })).toHaveValue('yearly');
  await critical.getByLabel('Amount', { exact: true }).fill('3000000');
  await critical.getByLabel('Starts in').selectOption('2027-09');
  await critical.getByRole('button', { name: 'Save budget' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('yearly-plan-row-Critical insurance')).toContainText('Sep');
  await expect(page.getByTestId('yearly-plan-unplanned')).toContainText('17.000.000');
  await shot(page, '3-yearly-plan');

  // Remembered on this device: the Budget page opens on the yearly page again.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Yearly budget', exact: true })).toBeVisible();
  await switchPage(page).click();
  await expect(page.getByRole('heading', { name: 'Monthly budget', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Monthly budget', exact: true })).toBeVisible();
});

test('Yearly ＋ Add budget copies a bill every few months or a year: its amount a year and its month', async ({ page }) => {
  await page.clock.setSystemTime(new Date('2027-04-20T10:00:00'));
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '30000000' });
  await page.goto('/bills/new');
  await page.getByLabel('Name', { exact: true }).fill('Academic fee');
  await page.getByLabel('Amount', { exact: true }).fill('12000000');
  await pickBillCategory(page, 'Tuition fees');
  await pickBillPaidFrom(page, 'BCA Tahapan');
  await page.getByLabel('Repeats').selectOption('yearly');
  await page.getByLabel('Month', { exact: true }).selectOption('7');
  await page.getByLabel('Due by').selectOption('10');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/bills$/);

  // A bill once a year with no sinking fund is never in the monthly Plan's Fixed budget (5A, owner 4 Dec 2026).
  await page.goto('/budget');
  await openPlan(page);
  await expect(page.getByTestId('plan-bill-Academic fee')).toHaveCount(0);

  await switchPage(page).click();
  await budgetTab(page, 'Plan');
  await page.getByTestId('yearly-add-budget').click();
  const add = page.getByRole('dialog', { name: 'Add a yearly budget' });
  await add.getByTestId('add-bill-Academic fee').click();
  const sheet = page.getByRole('dialog', { name: 'Tuition fees' });
  await expect(sheet.getByLabel('Amount', { exact: true })).toHaveValue('12.000.000');
  await expect(sheet.getByLabel('Every', { exact: true })).toHaveValue('yearly');
  await expect(sheet.getByLabel('Starts in')).toHaveValue('2027-07');
  await sheet.getByRole('button', { name: 'Save budget' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('yearly-plan-row-Tuition fees')).toContainText('Jul');
  await expect(page.getByTestId('yearly-plan-row-Tuition fees')).toContainText('12.000.000');

  // After: the bill is the Yearly budget's, so the monthly Plan's Fixed budget no longer counts it.
  await switchPage(page).click();
  await openPlan(page);
  await expect(page.getByTestId('plan-bill-Academic fee')).toHaveCount(0);
});

test('the Yearly Plan is a usual year (Y3): a bill set up in December, first due next January, counts at January; Spending keeps real years', async ({ page }) => {
  await page.clock.setSystemTime(new Date('2026-12-05T10:00:00'));
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '30000000' });
  await page.goto('/bills/new');
  await page.getByLabel('Name', { exact: true }).fill('School fee');
  await page.getByLabel('Amount', { exact: true }).fill('4100000');
  await pickBillCategory(page, 'Tuition fees');
  await pickBillPaidFrom(page, 'Bank Contoh');
  await page.getByLabel('Repeats').selectOption('yearly');
  await page.getByLabel('Month', { exact: true }).selectOption('1');
  await page.getByLabel('Due by').selectOption('12');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/bills$/);

  await page.goto('/budget');
  await switchPage(page).click();
  await expect(page.getByRole('heading', { name: 'Yearly budget', exact: true })).toBeVisible();

  // The Plan: no year, no ‹ ›; the bill at its usual month, counted, never a dash.
  await budgetTab(page, 'Plan');
  await expect(page.getByTestId('yearly-year-picker')).toHaveCount(0);
  const row = page.getByTestId('yearly-plan-row-School fee');
  await expect(row).toContainText('January');
  await expect(row).toContainText('4.100.000');
  await expect(row).not.toContainText('—');
  await expect(row).not.toContainText('2027');
  await expect(page.getByTestId('yearly-plan-bills-total')).toHaveText('4.100.000');
  await expect(page.getByTestId('yearly-plan-budgets')).toContainText('4.100.000');

  // Spending keeps its real year: 2026 has no payment of it, next January 2027; 2027 has it in January.
  await budgetTab(page, 'Spending');
  await expect(page.getByTestId('yearly-year')).toHaveText('2026');
  await expect(page.getByTestId('yearly-row-School fee')).toContainText('next: January 2027');
  await page.getByRole('button', { name: 'Next year' }).click();
  await expect(page.getByTestId('yearly-year')).toHaveText('2027');
  await expect(page.getByTestId('yearly-row-School fee')).toContainText('Jan');
  await expect(page.getByTestId('yearly-row-School fee')).toContainText('4.100.000');
});
