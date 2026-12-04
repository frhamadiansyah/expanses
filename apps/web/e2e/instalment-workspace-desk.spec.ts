import { expect, type Page, test } from '@playwright/test';
import { openCard, openFace } from './accounts';
import { choosePayment } from './add-transaction';
import { openNewAsset } from './add-asset';
import { openPlan } from './budget';
import { receiptPeek } from './receipt-peek';

/*
 * An instalment plan counts in one workspace (0147), on the Mac (`phone-instalment-workspace.spec.ts` is the phone's):
 * a retail bond bought with the Mitra Visa while Personal is open, turned into 6 from its receipt, billed from this month.
 * The plan page's Workspace row moves it to Family Contoh: the Mac Budget's Plan › Debt payments lists it there, and
 * Personal's no longer does. Invented card and figures.
 */

/** Makes a workspace through App settings and lands in it, as the sheet does on its own. */
async function newWorkspace(page: Page, name: string) {
  await page.getByRole('link', { name: 'App settings', exact: true }).click();
  await page.getByTestId('add-workspace').click();
  await page.getByTestId('new-workspace').click();
  const sheet = page.getByRole('dialog', { name: 'New workspace' });
  await sheet.getByLabel('Name', { exact: true }).fill(name);
  await sheet.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByRole('button', { name: 'Workspace', exact: true })).toContainText(name);
}

async function openWorkspace(page: Page, name: string) {
  await page.getByRole('button', { name: 'Workspace', exact: true }).click();
  await page.getByRole('dialog', { name: 'Workspaces' }).getByTestId('workspace-choice').filter({ hasText: name }).click();
  await expect(page.getByRole('button', { name: 'Workspace', exact: true })).toContainText(name);
}

test('a plan moved to another workspace from its page: that workspace’s Mac Plan › Debt payments lists it, Personal’s does not', async ({ page }) => {
  test.slow();
  page.on('dialog', (dialog) => void dialog.accept());
  await page.route('https://api.frankfurter.dev/**', (route) => void route.abort());
  await page.goto('/transactions');
  await newWorkspace(page, 'Family Contoh');
  await openWorkspace(page, 'Personal');

  const month = new Date().toISOString().slice(0, 7);
  // The 31st is each month's last day: today is always on the open statement.
  await openCard(page, { name: 'Mitra Visa', statementDay: '31', dueDay: '15' });
  await openNewAsset(page, 'Government bonds');
  await page.getByLabel('Name', { exact: true }).fill('Retail bond 2030');
  await page.getByLabel('Par value', { exact: true }).fill('6000000');
  await page.getByLabel('Purchase value', { exact: true }).fill('6000000');
  await page.getByRole('button', { name: /^Paid with/ }).click();
  await choosePayment(page, 'Mitra Visa', 'Paid with');
  await page.getByRole('button', { name: 'Add asset' }).last().click();
  await expect(page).toHaveURL(/\/net-worth\/assets$/);

  // Turned into 6 from its receipt, billed from this month: the card's Mac page, the row's peek in its statement.
  await page.goto('/wallet');
  await openFace(page.getByRole('link', { name: /^Mitra Visa(,|$)/ }));
  await page.getByRole('table', { name: 'Statement purchases' }).getByRole('row').filter({ hasText: 'Retail bond 2030' }).first().click();
  await receiptPeek(page).getByTestId('receipt-instalments').click();
  const sheet = page.getByRole('dialog', { name: /^(Instalments|Turn into instalments)$/ });
  await sheet.getByRole('radio', { name: '6', exact: true }).click();
  await sheet.getByLabel('First billed').fill(month);
  await sheet.getByTestId('turn-into-save').click();
  await expect(sheet).toHaveCount(0);

  // Personal's Plan: the plan is a debt payment there, and its row opens its page.
  await page.goto('/budget');
  await openPlan(page);
  const debt = page.getByTestId('plan-debt-Retail bond 2030');
  await expect(debt).toBeVisible();
  await debt.click();
  await expect(page.getByTestId('instalment-plan-page')).toBeVisible();

  // The plan page's Workspace row: Personal, where the purchase was recorded; moved to Family Contoh.
  const row = page.getByRole('button', { name: 'Workspace for this plan' });
  await expect(row).toContainText('Personal');
  await row.click();
  const move = page.getByRole('dialog', { name: 'Move to workspace' });
  await expect(move).toContainText('The card, its statements and net worth stay as they are.');
  await move.getByRole('button', { name: 'Family Contoh' }).click();
  await expect(move).toHaveCount(0);
  await expect(row).toContainText('Family Contoh');

  // Personal's Plan no longer lists it; Family's does, at 1.000.000 a month, and its row opens the plan.
  await page.goto('/budget');
  await openPlan(page);
  await expect(page.getByTestId('plan-debt-Retail bond 2030')).toHaveCount(0);
  await openWorkspace(page, 'Family Contoh');
  await page.goto('/budget');
  await openPlan(page);
  const there = page.getByTestId('plan-debt-Retail bond 2030');
  await expect(there).toContainText(/1\.000\.000/);
  await there.click();
  await expect(page.getByRole('button', { name: 'Workspace for this plan' })).toContainText('Family Contoh');
});
