import { expect, type Page } from '@playwright/test';
import { openAccount, openCard, openFace, walletCard } from './accounts';
import { addForm, chooseTo, choosePayment } from './add-transaction';
import { chooseCardPayFrom, openCardPay } from './card-section';

/*
 * From and To read alike (owner, 3 Dec 2026): each row's right-hand caption is the account's digits — a card's last
 * four, a bank's number — when it has them, else the row's word. Invented names and digits.
 */

const bank = (page: Page, name: string, digits?: string) =>
  openAccount(page, {
    subtype: 'bank',
    name,
    balance: '8000000',
    ...(digits ? { extra: (p: Page) => p.getByLabel('Account number', { exact: true }).fill(digits) } : {}),
  });

/** Add › Transfer: To shows the account's digits as From does, and the word To when it has none. */
export async function transferToCaption(page: Page) {
  await bank(page, 'Bank Teduh Harian', '0917');
  await bank(page, 'Bank Rindang', '7788');
  await bank(page, 'Bank Sepi');

  await page.goto('/transactions');
  await page.getByRole('button', { name: /^Add (a )?transaction$/ }).first().click();
  const form = addForm(page);
  await form.getByRole('radio', { name: 'Transfer', exact: true }).click();
  const from = form.getByRole('button', { name: 'From', exact: true });
  const to = form.getByRole('button', { name: 'To', exact: true });
  await from.click();
  await choosePayment(page, 'Bank Teduh Harian', 'From');
  await expect(from).toContainText('···· 0917');

  await chooseTo(form, 'Bank Rindang');
  await expect(to).toContainText('Bank Rindang');
  await expect(to).toContainText('···· 7788');
  await expect(to.getByText('To', { exact: true })).toHaveCount(0);

  await chooseTo(form, 'Bank Sepi');
  await expect(to).toContainText('Bank Sepi');
  await expect(to).not.toContainText('····');
  await expect(to.getByText('To', { exact: true })).toBeVisible();
  if (process.env.TO_CAPTION_SHOT) await page.screenshot({ path: process.env.TO_CAPTION_SHOT });
}

/** Card › Pay: the card being paid shows its last four digits on To, as From shows the bank's. */
export async function cardPayToCaption(page: Page) {
  await bank(page, 'Bank Teduh Harian', '0917');
  await openCard(page, { name: 'Kartu Pelangi', owed: '1250000', last4: '5521' });
  await page.goto('/wallet');
  // A tap on a phone; the Mac's Wallet opens a card's own page with a double-click (a click is its side peek).
  await openFace(walletCard(page, 'Kartu Pelangi'));
  await expect(page).toHaveURL(/\/cards\/[^/?]+$/);

  const form = await openCardPay(page);
  const to = form.getByTestId('pay-card-to');
  await expect(to).toContainText('Kartu Pelangi');
  await expect(to).toContainText('···· 5521');
  await expect(to.getByText('To', { exact: true })).toHaveCount(0);
  await chooseCardPayFrom(form, 'Bank Teduh Harian');
  await expect(form.getByRole('button', { name: 'From', exact: true })).toContainText('···· 0917');
  if (process.env.PAY_CAPTION_SHOT) await page.screenshot({ path: process.env.PAY_CAPTION_SHOT });
}
