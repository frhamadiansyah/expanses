import { expect, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addForm, choosePayment, saveButton } from './add-transaction';

/*
 * The Mac's amount fields group their thousands as they are typed, as the phone's figure does, and keep the figure the
 * save reads exactly right (owner, 1 Dec 2026: "5000000" read nothing like five million). Invented names and figures.
 */

const SHOTS = process.env.E2E_SHOTS;

test('Add expense: the amount groups as it is typed, stays grouped when left, and saves the same figure', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Sejuk', balance: '90000000' });
  await page.goto('/transactions');
  await page.getByRole('button', { name: /^Add (a )?transaction$/ }).first().click();
  const form = addForm(page);
  const amount = form.getByLabel('Amount', { exact: true });
  await amount.click();
  await amount.pressSequentially('5000000', { delay: 20 });
  await expect(amount).toHaveValue('5.000.000');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/grouping-mac-add-expense.png` });
  await form.getByRole('button', { name: /^Payment method/ }).click();
  await choosePayment(page, 'Bank Sejuk');
  // Left: still grouped, and still the same five million.
  await expect(amount).toHaveValue('5.000.000');
  await form.getByRole('button', { name: /^Category/ }).click();
  await page.getByRole('dialog', { name: 'Select category' }).getByRole('button', { name: 'Groceries', exact: true }).click();
  await form.getByLabel('Remarks').fill('Lemari pendingin');
  await expect(amount).toHaveValue('5.000.000');
  await saveButton(form).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByTestId('transaction-row').filter({ hasText: 'Lemari pendingin' })).toContainText('5.000.000');
});

test('Add expense: a digit typed in the middle keeps the caret there, and a sum still works out', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Sejuk', balance: '90000000' });
  await page.goto('/transactions');
  await page.getByRole('button', { name: /^Add (a )?transaction$/ }).first().click();
  const amount = addForm(page).getByLabel('Amount', { exact: true });
  await amount.click();
  await amount.pressSequentially('125000');
  await expect(amount).toHaveValue('125.000');
  // The caret after "12", a 9 typed there: 1.295.000, and the next digit lands after the 9.
  await amount.evaluate((input: HTMLInputElement) => input.setSelectionRange(2, 2));
  await amount.press('9');
  await expect(amount).toHaveValue('1.295.000');
  await amount.press('4');
  await expect(amount).toHaveValue('12.945.000');
  // A sum shows each of its figures grouped until it is worked out.
  await amount.fill('85000+15000');
  await expect(amount).toHaveValue('85.000+15.000');
  await addForm(page).getByLabel('Remarks').click();
  await expect(amount).toHaveValue('100.000');
});

test('the table quick row groups its amount as it is typed, and records the same figure', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Sejuk', balance: '90000000' });
  await page.goto('/transactions');
  await page.getByRole('button', { name: 'Table' }).click();
  const typing = page.getByTestId('typing-row');
  await typing.getByLabel('Row description').pressSequentially('Kulkas kecil');
  const amount = typing.getByLabel('Row amount (IDR)');
  await amount.pressSequentially('5000000');
  await expect(amount).toHaveValue('5.000.000');
  for (const [label, text] of [['Row payment method', 'sejuk'], ['Row category', 'groceries']] as const) {
    const cell = typing.getByLabel(label);
    await expect(cell).toBeEnabled();
    await cell.pressSequentially(text);
    await cell.press('Enter');
  }
  await expect(amount).toHaveValue('5.000.000');
  // The Mac's typing row records with ⌘Return (Return moves on, as in a table); the row lands in the list above it.
  await typing.getByLabel('Row description').press('Meta+Enter');
  const row = page.getByRole('list', { name: 'Transactions' }).getByRole('listitem').filter({ hasText: 'Kulkas kecil' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('5.000.000');
});

test('Add expense in rupiah: "250,00" is 250 — its noughts never join the whole — and settles to 250 when left', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Sejuk', balance: '90000000' });
  await page.goto('/transactions');
  await page.getByRole('button', { name: /^Add (a )?transaction$/ }).first().click();
  const form = addForm(page);
  const amount = form.getByLabel('Amount', { exact: true });
  await amount.click();
  await amount.pressSequentially('250,00', { delay: 20 });
  await expect(amount).toHaveValue('250,00');
  await form.getByRole('button', { name: /^Payment method/ }).click();
  await choosePayment(page, 'Bank Sejuk');
  await expect(amount).toHaveValue('250');
  await form.getByRole('button', { name: /^Category/ }).click();
  await page.getByRole('dialog', { name: 'Select category' }).getByRole('button', { name: 'Groceries', exact: true }).click();
  await form.getByLabel('Remarks').fill('Permen');
  await saveButton(form).click();
  await expect(form).toHaveCount(0);
  const row = page.getByTestId('transaction-row').filter({ hasText: 'Permen' });
  await expect(row).toContainText(/Rp\s?250(?![.\d])/);
  await expect(row).not.toContainText('25.000');
});

test('Add expense in rupiah: "250.000" typed by habit is two hundred and fifty thousand — the dots are the field’s', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Sejuk', balance: '90000000' });
  await page.goto('/transactions');
  await page.getByRole('button', { name: /^Add (a )?transaction$/ }).first().click();
  const form = addForm(page);
  const amount = form.getByLabel('Amount', { exact: true });
  await amount.click();
  await amount.pressSequentially('250.000', { delay: 20 });
  await expect(amount).toHaveValue('250.000');
  await form.getByRole('button', { name: /^Payment method/ }).click();
  await choosePayment(page, 'Bank Sejuk');
  await expect(amount).toHaveValue('250.000');
  await form.getByRole('button', { name: /^Category/ }).click();
  await page.getByRole('dialog', { name: 'Select category' }).getByRole('button', { name: 'Groceries', exact: true }).click();
  await form.getByLabel('Remarks').fill('Belanja mingguan');
  await saveButton(form).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByTestId('transaction-row').filter({ hasText: 'Belanja mingguan' })).toContainText('250.000');
});

test('Add expense in dollars: a dot typed is the decimal point, so "1.5" is US$1,50 — and "1.500" is 1,50 too', async ({ page }) => {
  await page.route('https://api.frankfurter.dev/**', (route) => void route.abort());
  await openAccount(page, { subtype: 'bank', name: 'Dollar Sejuk', currency: 'USD', balance: '5000', rate: '16250' });
  await page.goto('/transactions');
  await page.getByRole('button', { name: /^Add (a )?transaction$/ }).first().click();
  const form = addForm(page);
  await form.getByRole('button', { name: /^Payment method/ }).click();
  await choosePayment(page, 'Dollar Sejuk');
  const amount = form.getByLabel('Amount', { exact: true });
  await amount.click();
  await amount.pressSequentially('1.500', { delay: 20 });
  // The second decimal place is the last a dollar takes.
  await expect(amount).toHaveValue('1,50');
  await amount.selectText();
  await amount.press('Backspace');
  await amount.pressSequentially('1.5', { delay: 20 });
  await expect(amount).toHaveValue('1,5');
  await form.getByLabel('Remarks').click();
  // Left: written with the dollar's cents.
  await expect(amount).toHaveValue('1,50');
  await form.getByRole('button', { name: /^Category/ }).click();
  await page.getByRole('dialog', { name: 'Select category' }).getByRole('button', { name: 'Groceries', exact: true }).click();
  await form.getByLabel('Remarks').fill('Permen karet');
  await saveButton(form).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByTestId('transaction-row').filter({ hasText: 'Permen karet' })).toContainText('1,50');
});

test('a sum in dinar: 1234 then +1 is 1.235 dinar — the field’s grouping dot is never read as decimals', async ({ page }) => {
  await page.route('https://api.frankfurter.dev/**', (route) => void route.abort());
  await openAccount(page, { subtype: 'bank', name: 'Dinar Sejuk', currency: 'KWD', balance: '5000', rate: '53000' });
  await page.goto('/transactions');
  await page.getByRole('button', { name: /^Add (a )?transaction$/ }).first().click();
  const form = addForm(page);
  await form.getByRole('button', { name: /^Payment method/ }).click();
  await choosePayment(page, 'Dinar Sejuk');
  const amount = form.getByLabel('Amount', { exact: true });
  await amount.click();
  await amount.pressSequentially('1234', { delay: 20 });
  await expect(amount).toHaveValue('1.234');
  await amount.pressSequentially('+1', { delay: 20 });
  await expect(amount).toHaveValue('1.234+1');
  await form.getByLabel('Remarks').click();
  await expect(amount).toHaveValue('1.235,000');
  await form.getByRole('button', { name: /^Category/ }).click();
  await page.getByRole('dialog', { name: 'Select category' }).getByRole('button', { name: 'Groceries', exact: true }).click();
  await form.getByLabel('Remarks').fill('Kurma');
  await saveButton(form).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByTestId('transaction-row').filter({ hasText: 'Kurma' })).toContainText('1.235,000');
});

test('dollars: "34" of 1.234 selected and replaced by 5 is 125 — a key over a selection is typing, not a paste', async ({ page }) => {
  await page.route('https://api.frankfurter.dev/**', (route) => void route.abort());
  await openAccount(page, { subtype: 'bank', name: 'Dollar Sejuk', currency: 'USD', balance: '5000', rate: '16250' });
  await page.goto('/transactions');
  await page.getByRole('button', { name: /^Add (a )?transaction$/ }).first().click();
  const form = addForm(page);
  await form.getByRole('button', { name: /^Payment method/ }).click();
  await choosePayment(page, 'Dollar Sejuk');
  const amount = form.getByLabel('Amount', { exact: true });
  await amount.click();
  await amount.pressSequentially('1234', { delay: 20 });
  await expect(amount).toHaveValue('1.234');
  await amount.evaluate((input: HTMLInputElement) => input.setSelectionRange(3, 5));
  await amount.press('5');
  await expect(amount).toHaveValue('125');
  await form.getByLabel('Remarks').click();
  await expect(amount).toHaveValue('125,00');
  await form.getByRole('button', { name: /^Category/ }).click();
  await page.getByRole('dialog', { name: 'Select category' }).getByRole('button', { name: 'Groceries', exact: true }).click();
  await form.getByLabel('Remarks').fill('Sepatu');
  await saveButton(form).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByTestId('transaction-row').filter({ hasText: 'Sepatu' })).toContainText('125,00');
});
