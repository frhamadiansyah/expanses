import { expect, test } from '@playwright/test';
import { openAccount } from './accounts';

/*
 * Pictures of the Mac Cashflow paste (owner 2026-12-04), light and dark, at 1440×900: after a paste (blue dots, red
 * corners, the toast), the Payment method list ending with its adds, the open icon on hover, and the side peek. Taken
 * only when PASTE_SHOTS names a folder. Every name and figure is invented.
 */
const folder = process.env.PASTE_SHOTS;

const ROWS = [
  ['2026-10-03', 'Ride Kilat', 'Parking', 'Bank Contoh', '10.000'],
  ['2026-10-04', 'Kedai Nasi', 'Restaurants', 'Blue Wallet', '17.500'],
  ['2026-10-05', 'Apotek Sehat', 'Groceries', 'Bank Contoh', '25.000'],
  ['2026-10-06', 'Roti Pagi', 'Groceries', '', '32.500'],
  ['2026-10-07', 'Kopi Senja', 'Restaurants', 'Blue Wallet', '40.000'],
  ['2026-10-08', 'Bensin Jaya', 'Parking', 'Bank Contoh', '47.500'],
  ['2026-10-09', 'Listrik Token', 'Groceries', '', '55.000'],
  ['2026-10-10', 'Kado Ulang', 'Restaurants', 'Blue Wallet', '62.500'],
  ['2026-10-11', 'Buku Pintar', '', 'Bank Contoh', '70.000'],
  ['2026-10-12', 'Parkir Mall', 'Parking', 'Blue Wallet', '77.500'],
];

for (const scheme of ['light', 'dark'] as const) {
  test(`paste shots, ${scheme}`, async ({ page }) => {
    test.skip(!folder, 'PASTE_SHOTS not set');
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: scheme });
    await page.clock.setSystemTime(new Date('2026-10-20T12:00:00'));
    await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000', opened: '2026-09-01' });
    await openAccount(page, { subtype: 'ewallet', name: 'Blue Wallet', balance: '800000', opened: '2026-09-01' });
    await page.goto('/transactions');
    const typing = page.getByTestId('typing-row');
    await expect(typing.getByLabel('Row payment method')).toBeEnabled();
    await typing.getByLabel('Row date').click();
    await typing.getByLabel('Row date').evaluate((input, plain) => {
      const data = new DataTransfer();
      data.setData('text/plain', plain);
      input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }, ROWS.map((row) => row.join('\t')).join('\n'));
    await expect(page.getByTestId('transaction-row')).toHaveCount(8, { timeout: 30_000 });
    await expect(page.getByTestId('paste-toast')).toBeVisible();
    const table = page.getByRole('region', { name: 'Transactions' });
    await table.scrollIntoViewIfNeeded();
    // Hover kept on the toast so it stays for the picture; then over Kedai Nasi for its open icon.
    await page.getByTestId('paste-toast').hover();
    await page.screenshot({ path: `${folder}/1-after-paste-${scheme}.png` });

    const kedai = page.getByTestId('transaction-row').filter({ hasText: 'Kedai Nasi' });
    await kedai.hover();
    await expect(kedai.getByTestId('open-row')).toHaveCSS('opacity', '1');
    await page.screenshot({ path: `${folder}/3-hover-open-icon-${scheme}.png` });

    const roti = page.getByTestId('not-recorded-row').filter({ has: page.locator('input[value="Roti Pagi"]') });
    await roti.getByLabel('Row payment method').click();
    await page.keyboard.type('Star');
    await expect(page.getByRole('listbox').getByTestId('combo-add')).toHaveCount(2);
    await page.screenshot({ path: `${folder}/2-dropdown-add-card-${scheme}.png` });
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    await kedai.hover();
    await kedai.getByTestId('open-row').click();
    await expect(page.getByRole('complementary', { name: 'Transaction details' })).toBeVisible();
    await page.mouse.move(2, 400);
    await page.screenshot({ path: `${folder}/4-peek-recorded-${scheme}.png` });
    await page.keyboard.press('Escape');

    const listrik = page.getByTestId('not-recorded-row').filter({ has: page.locator('input[value="Listrik Token"]') });
    await listrik.hover();
    await listrik.getByTestId('open-row').click();
    await expect(page.getByTestId('draft-row-peek')).toBeVisible();
    await page.mouse.move(2, 400);
    await page.screenshot({ path: `${folder}/5-peek-not-recorded-${scheme}.png` });
  });
}
