import { expect, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addCap, openPlan } from './budget';
import { pickBillCategory, pickBillPaidFrom, pickSinkingFund } from './bill-form';
import { openWorkspacePage } from './workspace-page';

/*
 * The Plan tab's Fixed budget (owner, 28 Nov 2026, option 2a): the take-home box has Fixed budget — the bills — between
 * the goals and Flexible budget (the budgets less what those bills take of them), and under the box a Fixed budget list
 * of the bills, each opening its bill. Without dates (owner, 3 Dec 2026, N1 + Qb): every bill at its usual month, the
 * same in every month — every 3 weeks × 52 ÷ 36 — saying how one that is not monthly is set, and in red when the bills
 * go above their budget. A bill every few months or a year is not here (owner, 4 Dec 2026, 5A): with a sinking fund it is
 * under Set aside, without one on the Yearly budget. Invented banks, names and figures.
 *
 * PLAN_SHOTS=<file.png> also saves the whole Plan tab.
 */

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

async function addBill(page: Page, o: { name: string; amount: string; category: string; day: string; yearlyIn?: string; fund?: string; weeksFrom?: string }) {
  await page.goto('/bills/new');
  await page.getByLabel('Name', { exact: true }).fill(o.name);
  await page.getByLabel('Amount', { exact: true }).fill(o.amount);
  await pickBillCategory(page, o.category);
  await pickBillPaidFrom(page, 'BCA Tahapan');
  if (o.weeksFrom) {
    await page.getByLabel('Repeats').selectOption({ label: 'Every few weeks' });
    await expect(page.getByLabel('Every', { exact: true })).toHaveValue('3');
    await page.getByLabel('Starts on').fill(o.weeksFrom);
  } else if (o.yearlyIn) {
    await page.getByLabel('Repeats').selectOption('yearly');
    await page.getByLabel('Month', { exact: true }).selectOption(o.yearlyIn);
    await page.getByLabel('Due by').selectOption(o.day);
  } else await page.getByLabel('Bill date').selectOption(o.day);
  if (o.fund) await pickSinkingFund(page, o.fund);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/bills$/);
}

