import { expect, type Locator, type Page, test } from '@playwright/test';
import { openAccount, openCard, walletCard } from './accounts';
import { addForm, addTransaction, chooseTo, fillAmount, openAmount, saveButton } from './add-transaction';
import { openCardPay } from './card-section';
import { workspaceLine } from './workspace-page';

/*
 * Money a Business or Work workspace pays back (owner, 30 Nov 2026): a Reimbursement, recorded as a transfer whose From
 * is "Reimbursement · <workspace>". Never income, never spending. Income › Select category has one Reimbursement row;
 * tapping it turns the form into that transfer — From filled by itself with one workspace, the From sheet opened at its
 * Reimbursement group with several. No Workspace row and no Fee row on that form. A card's Pay offers the same group.
 * The row is listed in the workspace that paid it back (grey, counted in no total), never in Personal's Cashflow.
 *
 * Invented: Bank Satu (30.000.000), Kartu Satu, a Business workspace that spent 2.000.000 on stock and paid back 1.500.000, a Work
 * workspace that spent 800.000 on a taxi and paid back 600.000, then 700.000 once corrected.
 */

const SHOTS = process.env.E2E_SHOTS;

async function dismissBanners(page: Page) {
  const dismiss = page.getByRole('button', { name: 'Dismiss' });
  for (let i = 0; i < 4 && (await dismiss.count()) > 0; i += 1) await dismiss.first().click();
}

async function switchTo(page: Page, name: string) {
  await page.goto('/account');
  await workspaceLine(page, name).getByTestId('workspace-switch').click();
  await expect(workspaceLine(page, name).getByLabel('Open', { exact: true })).toBeVisible();
}

async function newWorkspace(page: Page, name: string, kind?: 'Work') {
  await page.goto('/account');
  await page.getByTestId('add-workspace').click();
  await page.getByTestId('new-workspace').click();
  const sheet = page.getByRole('dialog', { name: 'New workspace' });
  await sheet.getByLabel('Name', { exact: true }).fill(name);
  if (kind) await sheet.getByRole('group', { name: 'Kind' }).getByRole('button', { name: kind, exact: true }).click();
  await sheet.getByRole('button', { name: 'Create workspace' }).click();
  await expect(sheet).toHaveCount(0);
}

