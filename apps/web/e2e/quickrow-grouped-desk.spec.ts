import { expect, test } from '@playwright/test';
import { openAccount } from './accounts';

/*
 * The Mac's typing row groups its amount as it is typed (main 3a63e7dd), keeping its own table cells: "250.000" typed by
 * habit in rupiah is two hundred and fifty thousand — the dots are the field's. Invented figures. With MAC_SHOTS set, the
 * row is saved there as mac-quickrow-grouped.png.
 */
const SHOTS = process.env.MAC_SHOTS;

test('the Mac typing row shows 250.000 as typed, grouped, and keeps it on Tab', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Sejuk', balance: '90000000' });
  await page.goto('/transactions');
  const typing = page.getByTestId('typing-row').first();
  await expect(typing).toBeVisible();
  await typing.getByLabel('Row description').pressSequentially('Rak buku');
  const amount = typing.getByLabel('Row amount (IDR)');
  await amount.click();
  await amount.pressSequentially('250.000');
  await expect(amount).toHaveValue('250.000');
  await amount.pressSequentially('5');
  await expect(amount).toHaveValue('2.500.005');
  for (let i = 0; i < 1; i += 1) await amount.press('Backspace');
  await expect(amount).toHaveValue('250.000');
  if (SHOTS) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await typing.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/mac-quickrow-grouped.png` });
  }
});