test('Plan: Fixed budget lists the bills, Flexible budget is the budgets less them, and a bill opens its page', async ({ page }) => {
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

  // The box: six rows, Fixed budget between the goals and Set aside, then Flexible budget.
  const legend = page.getByTestId('plan-legend');
  await expect(legend.locator('li')).toHaveText([/^Debt payments/, /^Goal funds/, /^Sinking funds/, /^Fixed budget/, /^Flexible budget/, /^Unplanned/]);
  // Car tax, 1.200.000 every March and saving up in a fund, is not in Fixed budget (owner, 4 Dec 2026, 2A/5A): it is under
  // Set aside at what its fund puts aside this month, 1.200.000 over November to February.
  await expect(page.getByTestId('plan-bill-Car tax')).toHaveCount(0);
  await expect(page.getByTestId('plan-set-aside-Car tax').getByTestId('budget-figure')).toHaveText('300.000');
  // Laid out like Fixed budget (owner, 5 Dec 2026): under its parent, one grey line — the month it is paid · where it is kept.
  await expect(page.getByTestId('plan-set-aside-Car tax')).toHaveAttribute('aria-label', 'Car tax, 300.000 a month set aside, paid in March, kept in BCA Savings');
  await expect(page.getByTestId('plan-set-aside-Car tax')).toContainText('March · BCA Savings');
  const sinkingGroup = page.getByTestId('plan-sinking-group-Government & taxes');
  await expect(sinkingGroup.getByTestId('budget-figure')).toHaveText('300.000');
  // Its parent folds with a memory of its own: Fixed budget's headings stay as they are.
  await sinkingGroup.tap();
  await expect(page.getByTestId('plan-set-aside-Car tax')).toHaveCount(0);
  await sinkingGroup.tap();
  await expect(page.getByTestId('plan-set-aside-Car tax')).toBeVisible();
  await expect(page.getByTestId('set-aside-line')).toContainText('300.000');
  const grouped = (minor: number) => minor.toLocaleString('id-ID');
  const fixedMinor = 900_000 + 400_000 + 350_000;
  await expect(page.getByTestId('fixed-line')).toContainText(grouped(fixedMinor));
  // Utilities' 1.500.000 less the 1.300.000 of bills in it, and Groceries whole; Gym has no budget, so it is in Fixed only.
  await expect(page.getByTestId('caps-total')).toContainText('5.200.000');
  await expect(page.getByTestId('left-over-plan')).toContainText(grouped(15_000_000 - fixedMinor - 300_000 - 5_200_000));

  // Under the box: one group a row, each with the box's figure.
  const headings = page.getByRole('heading', { level: 2 });
  await expect(headings).toHaveText(['Debt payments', 'Sinking funds', 'Fixed budget', 'Flexible budget']);
  await expect(page.getByText(grouped(fixedMinor), { exact: true }).first()).toBeVisible();
  await expect(page.getByText('5.200.000', { exact: true }).first()).toBeVisible();
  // Grouped like No budget yet (owner, 1 Dec 2026, 2a): each parent category in the category list's order with its
  // bills added, its bills under it by name, with no due day (owner, 3 Dec 2026, N1).
  const headingsOf = page.locator('[data-testid^="plan-fixed-group-"][data-testid$="-name"]');
  await expect(headingsOf).toHaveText(['Personal care', 'Utilities']);
  await expect(page.getByTestId('plan-fixed-group-Personal care').getByTestId('budget-figure')).toHaveText('350.000');
  await expect(page.getByTestId('plan-fixed-group-Utilities').getByTestId('budget-figure')).toHaveText('1.300.000');
  const rows = page.locator('[data-testid^="plan-bill-"][data-testid$="-name"]');
  await expect(rows).toHaveText(['Gym', 'Indihome', 'PLN']);
  await expect(page.getByTestId('plan-bill-PLN')).toContainText('900.000');
  // A monthly bill says nothing more: no grey line, no ≈.
  await expect(page.getByTestId('plan-bill-PLN-setting')).toHaveCount(0);
  await expect(page.getByTestId('plan-bill-PLN').getByTestId('budget-approx')).toHaveCount(0);
  // A heading folds its bills and opens them again; its figure stays.
  await page.getByTestId('plan-fixed-group-Utilities').tap();
  await expect(page.getByTestId('plan-fixed-group-Utilities')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('plan-bill-PLN')).toHaveCount(0);
  await expect(page.getByTestId('plan-fixed-group-Utilities').getByTestId('budget-figure')).toHaveText('1.300.000');
  // Folding a category's bills leaves its budget in Flexible budget as it was.
  await expect(page.getByTestId('plan-budget-Utilities')).toBeVisible();
  await page.getByTestId('plan-fixed-group-Utilities').tap();
  await expect(page.getByTestId('plan-bill-PLN')).toBeVisible();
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
  await page.getByTestId('plan-bill-PLN').tap();
  await expect(page).toHaveURL(/\/bills\/[^/?]+/);
  await expect(page.getByRole('heading', { name: 'PLN', exact: true })).toBeVisible();
});

test('Plan: with no bill, Fixed budget says so and is nought', async ({ page }) => {
  await page.goto('/budget?tab=plan');
  await expect(page.getByTestId('fixed-line')).toContainText('0');
  await expect(page.getByTestId('plan-fixed-none')).toHaveText('No bills');
});

