import { expect, type Page, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openAccount } from './accounts';
import { dayLabel, fillDay, notRecorded } from './add-asset';
import { choosePayment } from './add-transaction';
import { expectBalance } from './deposit-maturity';
import { todayIn } from './today';

/*
 * Add a holding (the ticker finder) as one form, like Add asset (owner, 27 Nov 2026): no New / Past purchase tabs.
 * Each purchase is a group — Date, Paid with, Lots or Shares, Price per share, Total, Fee — and Paid with decides: the
 * broker's cash unless another account is picked; dated before that account was added, its icon wears the ✓ and its
 * balance stays; "Not recorded", no account pays. With MOCK_SHOTS set it writes the screenshots in
 * docs/mockups/2026-11-27-add-holding-built/. Invented figures.
 */
const out = fileURLToPath(new URL('../../../docs/mockups/2026-11-27-add-holding-built/', import.meta.url));

async function shot(page: Page, name: string, tall = 844) {
  if (!process.env.MOCK_SHOTS) return;
  mkdirSync(out, { recursive: true });
  for (const notice of ['Install Expanses', 'Not backed up']) {
    const dismiss = page.getByRole('status').filter({ hasText: notice }).getByRole('button', { name: 'Dismiss' });
    if (await dismiss.isVisible()) await dismiss.tap();
  }
  await page.setViewportSize({ width: 390, height: tall });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${out}${name}.png` });
  await page.setViewportSize({ width: 390, height: 844 });
}

const save = (page: Page) => page.getByRole('button', { name: 'Add holding' }).click();
const paidWith = (page: Page, nth = 0) => page.getByTestId(`paid-with-${nth}`);
const badge = (page: Page) => page.getByTestId('past-purchase-badge');

/** Add a holding, with BBCA picked from the ticker list. */
async function openWithBbca(page: Page) {
  await page.goto('/net-worth/investments/new');
  await page.getByRole('button', { name: /^Ticker/ }).click();
  await page.getByLabel('Ticker or name').pressSequentially('BBCA');
  await page.getByRole('button', { name: /^BBCA\b/ }).first().click();
  await expect(page.getByRole('button', { name: /^Ticker/ })).toContainText('BBCA');
}

test.beforeEach(async ({ page }) => {
  await page.route('https://api.frankfurter.dev/**', (route) => void route.abort());
});

test('phone: bought today, one Purchase group paid from the broker’s cash unless another account is picked', async ({ page }) => {
  await openAccount(page, { subtype: 'fund', name: 'Contoh Sekuritas', balance: '5000000' });
  await openAccount(page, { subtype: 'bank', name: 'Bank Satu', balance: '20000000' });
  await openWithBbca(page);
  // No tabs and no "Bought earlier" footer: Date, Paid with, the figures, and Add another purchase below.
  await expect(page.getByRole('radio', { name: /purchase$/ })).toHaveCount(0);
  await expect(page.getByText('Purchase', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Date/ })).toContainText(dayLabel(await todayIn(page)));
  await expect(page.getByRole('button', { name: 'Add another purchase' })).toBeVisible();
  // The broker's cash pays unless another account is picked, as Trade's Buy does.
  await expect(paidWith(page)).toContainText('Contoh Sekuritas');
  await page.getByLabel('Lots', { exact: true }).fill('2');
  await page.getByLabel('Price per share', { exact: true }).fill('9000');
  await expect(page.getByLabel('Total')).toHaveText(/1\.800\.000$/);
  await expect(page.getByText("Bought earlier, so no account's balance moves.")).toHaveCount(0);
  await shot(page, 'bought-today');

  await paidWith(page).getByRole('button').click();
  await choosePayment(page, 'Bank Satu', 'Paid with');
  await expect(paidWith(page)).toContainText('Bank Satu');
  await expect(badge(page)).toHaveCount(0);
  await save(page);
  await expect(page.getByRole('heading', { name: 'BBCA' })).toBeVisible();
  await expectBalance(page, 'Bank Satu', '18.200.000');
});

test('phone: dated before the account was added, its icon wears the ✓ and its balance stays', async ({ page }) => {
  await openAccount(page, { subtype: 'fund', name: 'Contoh Sekuritas', balance: '5000000' });
  await openAccount(page, { subtype: 'bank', name: 'Bank Satu', balance: '20000000' });
  await openWithBbca(page);
  await paidWith(page).getByRole('button').click();
  await choosePayment(page, 'Bank Satu', 'Paid with');
  await expect(badge(page)).toHaveCount(0);
  await fillDay(page, 'Date', '2019-05-02');
  await expect(badge(page)).toHaveCount(1);
  await page.getByLabel('Lots', { exact: true }).fill('5');
  await page.getByLabel('Price per share', { exact: true }).fill('6200');
  await shot(page, 'before-the-account');
  await save(page);
  await expect(page.getByRole('heading', { name: 'BBCA' })).toBeVisible();
  await expectBalance(page, 'Bank Satu', '20.000.000');
});

test('phone: Not recorded moves no account, and a purchase added below starts the same way', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Satu', balance: '20000000' });
  await openWithBbca(page);
  // No broker kept yet: Another broker, and nothing to pay from until Paid with says.
  await page.getByLabel('Broker', { exact: true }).selectOption({ label: 'Another broker…' });
  await page.getByLabel('Broker name').fill('Contoh Sekuritas');
  await fillDay(page, 'Date', '2015');
  await notRecorded(page);
  await page.getByLabel('Lots', { exact: true }).fill('10');
  await page.getByLabel('Price per share', { exact: true }).fill('3000');
  await page.getByRole('button', { name: 'Add another purchase' }).click();
  await expect(page.getByText('Purchase 2', { exact: true })).toBeVisible();
  await expect(paidWith(page, 1)).toContainText('Not recorded');
  await fillDay(page, 'Date', '2018-06', 1);
  await page.getByLabel('Lots', { exact: true }).nth(1).fill('5');
  await page.getByLabel('Price per share', { exact: true }).nth(1).fill('5000');
  await shot(page, 'not-recorded', 1250);
  await save(page);
  await expect(page.getByRole('heading', { name: 'BBCA' })).toBeVisible();
  // Both purchases on the holding: 1.000 shares at 3.000 and 500 at 5.000.
  await expect(page.getByRole('main')).toContainText('5.500.000');
  await expectBalance(page, 'Bank Satu', '20.000.000');
});
