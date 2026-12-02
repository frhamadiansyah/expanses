import { expect, type Page, test } from '@playwright/test';
import { openAccount, openCard, openSettings, walletCard } from './accounts';
import { addForm, addTransaction, choosePayment, saveButton } from './add-transaction';
import { cardPage, saveCardTerms, setUpRewardsByHand } from './card-section';
import { pasteInto } from './paste';

const row = (page: Page, what: string) => page.getByTestId('transaction-row').filter({ hasText: what });

/** Nothing on the page is wider than the phone: a row that will not truncate pushes the whole list sideways. */
async function fitsThePhone(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
}

/**
 * Option A of the row (two lines, never three): a foreign purchase on a card reads the amount here on the right's first
 * line and the foreign amount under it; the left names the card by its last four digits alone, not by its long account
 * name.
 */
test('a foreign card purchase is two lines on each side, the card named "4417"', async ({ page }) => {
  // No rate server: the charged figure is typed, so nothing waits on one.
  await page.route('https://api.frankfurter.dev/**', (route) => void route.abort());
  await openCard(page, { name: 'Nusa Voyager Travel', owed: '0', last4: '4417' });

  await page.goto('/transactions');
  await page.getByRole('button', { name: /^Add (a )?transaction$/ }).first().click();
  const form = addForm(page);
  await form.getByRole('button', { name: 'Payment method' }).click();
  await choosePayment(page, 'Nusa Voyager Travel');
  await form.getByRole('button', { name: 'Currency' }).click();
  await page.getByRole('dialog', { name: 'Currency' }).getByRole('button', { name: 'USD US Dollar' }).first().click();
  await form.getByRole('button', { name: 'Amount', exact: true }).click();
  const keypad = page.getByTestId('keypad');
  for (const key of '86') await keypad.getByRole('button', { name: key, exact: true }).click();
  await keypad.getByRole('button', { name: '=', exact: true }).click();
  await form.getByRole('button', { name: 'Charged in IDR' }).click();
  for (const key of '1390000') await keypad.getByRole('button', { name: key, exact: true }).click();
  await keypad.getByRole('button', { name: '=', exact: true }).click();
  await form.getByRole('button', { name: 'Category' }).click();
  await page.getByRole('dialog', { name: 'Select category' }).getByRole('button', { name: 'Restaurants', exact: true }).click();
  await form.getByLabel('Remarks').fill('Lantern Noodle Bar');
  await saveButton(form).click();
  await expect(form).toHaveCount(0);

  const noodles = row(page, 'Lantern Noodle Bar');
  // The left: the note, then the card by its digits, and not the account's name.
  await expect(noodles).toContainText('Lantern Noodle Bar · 4417');
  await expect(noodles).not.toContainText('Nusa Voyager Travel');
  // The right: the amount here, and one line under it with the foreign amount.
  await expect(noodles).toContainText('1.390.000');
  const extra = noodles.getByTestId('amount-extra');
  await expect(extra).toHaveCount(1);
  await expect(extra).toHaveText('US$86,00');
  // One line of 12px type, never two stacked.
  expect((await extra.boundingBox())!.height).toBeLessThan(20);
  await fitsThePhone(page);
});

/**
 * A phone's row leaves points out: a foreign amount and points in a long unit crowded the note. The line under the
 * amount is the foreign amount alone, the left side keeps its room, and the points are on the receipt.
 */
test('a foreign purchase that earns cashback shows the foreign amount alone under it at a phone’s width', async ({ page }) => {
  await page.route('https://api.frankfurter.dev/**', (route) => void route.abort());
  await openCard(page, { name: 'Nusa Voyager Travel', owed: '0', last4: '4417' });
  await page.goto('/wallet');
  await page.getByRole('region', { name: 'Cards' }).getByRole('link', { name: /^Nusa Voyager Travel(,|$)/ }).click();
  await cardPage(page, 'Settings');
  await page.getByLabel('Billing date').fill('25');
  await page.getByLabel('Due date').fill('12');
  await saveCardTerms(page);
  await setUpRewardsByHand(page, { unit: 'Cashback' });
  await page.getByRole('button', { name: 'Add rule' }).click();
  await page.getByLabel('Rule name').fill('Base');
  await page.getByLabel('Points', { exact: true }).fill('1');
  await page.getByLabel('Per spend').fill('100');
  await page.getByRole('button', { name: 'Save rule' }).click();
  // The save is done when the rules list shows the rule: leaving before then would drop it.
  await expect(page.getByText('Base', { exact: true })).toBeVisible();

  await page.goto('/transactions');
  await page.getByRole('button', { name: /^Add (a )?transaction$/ }).first().click();
  const form = addForm(page);
  await form.getByRole('button', { name: 'Payment method' }).click();
  await choosePayment(page, 'Nusa Voyager Travel');
  await form.getByRole('button', { name: 'Currency' }).click();
  await page.getByRole('dialog', { name: 'Currency' }).getByRole('button', { name: 'EUR Euro' }).first().click();
  await form.getByRole('button', { name: 'Amount', exact: true }).click();
  const keypad = page.getByTestId('keypad');
  for (const key of '1234,56') await keypad.getByRole('button', { name: key, exact: true }).click();
  await keypad.getByRole('button', { name: '=', exact: true }).click();
  await form.getByRole('button', { name: 'Charged in IDR' }).click();
  for (const key of '1234500') await keypad.getByRole('button', { name: key, exact: true }).click();
  await keypad.getByRole('button', { name: '=', exact: true }).click();
  await form.getByRole('button', { name: 'Category' }).click();
  await page.getByRole('dialog', { name: 'Select category' }).getByRole('button', { name: 'Restaurants', exact: true }).click();
  await form.getByLabel('Remarks').fill('Harbour Lantern Brasserie');
  await saveButton(form).click();
  await expect(form).toHaveCount(0);

  const dinner = row(page, 'Harbour Lantern Brasserie');
  const extra = dinner.getByTestId('amount-extra');
  // The foreign amount alone: the points are not on a phone's row.
  await expect(extra).toHaveText('€1.234,56');
  await expect(dinner).not.toContainText('cashback');
  expect((await extra.boundingBox())!.height).toBeLessThan(20);
  // The left side keeps room to be read: the category and the note are not squeezed to a sliver.
  const face = dinner.getByRole('button', { name: /^Restaurants/ });
  expect((await face.boundingBox())!.width).toBeGreaterThanOrEqual(120);
  await fitsThePhone(page);

  // The points are a tap away, on the receipt.
  await dinner.getByRole('button', { name: /^Restaurants/ }).click();
  await expect(page.getByText('12.345 cashback')).toBeVisible();
});

