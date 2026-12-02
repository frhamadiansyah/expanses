import { expect, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';
import { pickBillCategory, pickBillPaidFrom } from './bill-form';
import { peekBill, peekButton } from './bills-desk';
import { addCap, budgetCells } from './budget';
import { macV2 } from './mac-detail';

/*
 * The Mac Budget reads Left to spend as the phone does (owner, 2 Dec 2026): J2, Budgeted − Spent − Bills still to pay —
 * the month's box, its gauge (drawn plain) and the Categories table's Total budgeted Left all say the phone's figure, and
 * the Essential · Lifestyle · Debts & savings tiles and split box are gone, as from the phone's Spending. A category's
 * own row keeps its own figures (Left = Budget − Spent).
 *
 * Invented month, December 2026: Groceries budget 5.000.000 and Utilities 2.000.000; bills Electricity 1.000.000 (the
 * 1st), Mobile phone 300.000 (the 8th) and Internet provider 700.000 (the 18th). On 10 Dec: groceries 1.000.000,
 * Electricity paid as planned, the phone paid only 200.000 — 7.000.000 − 2.200.000 − 700.000 = 4.100.000.
 *
 * MAC_LTS_SHOTS (a folder) saves the page, light and dark.
 */

const SHOTS = process.env.MAC_LTS_SHOTS;
const at = (day: string) => new Date(`${day}T12:00:00`);
const rp = (figure: string) => new RegExp(`^Rp\\s?${figure.replace(/\./g, '\\.')}$`);

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

async function addBill(page: Page, name: string, amount: string, category: string, day: string) {
  await page.goto('/bills/new');
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Amount', { exact: true }).fill(amount);
  await pickBillCategory(page, category);
  await pickBillPaidFrom(page, 'BCA Tahapan');
  await page.getByLabel('Bill date').selectOption(day);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/\/bills$/);
}

async function payBill(page: Page, name: string, amount?: string) {
  await page.goto('/bills');
  await peekBill(page, name);
  await peekButton(page, 'Pay').click();
  const pay = page.getByRole('dialog', { name: `Pay ${name}` });
  if (amount) await pay.getByLabel('What it came to').fill(amount);
  await pay.getByRole('button', { name: 'Record payment' }).click();
  await expect(pay).toHaveCount(0);
}

/** The December month, on 10 Dec, as the header says. */
async function december(page: Page) {
  await page.clock.setSystemTime(at('2026-12-02'));
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '30000000' });
  await addBill(page, 'Electricity', '1000000', 'Electricity', '1');
  await addBill(page, 'Mobile phone', '300000', 'Mobile phone', '8');
  await addBill(page, 'Internet provider', '700000', 'Internet provider', '18');
  await page.goto('/budget');
  await addCap(page, { option: 'Groceries', amount: '5000000' });
  await addCap(page, { option: 'Utilities', amount: '2000000' });
  await page.clock.setSystemTime(at('2026-12-10'));
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Pasar pagi', paidWith: 'BCA Tahapan', category: 'Groceries', amount: '1000000' });
  await payBill(page, 'Electricity');
  await payBill(page, 'Mobile phone', '200000');
  await page.goto('/budget');
}

async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/${name}-light.png` });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/${name}-dark.png` });
  await page.emulateMedia({ colorScheme: 'light' });
}

test('the Mac Budget (v1): the month’s box reads Left to spend J2, 4.100.000, and the Essential · Lifestyle tiles are gone', async ({ page }) => {
  test.setTimeout(300_000);
  await december(page);
  const box = page.getByTestId('left-to-spend');
  await expect(box.getByTestId('gauge-figure')).toHaveText(rp('4.100.000'));
  await expect(box.getByTestId('budget-gauge')).toHaveAttribute('aria-label', /^Rp\s?4\.100\.000 left to spend, Rp\s?700\.000 of bills still to pay$/);
  await expect(box.getByTestId('budgeted-total')).toHaveText(rp('7.000.000'));
  await expect(box.getByTestId('spent-of-budget')).toHaveText(rp('2.200.000'));
  await expect(box.getByTestId('bills-to-pay')).toHaveText(rp('700.000'));
  // The phone's V4b pieces, drawn plain: green, the bills' stripes, the spent grey; no knob or tick.
  await expect(box.locator('[data-piece="left"]')).toHaveCount(1);
  await expect(box.locator('[data-piece="bills"]')).toHaveCount(1);
  await expect(box.locator('[data-piece="spent"]')).toHaveCount(1);
  await expect(box.getByTestId('gauge-knob')).toHaveCount(0);
  await expect(box.getByTestId('gauge-tick')).toHaveCount(0);
  // No Essential · Lifestyle · Debts & savings tiles, no split box; the cards by what each counts as stay (option B).
  await expect(page.getByTestId('budget-tiles')).toHaveCount(0);
  await expect(page.getByTestId('split-box')).toHaveCount(0);
  await expect(page.getByTestId('budget-page')).not.toContainText('Essential · Lifestyle · Debts & savings');
  await expect(page.getByTestId('budget-page')).not.toContainText('Not spent yet');
  await expect(page.getByTestId('budget-cards')).toBeVisible();
  // Utilities' own budget covers its bills' categories: 1.200.000 of 2.000.000, 800.000 left — the internet's 700.000
  // still to pay is the gauge's, not taken off here (owner, 2 Dec 2026, c).
  const utilities = page.getByTestId('budget-card-row-Utilities');
  await expect(utilities.getByTestId('budget-card-left')).toHaveText(rp('800.000 left'));
  await expect(utilities.getByTestId('budget-card-of')).toHaveText(/^Rp\s?1\.200\.000 of Rp\s?2\.000\.000$/);
  await expect(page.getByTestId('budget-page')).not.toContainText(/\byou(r)?\b/i);
  await shoot(page, 'mac-budget-v1');
});

test('the Mac Budget (v2): the box and the Total budgeted row’s Left say 4.100.000; a category’s row keeps its own Left', async ({ page }) => {
  test.setTimeout(300_000);
  await macV2(page);
  await december(page);
  const box = page.getByTestId('left-to-spend');
  await expect(box.getByTestId('gauge-figure')).toHaveText(rp('4.100.000'));
  await expect(box.getByTestId('bills-to-pay')).toHaveText(rp('700.000'));
  await expect(page.getByTestId('split-box')).toHaveCount(0);
  await expect(page.getByTestId('budget-page')).not.toContainText('Essential · Lifestyle · Debts & savings');
  await expect(page.getByTestId('total-left')).toHaveText('4.100.000');
  // Utilities keeps its own figures: 1.200.000 spent of 2.000.000, 800.000 left, the internet's 700.000 not taken off.
  const utilities = budgetCells(page, 'Utilities');
  await expect(utilities.spent).toHaveText('1.200.000');
  await expect(utilities.left).toHaveText('800.000');
  await shoot(page, 'mac-budget-v2');
});
