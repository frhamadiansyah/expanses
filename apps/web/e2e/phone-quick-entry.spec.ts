import { expect, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addForm, EMPTY_CATEGORY, addTransaction, choosePayment, openAmount, saveButton } from './add-transaction';

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

const row = (page: Page, what: string) => page.getByTestId('transaction-row').filter({ hasText: what });

test('an expense saved with its category left for later waits under Uncategorised until one is chosen', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '5000000' });
  await page.goto('/transactions');

  await page.getByRole('button', { name: /^Add (a )?transaction$/ }).first().click();
  const form = addForm(page);
  await openAmount(form);
  const keypad = page.getByTestId('keypad');
  for (const key of '25000') await keypad.getByRole('button', { name: key, exact: true }).click();
  await keypad.getByRole('button', { name: '=', exact: true }).click();
  await form.getByRole('button', { name: /^Payment method/ }).click();
  await choosePayment(page, 'BCA Tahapan');
  // No category chosen: the row reads its empty Category, and the ✓ saves anyway.
  await expect(form.getByRole('button', { name: /^Category/ })).toHaveText(EMPTY_CATEGORY);
  await form.getByLabel('Remarks').fill('Mystery stall');
  // Last year: out of the month on show, and still counted.
  await form.getByLabel('Date').fill('2025-06-15');
  await saveButton(form).click();
  await expect(form).toHaveCount(0);

  // The box above the history counts every one, whatever the period on show.
  await expect(row(page, 'Mystery stall')).toHaveCount(0);
  const waiting = page.getByTestId('needs-category-card');
  await expect(waiting).toContainText('Uncategorised');
  // Tapping the line lists all of them.
  await waiting.click();
  // No pill is added: the line itself carries a ✕ in place of its ›, and the ✕ puts the list back to all.
  await expect(waiting).toHaveAttribute('data-active', 'true');
  await expect(page.getByTestId('active-filters')).toHaveCount(0);
  await expect(page.getByTestId('transaction-row')).toHaveCount(1);
  await waiting.getByRole('button', { name: 'Clear needs a category' }).click();
  await expect(waiting).not.toHaveAttribute('data-active', 'true');
  await waiting.click();
  await expect(page.getByTestId('transaction-row')).toHaveCount(1);

  // The row wears the amber question and says what it is filed under.
  const mystery = row(page, 'Mystery stall');
  await expect(mystery).toContainText('Uncategorised');
  await expect(mystery.locator('[data-testid="category-mark"][data-unknown]')).toHaveCount(1);

  // The row's circle fixes the category; Uncategorised is never one of the choices.
  await page.getByRole('button', { name: 'Category for Mystery stall' }).click();
  const picker = page.getByRole('dialog', { name: 'Category for Mystery stall' });
  await expect(picker.getByRole('button', { name: 'Uncategorised', exact: true })).toHaveCount(0);
  await picker.getByRole('button', { name: 'Restaurants', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Moved to Restaurants' })).toBeVisible();
  // None left: the line goes, and so do the filter and the All period it opened.
  await expect(page.getByTestId('needs-category-card')).toHaveCount(0);
  await expect(row(page, 'Mystery stall')).toHaveCount(0);
});

