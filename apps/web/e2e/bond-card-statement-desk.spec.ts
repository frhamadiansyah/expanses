import { expect, type Page, test } from '@playwright/test';
import { addPlastic, openAccount, openCard, openFace } from './accounts';
import { choosePayment } from './add-transaction';
import { notRecorded, openNewAsset } from './add-asset';
import { cardPage } from './card-section';

/*
 * A bond bought on a credit card on the Mac (owner, 1 Dec 2026, S1): on the card's statement the buy is a purchase like
 * any other, and one bought before the card's plastics were recorded sits under Card not recorded with Assign card —
 * the phone's statement rows, read at the Mac's width. Invented card, holders, bonds and figures. With MAC_SHOTS set, the
 * statement is saved there as mac-bond-statement.png.
 */
const SHOTS = process.env.MAC_SHOTS;

async function addBond(page: Page, name: string, value: string, paidWith: string | null) {
  await openNewAsset(page, 'Government bonds');
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Par value', { exact: true }).fill(value);
  await page.getByLabel('Purchase value', { exact: true }).fill(value);
  if (paidWith) {
    await page.getByRole('button', { name: /^Paid with/ }).click();
    await choosePayment(page, paidWith, 'Paid with');
  } else await notRecorded(page);
  await page.getByRole('button', { name: 'Add asset' }).last().click();
  await expect(page).toHaveURL(/\/net-worth\/assets$/);
}

/** The card's page, from its face on Wallet, as the wide screen opens it. */
async function openTheCard(page: Page) {
  await page.goto('/wallet');
  await openFace(page.getByRole('link', { name: /^Harbor Visa(,|$)/ }));
  await expect(page.getByRole('heading', { name: 'Harbor Visa' })).toBeVisible();
}

test('a bond bought on the card reads as a statement purchase on the Mac, with Assign card before its plastics were recorded', async ({ page }) => {
  test.slow();
  await page.route('https://api.frankfurter.dev/**', (route) => void route.abort());
  await openAccount(page, { subtype: 'bank', name: 'Harbor Savings', balance: '20000000' });
  // The 31st is each month's last day: today is always on the open statement.
  await openCard(page, { name: 'Harbor Visa', statementDay: '31', dueDay: '15' });
  await addBond(page, 'Savings bond 2030', '1000000', 'Harbor Visa');

  await openTheCard(page);
  await cardPage(page, 'Settings');
  await addPlastic(page, '4821', 'Rina');
  await addPlastic(page, '7730', 'Adi');

  await openTheCard(page);
  await cardPage(page, 'Statement');
  const bond = page.getByTestId('statement-line').filter({ hasText: 'Savings bond 2030' });
  await expect(bond).toBeVisible();
  await expect(bond).toContainText(/1\.000\.000/);
  await expect(page.getByRole('button', { name: /Assign card/ }).first()).toBeVisible();
  // The wide layout holds: nothing wider than the window.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  if (SHOTS) {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await bond.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/mac-bond-statement.png` });
  }
});
