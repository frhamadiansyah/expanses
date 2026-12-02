import { expect, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { notRecorded, openNewAsset } from './add-asset';
import { openTradeForm, openTradeRow, recordTrade } from './trades';
import { openWorkspacePage } from './workspace-page';

/*
 * Each workspace's chart shows only what was recorded in it (owner, 2 Dec 2026). The Buy form leads with a Workspace
 * row, on the open workspace; a Business workspace has a Net worth switch, and while it is on its accounts are listed in
 * a Business group on Net worth. Invented names and figures. With PUT_AWAY_SHOTS set to a folder, the Buy form, the
 * Business workspace's settings and Net worth with its Business group are saved there.
 */
const SHOTS = process.env.PUT_AWAY_SHOTS;

/** Account → New workspace: a Business workspace, which the app then opens. */
async function newBusiness(page: Page, name: string) {
  await page.goto('/account');
  await page.getByTestId('add-workspace').click();
  await page.getByTestId('new-workspace').click();
  const sheet = page.getByRole('dialog', { name: 'New workspace' });
  await sheet.getByLabel('Name', { exact: true }).fill(name);
  const type = sheet.getByRole('button', { name: /^Type/ });
  if ((await type.count()) > 0) {
    await type.click();
    await page.getByRole('button', { name: 'Business', exact: true }).last().click();
  }
  await sheet.getByRole('button', { name: 'Create workspace' }).click();
  await expect(sheet).toHaveCount(0);
  // Its starter list, when offered: not needed here.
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

async function addBond(page: Page, name: string, value: string) {
  await openNewAsset(page, 'Government bonds');
  await page.getByLabel('Name', { exact: true }).fill(name);
  await notRecorded(page);
  await page.getByLabel('Par value', { exact: true }).fill(value);
  await page.getByLabel('Purchase value', { exact: true }).fill(value);
  await page.getByRole('button', { name: 'Add asset' }).last().click();
  await expect(page).toHaveURL(/\/net-worth\/assets$/);
}

test('Buy leads with Workspace on the open one; another chosen is where the buy is kept', async ({ page }) => {
  test.slow();
  await page.route('https://api.frankfurter.dev/**', (route) => void route.abort());
  await newBusiness(page, 'Studio Kayu');
  await switchTo(page, 'Personal');
  await openAccount(page, { subtype: 'bank', name: 'Harbor Savings', balance: '30000000' });
  await addBond(page, 'Retail bond 2029', '1000000');

  const form = await openTradeForm(page, 'buy', 'Retail bond 2029');
  const row = form.getByRole('button', { name: 'Workspace for this trade' });
  // The first row, as on Expense and Income, on the workspace that is open.
  await expect(form.getByRole('button').filter({ hasText: /Workspace|Payment method/ }).first()).toHaveAccessibleName('Workspace for this trade');
  await expect(row).toContainText('Personal');
  await expect(row).toContainText('Workspace');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/buy-workspace-row.png` });
  await row.click();
  const sheet = page.getByRole('dialog', { name: 'Workspace', exact: true });
  await expect(sheet.getByRole('button', { name: /Personal/ })).toBeVisible();
  await sheet.getByRole('button', { name: /Studio Kayu/ }).click();
  await expect(sheet).toHaveCount(0);
  await expect(row).toContainText('Studio Kayu');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/buy-workspace-chosen.png` });

  await form.getByRole('button', { name: /^Payment method/ }).click();
  const pay = page.getByRole('dialog', { name: 'Payment method', exact: true });
  await pay.getByRole('button', { name: /^Harbor Savings/ }).first().click();
  await expect(pay).toHaveCount(0);
  await form.getByRole('button', { name: /^What it cost, before fees/ }).click();
  const keypad = page.getByTestId('keypad');
  await keypad.waitFor({ state: 'visible' });
  for (const digit of '5000000') await keypad.getByRole('button', { name: digit, exact: true }).click();
  await keypad.getByRole('button', { name: '=', exact: true }).click();
  await form.getByLabel('Par value', { exact: true }).pressSequentially('5000000');
  await recordTrade(page);

  // Opened again to edit, it is still Studio Kayu's.
  const more = await openTradeRow(page, /Retail bond 2029/, /Bought/);
  await more.getByRole('button', { name: 'Edit' }).click();
  await expect(page.getByRole('button', { name: 'Workspace for this trade' })).toContainText('Studio Kayu');
});

test("a Business workspace's Net worth switch: on, a Business group on Net worth; off, left out", async ({ page }) => {
  test.slow();
  await page.route('https://api.frankfurter.dev/**', (route) => void route.abort());
  await openAccount(page, { subtype: 'bank', name: 'Bank Satu', balance: '26000000' });
  await newBusiness(page, 'Studio Kayu');
  // Added while the Business workspace is open: the Business's own.
  await openAccount(page, { subtype: 'bank', name: 'Studio account', balance: '20000000' });

  await openWorkspacePage(page, 'Studio Kayu');
  const netWorth = page.getByTestId('ws-net-worth');
  await expect(netWorth).toBeVisible();
  await expect(page.getByText('Off for a separate company.')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Net worth' })).toBeChecked();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/business-net-worth-switch.png`, fullPage: true });

  await switchTo(page, 'Personal');
  await page.goto('/net-worth');
  const business = page.getByTestId('sheet-business');
  await expect(business).toBeVisible();
  await expect(business).toContainText('Business');
  await expect(business).toContainText('Studio account');
  await expect(page.getByTestId('net-worth')).toContainText('46.000.000');
  if (SHOTS) {
    await business.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/net-worth-business-group.png`, fullPage: true });
  }

  await openWorkspacePage(page, 'Studio Kayu');
  await page.getByRole('checkbox', { name: 'Net worth' }).click();
  await expect(page.getByRole('checkbox', { name: 'Net worth' })).not.toBeChecked();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/business-net-worth-off.png`, fullPage: true });
  await page.goto('/net-worth');
  await expect(page.getByTestId('net-worth')).toContainText('26.000.000');
  await expect(page.getByTestId('sheet-business')).toHaveCount(0);
  await expect(page.getByText('Studio account')).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/net-worth-business-off.png`, fullPage: true });
});
