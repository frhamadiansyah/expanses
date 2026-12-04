import { expect, type Page, test } from '@playwright/test';
import { openAccount, openAccountHistory } from './accounts';
import { addTransfer, saveButton } from './add-transaction';
import { openSharePage, openWorkspacePage, renameWorkspace, shareWorkspace } from './workspace-page';

/*
 * A transfer moved from Business into the shared Family workspace is filed in Family. Opened again while Business is
 * open (from its account's page), its Workspace row names Family, not the workspace that happens to be open (fix 4 Dec
 * 2026). Every name and figure is invented.
 */

test.describe.configure({ timeout: 240_000 });

async function switchTo(page: Page, name: string) {
  await page.goto('/transactions');
  await page.getByRole('button', { name: /^Workspace, / }).click();
  await page.getByTestId('workspace-menu').getByTestId('workspace-choice').filter({ hasText: name }).click();
  await expect(page.getByTestId('workspace-menu')).toHaveCount(0);
}

async function openTransfer(page: Page) {
  await openAccountHistory(page, 'Bank Contoh');
  await page.getByText('Dana usaha').first().click();
  await expect(page).toHaveURL(/\/transactions\/[0-9a-f-]+$/);
  await page.getByRole('button', { name: 'Edit this transaction' }).click();
  return page.getByRole('form', { name: 'Edit a transaction' });
}

test('a transfer moved into a shared workspace names that workspace when opened from another', async ({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000' });
  await openAccount(page, { subtype: 'bank', name: 'Tabungan Contoh', balance: '0' });

  await page.goto('/account');
  await page.getByTestId('add-workspace').click();
  await page.getByTestId('new-workspace').click();
  const sheet = page.getByRole('dialog', { name: 'New workspace' });
  await sheet.getByLabel('Name', { exact: true }).fill('Business');
  await sheet.getByLabel('Starts with').selectOption({ label: 'Copy from Personal' });
  await sheet.getByRole('button', { name: 'Create workspace' }).click();
  await expect(sheet).toHaveCount(0);

  // Personal becomes Family, shared with the household.
  await openWorkspacePage(page, 'Personal');
  await renameWorkspace(page, 'Family');
  await openSharePage(page);
  await shareWorkspace(page, 'Owner');

  // In Business: a transfer between the two banks, then moved to Family from its Edit screen.
  await switchTo(page, 'Business');
  await page.goto('/transactions');
  await addTransfer(page, { from: 'Bank Contoh', to: 'Tabungan Contoh', amount: '350000', note: 'Dana usaha' });
  let edit = await openTransfer(page);
  const row = edit.getByRole('button', { name: 'Workspace for this transaction' });
  await expect(row).toContainText('Business');
  await row.click();
  await page.getByRole('dialog', { name: 'Move to workspace' }).getByRole('button', { name: 'Family' }).click();
  await expect(row).toContainText('Moving to');
  await saveButton(edit).click();
  await expect(edit).toHaveCount(0);

  // Business is still open: reopened from the bank's page, the row names Family, where it is filed.
  await page.goto('/transactions');
  await expect(page.getByRole('button', { name: /^Workspace, / })).toHaveAccessibleName(/Business/);
  edit = await openTransfer(page);
  const again = edit.getByRole('button', { name: 'Workspace for this transaction' });
  await expect(again).toContainText('Family');
  await expect(again).not.toContainText('Business');
});
