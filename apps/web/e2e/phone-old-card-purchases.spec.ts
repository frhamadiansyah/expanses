import { expect, test } from '@playwright/test';
import { expectWalletFigure, openCard } from './accounts';

/*
 * Old card purchases recorded from the Cashflow table before 4 Dec 2026 were posted owed though dated before the card
 * was added, so the card owed more than it did. Wallet says so once, and the owner marks them paid off card by card.
 * Today is pinned to 20 September 2026; the card is added that day owing Rp 1.500.000. Every name and figure is invented.
 */
const TODAY = new Date('2026-09-20T12:00:00');
const CARD = 'Kartu Contoh';
const SHOTS = process.env.DRAFT_FIX_SHOTS;

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
  await page.clock.setSystemTime(TODAY);
  await openCard(page, { name: CARD, owed: '1500000', last4: '4321', statementDay: '25', dueDay: '10' });
});

test('the notice opens the list, Mark paid off brings the outstanding back, and the notice goes', async ({ page }) => {
  await page.goto('/wallet');
  await page.waitForFunction(() => typeof window.__recordUnmarkedDrafts === 'function');
  await page.evaluate(() =>
    window.__recordUnmarkedDrafts!([
      { account: 'Kartu Contoh', occurredOn: '2026-07-04', description: 'Pasar Contoh', amountMinor: 45_000 },
      { account: 'Kartu Contoh', occurredOn: '2026-08-11', description: 'Toko Contoh', amountMinor: 30_000 },
    ]),
  );
  await page.goto('/wallet');
  await expectWalletFigure(page, CARD, '1.575.000');

  const notice = page.getByTestId('old-card-purchases-notice');
  await expect(notice).toContainText('Old card purchases still owed');
  await expect(notice).toContainText('2 purchases on Kartu Contoh');
  if (SHOTS) {
    await page.screenshot({ path: `${SHOTS}/notice-light.png` });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.screenshot({ path: `${SHOTS}/notice-dark.png` });
    await page.emulateMedia({ colorScheme: 'light' });
  }
  await notice.getByRole('button').first().click();
  await page.getByRole('link', { name: 'Open list' }).click();
  await expect(page).toHaveURL(/\/wallet\/old-purchases$/);

  const row = page.getByTestId('old-purchases-card');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('2 purchases');
  await expect(row).toContainText('75.000');
  await expect(page.getByText('Kartu Contoh ···· 4321')).toBeVisible();
  if (SHOTS) {
    await page.screenshot({ path: `${SHOTS}/page-light.png` });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.screenshot({ path: `${SHOTS}/page-dark.png` });
    await page.emulateMedia({ colorScheme: 'light' });
  }

  await page.getByRole('button', { name: 'Mark Kartu Contoh paid off' }).click();
  await expect(page.getByTestId('old-purchases-empty')).toBeVisible();
  await expect(page.getByText('2 purchases paid off')).toBeVisible();

  await page.goto('/wallet');
  await expectWalletFigure(page, CARD, '1.500.000');
  await expect(page.getByTestId('old-card-purchases-notice')).toHaveCount(0);
});
