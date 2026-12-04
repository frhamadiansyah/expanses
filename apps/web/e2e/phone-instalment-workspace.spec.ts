import { expect, type Page, test } from '@playwright/test';
import { openCard, walletCard } from './accounts';
import { choosePayment } from './add-transaction';
import { openNewAsset } from './add-asset';
import { cardPage, saveCardTerms } from './card-section';

/*
 * Each card instalment plan counts in one workspace (owner, 4 Dec 2026). Invented: a retail bond bought with the Mitra
 * Visa while Personal is open, turned into 6 instalments from this month. Its page's Workspace row moves it to Family
 * Contoh: Family's Budget › Plan › Debt payments lists it, Personal's no longer does. With INSTALMENT_WS_SHOTS set to a
 * folder, the plan page and the Plan tab are saved there, light and dark.
 */
const SHOTS = process.env.INSTALMENT_WS_SHOTS;

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await page.emulateMedia({ colorScheme: 'light' });
  await page.screenshot({ path: `${SHOTS}/${name}-light.png` });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.screenshot({ path: `${SHOTS}/${name}-dark.png` });
  await page.emulateMedia({ colorScheme: 'light' });
}

/** Account → New workspace: a Family workspace, which the app then opens. */
async function newFamily(page: Page, name: string) {
  await page.goto('/account');
  await page.getByTestId('add-workspace').click();
  await page.getByTestId('new-workspace').click();
  const sheet = page.getByRole('dialog', { name: 'New workspace' });
  await sheet.getByLabel('Name', { exact: true }).fill(name);
  const type = sheet.getByRole('button', { name: /^Type/ });
  if ((await type.count()) > 0) {
    await type.click();
    await page.getByRole('button', { name: 'Family', exact: true }).last().click();
  }
  await sheet.getByRole('button', { name: 'Create workspace' }).click();
  await expect(sheet).toHaveCount(0);
  const later = page.getByRole('button', { name: /^(Not now|Later|Skip)$/ });
  if ((await later.count()) > 0) await later.first().click();
}

/** The Cashflow corner's switcher, to the workspace named. */
async function switchTo(page: Page, name: string) {
  await page.goto('/transactions');
  await page.getByRole('button', { name: /^Workspace, / }).click();
  await page.getByTestId('workspace-menu').getByTestId('workspace-choice').filter({ hasText: name }).click();
  await expect(page.getByRole('button', { name: new RegExp(`^Workspace, ${name}`) })).toBeVisible();
}

const tab = (page: Page, name: 'Spending' | 'Plan') => page.getByRole('radiogroup', { name: 'Budget view' }).getByRole('radio', { name });

async function planTab(page: Page) {
  await page.goto('/budget');
  await tab(page, 'Plan').click();
  await expect(page.getByRole('heading', { name: /Debt payments/i })).toBeVisible();
}

test('a plan moved to Family: Family’s Plan › Debt payments lists it, Personal’s does not, and its row opens it', async ({ page }) => {
  test.slow();
  await page.route('https://api.frankfurter.dev/**', (route) => void route.abort());
  await newFamily(page, 'Family Contoh');
  await switchTo(page, 'Personal');

  await openCard(page, { name: 'Mitra Visa' });
  await page.goto('/wallet');
  await walletCard(page, 'Mitra Visa').click();
  await cardPage(page, 'Settings');
  await page.getByLabel('Billing date').fill('31');
  await page.getByLabel('Due date').fill('15');
  await saveCardTerms(page);

  await openNewAsset(page, 'Government bonds');
  await page.getByLabel('Name', { exact: true }).fill('Retail bond 2030');
  await page.getByLabel('Par value', { exact: true }).fill('6000000');
  await page.getByLabel('Purchase value', { exact: true }).fill('6000000');
  await page.getByRole('button', { name: /^Paid with/ }).click();
  await choosePayment(page, 'Mitra Visa', 'Paid with');
  await page.getByRole('button', { name: 'Add asset' }).last().click();
  await expect(page).toHaveURL(/\/net-worth\/assets$/);

  // Turned into 6 from its receipt, billed from this month.
  await page.goto('/wallet');
  await walletCard(page, 'Mitra Visa').click();
  await cardPage(page, 'Statement');
  await page.getByRole('button', { name: /^Actions for .*Retail bond 2030/ }).first().click();
  await page.getByRole('button', { name: 'Open receipt' }).click();
  const instalments = page.getByTestId('receipt-instalments');
  await instalments.click();
  const sheet = page.getByRole('dialog', { name: 'Instalments' });
  await sheet.getByRole('radio', { name: '6', exact: true }).click();
  await sheet.getByLabel('First billed').fill(new Date().toISOString().slice(0, 7));
  await sheet.getByTestId('turn-into-save').click();
  await expect(sheet).toHaveCount(0);

  // Personal's Plan: the plan is a debt payment there, its row opening its page.
  await planTab(page);
  const debt = page.getByTestId('plan-debt-Retail bond 2030');
  await expect(debt).toBeVisible();
  await debt.click();
  await expect(page.getByTestId('instalment-plan-page')).toBeVisible();

  // The plan page's Workspace row: Personal, where the buy was recorded.
  const row = page.getByRole('button', { name: 'Workspace for this plan' });
  await expect(row).toContainText('Personal');
  await expect(row).toContainText('Workspace');
  await shot(page, 'plan-page-workspace-row');
  await row.click();
  const move = page.getByRole('dialog', { name: 'Move to workspace' });
  await expect(move).toContainText('The card, its statements and net worth stay as they are.');
  await shot(page, 'plan-page-move-sheet');
  await move.getByRole('button', { name: 'Family Contoh' }).click();
  await expect(move).toHaveCount(0);
  await expect(row).toContainText('Family Contoh');

  // Personal's Plan no longer lists it…
  await planTab(page);
  await expect(page.getByTestId('plan-debt-Retail bond 2030')).toHaveCount(0);
  await expect(page.getByTestId('plan-debt-none')).toBeVisible();

  // …Family's does, and its row opens the plan.
  await switchTo(page, 'Family Contoh');
  await planTab(page);
  const there = page.getByTestId('plan-debt-Retail bond 2030');
  await expect(there).toBeVisible();
  await expect(there).toContainText(/1\.000\.000/);
  await shot(page, 'plan-tab-debt-payments');
  await there.click();
  await expect(page.getByTestId('instalment-plan-page')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Workspace for this plan' })).toContainText('Family Contoh');
});
