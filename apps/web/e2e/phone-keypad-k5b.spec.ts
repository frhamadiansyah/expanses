import { expect, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addForm, choosePayment, saveButton } from './add-transaction';

/*
 * The amount keypad K5b (owner, 2 Dec 2026): the iPhone calculator's keys in its order and colours, on the page's own
 * ground, with no header — the figure is read in the Amount row, which has no ✕ of its own any more. % works the
 * calculator's way (P1), +/− on an Expense makes the figure a refund (S3), and on Income and Transfer the key bottom
 * left is 000 or 00 by the currency (T1c). Invented figures and names.
 *
 * E2E_K5B_SHOTS=1 also saves the Add form with the dock open, day and night, beside the mockup it was built from.
 */

const SHOTS = process.env.E2E_K5B_SHOTS ? new URL('../../../docs/mockups/2026-12-02-amount-keypad-k5b-built/', import.meta.url).pathname : null;

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

const ORDER = ['⌫', 'C', '%', '÷', '7', '8', '9', '×', '4', '5', '6', '−', '1', '2', '3', '+', '+/−', '0', ',', '='];

const keypad = (page: Page) => page.getByTestId('keypad');
const key = (page: Page, name: string) => keypad(page).getByRole('button', { name, exact: true });

async function press(page: Page, keys: readonly string[]) {
  for (const name of keys) await key(page, name).click();
}

/** The browser's own notices (install, backup) off the screen: the iPhone app has neither, and they push the form down. */
async function quiet(page: Page) {
  for (const name of ['Install Expanses', 'Not backed up']) {
    const notice = page.getByRole('status').filter({ hasText: name }).getByRole('button', { name: 'Dismiss' });
    // They come up a moment after the page does.
    if (await notice.waitFor({ timeout: 3000 }).then(() => true, () => false)) await notice.tap();
    await expect(notice).toHaveCount(0);
  }
}

/** The Add form, opened from the list as a thumb would, with one bank to pay from. */
async function openAdd(page: Page) {
  await openAccount(page, { subtype: 'bank', name: 'Bank Teduh', balance: '5000000' });
  await page.goto('/transactions');
  await expect(page.getByRole('button', { name: /^Add (a )?transaction$/ }).first()).toBeVisible();
  await quiet(page);
  await page.getByRole('button', { name: /^Add (a )?transaction$/ }).first().click();
  return addForm(page);
}

test('the keys stand in the calculator order, the Amount row has no ✕, and the form down to Date stays above the dock', async ({ page }) => {
  const form = await openAdd(page);
  const amount = form.getByRole('button', { name: 'Amount', exact: true });
  await amount.click();
  await expect(keypad(page)).toBeVisible();
  const labels = await keypad(page).getByRole('button').evaluateAll((keys) => keys.map((k) => k.getAttribute('aria-label')));
  expect(labels).toEqual(ORDER);
  // Four to a row, five rows: the first key of each row starts a new line.
  const tops = await Promise.all(['⌫', '7', '4', '1', '+/−'].map(async (name) => (await key(page, name).boundingBox())!.y));
  expect(new Set(tops).size).toBe(5);
  // No header on the dock: no ✕ to close it and no label.
  await expect(keypad(page).getByRole('button', { name: 'Close keypad' })).toHaveCount(0);
  await expect(page.getByTestId('keypad-label')).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}k5b-light-open.png` });

  await press(page, ['4', '5', '0', '0', '0', '0']);
  await expect(amount).toHaveText('450.000');
  // C on the keypad clears; the row itself has no ✕.
  await expect(form.getByRole('button', { name: 'Clear amount' })).toHaveCount(0);

  // The whole form, down to the Date row, is in view above the keys on a 390 × 844 phone.
  const dock = (await keypad(page).boundingBox())!;
  const date = (await form.getByRole('button', { name: 'A day earlier' }).boundingBox())!;
  expect(date.y + date.height).toBeLessThanOrEqual(dock.y);
  await press(page, ['C']);
  await expect(amount).toContainText('Amount');
  await expect(form.getByRole('button', { name: 'Clear amount' })).toHaveCount(0);
});

test('= works the sum out and puts the dock away; 200.000 − 10% saves as 180.000', async ({ page }) => {
  const form = await openAdd(page);
  const amount = form.getByRole('button', { name: 'Amount', exact: true });
  await amount.click();
  await press(page, [...'100000', '+', ...'25000']);
  // The sum is read in the row, as typed: each figure grouped, never worked out before =.
  await expect(amount).toHaveText('100.000 + 25.000');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}k5b-light-mid-sum.png` });
  await press(page, ['=']);
  await expect(keypad(page)).toHaveCount(0);
  await expect(amount).toHaveText('125.000');

  await amount.click();
  await press(page, ['C', ...'200000', '−', '1', '0', '%']);
  await expect(amount).toHaveText('200.000 − 10%');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}k5b-light-percent.png` });
  await press(page, ['=']);
  await expect(keypad(page)).toHaveCount(0);
  await expect(amount).toHaveText('180.000');

  await form.getByRole('button', { name: /^Payment method/ }).click();
  await choosePayment(page, 'Bank Teduh');
  await form.getByRole('button', { name: /^Category/ }).click();
  await page.getByRole('dialog', { name: 'Select category' }).getByRole('button', { name: 'Groceries', exact: true }).click();
  await form.getByLabel('Remarks').fill('Pasar diskon');
  await saveButton(form).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByTestId('transaction-row').filter({ hasText: 'Pasar diskon' })).toContainText('180.000');
});

test('+/− on an Expense makes the figure money back and takes it off again', async ({ page }) => {
  const form = await openAdd(page);
  const amount = form.getByRole('button', { name: 'Amount', exact: true });
  await amount.click();
  await expect(key(page, '+/−')).toBeEnabled();
  await press(page, [...'450000', '+/−']);
  await expect(amount).toHaveText('−450.000');
  // Money back: the Payment method row reads Into.
  await expect(form.getByRole('button', { name: /^Into/ })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}k5b-light-refund.png` });
  await press(page, ['+/−']);
  await expect(amount).toHaveText('450.000');
  await expect(form.getByRole('button', { name: /^Payment method/ })).toBeVisible();
  await press(page, ['+/−', '=']);
  await expect(keypad(page)).toHaveCount(0);
  await expect(amount).toHaveText('−450.000');
});

