import { expect, type Locator, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { pickBillCategory, pickBillPaidFrom } from './bill-form';
import { addCap, budgetTab, openCapOf, openDrawer } from './budget';

/*
 * A budget made of several amounts, each with its own repeat (owner, 27 Nov 2026, mockup D). After school club:
 * swimming 250.000 every month, and futsal 1.500.000 every 6 months from January 2026 (January and July). November
 * reads 250.000, January 1.750.000, and the Plan 500.000 a month on average. Both are recurring bills too: the sheet
 * offers them over the keyboard to copy, never linked. Invented bank and figures.
 */

const SHOTS = process.env.SHOTS_DIR;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

const at = (date: string) => new Date(`${date}T10:00:00`);
const CLUB = 'After school club';

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

async function addBill(page: Page, o: { name: string; amount: string; everySix?: boolean }) {
  await page.goto('/bills/new');
  await page.getByLabel('Name', { exact: true }).fill(o.name);
  await page.getByLabel('Amount', { exact: true }).fill(o.amount);
  await pickBillCategory(page, CLUB);
  await pickBillPaidFrom(page, 'BCA Tahapan');
  if (o.everySix) {
    await page.getByLabel('Repeats').selectOption({ label: 'Every few months' });
    await page.getByLabel('Months', { exact: true }).selectOption('6');
    await page.getByLabel('Starting').selectOption('1');
    await page.getByLabel('Due by').selectOption('8');
  } else {
    await page.getByLabel('Bill date').selectOption('5');
  }
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/\/bills$/);
}

const strip = (page: Page) => page.getByRole('listbox', { name: 'Figures to use' });
const suggestion = (page: Page, name: string) => strip(page).getByTestId('strip-suggestions').getByRole('option', { name: new RegExp(`^${name},`) });

/** The amount row is one line, the repeat left of the figure, as tall as the sheet's other one-line rows (44). */
async function expectOneLine(sheet: Locator, testId: string, every: string, figure: string) {
  const row = sheet.getByTestId(testId);
  const box = (await row.boundingBox())!;
  const left = (await row.getByText(every, { exact: true }).boundingBox())!;
  const right = (await row.getByText(figure, { exact: true }).boundingBox())!;
  expect(Math.abs(left.y + left.height / 2 - (right.y + right.height / 2))).toBeLessThanOrEqual(2);
  expect(left.x + left.width).toBeLessThan(right.x);
  expect(box.height).toBeLessThanOrEqual(45);
}

