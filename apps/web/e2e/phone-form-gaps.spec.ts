import { expect, type Locator, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { notRecorded, openNewAsset } from './add-asset';
import { fillFigure } from './add-transaction';
import { fundByMoney } from './fund-trade';
import { jeniusWithTwoGoals, openExpense, typeAmount } from './set-aside';
import { openTradeForm, pickTradeCash } from './trades';

/*
 * One gap between the blocks of a form (owner, 1 Dec 2026, G2): every gap in the Buy form is its own 10 px — Price a unit,
 * Add more details, the opened details, Fewer details — and the set-aside question sits 10 px from the rows above it
 * and the dock below. Invented names and figures. With GAPS_SHOTS set to a folder, the Buy form (closed and open), Add
 * expense with the question, the fund's Sell sheet and Split a receipt are saved there.
 */
const SHOTS = process.env.GAPS_SHOTS;

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
  void page.route('https://api.frankfurter.dev/**', (route) => void route.abort());
});

async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (!found) throw new Error('not drawn');
  return found;
}

/** The space between the bottom of one block and the top of the next, rounded to a whole pixel. */
async function gap(above: Locator, below: Locator): Promise<number> {
  const a = await box(above);
  const b = await box(below);
  return Math.round(b.y - (a.y + a.height));
}

async function keypadAmount(page: Page, button: Locator, digits: string) {
  await button.click();
  const keypad = page.getByTestId('keypad');
  await keypad.waitFor({ state: 'visible' });
  for (const digit of digits) await keypad.getByRole('button', { name: digit, exact: true }).click();
  await keypad.getByRole('button', { name: '=', exact: true }).click();
}

test('Buy: Price a unit, Add more details, the details and Fewer details are 10 px apart', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Harbor Savings', balance: '20000000' });
  await openNewAsset(page, 'Government bonds');
  await page.getByLabel('Name', { exact: true }).fill('Retail bond 2029');
  await page.getByLabel('Par value', { exact: true }).fill('1000000');
  await page.getByLabel('Purchase value', { exact: true }).fill('1000000');
  await notRecorded(page);
  await page.getByRole('button', { name: 'Add asset' }).last().click();
  await expect(page).toHaveURL(/\/net-worth\/assets$/);

  const form = await openTradeForm(page, 'buy', 'Retail bond 2029');
  await pickTradeCash(page, form, 'Payment method', 'Harbor Savings');
  await keypadAmount(page, form.getByRole('button', { name: /^What it cost, before fees/ }), '5000000');
  await form.getByLabel('Par value', { exact: true }).pressSequentially('5000000');
  const price = form.locator('section', { has: page.getByTestId('trade-price') });
  const more = form.getByRole('button', { name: 'Add more details' });
  await expect(more).toBeVisible();
  expect(await gap(price, more)).toBe(10);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/buy-form-after.png` });

  await more.click();
  const fee = form.getByLabel(/^Fee( \([A-Z]{3}\))?$/);
  await expect(fee).toBeVisible();
  // An inner locator of `has` is read inside the outer one: rooted at the page, not at the form.
  const details = form.locator('div.overflow-hidden', { has: page.getByLabel(/^Fee( \([A-Z]{3}\))?$/) }).last();
  const fewer = form.getByRole('button', { name: 'Fewer details' });
  expect(await gap(price, details)).toBe(10);
  expect(await gap(details, fewer)).toBe(10);
  // The fee is money: grouped as typed.
  await fee.fill('');
  await fee.pressSequentially('25000');
  await expect(fee).toHaveValue('25.000');
  if (SHOTS) {
    await page.screenshot({ path: `${SHOTS}/buy-form-after-open.png` });
    await page.screenshot({ path: `${SHOTS}/gaps-after-buy-form.png` });
  }
});

test('Add expense: the set-aside question sits 10 px from the rows above and the dock below', async ({ page }) => {
  await jeniusWithTwoGoals(page);
  const form = await openExpense(page, 'Jenius');
  await typeAmount(page, form, '6800000');
  await expect(form.getByText(/1\.800\.000 more than is free/)).toBeVisible();
  const question = form.locator('section', { has: page.getByText(/1\.800\.000 more than is free/) }).last();
  expect(await gap(form.locator('fieldset').first(), question)).toBe(10);
  // Whatever comes under the question — the dock, or the error box on a screen whose Save is in its bar — 10 px below.
  const next = question.locator('xpath=../following-sibling::*[1]');
  if ((await next.count()) > 0 && (await next.isVisible())) expect(await gap(question, next)).toBe(10);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/gaps-after-set-aside.png`, fullPage: true });
});

test('a fund’s Sell: the gain sits 10 px above Add more details, the details 10 px under it', async ({ page }) => {
  await fundByMoney(page);
  await page.getByRole('button', { name: 'Sell', exact: true }).click();
  const sheet = page.getByRole('dialog');
  await fillFigure(sheet, 'Amount', '500000');
  await pickTradeCash(page, sheet, 'Deposit method', 'BCA');
  const result = sheet.locator('section', { has: page.getByTestId('fund-gain') });
  await expect(result).toBeVisible();
  const more = sheet.getByRole('button', { name: 'Add more details' });
  expect(await gap(result, more)).toBe(10);
  await more.click();
  const fee = sheet.getByLabel(/^Fee( \([A-Z]{3}\))?$/);
  await expect(fee).toBeVisible();
  const details = sheet.locator('div.overflow-hidden', { has: page.getByLabel(/^Fee( \([A-Z]{3}\))?$/) }).last();
  expect(await gap(result, details)).toBe(10);
  expect(await gap(details, sheet.getByRole('button', { name: 'Fewer details' }))).toBe(10);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/gaps-after-fund-sheet.png` });
});

test('Split a receipt: the people and the photo group are one group’s gap apart', async ({ page }) => {
  await page.goto('/account');
  await page.getByRole('link', { name: /^Split a receipt/ }).click();
  await expect(page.getByRole('heading', { name: 'Split a receipt' })).toBeVisible();
  const people = page.locator('section', { has: page.getByTestId('split-start-people') });
  const photo = page.locator('section', { has: page.getByTestId('split-start-photo') });
  expect(await gap(people, photo)).toBe(18);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/gaps-after-receipt.png`, fullPage: true });
});
