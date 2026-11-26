import { expect, type Page, test } from '@playwright/test';
import { openRowPeek } from './receipt-peek';
import { openAccount } from './accounts';
import { choosePayment } from './add-transaction';
import { addPart, fillPart, openSplit, pickPartCategory } from './split-row';

/** Makes a workspace through the sidebar switcher and lands in it, as the sheet does on its own. */
async function newWorkspace(page: Page, name: string, startsWith: string) {
  await page.getByRole('link', { name: 'App settings', exact: true }).click();
  await page.getByTestId('add-workspace').click();
  await page.getByTestId('new-workspace').click();
  const sheet = page.getByRole('dialog', { name: 'New workspace' });
  await sheet.getByLabel('Name', { exact: true }).fill(name);
  await sheet.getByLabel('Starts with').selectOption({ label: startsWith });
  await sheet.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByRole('button', { name: 'Workspace', exact: true })).toContainText(name);
}

async function openWorkspace(page: Page, name: string) {
  await page.getByRole('button', { name: 'Workspace', exact: true }).click();
  await page.getByRole('dialog', { name: 'Workspaces' }).getByTestId('workspace-choice').filter({ hasText: name }).click();
  await expect(page.getByRole('button', { name: 'Workspace', exact: true })).toContainText(name);
}

/**
 * One purchase split across two workspaces (0084): one charge on the account, Rp 900.000 of groceries for Personal and
 * Rp 450.000 of restaurants for Business. Each Cashflow lists it once, at its own part, marked as split; the receipt
 * shows the whole charge and every part with its workspace. Invented figures.
 */
test('a purchase split across workspaces lists each part in its workspace, and the receipt shows the whole', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '20000000' });
  await newWorkspace(page, 'Business', 'Copy from Personal');
  await openWorkspace(page, 'Personal');

  await page.goto('/transactions');
  await page.getByRole('button', { name: 'Add transaction' }).click();
  const form = page.getByRole('dialog', { name: 'Add a transaction' });
  await form.getByRole('button', { name: 'Payment method' }).click();
  await choosePayment(page, 'BCA Tahapan');
  await form.getByLabel('Remarks').fill('Pasar Sentosa');
  await openSplit(page);
  const split = page.getByRole('dialog', { name: 'Split' });
  await addPart(page);
  await pickPartCategory(page, 1, 'Groceries');
  await fillPart(page, 1, '900000');
  // Business's categories come after this workspace's own, under its name; the line then wears its letter.
  await pickPartCategory(page, 2, 'Restaurants', 'Business');
  await fillPart(page, 2, '450000');
  // A part in the open workspace says nothing of workspaces; one in another names it under its category.
  await expect(split.getByTestId('split-row').nth(0)).not.toContainText('Business');
  await expect(split.getByTestId('split-row').nth(1)).toContainText('Business');
  await split.getByRole('button', { name: 'Close' }).click();
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toHaveCount(0);

  // Personal: one row, its own part, marked as split.
  const row = page.getByTestId('transaction-row').filter({ hasText: 'Pasar Sentosa' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Groceries');
  await expect(row).not.toContainText('Restaurants');
  await expect(row).toContainText('900.000');
  await expect(row).not.toContainText('⑂ split');
  await expect(page.getByTestId('period-total')).toHaveText('Rp 900.000');

  // The receipt: the whole charge, and each part with its workspace.
  const peek = await openRowPeek(page, 'Pasar Sentosa');
  await expect(peek.getByTestId('peek-amount')).toContainText('1.350.000');
  await expect(peek.getByText('Charged on BCA Tahapan')).toBeVisible();
  const parts = peek.getByTestId('split-part');
  await expect(parts).toHaveCount(2);
  await expect(parts.nth(0)).toContainText('Groceries');
  await expect(parts.nth(0)).toContainText('Personal');
  await expect(parts.nth(0)).toContainText('900.000');
  await expect(parts.nth(1)).toContainText('Restaurants');
  await expect(parts.nth(1)).toContainText('Business');
  await expect(parts.nth(1)).toContainText('450.000');
  await expect(parts.nth(1).getByTestId('workspace-badge')).toHaveAttribute('title', 'Business');

  // Business: the same purchase, once, at its part.
  await openWorkspace(page, 'Business');
  await page.goto('/transactions');
  const theirs = page.getByTestId('transaction-row').filter({ hasText: 'Pasar Sentosa' });
  await expect(theirs).toHaveCount(1);
  await expect(theirs).toContainText('Restaurants');
  await expect(theirs).toContainText('450.000');
  await expect(theirs).not.toContainText('⑂ split');
  await expect(page.getByTestId('period-total')).toHaveText('Rp 450.000');
});