/** Add an amount is a white rounded button with its words centred, as Remove budget is. */
async function expectButtonLikeRemove(sheet: Locator) {
  const add = sheet.getByRole('button', { name: 'Add an amount' });
  const remove = sheet.getByRole('button', { name: 'Remove budget' });
  const [a, r] = [(await add.boundingBox())!, (await remove.boundingBox())!];
  expect(Math.abs(a.width - r.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(a.height - r.height)).toBeLessThanOrEqual(1);
  const centre = await add.getByText('Add an amount', { exact: true }).evaluate((node) => getComputedStyle(node).textAlign);
  expect(centre).toBe('center');
}

/** The club's row on the Spending tab of `month`. */
async function clubRow(page: Page, month: string): Promise<Locator> {
  await page.goto(`/budget?month=${month}`);
  await openDrawer(page, 'Education');
  return page.getByTestId(`line-${CLUB}`);
}

test('a budget of two amounts: due months on Spending, the average on Plan, bills copied over the keyboard', async ({ page }) => {
  await page.clock.setSystemTime(at('2026-10-10'));
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '20000000', opened: '2026-10-01' });
  await addBill(page, { name: 'Swimming lessons', amount: '250000' });
  await addBill(page, { name: 'Futsal', amount: '1500000', everySix: true });

  // In October: one amount, the sheet as it always was, with an Add an amount button under it, drawn as Remove budget is.
  await page.goto('/budget');
  await addCap(page, { option: CLUB, amount: '250000' });
  const one = await openCapOf(page, CLUB);
  await expect(one.getByLabel('Amount', { exact: true })).toHaveValue('250.000');
  await expect(one.getByLabel('Every', { exact: true })).toHaveValue('monthly');
  await expect(one.getByLabel('Just this month')).toBeVisible();
  await expect(one.getByRole('button', { name: 'Add an amount' })).toHaveText('Add an amount');
  await expectButtonLikeRemove(one);
  await expect(one.getByText('Amounts', { exact: true })).toHaveCount(0);
  await shot(page, '3-one-amount-sheet');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // In November, ＋ Add an amount: the category's bills ride over the keyboard first, then the three figures.
  await page.clock.setSystemTime(at('2026-11-25'));
  await page.goto('/budget');
  const sheet = await openCapOf(page, CLUB);
  await sheet.getByTestId('add-amount').click();
  await expect(sheet.getByLabel('Amount', { exact: true })).toHaveValue('');
  await sheet.getByLabel('Amount', { exact: true }).click();
  await expect(suggestion(page, 'Swimming lessons')).toBeVisible();
  await expect(suggestion(page, 'Futsal')).toContainText('every 6 months');
  await expect(suggestion(page, 'Futsal')).toContainText('1.500.000');
  await shot(page, '4a-line-editor-bills');
  await suggestion(page, 'Futsal').click();
  await expect(sheet.getByLabel('Amount', { exact: true })).toHaveValue('1.500.000');
  await expect(sheet.getByLabel('Every', { exact: true })).toHaveValue('months-6');
  await expect(sheet.getByLabel('Starts in')).toHaveValue('2026-01');
  // No line under the fields: Every and Starts in say when it is due, and the copied bill is not named.
  await expect(sheet.getByText(/Copied from/)).toHaveCount(0);
  await expect(sheet.getByText(/Due in/)).toHaveCount(0);
  // Copied, Futsal is not offered again.
  await expect(suggestion(page, 'Futsal')).toHaveCount(0);
  await expect(suggestion(page, 'Swimming lessons')).toBeVisible();
  await shot(page, '4b-line-editor-futsal-copied');
  await sheet.getByRole('button', { name: 'Keep this amount' }).click();

  // The list: each amount with its Every, This month and the average month.
  await expect(sheet.getByTestId('amount-line-0')).toContainText('250.000');
  await expect(sheet.getByTestId('amount-line-0')).toContainText('Every month');
  await expect(sheet.getByTestId('amount-line-1')).toContainText('1.500.000');
  await expect(sheet.getByTestId('amount-line-1')).toContainText('Every 6 months · Jan, Jul');
  // Each amount is one line: the repeat at the left, the figure at the right, as tall as Just this month.
  await expectOneLine(sheet, 'amount-line-0', 'Every month', '250.000');
  await expectOneLine(sheet, 'amount-line-1', 'Every 6 months · Jan, Jul', '1.500.000');
  await expectButtonLikeRemove(sheet);
  await expect(sheet.getByText(/older version/)).toHaveCount(0);
  await expect(sheet.getByTestId('this-month-figure')).toHaveText('250.000');
  await expect(sheet.getByTestId('average-figure')).toHaveText('On average 500.000 a month');
  await shot(page, '1a-sheet-two-amounts-november');
  await sheet.getByRole('button', { name: 'Save budget' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Spending: the monthly page is the every-month amount in every month; the 1.500.000 every 6 months, with no sinking
  // fund, is the Yearly budget's (owner, 3 Dec 2026), so January is 250.000 too.
  await expect(await clubRow(page, '2026-11')).toHaveAttribute('aria-label', /of 250\.000$/);
  await page.getByTestId(`line-${CLUB}`).scrollIntoViewIfNeeded();
  await shot(page, '5a-spending-november');
  await expect(await clubRow(page, '2027-01')).toHaveAttribute('aria-label', /of 250\.000$/);
  await shot(page, '5b-spending-january');
  await page.getByTestId(`line-${CLUB}`).click();
  const jan = page.getByRole('dialog', { name: CLUB });
  await expect(jan.getByTestId('this-month-figure')).toHaveText('1.750.000');
  await expect(jan.getByTestId('average-figure')).toHaveText('On average 500.000 a month');
  await shot(page, '1b-sheet-two-amounts-january');
  // Adding another amount, Futsal is not offered: it is in a line already.
  await jan.getByTestId('add-amount').click();
  await jan.getByLabel('Amount', { exact: true }).click();
  await expect(suggestion(page, 'Swimming lessons')).toBeVisible();
  await expect(suggestion(page, 'Futsal')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  // Plan without dates (owner, 3 Dec 2026, N1): Swimming lessons at its usual month, 250.000, is the budget's whole
  // monthly part: it is all bills, so it is in Fixed budget only and Flexible budget is nought (owner, 1 Dec 2026, 1a).
  // Futsal, copied into the yearly amount, is the Yearly budget's: not in Fixed budget (owner, 3 Dec 2026).
  await page.goto('/budget?tab=plan');
  await expect(page.getByTestId('plan-bill-Swimming lessons').getByTestId('budget-figure')).toHaveText('250.000');
  await expect(page.getByTestId('plan-bill-Futsal')).toHaveCount(0);
  await expect(page.getByTestId('fixed-line')).toContainText('250.000');
  await expect(page.getByTestId(`plan-budget-${CLUB}`)).toHaveCount(0);
  await expect(page.getByTestId('caps-total')).toContainText('0');
  await shot(page, '6-plan');

  // Way 2: the every-month amount goes to 300.000 in November; October keeps 250.000.
  await page.goto('/budget');
  const edit = await openCapOf(page, CLUB);
  await edit.getByTestId('amount-line-0').click();
  await edit.getByLabel('Amount', { exact: true }).fill('300000');
  await edit.getByRole('button', { name: 'Keep this amount' }).click();
  await expect(edit.getByTestId('average-figure')).toHaveText('On average 550.000 a month');
  await edit.getByRole('button', { name: 'Save budget' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(await clubRow(page, '2026-10')).toHaveAttribute('aria-label', /of 250\.000$/);
  await expect(await clubRow(page, '2026-11')).toHaveAttribute('aria-label', /of 300\.000$/);
  await expect(await clubRow(page, '2027-01')).toHaveAttribute('aria-label', /of 300\.000$/);
  await budgetTab(page, 'Spending');
});

/*
 * The Plan tab, one line a row (owner, 27 Nov 2026, mockup 5.2iii and 5.3): each budget's average month rounded to the
 * nearest 1.000, ≈ before it when the budget is not a plain monthly one; a parent heading adds the figures shown.
 */
test('Plan rows are one line: the average month rounded, ≈ when not monthly, headings that add up', async ({ page }) => {
  await page.clock.setSystemTime(at('2026-11-25'));
  await page.goto('/budget');
  await addCap(page, { option: 'Groceries', amount: '5000000' });
  await addCap(page, { option: 'Supplies', amount: '350000', every: 'weekly' });
  await addCap(page, { option: 'Food & beverage', amount: '2000000' });
  await addCap(page, { option: 'Cafe & dessert', amount: '300000' });
  await addCap(page, { option: 'Fuel cost', amount: '1500000' });
  await addCap(page, { option: CLUB, amount: '1500000', every: 'months-6' });

  await page.goto('/budget?tab=plan');
  // The club's 1.500.000 every 6 months, with no sinking fund, is the Yearly budget's (owner, 3 Dec 2026): not here.
  for (const parent of ['Household', 'Transportation', 'Food & beverage']) {
    const heading = page.getByTestId(`budget-group-${parent}`);
    if ((await heading.getAttribute('aria-expanded')) !== 'true') await heading.click();
  }
  const row = (name: string) => page.getByTestId(`plan-budget-${name}`);
  await expect(row('Groceries').getByTestId('budget-figure')).toHaveText('5.000.000');
  await expect(row('Groceries').getByTestId('budget-approx')).toHaveCount(0);
  await expect(row('Supplies').getByTestId('budget-figure')).toHaveText('≈1.517.000');
  await expect(row('Supplies')).toHaveAttribute('aria-label', 'Supplies, 350.000 a week, about 1.517.000 a month');
  await expect(row(CLUB)).toHaveCount(0);
  // One line each: no second line on a row or a heading.
  await expect(page.getByTestId('budget-under')).toHaveCount(0);
  // A heading adds the rounded figures shown under it.
  await expect(page.getByTestId('budget-group-Household').getByTestId('budget-figure')).toHaveText('6.517.000');
  // No line under the list saying what ≈ means (owner, 27 Nov 2026); the mark and the row's label say it.
  await expect(page.getByText(/≈ before a figure/)).toHaveCount(0);
  // Every figure ends on one right edge, marked or not.
  const right = async (name: string) => {
    const box = (await row(name).getByTestId('budget-figure').boundingBox())!;
    return box.x + box.width;
  };
  expect(Math.abs((await right('Supplies')) - (await right('Groceries')))).toBeLessThanOrEqual(1);
  await page.getByTestId('plan-budget-Groceries').scrollIntoViewIfNeeded();
  await shot(page, '7a-plan-open');

  for (const parent of ['Household', 'Transportation', 'Food & beverage']) await page.getByTestId(`budget-group-${parent}`).click();
  await expect(row('Supplies')).toHaveCount(0);
  await expect(page.getByTestId('budget-group-Education')).toHaveCount(0);
  await page.getByTestId('budget-group-Household').scrollIntoViewIfNeeded();
  await shot(page, '7b-plan-folded');
});