/**
 * A digital wallet tied to a phone number says so by the number's last four digits, recorded on the form that opens it
 * and changed on its settings; its rows show them as a card's are shown, and it never becomes a card.
 */
test('a wallet with phone digits shows "5521" on its rows, and is never offered as a card', async ({ page }) => {
  await openAccount(page, {
    subtype: 'ewallet',
    name: 'Kantong Biru',
    balance: '500000',
    extra: async (p) => {
      const digits = p.getByLabel('Phone number', { exact: true });
      // Fewer than four digits get no sentence under the row while they are typed.
      await digits.fill('55');
      await expect(p.getByText('The last 4 digits of the phone number are four numbers, like 5521.')).toHaveCount(0);
      await expect(digits).toHaveAttribute('inputmode', 'numeric');
      await expect(digits).toHaveAttribute('placeholder', 'Last 4 digits');
      // A whole number pasted in keeps its last four, never the carrier's prefix.
      await digits.fill('');
      await pasteInto(digits, '0812-3456-5521');
      await expect(digits).toHaveValue('5521');
      await expect(p.getByText('The last 4 digits of the phone number are four numbers, like 5521.')).toHaveCount(0);
    },
  });

  await page.goto('/transactions');
  await addTransaction(page, { description: 'Mie Ayam Pak Darmo', paidWith: 'Kantong Biru', category: 'Restaurants', amount: '35000' });
  const lunch = row(page, 'Mie Ayam Pak Darmo');
  await expect(lunch).toContainText('Mie Ayam Pak Darmo · 5521');
  await expect(lunch).not.toContainText('Kantong Biru');
  await fitsThePhone(page);

  // Paid with offers the wallet as itself, with no card on it.
  await page.getByRole('button', { name: /^Add (a )?transaction$/ }).first().click();
  const form = addForm(page);
  await form.getByRole('button', { name: 'Payment method' }).click();
  const sheet = page.getByRole('dialog', { name: /^(Payment method|Deposit method|From)$/ });
  await expect(sheet.getByRole('button', { name: 'Kantong Biru', exact: true })).toBeVisible();
  await expect(sheet.getByRole('button', { name: /5521/ })).toHaveCount(0);
  // On Wallet it is a card of its own kind — an e-wallet, drawn by the app — never a credit card with digits.
  await page.goto('/wallet');
  await expect(walletCard(page, 'Kantong Biru')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Cards' })).not.toContainText('5521');

  // Changed on the wallet's settings, the rows follow.
  await page.goto('/wallet');
  await walletCard(page, 'Kantong Biru').click();
  await openSettings(page);
  const digits = page.getByLabel('Last 4 digits', { exact: true });
  await expect(digits).toHaveValue('5521');
  await digits.fill('7310');
  await digits.blur();
  // Away inside the app, as a person would: a reload straight after the blur could cut the save short.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Transactions' }).click();
  await expect(row(page, 'Mie Ayam Pak Darmo')).toContainText('Mie Ayam Pak Darmo · 7310');
});

/*
 * The Add form's account row reads a bank account's number as it reads a card's digits, under Income's Deposit method
 * as under Expense's Payment method: "Bank Teduh Harian · ···· 0917", as the account sheet lists it.
 */
test('a bank account picked to receive income shows its number on the row, as a card shows its digits', async ({ page }) => {
  await openAccount(page, {
    subtype: 'bank',
    name: 'Bank Teduh Harian',
    balance: '5000000',
    extra: async (p) => {
      await p.getByLabel('Account number', { exact: true }).fill('0917');
    },
  });
  await page.goto('/transactions');
  await page.getByRole('button', { name: /^Add (a )?transaction$/ }).first().click();
  const form = addForm(page);
  await form.getByRole('radio', { name: 'Income', exact: true }).click();
  const into = form.getByRole('button', { name: 'Deposit method', exact: true });
  await into.click();
  const sheet = page.getByRole('dialog', { name: 'Deposit method' });
  await expect(sheet.getByRole('button', { name: 'Bank Teduh Harian', exact: true })).toContainText('···· 0917');
  await sheet.getByRole('button', { name: 'Bank Teduh Harian', exact: true }).click();
  await expect(into).toContainText('Bank Teduh Harian');
  await expect(into).toContainText('···· 0917');
  if (process.env.DEPOSIT_DIGITS_SHOT) await page.screenshot({ path: process.env.DEPOSIT_DIGITS_SHOT });

  // Expense names the same account the same way.
  await form.getByRole('radio', { name: 'Expense', exact: true }).click();
  await expect(form.getByRole('button', { name: 'Payment method', exact: true })).toContainText('···· 0917');
});