test('on Income the key bottom left is 000 for the rupiah and 00 once the currency is dollars', async ({ page }) => {
  const form = await openAdd(page);
  await form.getByRole('radio', { name: 'Income', exact: true }).click();
  const amount = form.getByRole('button', { name: 'Amount', exact: true });
  await amount.click();
  await expect(key(page, '000')).toBeVisible();
  await expect(key(page, '+/−')).toHaveCount(0);
  await press(page, ['1', '0', '000', '000']);
  await expect(amount).toHaveText('10.000.000');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}k5b-light-income-000.png` });
  await press(page, ['=']);

  await form.getByRole('button', { name: 'Currency' }).click();
  await page.getByRole('dialog', { name: 'Currency' }).getByRole('button', { name: 'USD US Dollar' }).first().click();
  await amount.click();
  await expect(key(page, '00')).toBeVisible();
  await expect(key(page, '000')).toHaveCount(0);
  await expect(key(page, ',')).toBeEnabled();
});

test.describe('at night', () => {
  test.use({ colorScheme: 'dark' });

  test('the dock sits on the black ground with the calculator’s night keys', async ({ page }) => {
    const form = await openAdd(page);
    const amount = form.getByRole('button', { name: 'Amount', exact: true });
    await amount.click();
    const colour = (name: string) => key(page, name).evaluate((node) => getComputedStyle(node).backgroundColor);
    await expect.poll(() => keypad(page).evaluate((node) => getComputedStyle(node).backgroundColor)).toBe('rgb(0, 0, 0)');
    expect(await colour('7')).toBe('rgb(51, 51, 54)');
    expect(await colour('C')).toBe('rgb(165, 165, 165)');
    expect(await colour('=')).toBe('rgb(255, 159, 10)');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}k5b-dark-open.png` });
    await press(page, [...'100000', '+', ...'25000']);
    await expect(amount).toHaveText('100.000 + 25.000');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}k5b-dark-mid-sum.png` });
  });
});

test('by day the dock is on the page’s grey ground, with white digits, grey ⌫ C % and orange signs', async ({ page }) => {
  const form = await openAdd(page);
  await form.getByRole('button', { name: 'Amount', exact: true }).click();
  const colour = (name: string) => key(page, name).evaluate((node) => getComputedStyle(node).backgroundColor);
  await expect.poll(() => keypad(page).evaluate((node) => getComputedStyle(node).backgroundColor)).toBe('rgb(242, 242, 247)');
  expect(await keypad(page).evaluate((node) => getComputedStyle(node).borderTopWidth)).toBe('0px');
  expect(await colour('7')).toBe('rgb(255, 255, 255)');
  expect(await colour('%')).toBe('rgb(209, 209, 214)');
  expect(await colour('÷')).toBe('rgb(255, 149, 0)');
});
