import { expect, type Page } from '@playwright/test';
import { openCard, openFace, walletCard, wideScreen } from './accounts';
import { addTransaction, saveButton } from './add-transaction';
import { cardPage, openStatementPay } from './card-section';
import { openCashflowRow, receiptPeek } from './receipt-peek';
import { workspaceLine } from './workspace-page';

/*
 * The statement's Select › Pay paid back by a workspace (owner, 3 Dec 2026): From offers the Reimbursement group under
 * the accounts, as card › Pay does; Save marks the ticked purchases paid and files the payment in the workspace that
 * paid it back, never in Personal. Invented: Kartu Satu, a Work workspace Kantor, two purchases.
 */

async function switchTo(page: Page, name: string) {
  await page.goto('/account');
  await workspaceLine(page, name).getByTestId('workspace-switch').click();
  // The open one is marked current: the phone's ✓ (labelled Open), the Mac's "open now ✓".
  await expect(workspaceLine(page, name).getByTestId('workspace-switch')).toHaveAttribute('aria-current', 'true');
}

async function newWorkWorkspace(page: Page, name: string) {
  await page.goto('/account');
  await page.getByTestId('add-workspace').click();
  await page.getByTestId('new-workspace').click();
  const sheet = page.getByRole('dialog', { name: 'New workspace' });
  await sheet.getByLabel('Name', { exact: true }).fill(name);
  await sheet.getByRole('group', { name: 'Kind' }).getByRole('button', { name: 'Work', exact: true }).click();
  await sheet.getByRole('button', { name: 'Create workspace' }).click();
  await expect(sheet).toHaveCount(0);
}

async function openCardPage(page: Page, name: string) {
  await page.goto('/wallet');
  // A tap on a phone; the Mac's Wallet opens a card's own page with a double-click (a click is its side peek).
  await openFace(walletCard(page, name));
  await expect(page).toHaveURL(/\/cards\/[^/?]+$/);
}

export async function statementPayReimbursed(page: Page) {
  page.on('dialog', (dialog) => void dialog.accept());
  await newWorkWorkspace(page, 'Kantor');
  await switchTo(page, 'Personal');
  // The 31st is clamped to each month's last day, so today is always inside the current statement.
  await openCard(page, { name: 'Kartu Satu', statementDay: '31', dueDay: '15' });
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Pasar Satu', paidWith: 'Kartu Satu', category: 'Groceries', amount: '450000' });
  await addTransaction(page, { description: 'Toko Dua', paidWith: 'Kartu Satu', category: 'Groceries', amount: '80000' });
  await addTransaction(page, { description: 'Hotel Tiga', paidWith: 'Kartu Satu', category: 'Groceries', amount: '900000' });

  await openCardPage(page, 'Kartu Satu');
  await cardPage(page, 'Statement');
  await page.getByLabel('Pay Pasar Satu').check();
  await page.getByLabel('Pay Toko Dua').check();
  const form = await openStatementPay(page);
  await form.getByRole('button', { name: 'From', exact: true }).click();
  const from = page.getByRole('dialog', { name: 'From', exact: true });
  const group = from.getByRole('region', { name: 'Reimbursement' });
  await expect(group).toBeVisible();
  await group.getByRole('button', { name: 'Reimbursement · Kantor', exact: true }).click();
  await expect(from).toHaveCount(0);
  await expect(form.getByRole('button', { name: 'From', exact: true })).toContainText('Reimbursement · Kantor');
  await expect(page.getByTestId('paying-purchases')).toContainText('Paying 2 purchases');
  if (process.env.STATEMENT_REIMBURSE_SHOT) await page.screenshot({ path: process.env.STATEMENT_REIMBURSE_SHOT });
  await saveButton(form).click();
  await expect(form).toHaveCount(0);

  // Back on the statement: the two ticked are paid, the third is not.
  await expect(page).toHaveURL(/\/cards\/[^/]+\/statement$/);
  await expect(page.getByRole('button', { name: /^Pasar Satu, Paid \d+ \w+$/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Toko Dua, Paid \d+ \w+$/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Hotel Tiga, Paid \d+ \w+$/ })).toHaveCount(0);

  // Personal lists no payment; Kantor lists it as paid back.
  await page.goto('/transactions');
  await expect(page.getByTestId('transaction-row').filter({ hasText: 'Pasar Satu' })).toHaveCount(1);
  await expect(page.getByTestId('transaction-row').filter({ hasText: 'Credit card payment' })).toHaveCount(0);
  await switchTo(page, 'Kantor');
  await page.goto('/transactions');
  await expect(page.getByTestId('paid-back').getByTestId('paid-back-paid')).toHaveText('Paid back 530.000');

  // Edited, it opens as a card payment does: To the card, fixed, so the purchases it paid stay on that card.
  const row = page.getByTestId('transaction-row').filter({ hasText: 'Credit card payment' });
  if (wideScreen(page)) {
    // The Mac: the row's open icon is its receipt, the side peek, whose Edit opens the edit screen.
    await openCashflowRow(row);
    const peek = receiptPeek(page);
    await expect(peek.getByTestId('peek-title')).toBeVisible();
    await peek.getByRole('button', { name: /^Edit( payment)?$/ }).click();
    await expect(page).toHaveURL(/\/transactions\/[0-9a-f-]+\/edit/);
  } else {
    // The receipt: the ⓘ link on a desktop, the row itself on a phone.
    const receipt = page.getByRole('link', { name: 'Receipt for Credit card payment' });
    if ((await receipt.count()) > 0) await receipt.first().click();
    else await row.getByRole('button').filter({ hasNotText: /^$/ }).first().click();
    await expect(page).toHaveURL(/\/transactions\/[0-9a-f-]+$/);
    await page.getByRole('button', { name: 'Edit this transaction' }).click();
  }
  // The phone's own screen is titled Edit payment; a desktop edits in its sheet.
  const edit = page.getByRole('form', { name: 'Edit a transaction' }).or(page.getByRole('dialog', { name: 'Edit transaction' }));
  await expect(page.getByRole('heading', { name: 'Edit payment', exact: true }).or(edit.getByRole('heading', { name: 'Edit transaction', exact: true }))).toBeVisible();
  await expect(edit.getByRole('radio')).toHaveCount(0);
  await expect(edit.getByRole('button', { name: 'From', exact: true })).toContainText('Reimbursement · Kantor');
  await expect(edit.getByTestId('pay-card-to')).toContainText('Kartu Satu');
  await expect(edit.getByTestId('pay-card-to').getByRole('button')).toHaveCount(0);
  await expect(edit.getByRole('button', { name: /^To/ })).toHaveCount(0);
  if (process.env.STATEMENT_REIMBURSE_EDIT_SHOT) await page.screenshot({ path: process.env.STATEMENT_REIMBURSE_EDIT_SHOT });
  // Saved as it is, it stays a reimbursement in Kantor and the purchases stay paid.
  await saveButton(edit).click();
  await expect(edit).toHaveCount(0);
  await page.goto('/transactions');
  await expect(page.getByTestId('paid-back').getByTestId('paid-back-paid')).toHaveText('Paid back 530.000');
  await switchTo(page, 'Personal');
  await openCardPage(page, 'Kartu Satu');
  await cardPage(page, 'Statement');
  await expect(page.getByRole('button', { name: /^Pasar Satu, Paid \d+ \w+$/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Toko Dua, Paid \d+ \w+$/ })).toBeVisible();
}
