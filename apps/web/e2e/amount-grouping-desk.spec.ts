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
  // A sum is left as it is typed until it is worked out, then grouped.
  await amount.fill('85000+15000');
  await expect(amount).toHaveValue('85000+15000');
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
  await typing.getByLabel('Row description').press('Enter');
  const row = page.getByTestId('table-row').filter({ has: page.locator('input[aria-label="Row description"][value="Kulkas kecil"]') });
  await expect(row).toHaveCount(1);
  await expect(row.getByLabel('Row amount (IDR)')).toHaveValue('5.000.000');
});