/** The Add screen on Income, its Select category sheet open. */
async function incomeCategories(page: Page): Promise<{ form: Locator; sheet: Locator }> {
  await page.goto('/transactions');
  await page.getByRole('button', { name: /^Add (a )?transaction$/ }).first().click();
  const form = addForm(page);
  await form.getByRole('radio', { name: 'Income' }).click();
  await form.getByRole('button', { name: /^Category/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Select category' });
  await expect(sheet).toBeVisible();
  return { form, sheet };
}

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

test('by thumb: a reimbursement is a transfer from the workspace that pays back, listed there and nowhere else', async ({ page }) => {
  test.setTimeout(240_000);
  await openAccount(page, { subtype: 'bank', name: 'Bank Satu', balance: '30000000' });

  await page.goto('/transactions');
  await dismissBanners(page);
  // Personal alone: no workspace pays anything back, so Income has no Reimbursement row.
  let { sheet } = await incomeCategories(page);
  await expect(sheet.getByTestId('category-reimbursement')).toHaveCount(0);
  await page.goto('/transactions');

  // One Business workspace, which spent on stock from the owner's bank.
  await newWorkspace(page, 'Business');
  await switchTo(page, 'Business');
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Fabric stock', paidWith: 'Bank Satu', category: 'Goods bought', amount: '2000000' });

  // Back in Personal: Income › Reimbursement, first in the list, in the grey ⇆.
  await switchTo(page, 'Personal');
  let form: Locator;
  ({ form, sheet } = await incomeCategories(page));
  const row = sheet.getByTestId('category-reimbursement');
  await expect(row).toBeVisible();
  await expect(row).toHaveText('Reimbursement');
  // First, above the income categories.
  const salary = sheet.getByRole('button', { name: 'Salary, wage, or pay', exact: true });
  expect((await row.boundingBox())!.y).toBeLessThan((await salary.boundingBox())!.y);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/task8-income-reimbursement.png` });

  // One workspace: the form becomes the transfer with From filled by itself.
  await row.click();
  await expect(sheet).toHaveCount(0);
  await expect(form.getByRole('radio', { name: 'Transfer', exact: true })).toBeChecked();
  await expect(form.getByRole('button', { name: 'From' })).toContainText('Reimbursement · Business');
  // No Workspace row, no Fee row, no category.
  await expect(form.getByRole('button', { name: 'Workspace for this transaction' })).toHaveCount(0);
  await expect(form.getByTestId('fee-row')).toHaveCount(0);
  await expect(form.getByRole('button', { name: /^Category/ })).toHaveCount(0);

  await chooseTo(form, 'Bank Satu');
  await openAmount(form);
  await fillAmount(page, form, '1500000');
  await expect(form.getByRole('button', { name: 'Amount', exact: true })).toHaveText(/1\.500\.000/);
  await dismissBanners(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/task8-transfer-form.png` });
  await saveButton(form).click();
  await expect(form).toHaveCount(0);

  // Personal's Cashflow has no row for it: it is the Business workspace's.
  await page.goto('/transactions?month=all');
  await dismissBanners(page);
  await expect(page.getByTestId('transaction-row').filter({ hasText: 'Reimbursement' })).toHaveCount(0);
  await page.goto('/wallet');
  await expect(walletCard(page, 'Bank Satu')).toHaveAccessibleName(/29\.500\.000/);

  // The Business Overview has its Reimbursement node, and its list the row, drawn as a transfer.
  await switchTo(page, 'Business');
  await page.goto('/transactions');
  await dismissBanners(page);
  await expect(page.getByTestId('business-flow').getByTestId('biz-node-reimbursement')).toHaveText('Reimbursement1.500.000');
  const listed = page.getByTestId('transaction-row').filter({ hasText: 'Reimbursement' });
  await expect(listed).toHaveCount(1);
  await expect(listed).toContainText('Bank Satu');
  await expect(listed).toContainText('1.500.000');

  // A card's Pay offers the Reimbursement group under the accounts: the business can pay the card itself.
  await switchTo(page, 'Personal');
  await openCard(page, { name: 'Kartu Satu' });
  await page.goto('/wallet');
  await walletCard(page, 'Kartu Satu').click();
  await expect(page).toHaveURL(/\/cards\/[^/?]+$/);
  const pay = await openCardPay(page);
  await pay.getByRole('button', { name: 'From' }).click();
  const payFrom = page.getByRole('dialog', { name: 'From', exact: true });
  const payGroup = payFrom.getByRole('region', { name: 'Reimbursement' });
  await expect(payGroup).toBeVisible();
  await expect(payGroup.getByRole('button', { name: 'Reimbursement · Business', exact: true })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/task8-card-pay-from.png` });
  await payFrom.getByRole('button', { name: 'Close', exact: true }).click();

  // A Work workspace too, which paid a taxi: now two pay back, and Reimbursement opens From at its group.
  await newWorkspace(page, 'Kantor', 'Work');
  await switchTo(page, 'Kantor');
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Taxi to the client', paidWith: 'Bank Satu', category: 'Taxi & ride-hailing', amount: '800000' });
  await switchTo(page, 'Personal');
  ({ form, sheet } = await incomeCategories(page));
  await sheet.getByTestId('category-reimbursement').click();
  const from = page.getByRole('dialog', { name: 'From', exact: true });
  const group = from.getByRole('region', { name: 'Reimbursement' });
  await expect(group).toBeInViewport();
  await expect(group.getByRole('button')).toHaveText(['Reimbursement · Business', 'Reimbursement · Kantor']);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/task8-from-reimbursement-section.png` });
  await group.getByRole('button', { name: 'Reimbursement · Kantor', exact: true }).click();
  await expect(from).toHaveCount(0);
  await expect(form.getByRole('radio', { name: 'Transfer', exact: true })).toBeChecked();
  await expect(form.getByRole('button', { name: 'From' })).toContainText('Reimbursement · Kantor');
  await chooseTo(form, 'Bank Satu');
  await openAmount(form);
  await fillAmount(page, form, '600000');
  await saveButton(form).click();
  await expect(form).toHaveCount(0);

  // Kantor's list: the Paid back card, then the reimbursement row, grey ⇆, its day and where it landed.
  await switchTo(page, 'Kantor');
  await page.goto('/transactions');
  await dismissBanners(page);
  const card = page.getByTestId('paid-back');
  await expect(card.getByTestId('paid-back-paid')).toHaveText('Paid back 600.000');
  await expect(card.getByTestId('paid-back-owed')).toHaveText(/^Rp\s?200\.000$/);
  const workRow = page.getByTestId('transaction-row').filter({ hasText: 'Reimbursement' });
  await expect(workRow).toHaveCount(1);
  await expect(workRow).toContainText('Bank Satu');
  await expect(workRow).toContainText('600.000');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/task8-work-list.png`, fullPage: true });

  // Edited, it reopens as that transfer, From the Kantor reimbursement; a new figure is what Paid back reads.
  await workRow.getByRole('button').filter({ hasNotText: /^$/ }).first().click();
  await expect(page).toHaveURL(/\/transactions\/[0-9a-f-]+$/);
  await page.getByRole('button', { name: 'Edit this transaction' }).click();
  const edit = page.getByRole('form', { name: 'Edit a transaction' });
  await expect(edit.getByRole('button', { name: 'From' })).toContainText('Reimbursement · Kantor');
  await expect(edit.getByRole('button', { name: /^To/ })).toContainText('Bank Satu');
  await expect(edit.getByRole('button', { name: 'Workspace for this transaction' })).toHaveCount(0);
  await expect(edit.getByTestId('fee-row')).toHaveCount(0);
  await edit.getByRole('button', { name: 'Clear amount' }).click();
  await openAmount(edit);
  await fillAmount(page, edit, '700000');
  await saveButton(edit).click();
  await expect(edit).toHaveCount(0);
  await page.goto('/transactions');
  await expect(card.getByTestId('paid-back-paid')).toHaveText('Paid back 700.000');
  await expect(page.getByTestId('transaction-row').filter({ hasText: 'Reimbursement' })).toHaveCount(1);

  // Deleted, it is paid back no more.
  await page.getByTestId('transaction-row').filter({ hasText: 'Reimbursement' }).getByRole('button').filter({ hasNotText: /^$/ }).first().click();
  await expect(page).toHaveURL(/\/transactions\/[0-9a-f-]+$/);
  await page.getByRole('button', { name: 'Delete this transaction' }).click();
  await page.getByRole('button', { name: 'Click again to delete' }).click();
  await expect(page.getByRole('button', { name: 'Click again to delete' })).toHaveCount(0);
  await page.goto('/transactions');
  await expect(card.getByTestId('paid-back-paid')).toHaveText('Paid back 0');
  await expect(card.getByTestId('paid-back-owed')).toHaveText(/^Rp\s?800\.000$/);
});