test('a refund typed with a minus nets the category it went back under: the car rental', async ({ page }) => {
  await openAccount(page, { subtype: 'credit_card', name: 'Travel Card' });
  await page.goto('/transactions');
  // Rent 500.000 and a deposit of 500.000, both on the card.
  await addTransaction(page, { description: 'Car rental', paidWith: 'Travel Card', category: 'Ride hailing', amount: '1000000' });

  // Days later the deposit comes back, less 50.000 of toll.
  await page.getByRole('button', { name: /^Add (a )?transaction$/ }).first().click();
  const form = addForm(page);
  await openAmount(form);
  const keypad = page.getByTestId('keypad');
  for (const key of ['−', ...'500000', '+', ...'50000']) await keypad.getByRole('button', { name: key, exact: true }).click();
  await keypad.getByRole('button', { name: '=', exact: true }).click();
  await expect(form.getByRole('button', { name: 'Amount', exact: true })).toHaveText('−450.000');
  await expect(form.getByRole('button', { name: 'Amount', exact: true })).toHaveCSS('color', 'rgb(52, 199, 89)');
  // Money back goes into the card it was paid with.
  await form.getByRole('button', { name: /^Into/ }).click();
  await choosePayment(page, 'Travel Card', 'Into');
  // No line under the amount says so (owner, 17 Nov 2026): the green figure and Into already do.
  await expect(page.getByTestId('refund-caption')).toHaveCount(0);
  await expect(form.getByText(/money back to/i)).toHaveCount(0);
  await form.getByRole('button', { name: /^Category/ }).click();
  await page.getByRole('dialog', { name: 'Select category' }).getByRole('button', { name: 'Ride hailing', exact: true }).click();
  await form.getByLabel('Remarks').fill('Deposit back');
  await saveButton(form).click();
  await expect(form).toHaveCount(0);

  const refund = row(page, 'Deposit back');
  await expect(refund).toContainText('+Rp');
  await expect(refund).toContainText('450.000');
  await expect(refund).toContainText('Refund');

  // By category, Ride hailing spent 550.000, not 1.000.000, and nothing of it is income.
  await page.getByRole('button', { name: 'Categories', exact: true }).click();
  await expect(page.getByText('550.000').first()).toBeVisible();

  // Re-filed from its circle, it is still money back: only the category changed.
  await page.getByRole('button', { name: 'Days', exact: true }).click();
  await page.getByRole('button', { name: 'Category for Deposit back' }).click();
  await page.getByRole('dialog', { name: 'Category for Deposit back' }).getByRole('button', { name: 'Fuel cost', exact: true }).click();
  await expect(row(page, 'Deposit back')).toContainText('Fuel cost');
  await expect(row(page, 'Deposit back')).toContainText('+Rp');
  await expect(row(page, 'Deposit back')).toContainText('Refund');
});

test('typing a note fills an empty category with the one that note had last time, and ✓ saves under it', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '5000000' });
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Kopi Kenangan', paidWith: 'BCA Tahapan', category: 'Cafe & dessert', amount: '30000' });

  await page.getByRole('button', { name: /^Add (a )?transaction$/ }).first().click();
  const form = addForm(page);
  await openAmount(form);
  const keypad = page.getByTestId('keypad');
  for (const key of '32000') await keypad.getByRole('button', { name: key, exact: true }).click();
  await keypad.getByRole('button', { name: '=', exact: true }).click();
  await form.getByRole('button', { name: /^Payment method/ }).click();
  await choosePayment(page, 'BCA Tahapan');
  const category = form.getByRole('button', { name: /^Category/ });
  await expect(category).toHaveText(EMPTY_CATEGORY);
  await form.getByLabel('Remarks').fill('Kopi Kenangan');
  // Filled from history, and drawn exactly as a category chosen by hand: no marker says where it came from.
  await expect(category).toContainText('Cafe & dessert');
  await expect(category).not.toContainText(/history/i);
  await saveButton(form).click();
  await expect(form).toHaveCount(0);
  await expect(row(page, 'Kopi Kenangan')).toHaveCount(2);
  for (const each of await row(page, 'Kopi Kenangan').all()) await expect(each).toContainText('Cafe & dessert');
});

test('a new shop of a known first word is filed where that word always went, follows the note, and a hand pick stays', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '5000000' });
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Grabfood Miroso', paidWith: 'BCA Tahapan', category: 'Takeaways', amount: '45000' });

  await page.getByRole('button', { name: /^Add (a )?transaction$/ }).first().click();
  const form = addForm(page);
  const category = form.getByRole('button', { name: /^Category/ });
  const note = form.getByLabel('Remarks');
  // Pasted in one go.
  await note.fill('Grabfood Ayam Kremes');
  await expect(category).toContainText('Takeaways');
  // Only the note's guess so far, so it follows the note: nothing matches now, and the row is back to its empty Category.
  await note.fill('Toko Baru Sekali');
  await expect(category).toHaveText(EMPTY_CATEGORY);
  await note.fill('Grabfood Sate');
  await expect(category).toContainText('Takeaways');

  // Picked by hand, it is fixed: typing changes nothing.
  await category.click();
  await page.getByRole('dialog', { name: 'Select category' }).getByRole('button', { name: 'Restaurants', exact: true }).click();
  await note.fill('Toko Baru Sekali');
  await page.waitForTimeout(600);
  await expect(category).toContainText('Restaurants');
  await note.fill('Grabfood Bakso');
  await page.waitForTimeout(600);
  await expect(category).toContainText('Restaurants');
});
