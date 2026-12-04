import { expect, test } from '@playwright/test';
import { expectWalletFigure, openAccount } from './accounts';
import { pickBillCategory, pickBillPaidFrom, pickSinkingFund, showRepeating } from './bill-form';
import { deskWindow, phoneBills } from './bills-desk';
import { localIsoDate, todayIn } from './today';
import { macV2 } from './mac-detail';

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

test('a yearly bill saves up in a savings account, and is paid by card from the fund', async ({ page }) => {
  // Reads Set aside (bills-set-aside), a v2 part of Mac Bills.
  await macV2(page);
  await openAccount(page, { subtype: 'savings', name: 'BCA Savings', balance: '20000000' });
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '5000000' });
  await openAccount(page, { subtype: 'credit_card', name: 'Visa Gold' });

  const [y, m, d] = (await todayIn(page)).split('-').map(Number) as [number, number, number];
  const at = new Date(y, m - 1, d + 75);
  void localIsoDate(at);

  await page.goto('/bills/new');
  await page.getByLabel('Name', { exact: true }).fill('Car insurance');
  await page.getByLabel('Amount', { exact: true }).fill('3000000');
  await pickBillCategory(page);
  await pickBillPaidFrom(page, 'BCA Tahapan');
  // A monthly bill has no sinking fund.
  await expect(page.getByTestId('sinking-fund-row')).toHaveCount(0);
  await page.getByLabel('Repeats').selectOption('yearly');
  await page.getByLabel('Month', { exact: true }).selectOption(String(at.getMonth() + 1));
  await page.getByLabel('Due by').selectOption(String(at.getDate()));

  // One row (owner, 27 Nov 2026): Sinking fund · None, the account picked from its list, the worked-out figure under it.
  await expect(page.getByTestId('sinking-fund-row')).toContainText('None');
  await pickSinkingFund(page, 'BCA Savings');
  await expect(page.getByTestId('sinking-fund-row')).toContainText('BCA Savings');
  await expect(page.getByTestId('fund-line')).toContainText(/^[\d.]+ a month until \w+ · on the Monthly budget$/);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/bills$/);

  // A wide screen's Bills lists the fund under Set aside for yearly bills; Yearly bills lists the bill.
  await expect(page.getByTestId('bills-set-aside')).toContainText('Car insurance');
  await expect(page.getByTestId('bills-set-aside')).toContainText('a month');
  // The phone's Recurring sets the month's amount aside in its Repeating hero (looked at in a phone's window).
  await phoneBills(page);
  await showRepeating(page);
  await expect(page.getByTestId('repeating-summary')).toContainText('Needed · per month');
  await expect(page.getByTestId('repeating-summary')).toContainText('Reserved');
  await deskWindow(page);
  await page.goto('/bills');
  await showRepeating(page);
  await expect(page.getByTestId('yearly-bill-row').filter({ hasText: 'Car insurance' })).toBeVisible();

  // Its page.
  await page.getByTestId('yearly-bill-row').filter({ hasText: 'Car insurance' }).click();
  await expect(page.getByText('Sinking fund', { exact: true })).toBeVisible();
  await expect(page.getByTestId('sinking-saved')).toContainText('BCA Savings');
  await expect(page.getByTestId('sinking-saved')).toContainText(/of 3\.000\.000 · [\d.]+ a month · paid in/);
  await expect(page.getByTestId('sinking-history')).toContainText('1 entry');
  const before = await page.getByTestId('sinking-saved').innerText();

  await page.getByRole('button', { name: 'Reserve', exact: true }).click();
  const extra = page.getByRole('dialog', { name: 'Reserve', exact: true });
  await extra.getByLabel(/^Amount/).fill('100000');
  await expect(extra.getByTestId('extra-after-monthly')).toContainText('months left');
  await extra.getByRole('button', { name: 'Reserve', exact: true }).click();
  await expect(extra).toHaveCount(0);
  await expect(page.getByTestId('sinking-saved')).not.toHaveText(before);
  await expect(page.getByTestId('sinking-history')).toContainText('2 entries');

  // Pay it by credit card: the card is paid from the savings account too.
  await page.getByRole('button', { name: /^Pay/ }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Pay Car insurance' });
  await sheet.getByLabel('Payment method').selectOption({ label: 'Visa Gold' });
  const toggle = sheet.getByRole('checkbox', { name: 'Pay the card from the fund' });
  await expect(toggle).toBeChecked();
  await sheet.getByRole('button', { name: 'Record payment' }).click();
  await expect(sheet).toHaveCount(0);

  // Savings paid the card, the card owes nothing, and the fund is gone.
  await page.goto('/wallet');
  await expectWalletFigure(page, 'BCA Savings', '17.000.000');
  await page.goto('/bills');
  await expect(page.getByTestId('bills-set-aside')).toContainText('Nothing reserved yet');
  await phoneBills(page);
  await showRepeating(page);
  await expect(page.getByTestId('repeating-summary')).toContainText('Not reserved');
});

test('the Repeating hero adds up what each bill needs a month, with and without a fund', async ({ page }) => {
  await openAccount(page, { subtype: 'savings', name: 'BCA Savings', balance: '20000000' });
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '5000000' });
  const [y, m, d] = (await todayIn(page)).split('-').map(Number) as [number, number, number];
  const bill = async (name: string, days: number, fund: boolean) => {
    const at = new Date(y, m - 1, d + days);
    await page.goto('/bills/new');
    await page.getByLabel('Name', { exact: true }).fill(name);
    await page.getByLabel('Amount', { exact: true }).fill('3000000');
    await pickBillCategory(page);
    await pickBillPaidFrom(page, 'BCA Tahapan');
    await page.getByLabel('Repeats').selectOption('yearly');
    await page.getByLabel('Month', { exact: true }).selectOption(String(at.getMonth() + 1));
    await page.getByLabel('Due by').selectOption(String(at.getDate()));
    if (fund) await pickSinkingFund(page, 'BCA Savings');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page).toHaveURL(/\/bills$/);
  };
  await bill('Car insurance', 75, true);
  await bill('Domain', 150, false);

  // The Repeating hero is the phone's Recurring: looked at in a phone's window.
  await phoneBills(page);
  await showRepeating(page);
  const hero = page.getByTestId('repeating-summary');
  await expect(hero).toContainText('Needed · per month');
  await expect(hero).toContainText('Reserved');
  await expect(hero).toContainText('Not reserved');
  const share = async (name: string) => {
    const text = await page.getByTestId('yearly-bill-row').filter({ hasText: name }).innerText();
    return Number(/Rp\s([\d.]+)\sa month/.exec(text)![1]!.replace(/\./g, ''));
  };
  const total = (await share('Car insurance')) + (await share('Domain'));
  expect(total).toBeGreaterThan(0);
  expect(Number((await page.getByTestId('needed-total').innerText()).replace(/\D/g, ''))).toBe(total);
});
