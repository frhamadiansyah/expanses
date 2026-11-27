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

  // In October: one amount, the sheet as it always was, with a small ＋ Add an amount under it.
  await page.goto('/budget');
  await addCap(page, { option: CLUB, amount: '250000' });
  const one = await openCapOf(page, CLUB);
  await expect(one.getByLabel('Cap', { exact: true })).toHaveValue('250.000');
  await expect(one.getByLabel('Every', { exact: true })).toHaveValue('monthly');
  await expect(one.getByLabel('Just this month')).toBeVisible();
  await expect(one.getByTestId('add-amount')).toHaveText('＋ Add an amount');
  await expect(one.getByText('Amounts', { exact: true })).toHaveCount(0);
  await shot(page, '3-one-amount-sheet');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // In November, ＋ Add an amount: the category's bills ride over the keyboard first, then the three figures.
  await page.clock.setSystemTime(at('2026-11-25'));
  await page.goto('/budget');
  const sheet = await openCapOf(page, CLUB);
  await sheet.getByTestId('add-amount').click();
  await expect(sheet.getByLabel('Cap', { exact: true })).toHaveValue('');
  await sheet.getByLabel('Cap', { exact: true }).click();
  await expect(suggestion(page, 'Swimming lessons')).toBeVisible();
  await expect(suggestion(page, 'Futsal')).toContainText('every 6 months');
  await expect(suggestion(page, 'Futsal')).toContainText('1.500.000');
  await shot(page, '4a-line-editor-bills');
  await suggestion(page, 'Futsal').click();
  await expect(sheet.getByLabel('Cap', { exact: true })).toHaveValue('1.500.000');
  await expect(sheet.getByLabel('Every', { exact: true })).toHaveValue('months-6');
  await expect(sheet.getByLabel('Starts in')).toHaveValue('2026-01');
  await expect(sheet.getByTestId('copied-from')).toHaveText('Copied from the Futsal bill');
  await expect(sheet.getByTestId('amount-foot')).toContainText('Due in January and July.');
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
  await expect(sheet.getByTestId('this-month-figure')).toHaveText('250.000');
  await expect(sheet.getByTestId('average-figure')).toHaveText('On average 500.000 a month');
  await shot(page, '1a-sheet-two-amounts-november');
  await sheet.getByRole('button', { name: 'Save budget' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Spending: November is the every-month amount; January both.
  await expect(await clubRow(page, '2026-11')).toContainText('of 250.000');
  await page.getByTestId(`line-${CLUB}`).scrollIntoViewIfNeeded();
  await shot(page, '5a-spending-november');
  await expect(await clubRow(page, '2027-01')).toContainText('of 1.750.000');
  await shot(page, '5b-spending-january');
  await page.getByTestId(`line-${CLUB}`).click();
  const jan = page.getByRole('dialog', { name: CLUB });
  await expect(jan.getByTestId('this-month-figure')).toHaveText('1.750.000');
  await expect(jan.getByTestId('average-figure')).toHaveText('On average 500.000 a month');
  await shot(page, '1b-sheet-two-amounts-january');
  // Adding another amount, Futsal is not offered: it is in a line already.
  await jan.getByTestId('add-amount').click();
  await jan.getByLabel('Cap', { exact: true }).click();
  await expect(suggestion(page, 'Swimming lessons')).toBeVisible();
  await expect(suggestion(page, 'Futsal')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  // Plan: the average month, "a month on average".
  await page.goto('/budget?tab=plan');
  const plan = page.getByTestId(`plan-budget-${CLUB}`);
  await expect(plan).toContainText('500.000');
  await expect(plan).toContainText('a month on average');
  await plan.scrollIntoViewIfNeeded();
  await shot(page, '6-plan');

  // Way 2: the every-month amount goes to 300.000 in November; October keeps 250.000.
  await page.goto('/budget');
  const edit = await openCapOf(page, CLUB);
  await edit.getByTestId('amount-line-0').click();
  await edit.getByLabel('Cap', { exact: true }).fill('300000');
  await edit.getByRole('button', { name: 'Keep this amount' }).click();
  await expect(edit.getByTestId('average-figure')).toHaveText('On average 550.000 a month');
  await edit.getByRole('button', { name: 'Save budget' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(await clubRow(page, '2026-10')).toContainText('of 250.000');
  await expect(await clubRow(page, '2026-11')).toContainText('of 300.000');
  await expect(await clubRow(page, '2027-01')).toContainText('of 1.800.000');
  await budgetTab(page, 'Spending');
});
