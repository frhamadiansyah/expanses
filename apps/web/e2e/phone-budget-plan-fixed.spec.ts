import { expect, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addCap, openPlan } from './budget';
import { pickBillCategory, pickBillPaidFrom, pickSinkingFund } from './bill-form';

/*
 * The Plan tab's Fixed budget (owner, 28 Nov 2026, option 2a): the take-home box has Fixed budget — the month's bills —
 * between the goals and Flexible budget (the budgets less what those bills take of them), and under the box a Fixed
 * budget list of the bills, each opening its bill. Invented banks, names and figures.
 *
 * PLAN_SHOTS=<file.png> also saves the whole Plan tab.
 */

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

async function addBill(page: Page, o: { name: string; amount: string; category: string; day: string; yearlyIn?: string; fund?: string }) {
  await page.goto('/bills/new');
  await page.getByLabel('Name', { exact: true }).fill(o.name);
  await page.getByLabel('Amount', { exact: true }).fill(o.amount);
  await pickBillCategory(page, o.category);
  await pickBillPaidFrom(page, 'BCA Tahapan');
  if (o.yearlyIn) {
    await page.getByLabel('Repeats').selectOption('yearly');
    await page.getByLabel('Month', { exact: true }).selectOption(o.yearlyIn);
    await page.getByLabel('Due by').selectOption(o.day);
  } else await page.getByLabel('Bill date').selectOption(o.day);
  if (o.fund) await pickSinkingFund(page, o.fund);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/bills$/);
}

