import { expect, type Locator, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { notRecorded, openNewAsset } from './add-asset';
import { openTradeForm, pickTradeCash } from './trades';

/*
 * One gap between the blocks of a form (owner, 1 Dec 2026, G2): every gap in the Buy form is its own 10 px — Price a unit,
 * Add more details, the opened details, Fewer details. Invented names and figures. With GAPS_SHOTS set to a folder, the
 * Buy form (closed and open) is saved there.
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
  await keypad.getByRole('button', { name: 'DONE' }).click();
}

test('Buy: Price a unit, Add more details, the details and Fewer details are 10 px apart', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Harbor Savings', balance: '20000000' });
  await openNewAsset(page, 'Government bonds');
  await page.getByLabel('Name', { exact: true }).fill('Retail bond 2029');
  await page.getByLabel('Par value', { exact: true }).fill('1000000');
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
  const details = form.locator('div.overflow-hidden', { has: fee }).last();
  const fewer = form.getByRole('button', { name: 'Fewer details' });
  expect(await gap(price, details)).toBe(10);
  expect(await gap(details, fewer)).toBe(10);
  if (SHOTS) {
    await page.screenshot({ path: `${SHOTS}/buy-form-after-open.png` });
    await page.screenshot({ path: `${SHOTS}/gaps-after-buy-form.png` });
  }
});
