import { expect, type Page, test } from '@playwright/test';
import { showBalance } from './accounts';
import { openDrawers } from './drawers';
import { addHoldingFlow } from './securities';

/*
 * The broker page (owner, 8 Dec 2026): reached from the cash account's Broker button, its "Held at" header and a
 * share's Broker row; total = holdings + cash; Buy and Sell ask which holding here and open its own form, paid from
 * the broker's cash. Invented broker, bank and figures.
 */

const SHOTS = process.env.BROKER_PAGE_SHOTS;
const shot = async (page: Page, name: string, fullPage = false) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage });
};

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
  void page.route('https://api.frankfurter.dev/**', (route) => void route.abort());
  void page.route('https://query*.finance.yahoo.com/**', (route) => void route.abort());
});

async function addFund(page: Page, broker: string, custodian: string, balance: string) {
  await page.goto('/accounts/new');
  await page.getByRole('button', { name: /^Fund account/ }).tap();
  await page.getByLabel('Broker', { exact: true }).fill(broker);
  await page.getByLabel('Custodian', { exact: true }).fill(custodian);
  await page.getByLabel('Current balance', { exact: true }).pressSequentially(balance);
  await page.getByRole('button', { name: 'Add account' }).tap();
  await expect(page).toHaveURL(/\/net-worth\/assets$/);
}

const moneyRow = (page: Page, name: string) => page.getByRole('main').getByRole('link', { name: new RegExp(`^${name}`) });

test('the broker page: its ways in, total = holdings + cash, Buy and Sell at the broker', async ({ page }) => {
  await addFund(page, 'Sekuritas Contoh', 'Bank Contoh', '4250000');
  await addHoldingFlow(page, { search: 'BBRI', broker: 'Sekuritas Contoh', quantity: '3', price: '4.150' });
  await page.getByRole('button', { name: 'Add holding' }).tap();
  await expect(page.getByRole('heading', { name: 'BBRI' })).toBeVisible();

  // The holding's Broker row opens the broker page.
  await page.getByTestId('holding-broker-row').tap();
  await expect(page).toHaveURL(/\/net-worth\/investments\/broker\//);
  await expect(page.getByRole('heading', { name: 'Sekuritas Contoh' })).toBeVisible();
  // 300 shares at 4.150 is 1.245.000, beside 4.250.000 of cash.
  await expect(page.getByTestId('broker-total')).toContainText('5.495.000');
  await expect(page.getByTestId('broker-total')).toContainText('Holdings Rp 1.245.000 · Cash Rp 4.250.000');
  const actions = page.getByRole('group', { name: 'Actions' });
  for (const word of ['Buy', 'Sell', 'Top up', 'Withdraw']) await expect(actions.getByText(word, { exact: true })).toBeVisible();
  await expect(page.getByTestId('broker-cash-row')).toContainText('Bank Contoh');
  await expect(page.getByTestId('broker-cash-row')).toContainText('Fund account · cash for trades');
  await expect(page.getByTestId('broker-holding-row')).toContainText('BBRI');
  await shot(page, 'broker-page', true);

  // Buy: the holdings here and a new one; picking one opens its own Buy, paid from the broker's cash.
  await page.getByTestId('broker-buy').tap();
  const buy = page.getByRole('dialog', { name: 'Buy' });
  await expect(buy.getByTestId('broker-trade-pick')).toContainText('BBRI');
  await expect(buy.getByTestId('broker-trade-new')).toContainText('New holding…');
  await shot(page, 'broker-buy-sheet');
  await buy.getByTestId('broker-trade-pick').tap();
  await expect(page).toHaveURL(/\/net-worth\/assets\/[^/?]+$/);
  const form = page.getByRole('dialog').last();
  await expect(form).toBeVisible();
  // A share at a broker trades from the broker's cash: the sheet names no other Paid from.
  await expect(form.getByLabel('Paid from', { exact: true })).toHaveCount(0);
  await shot(page, 'broker-buy-form');
  await page.keyboard.press('Escape');

  // The cash account page: Top up · Withdraw · Adjust · Broker; its Held at header opens the broker page too.
  await page.goto('/net-worth/assets');
  await openDrawers(page);
  await moneyRow(page, 'Bank Contoh').first().tap();
  await showBalance(page);
  const accountActions = page.getByRole('group', { name: 'Actions' });
  await expect(accountActions.getByRole('link').or(accountActions.getByRole('button'))).toHaveText(['Top up', 'Withdraw', 'Adjust', 'Broker']);
  await shot(page, 'account-page', true);
  await page.getByTestId('held-at-broker-link').tap();
  await expect(page.getByRole('heading', { name: 'Sekuritas Contoh' })).toBeVisible();
  await page.goBack();
  await page.getByTestId('account-broker').tap();
  await expect(page.getByRole('heading', { name: 'Sekuritas Contoh' })).toBeVisible();

  // Top up from the broker page is the cash account's own: a transfer into it.
  await page.getByRole('group', { name: 'Actions' }).getByText('Top up', { exact: true }).tap();
  await expect(page).toHaveURL(/\/transactions\/new\?.*mode=transfer/);
  await expect(page).toHaveURL(/to=/);
});
