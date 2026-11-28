import { expect, type Page, test } from '@playwright/test';
import { openAccount, openLoan } from './accounts';
import { openGoalForm } from './goals';
import { addTransaction } from './add-transaction';
import { expectClearOfStrip, openDrawer } from './budget';

/*
 * The Budget redesign (owner, 26 Nov 2026): Spending · Plan above the month, the month on Spending alone; the Plan tab
 * in place of Edit budgets; ＋ Add a budget as the whole category tree, style "i"; a change counting from this month on
 * (Way 2); and, with no take-home typed, last month's income as the take-home (option A). Invented figures.
 */

const SHOTS = process.env.SHOTS_DIR;
async function shot(page: Page, name: string, fullPage = false) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage });
}

/** The browser's own notices (install, backup) off the screen, so a shot shows the page. */
async function quiet(page: Page) {
  for (const name of ['Install Expanses', 'Not backed up']) {
    const notice = page.getByRole('status').filter({ hasText: name }).getByRole('button', { name: 'Dismiss' });
    if (await notice.isVisible()) await notice.tap();
  }
}

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

const tab = (page: Page, name: 'Spending' | 'Plan') => page.getByRole('radiogroup', { name: 'Budget view' }).getByRole('radio', { name });

async function setFromAdd(page: Page, category: string, amount: string) {
  await tab(page, 'Plan').tap();
  await page.getByTestId('add-budget-open').tap();
  await page.getByRole('dialog', { name: 'Add a budget' }).getByTestId(`add-row-${category}`).tap();
  const sheet = page.getByRole('dialog', { name: category });
  await sheet.getByLabel('Amount', { exact: true }).fill(amount);
  await sheet.getByRole('button', { name: 'Save budget' }).tap();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

test('by thumb: Plan replaces Edit budgets, ＋ Add opens the tree, and a change keeps last month at its old figure', async ({ page }) => {
  // October: the budget is set, and October is spent.
  await page.clock.setSystemTime(new Date('2026-10-08T10:00:00'));
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '40000000', opened: '2026-09-01' });
  await page.goto('/transactions');
  await addTransaction(page, { mode: 'Income', description: 'Gaji', paidWith: 'Bank Contoh', category: 'Salary, wage, or pay', amount: '26500000', date: '2026-10-01' });
  await addTransaction(page, { description: 'Pasar', paidWith: 'Bank Contoh', category: 'Groceries', amount: '4800000', date: '2026-10-06' });
  await addTransaction(page, { description: 'Sabun', paidWith: 'Bank Contoh', category: 'Supplies', amount: '220000', date: '2026-10-07' });
  await page.goto('/budget');
  await setFromAdd(page, 'Groceries', '5000000');

  // November.
  await page.clock.setSystemTime(new Date('2026-11-21T10:00:00'));
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Pasar', paidWith: 'Bank Contoh', category: 'Groceries', amount: '1250000', date: '2026-11-05' });
  await addTransaction(page, { description: 'Makan siang', paidWith: 'Bank Contoh', category: 'Restaurants', amount: '450000', date: '2026-11-06' });
  // A home loan paid this month, and a goal with a monthly amount: the Plan tab's other two groups.
  await openLoan(page, { kind: 'Home mortgage', name: 'Rumah Contoh', owed: '300000000', lender: 'Bank Contoh', interestRate: '7.5', months: '120' });
  await page.getByText('Rumah Contoh', { exact: true }).first().tap();
  await page.getByRole('group', { name: 'Actions' }).getByRole('button', { name: 'Pay', exact: true }).tap();
  await page.getByRole('dialog', { name: 'Pay' }).getByRole('button', { name: 'Save payment' }).tap();
  await expect(page.getByTestId('loan-payment')).toHaveCount(1);
  await page.goto('/goals');
  await openGoalForm(page, 'Education');
  await page.getByLabel('Name', { exact: true }).fill('School fees');
  await page.getByLabel(/Cost today/).first().fill('72000000');
  await page.getByLabel('Due by').first().fill('2029-07-31');
  await page.getByRole('button', { name: 'Save goal' }).last().tap();
  await expect(page.getByTestId('goal-row').filter({ hasText: 'School fees' }).first()).toBeVisible();
  await page.goto('/budget');

  await expect(page.getByTestId('left-to-spend')).toBeVisible();
  await quiet(page);
  // Spending first; the tabs sit above the month, and no Edit budgets anywhere.
  await expect(tab(page, 'Spending')).toHaveAttribute('aria-checked', 'true');
  const tabsBox = (await page.getByRole('radiogroup', { name: 'Budget view' }).boundingBox())!;
  const monthBox = (await page.getByTestId('budget-month').boundingBox())!;
  expect(tabsBox.y).toBeLessThan(monthBox.y);
  await expect(page.getByRole('button', { name: 'Edit budgets' })).toHaveCount(0);
  await expect(page.getByTestId('left-to-spend')).toContainText('days left');
  // Restaurants spent with no budget: under Food & beverage's heading in No budget yet, folded until tapped.
  await expect(page.getByTestId('no-budget-group-Food & beverage')).toBeVisible();
  // Nothing has come in yet this November: Debts & savings reads from the take-home the plan uses, not below nought.
  await expect(page.getByTestId('needs-debtsSavings-figure')).not.toContainText('-');
  await page.getByRole('button', { name: 'More', exact: true }).tap();
  await expect(page.getByRole('menuitem', { name: 'Month so far' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Edit budgets' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await shot(page, 'spending-tab');

  // Plan: no month, the take-home from last month's income, the five rows, and the groups.
  await tab(page, 'Plan').tap();
  await expect(page.getByTestId('budget-month')).toHaveCount(0);
  await expect(page.getByTestId('budget-page')).not.toContainText('Every month');
  await expect(page.getByTestId('income-line')).toContainText('26.500.000');
  await expect(page.getByTestId('take-home-from-last-month')).toHaveText("From last month's income");
  await expect(page.getByTestId('caps-total')).toContainText('5.000.000');
  await expect(page.getByTestId('left-over-plan')).toContainText(/Unplanned|Over by/);
  await expect(page.getByRole('heading', { name: /Debt payments/i })).toBeVisible();
  // Debt payments and goals in the budget rows' shape (owner, 27 Nov 2026): one line, the figure alone; "a month" is
  // in the row's label only.
  for (const id of ['plan-debt-Rumah Contoh', 'savings-School fees']) {
    const row = page.getByTestId(id);
    await expect(row).not.toContainText('a month');
    await expect(row).toHaveAttribute('aria-label', /, [\d.]+ a month$/);
    expect((await row.boundingBox())!.height).toBeLessThanOrEqual(45);
  }
  await expect(page.getByTestId('plan-debt-Rumah Contoh')).not.toContainText('Bank Contoh');
  await expect(page.getByTestId('savings-School fees')).not.toContainText('by Jul 2029');
  const nameFont = (id: string) => page.getByTestId(`${id}-name`).evaluate((node) => `${getComputedStyle(node).fontSize} ${getComputedStyle(node).fontWeight}`);
  expect(await nameFont('savings-School fees')).toBe(await nameFont('plan-budget-Groceries'));
  expect(await nameFont('plan-debt-Rumah Contoh')).toBe(await nameFont('plan-budget-Groceries'));
  await expect(page.getByRole('heading', { name: 'Flexible budget', exact: true })).toBeVisible();
  await expect(page.locator('[data-testid^="plan-budget-"][data-testid$="-name"]')).toHaveCount(1);
  // One line (owner, 27 Nov 2026, 5.2iii): the name and the figure, no last month, no unit, no mark for a month.
  await expect(page.getByTestId('plan-budget-Groceries')).not.toContainText('Last month');
  await expect(page.getByTestId('plan-budget-Groceries')).toContainText('5.000.000');
  await expect(page.getByTestId('plan-budget-Groceries').getByTestId('budget-approx')).toHaveCount(0);
  await expect(page.getByTestId('plan-budget-Groceries')).toHaveAttribute('aria-label', 'Groceries, 5.000.000 a month');
  await expect(page.getByRole('button', { name: /Fill/ })).toHaveCount(0);
  await shot(page, 'plan-tab', true);

  // Take-home: last month's income and the 3-month average over the keyboard.
  await page.getByTestId('income-line').tap();
  const takeHome = page.getByRole('dialog', { name: 'Take-home' });
  await expect(takeHome.getByLabel('Take-home', { exact: true })).toHaveValue('');
  const figures = page.getByRole('listbox', { name: 'Figures to use' });
  await expect(figures.getByRole('option', { name: "Last month's income, 26.500.000" })).toBeVisible();
  await expect(figures.getByRole('option', { name: '3-month average, 26.500.000' })).toBeVisible();
  // Nothing has come in this month, so this month's income is not offered; it is no row of the sheet either.
  await expect(figures.getByRole('option')).toHaveCount(2);
  await expect(takeHome.getByText("This month's income").filter({ visible: true })).toHaveCount(0);
  await expectClearOfStrip(page, [takeHome.getByLabel('Just this month')]);
  await shot(page, 'take-home-sheet-nothing-received');
  await takeHome.getByRole('button', { name: 'Close' }).tap();

  // ＋ Add: the whole tree open, style "i".
  await page.getByTestId('add-budget-open').tap();
  const add = page.getByRole('dialog', { name: 'Add a budget' });
  await expect(add.getByTestId('add-row-Groceries')).toContainText('5.000.000');
  await expect(add.getByTestId('add-row-Groceries').getByLabel('Last month')).toHaveCount(0);
  await expect(add.getByTestId('add-row-Supplies')).toContainText('220.000');
  await expect(add.getByTestId('add-row-Supplies').getByLabel('Last month')).toBeVisible();
  await expect(add.getByTestId('add-row-Takeaways')).toContainText('—');
  await expect(add.getByTestId('add-row-Restaurants')).toBeVisible();
  await expect(add).not.toContainText('✓');
  await add.getByTestId('add-row-Household').scrollIntoViewIfNeeded();
  await shot(page, 'add-sheet');

  // A tap opens the budget sheet; the change counts from November on.
  await add.getByTestId('add-row-Groceries').tap();
  const sheet = page.getByRole('dialog', { name: 'Groceries' });
  await expect(sheet.getByLabel('Amount', { exact: true })).toHaveValue('5.000.000');
  await sheet.getByLabel('Amount', { exact: true }).fill('6000000');
  // The figures over the keyboard hide no row: Every and Remove budget stand above them (owner, 27 Nov 2026).
  await expectClearOfStrip(page, [sheet.getByLabel('Every'), sheet.getByLabel('Just this month'), sheet.getByRole('button', { name: 'Remove budget' })]);
  await shot(page, 'cap-sheet-from-add');
  await sheet.getByRole('button', { name: 'Save budget' }).tap();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('plan-budget-Groceries')).toContainText('6.000.000');
  // The Plan tab reads this month: no "November only" for a change to the plan.
  await expect(page.getByTestId('plan-budget-Groceries')).not.toContainText('only');

  await tab(page, 'Spending').tap();
  await openDrawer(page, 'Household');
  await expect(page.getByTestId('line-Groceries')).toHaveAttribute('aria-label', 'Groceries, 4.750.000 left, 1.250.000 of 6.000.000');
  await expect(page.getByTestId('line-Groceries').getByTestId('budget-figure')).toHaveText('4.750.000');
  await page.getByRole('button', { name: 'Previous month' }).tap();
  await expect(page.getByTestId('budget-month')).toHaveText('October 2026');
  // October keeps the 5.000.000 it had: 4.800.000 spent, 200.000 left.
  await openDrawer(page, 'Household');
  await expect(page.getByTestId('line-Groceries')).toHaveAttribute('aria-label', 'Groceries, 200.000 left, 4.800.000 of 5.000.000');
  await expect(page.getByTestId('line-Groceries').getByTestId('budget-figure')).toHaveText('200.000');

  // Nothing on the page says "you".
  await expect(page.getByTestId('budget-page')).not.toContainText(/\byour?\b/i);
});

test('by thumb: the take-home strip offers last month, the average and what has come in so far, a tap each', async ({ page }) => {
  await page.clock.setSystemTime(new Date('2026-11-21T10:00:00'));
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '15000000', opened: '2026-09-01' });
  await page.goto('/transactions');
  await addTransaction(page, { mode: 'Income', description: 'Gaji', paidWith: 'Bank Contoh', category: 'Salary, wage, or pay', amount: '18400000', date: '2026-10-01' });
  await addTransaction(page, { mode: 'Income', description: 'Gaji', paidWith: 'Bank Contoh', category: 'Salary, wage, or pay', amount: '7350000', date: '2026-11-03' });
  await page.goto('/budget');
  await quiet(page);
  await tab(page, 'Plan').tap();
  await page.getByTestId('income-line').tap();
  const takeHome = page.getByRole('dialog', { name: 'Take-home' });
  const field = takeHome.getByLabel('Take-home', { exact: true });
  await expect(field).toBeFocused();

  // Three figures over the keyboard, in this order; this month's income comes first and is no row of the sheet.
  const figures = page.getByRole('listbox', { name: 'Figures to use' });
  await expect(figures.getByRole('option')).toHaveCount(3);
  const names = await figures.getByRole('option').evaluateAll((cells) => cells.map((cell) => cell.getAttribute('aria-label')));
  expect(names[0]).toBe("This month's income, 7.350.000");
  expect(names[1]).toBe("Last month's income, 18.400.000");
  expect(names[2]).toMatch(/^3-month average, /);
  await expect(takeHome.getByText("This month's income").filter({ visible: true })).toHaveCount(0);
  // Each label fits its third of the strip whole.
  for (const caption of await figures.getByRole('option').all()) {
    const label = caption.locator('span').first();
    expect(await label.evaluate((span) => span.scrollWidth <= span.clientWidth)).toBe(true);
  }
  await expectClearOfStrip(page, [takeHome.getByLabel('Just this month')]);
  await shot(page, 'take-home-sheet');

  // A tap takes the figure, and the field keeps the keyboard.
  await figures.getByRole('option', { name: "This month's income, 7.350.000" }).tap();
  await expect(field).toHaveValue('7.350.000');
  await expect(field).toBeFocused();
  await figures.getByRole('option', { name: "Last month's income, 18.400.000" }).tap();
  await expect(field).toHaveValue('18.400.000');
  await figures.getByRole('option', { name: "This month's income, 7.350.000" }).tap();
  await takeHome.getByRole('button', { name: 'Save take-home' }).tap();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('income-line')).toContainText('7.350.000');
});
