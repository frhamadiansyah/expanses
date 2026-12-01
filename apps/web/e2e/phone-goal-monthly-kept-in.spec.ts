import { expect, type Page, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openAccount } from './accounts';
import { notRecorded, openNewAsset, pickNewAsset } from './add-asset';
import { addForm, addTransfer, choosePayment, chooseTo, chooseTradeMoney, fillAmount, openAmount, saveButton } from './add-transaction';
import { addGoal, goalCard, typeSecondFigure } from './set-aside';

/*
 * A goal's Monthly kept in one account, reserved by itself (owner, 28 Nov 2026; mockup goals batch §14, case A). The
 * money goes Bank Cempaka IDR → Bank Kirana IDR → converted → Bank Kirana USD, where the Hajj fund's money waits; the
 * month is reserved there by itself, red until the dollars arrive, and a USD bond bought from it is the goal's. With
 * MOCK_SHOTS set it writes the screenshots in docs/mockups/2026-11-28-goal-monthly-built/. Invented names and figures.
 */
const out = fileURLToPath(new URL('../../../docs/mockups/2026-11-28-goal-monthly-built/', import.meta.url));

async function shot(page: Page, name: string, tall = 844) {
  if (!process.env.MOCK_SHOTS) return;
  mkdirSync(out, { recursive: true });
  for (const notice of ['Install Expanses', 'Not backed up']) {
    const dismiss = page.getByRole('status').filter({ hasText: notice }).getByRole('button', { name: 'Dismiss' });
    if (await dismiss.isVisible()) await dismiss.dispatchEvent('click');
  }
  await page.setViewportSize({ width: 390, height: tall });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${out}${name}.png` });
  await page.setViewportSize({ width: 390, height: 844 });
}

test.beforeEach(async ({ page }) => {
  await page.route('https://api.frankfurter.dev/**', (route) => void route.abort());
});

test('phone: Monthly kept in a USD account — reserved by itself, red until the conversion lands, and the bond bought from it is the goal’s', async ({ page }) => {
  test.setTimeout(240_000);
  await openAccount(page, { subtype: 'bank', name: 'Bank Cempaka IDR', balance: '40000000' });
  await openAccount(page, { subtype: 'bank', name: 'Bank Kirana IDR', balance: '0' });
  // One dollar to start with, at 16.100: the day's rate the month is first reserved at.
  await openAccount(page, { subtype: 'bank', name: 'Bank Kirana USD', balance: '1', currency: 'USD', rate: '16100' });
  // Trade lists what is held: one holding first (owned before, nothing recorded), so Trade is offered.
  await openNewAsset(page, 'Government bonds');
  await page.getByLabel('Name', { exact: true }).fill('SBR015');
  await notRecorded(page);
  await page.getByRole('button', { name: 'Add asset' }).last().click();
  await expect(page).toHaveURL(/\/net-worth\/assets$/);
  await addGoal(page, 'Hajj fund', '84000000', '2029-08-31');

  // 1 · The Monthly sheet: four rows.
  const goal = await goalCard(page, 'Hajj fund');
  await goal.getByRole('button', { name: 'Monthly', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Monthly' });
  const each = sheet.getByLabel('Each month', { exact: true });
  await each.fill('');
  await each.pressSequentially('2300000');
  await expect(each).toHaveValue('2.300.000');
  await expect(sheet.getByTestId('monthly-kept-in')).toContainText('None');
  await expect(sheet.getByText('Needed a month')).toBeVisible();
  await expect(sheet.getByText('Due each month')).toHaveCount(0);
  await expect(sheet.getByRole('radio', { name: 'Transfer' })).toHaveCount(0);
  await expect(sheet.getByText('After this')).toHaveCount(0);

  // 1c · Kept in: every account, with what is free in it.
  await sheet.getByTestId('monthly-kept-in').click();
  const picker = page.getByRole('dialog', { name: 'Kept in' });
  await expect(picker.getByTestId('fund-account-Bank Cempaka IDR')).toContainText(/Free Rp\s?40\.000\.000/);
  await expect(picker.getByTestId('fund-account-Bank Kirana USD')).toContainText(/Free US\$\s?1,00/);
  await shot(page, '2-kept-in-picker');
  await picker.getByTestId('fund-account-Bank Kirana USD').click();
  const monthly = page.getByRole('dialog', { name: 'Monthly' });
  await expect(monthly.getByTestId('monthly-kept-in')).toContainText('Bank Kirana USD');
  await monthly.getByLabel('On the', { exact: true }).selectOption({ label: '1st' });
  // Four rows and nothing under the box (owner, 28 Nov 2026: no text outside boxes).
  await expect(monthly.getByText(/by itself/)).toHaveCount(0);
  await shot(page, '1-monthly-sheet');
  await monthly.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(monthly).toHaveCount(0);

  // 3 · Reserved by itself on the 1st, at the day's rate; the dollars are not there yet, so the month is red.
  await expect(goal.getByTestId('goal-card')).toContainText('2.300.000 a month');
  await expect(goal.getByTestId('goal-monthly-row')).toContainText(/Monthly on the 1st\s*Kept in Bank Kirana USD/);
  const missing = goal.getByTestId('goal-missing');
  await expect(missing).toContainText('Not in Bank Kirana USD yet');
  // Missing money is red in the bar, never words under the figure.
  await expect(goal.getByText(/Short by/)).toHaveCount(0);
  // The Funded-by row: the dollars only, in plain ink, so the name has room.
  const kirana = goal.getByTestId('goal-link').filter({ hasText: 'Bank Kirana USD' });
  await expect(kirana).toContainText(/US\$.?1,00/);
  await expect(kirana).not.toContainText('(Rp');
  await shot(page, '3-goal-page-red');

  // 2 · Bank Cempaka IDR → Bank Kirana IDR, an ordinary transfer: still red, the goal watches only Bank Kirana USD.
  await addTransfer(page, { from: 'Bank Cempaka IDR', to: 'Bank Kirana IDR', amount: '2300000', note: 'For the Hajj fund' });
  // 4 · The conversion, with what arrived: its rate is the month's, and the month turns green.
  await page.getByRole('button', { name: /^Add (a )?transaction$/ }).first().click();
  const convert = addForm(page);
  await convert.getByRole('radio', { name: 'Transfer', exact: true }).click();
  await convert.getByRole('button', { name: 'From' }).click();
  await choosePayment(page, 'Bank Kirana IDR', 'From');
  await openAmount(convert);
  await fillAmount(page, convert, '2300000');
  await chooseTo(convert, 'Bank Kirana USD (USD)');
  await typeSecondFigure(page, convert, /^Received amount/, '143,75');
  await convert.getByLabel('Remarks').fill('To dollars');
  await saveButton(convert).click();
  await expect(convert).toHaveCount(0);
  const after = await goalCard(page, 'Hajj fund');
  await expect(after.getByTestId('goal-missing')).toHaveCount(0);
  await expect(after.getByTestId('goal-saved')).toBeVisible();
  await expect(after.getByTestId('goal-funding')).toContainText('Bank Kirana USD');
  await shot(page, '4-goal-page-after-transfer');

  // 7 · Buy the USD bond from Bank Kirana USD: the Goal row is already the Hajj fund.
  await page.goto('/net-worth');
  await page.getByRole('link', { name: 'Trade', exact: true }).first().click();
  const form = page.getByRole('form', { name: 'Trade' });
  await chooseTradeMoney(form, 'Bank Kirana USD');
  // Add more details opens by itself to show the goal it filled in.
  await expect(form.getByRole('button', { name: /^Goal/ })).toContainText('Hajj fund');
  await shot(page, '5-buy-goal-prefilled');
  await form.getByRole('button', { name: /^Investment/ }).click();
  await page.getByRole('dialog', { name: 'Investment' }).getByRole('button', { name: 'New investment' }).click();
  await expect(page).toHaveURL(/\/net-worth\/assets\/new\?from=trade&pay=/);
  await pickNewAsset(page, 'Government bonds');
  await page.getByLabel('Name', { exact: true }).fill('INDON 2034');
  await expect(page.getByRole('button', { name: /^Paid with/ })).toContainText('Bank Kirana USD');
  await expect(page.getByText('For Hajj fund')).toBeVisible();
  await page.getByLabel('Par value', { exact: true }).fill('140');
  await page.getByLabel('Purchase value', { exact: true }).fill('140');
  await shot(page, '6-add-asset-for-goal');
  await page.getByRole('button', { name: 'Add asset' }).last().click();
  await expect(page).toHaveURL(/\/net-worth\/assets\/[^/?]+$/);

  // 8 · The reserved dollars became the bond: it is the goal's, and only what is left stays reserved.
  const bought = await goalCard(page, 'Hajj fund');
  await expect(bought.getByTestId('goal-funding')).toContainText('INDON 2034');
  await expect(bought.getByTestId('goal-missing')).toHaveCount(0);
  await shot(page, '7-goal-page-after-buy');
});
