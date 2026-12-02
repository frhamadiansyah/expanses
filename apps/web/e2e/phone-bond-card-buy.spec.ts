import { expect, type Page, test } from '@playwright/test';
import { addPlastic, openAccount, openCard } from './accounts';
import { choosePayment, saveButton } from './add-transaction';
import { notRecorded, openNewAsset } from './add-asset';
import { cardPage, chooseCardPayFrom, openStatementPay, paidTick } from './card-section';
import { openTradeForm, recordTrade } from './trades';

/*
 * A bond bought on a credit card (owner, 1 Dec 2026, S1): Buy's Payment method lists each card of an account with two,
 * as Add expense does, and on the card's statement the buy is a purchase like any other — under its card, ticked to
 * pay, in the Pay total, paid. A buy made before the cards were recorded sits under Card not recorded and gets Assign
 * card. Invented card, holders, bonds and figures. With BOND_CARD_SHOTS set to a folder, the picker and the statement
 * (as it reads, and in select mode) are saved there.
 */
const SHOTS = process.env.BOND_CARD_SHOTS;
const line = (page: Page, what: string) => page.getByTestId('statement-line').filter({ hasText: what });

async function openStatement(page: Page) {
  await page.goto('/wallet');
  await page.getByRole('link', { name: /^Harbor Visa/ }).first().click();
  await cardPage(page, 'Statement');
}

/** A government bond added with a purchase: paid with the account named, or Not recorded. */
async function addBond(page: Page, name: string, value: string, paidWith: string | null) {
  await openNewAsset(page, 'Government bonds');
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Par value', { exact: true }).fill(value);
  await page.getByLabel('Purchase value', { exact: true }).fill(value);
  if (paidWith) {
    await page.getByRole('button', { name: /^Paid with/ }).click();
    await choosePayment(page, paidWith, 'Paid with');
  } else await notRecorded(page);
  await page.getByRole('button', { name: 'Add asset' }).last().click();
  await expect(page).toHaveURL(/\/net-worth\/assets$/);
}

test('a bond bought on ···· 7730 sits under that card, is ticked into Pay and paid; one with no card gets Assign card', async ({ page }) => {
  test.slow();
  await page.route('https://api.frankfurter.dev/**', (route) => void route.abort());
  await openAccount(page, { subtype: 'bank', name: 'Harbor Savings', balance: '20000000' });
  // The 31st is each month's last day: today is always on the open statement. No card recorded yet.
  await openCard(page, { name: 'Harbor Visa', statementDay: '31', dueDay: '15' });

  // Bought on the card before its cards were recorded: no card to name.
  await addBond(page, 'Savings bond 2030', '1000000', 'Harbor Visa');
  // The bond bought from its own page later, owned already with nothing recorded.
  await addBond(page, 'Retail bond 2029', '1000000', null);

  // Two cards on the account.
  await page.goto('/wallet');
  await page.getByRole('link', { name: /^Harbor Visa/ }).first().click();
  await cardPage(page, 'Settings');
  await addPlastic(page, '4821', 'Rina');
  await addPlastic(page, '7730', 'Adi');
  await expect(page.getByTestId('card-on-account')).toHaveCount(2);

  // Buy from the bond's page: Payment method lists each card, as Add expense does.
  const form = await openTradeForm(page, 'buy', 'Retail bond 2029');
  await form.getByRole('button', { name: /^Payment method/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Payment method', exact: true });
  const cardsTab = sheet.getByRole('radio', { name: 'Credit cards' });
  if ((await cardsTab.count()) > 0) await cardsTab.click();
  await expect(sheet.getByRole('button', { name: 'Harbor Visa ···· 4821', exact: true })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Harbor Visa ···· 7730', exact: true })).toBeVisible();
  await expect(sheet).toContainText('Adi');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/bond-card-picker.png` });
  await sheet.getByRole('button', { name: 'Harbor Visa ···· 7730', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(form.getByRole('button', { name: /^Payment method/ })).toContainText('Harbor Visa ···· 7730');
  // The phone's figure is a button opening the keypad.
  await form.getByRole('button', { name: /^What it cost, before fees/ }).click();
  const keypad = page.getByTestId('keypad');
  await keypad.waitFor({ state: 'visible' });
  for (const digit of '5000000') await keypad.getByRole('button', { name: digit, exact: true }).click();
  await keypad.getByRole('button', { name: '=', exact: true }).click();
  await form.getByLabel('Par value', { exact: true }).pressSequentially('5000000');
  // Par value is money: grouped as typed, as Add asset's is.
  await expect(form.getByLabel('Par value', { exact: true })).toHaveValue('5.000.000');
  await recordTrade(page);

  // The statement: the bond under Supplementary ···· 7730; the earlier buy under Card not recorded.
  await openStatement(page);
  const adi = page.getByRole('region', { name: 'Supplementary ···· 7730' });
  await expect(adi.getByTestId('statement-line').filter({ hasText: 'Retail bond 2029' })).toBeVisible();
  await expect(adi).toContainText('Government bonds');
  const unrecorded = page.getByRole('region', { name: 'Card not recorded' });
  await expect(unrecorded.getByTestId('statement-line').filter({ hasText: 'Savings bond 2030' })).toBeVisible();
  // Nothing of it is left in the account's own section.
  await expect(page.getByRole('region', { name: 'Account' })).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/bond-card-statement.png`, fullPage: true });

  // Ticked: the Pay total is its Rp 5.000.000.
  // Named by the bond it bought, as a purchase is by its shop.
  await page.getByLabel('Pay Retail bond 2029', { exact: true }).check();
  await expect(page.getByTestId('statement-select-bar')).toContainText(/Rp\s5\.000\.000/);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/bond-card-select.png`, fullPage: true });
  const pay = await openStatementPay(page);
  await expect(page.getByTestId('paying-purchases')).toContainText('Paying 1 purchase');
  await chooseCardPayFrom(pay, 'Harbor Savings');
  await saveButton(pay).click();
  await expect(pay).toHaveCount(0);
  await expect(paidTick(line(page, 'Retail bond 2029'))).toBeVisible();

  // Assign card puts the earlier buy under a card, as any purchase.
  await unrecorded.getByRole('button', { name: 'Assign card' }).click();
  const assign = page.getByRole('dialog', { name: 'Assign card' });
  await assign.getByRole('button', { name: 'Primary ···· 4821' }).click();
  await expect(assign).toHaveCount(0);
  await expect(unrecorded).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Primary ···· 4821' })).toContainText('Savings bond 2030');
});