test('Plan: Fixed budget lists the month’s bills, Flexible budget is the budgets less them, and a bill opens its page', async ({ page }) => {
  await page.clock.setSystemTime(new Date('2026-11-10T10:00:00'));
  await openAccount(page, { subtype: 'savings', name: 'BCA Savings', balance: '5000000' });
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '20000000' });
  // Two bills inside the Utilities budget, one with no budget above it, and a yearly one saving up in a fund.
  await addBill(page, { name: 'PLN', amount: '900000', category: 'Electricity', day: '20' });
  await addBill(page, { name: 'Indihome', amount: '400000', category: 'Internet provider', day: '5' });
  await addBill(page, { name: 'Gym', amount: '350000', category: 'Sports & fitness', day: '15' });
  await addBill(page, { name: 'Car tax', amount: '1200000', category: 'Motor vehicle tax', day: '5', yearlyIn: '3', fund: 'BCA Savings' });
  await page.goto('/budget');
  await addCap(page, { option: 'Utilities', amount: '1500000' });
  await addCap(page, { option: 'Groceries', amount: '5000000' });
  await openPlan(page);
  await page.getByTestId('income-line').tap();
  const takeHome = page.getByRole('dialog', { name: 'Take-home' });
  await takeHome.getByLabel('Take-home', { exact: true }).fill('15000000');
  await takeHome.getByRole('button', { name: 'Save take-home' }).tap();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // The box: five rows, Fixed budget between the goals and Flexible budget.
  const legend = page.getByTestId('plan-legend');
  await expect(legend.locator('li')).toHaveText([/^Debt payments/, /^Goal funding/, /^Fixed budget/, /^Flexible budget/, /^Unplanned/]);
  const reserved = page.getByTestId('plan-bill-Car tax · reserved');
  await expect(reserved).toBeVisible();
  const reservedMinor = Number((await reserved.innerText()).replace(/\D/g, ''));
  expect(reservedMinor).toBeGreaterThan(0);
  const grouped = (minor: number) => minor.toLocaleString('id-ID');
  const fixedMinor = 900_000 + 400_000 + 350_000 + reservedMinor;
  await expect(page.getByTestId('fixed-line')).toContainText(grouped(fixedMinor));
  // Utilities' 1.500.000 less the 1.300.000 of bills in it, and Groceries whole; Gym has no budget, so it is in Fixed only.
  await expect(page.getByTestId('caps-total')).toContainText('5.200.000');
  await expect(page.getByTestId('left-over-plan')).toContainText(grouped(15_000_000 - fixedMinor - 5_200_000));

  // Under the box: one group a row, each with the box's figure.
  const headings = page.getByRole('heading', { level: 2 });
  await expect(headings).toHaveText(['Debt payments', 'Fixed budget', 'Flexible budget']);
  await expect(page.getByText(grouped(fixedMinor), { exact: true }).first()).toBeVisible();
  await expect(page.getByText('5.200.000', { exact: true }).first()).toBeVisible();
  // Grouped like No budget yet (owner, 1 Dec 2026, 2a): each parent category in the category list's order with its
  // bills added, its bills under it soonest first, each by its due day; the fund's set-aside on the 1st.
  const headingsOf = page.locator('[data-testid^="plan-fixed-group-"][data-testid$="-name"]');
  await expect(headingsOf).toHaveText(['Personal care', 'Government & taxes', 'Utilities']);
  await expect(page.getByTestId('plan-fixed-group-Personal care').getByTestId('budget-figure')).toHaveText('350.000');
  await expect(page.getByTestId('plan-fixed-group-Government & taxes').getByTestId('budget-figure')).toHaveText(grouped(reservedMinor));
  await expect(page.getByTestId('plan-fixed-group-Utilities').getByTestId('budget-figure')).toHaveText('1.300.000');
  const rows = page.locator('[data-testid^="plan-bill-"][data-testid$="-name"]');
  await expect(rows).toHaveText(['Gym · 15 Nov', 'Car tax · reserved', 'Indihome · 5 Nov', 'PLN · 20 Nov']);
  await expect(page.getByTestId('plan-bill-PLN · 20 Nov')).toContainText('900.000');
  // A heading folds its bills and opens them again; its figure stays.
  await page.getByTestId('plan-fixed-group-Utilities').tap();
  await expect(page.getByTestId('plan-fixed-group-Utilities')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('plan-bill-PLN · 20 Nov')).toHaveCount(0);
  await expect(page.getByTestId('plan-fixed-group-Utilities').getByTestId('budget-figure')).toHaveText('1.300.000');
  // Folding a category's bills leaves its budget in Flexible budget as it was.
  await expect(page.getByTestId('plan-budget-Utilities')).toBeVisible();
  await page.getByTestId('plan-fixed-group-Utilities').tap();
  await expect(page.getByTestId('plan-bill-PLN · 20 Nov')).toBeVisible();
  // Flexible budget's rows show what is left after the bills (owner, 1 Dec 2026, 1a): Utilities 200.000, Groceries whole,
  // adding up to the header.
  await expect(page.getByTestId('plan-budget-Utilities').getByTestId('budget-figure')).toHaveText('200.000');
  await expect(page.getByTestId('plan-budget-Groceries').getByTestId('budget-figure')).toHaveText('5.000.000');
  await page.getByRole('button', { name: 'About Flexible budget' }).tap();
  await expect(page.getByText('Budgets less the bills already in Fixed budget.')).toBeVisible();
  if (process.env.PLAN_SHOTS) {
    for (const name of ['Install Expanses', 'Not backed up']) {
      const notice = page.getByRole('status').filter({ hasText: name }).getByRole('button', { name: 'Dismiss' });
      if (await notice.isVisible()) await notice.tap();
    }
    // A whole-page shot draws the floating tab bar over the middle of the list: left out of the picture.
    await page.addStyleTag({ content: 'nav[aria-label="Main"] { display: none !important; }' });
    await page.screenshot({ path: process.env.PLAN_SHOTS, fullPage: true });
  }

  // A tap opens the bill's page.
  await page.getByTestId('plan-bill-PLN · 20 Nov').tap();
  await expect(page).toHaveURL(/\/bills\/[^/?]+/);
  await expect(page.getByRole('heading', { name: 'PLN', exact: true })).toBeVisible();
});

test('Plan: with no bill this month, Fixed budget says so and is nought', async ({ page }) => {
  await page.goto('/budget?tab=plan');
  await expect(page.getByTestId('fixed-line')).toContainText('0');
  await expect(page.getByTestId('plan-fixed-none')).toHaveText('None this month');
});
