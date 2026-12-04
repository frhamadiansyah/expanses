import { expect, test } from '@playwright/test';
import { expectWalletFigure, openCard } from './accounts';

/*
 * Old card purchases recorded from the Cashflow table still owed, on Mac Wallet (`phone-old-card-purchases.spec.ts` is
 * the phone's): the notice is a strip under Wallet's title bar, its alert's Open list opens the list as a Mac page, and
 * Mark paid off brings the card back to what it owed. Today is pinned to 20 September 2026; the card is added that day
 * owing Rp 1.500.000. Every name and figure is invented. MAC196_SHOTS saves the list page there.
 */
const TODAY = new Date('2026-09-20T12:00:00');
const CARD = 'Kartu Contoh';
const SHOTS = process.env.MAC196_SHOTS;

test('Mac Wallet’s notice opens the list, Mark paid off brings the outstanding back, and the notice goes', async ({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
  await page.clock.setSystemTime(TODAY);
  await openCard(page, { name: CARD, owed: '1500000', last4: '4321', statementDay: '25', dueDay: '10' });
  await page.goto('/wallet');
  await page.waitForFunction(() => typeof window.__recordUnmarkedDrafts === 'function');
  await page.evaluate(() =>
    window.__recordUnmarkedDrafts!([
      { account: 'Kartu Contoh', occurredOn: '2026-07-04', description: 'Pasar Contoh', amountMinor: 45_000 },
      { account: 'Kartu Contoh', occurredOn: '2026-08-11', description: 'Toko Contoh', amountMinor: 30_000 },
    ]),
  );
  await page.goto('/wallet');
  await expect(page.getByTestId('wallet-page')).toHaveAttribute('data-desk', 'true');
  await expectWalletFigure(page, CARD, '1.575.000');

  // Under the title bar, not above it.
  const notice = page.getByTestId('old-card-purchases-notice');
  await expect(notice).toContainText('Old card purchases still owed');
  const [bar, strip] = [(await page.getByTestId('desk-bar').boundingBox())!, (await notice.boundingBox())!];
  expect(strip.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
  await notice.getByRole('button').first().click();
  await page.getByRole('link', { name: 'Open list' }).click();
  await expect(page).toHaveURL(/\/wallet\/old-purchases$/);

  // The list as a Mac page: its title bar with ‹ Wallet, then each card's purchases still owed.
  await expect(page.getByTestId('desk-column-title')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Old card purchases', level: 1 })).toBeVisible();
  const row = page.getByTestId('old-purchases-card');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('2 purchases');
  await expect(row).toContainText('75.000');
  await expect(page.getByText('Kartu Contoh ···· 4321')).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/desk-old-card-purchases.png` });

  await page.getByRole('button', { name: 'Mark Kartu Contoh paid off' }).click();
  await expect(page.getByTestId('old-purchases-empty')).toBeVisible();
  await expect(page.getByText('2 purchases paid off')).toBeVisible();

  // ‹ Wallet goes back to Mac Wallet, the card owing what it did and the notice gone.
  await page.getByTestId('desk-column-title').getByRole('link', { name: 'Wallet' }).or(page.getByTestId('desk-column-title').getByRole('button', { name: 'Wallet' })).click();
  await expect(page).toHaveURL(/\/wallet$/);
  await expectWalletFigure(page, CARD, '1.500.000');
  await expect(page.getByTestId('old-card-purchases-notice')).toHaveCount(0);
});