test('Plan without dates: a yearly bill with no fund on the Yearly budget, a bill due next budget month, every 3 weeks as its budget, and a bill above its budget', async ({ page }) => {
  // 3 Dec, months from the 25th: this budget month is 25 Nov – 24 Dec.
  await page.clock.setSystemTime(new Date('2026-12-03T10:00:00'));
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '30000000' });
  await openWorkspacePage(page, 'Personal');
  await page.getByTestId('ws-month-start-row').click();
  await page.getByTestId('month-start-25').click();
  await expect(page.getByTestId('month-start-25')).toHaveAttribute('aria-checked', 'true');
  // Cleaner, new this month on the 30th: its first one is 30 Dec, in next budget month.
  await addBill(page, { name: 'Cleaner', amount: '650000', category: 'Home services', day: '30' });
  await addBill(page, { name: 'Car tax', amount: '2400000', category: 'Motor vehicle tax', day: '20', yearlyIn: '1' });
  await addBill(page, { name: 'Power token', amount: '1003500', category: 'Electricity', day: '3', weeksFrom: '2026-11-03' });
  await addBill(page, { name: 'School fee', amount: '3050000', category: 'Tuition fees', day: '1' });
  await page.goto('/budget');
  await addCap(page, { option: 'Electricity', amount: '1003500', every: 'weeks-3' });
  await addCap(page, { option: 'Tuition fees', amount: '3000000' });
  await addCap(page, { option: 'Groceries', amount: '3500000' });
  await openPlan(page);

  // Every monthly bill, dates left out: 650.000 + ≈1.450.000 + 3.050.000. Car tax, 2.400.000 a year with no sinking fund,
  // is paid whole in January from yearly income: the Yearly budget's, never in the monthly Fixed budget (owner, 4 Dec 2026, 5A).
  await expect(page.locator('[data-testid^="plan-bill-"][data-testid$="-name"]')).toHaveText(['Cleaner', 'School fee', 'Power token']);
  await expect(page.getByTestId('fixed-line')).toContainText('5.150.000');
  await expect(page.getByTestId('plan-bill-Cleaner').getByTestId('budget-figure')).toHaveText('650.000');
  await expect(page.getByTestId('plan-bill-Car tax')).toHaveCount(0);
  // 1.003.500 every 3 weeks: ≈1.450.000, the figure its budget shows, so the budget is all bills and not in Flexible.
  const power = page.getByTestId('plan-bill-Power token');
  await expect(power.getByTestId('budget-figure')).toHaveText('≈1.450.000');
  await expect(page.getByTestId('plan-bill-Power token-setting')).toHaveText('1.003.500 every 3 weeks');
  await expect(power).toHaveAttribute('aria-label', 'Power token, 1.003.500 every 3 weeks, about 1.450.000 a month');
  await expect(page.getByTestId('plan-budget-Electricity')).toHaveCount(0);
  // School fee is 50.000 above Tuition fees' 3.000.000: a red line, and Tuition fees is not in Flexible.
  await expect(page.getByTestId('plan-bill-School fee-over')).toHaveText('50.000 above Tuition fees budget');
  await expect(page.getByTestId('plan-bill-School fee')).toHaveAttribute('aria-label', 'School fee, 3.050.000, 50.000 above Tuition fees budget');
  await expect(page.getByTestId('plan-bill-School fee-setting')).toHaveCount(0);
  await expect(page.getByTestId('plan-budget-Tuition fees')).toHaveCount(0);
  await expect(page.getByTestId('caps-total')).toContainText('3.500.000');
  if (process.env.PLAN_SHOTS) {
    await page.addStyleTag({ content: 'nav[aria-label="Main"] { display: none !important; }' });
    await page.screenshot({ path: process.env.PLAN_SHOTS.replace(/\.png$/, '-no-dates.png'), fullPage: true });
  }

  // Next month reads the same Plan.
  await page.clock.setSystemTime(new Date('2027-01-10T10:00:00'));
  await page.reload();
  await openPlan(page);
  await expect(page.getByTestId('fixed-line')).toContainText('5.150.000');
  await expect(page.getByTestId('caps-total')).toContainText('3.500.000');
});
