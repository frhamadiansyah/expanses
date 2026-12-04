import { expect, type Page, test } from '@playwright/test';
import { openAccount, openWalletAccount } from './accounts';
import { pickBillCategory, pickBillPaidFrom, pickSinkingFund, showRepeating } from './bill-form';

/*
 * Bills' sinking funds on an account (owner, 27 Nov 2026, mockup "Sinking funds"; a fund is set on a bill only since 4
 * Dec 2026, 1A — the budget sheet's own fund is gone, see phone-fund-already-saved.spec.ts). After school club costs
 * 1.500.000 every 6 months, paid in January and July; Car insurance 4.500.000 a year, due in June. Invented banks and
 * figures.
 */

const SHOTS = process.env.SHOTS_DIR;
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  // A page that slid in, or scrolled, settles before it is drawn.
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

const at = (date: string) => new Date(`${date}T10:00:00`);
const CLUB = 'After school club';
const TAGIHAN = 'Tabungan Tagihan';

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

/** The club's bill, every 6 months from January, with its Sinking fund set in `account`. */
async function setUpClub(page: Page, account: string) {
  await page.goto('/bills/new');
  await page.getByLabel('Name', { exact: true }).fill(CLUB);
  await page.getByLabel('Amount', { exact: true }).fill('1500000');
  await pickBillCategory(page);
  await pickBillPaidFrom(page, 'BCA Tahapan');
  await page.getByLabel('Repeats').selectOption('months');
  await page.getByLabel('Months', { exact: true }).selectOption('6');
  await page.getByLabel('Starting', { exact: true }).selectOption('1');
  await page.getByLabel('Due by').selectOption('10');
  await pickSinkingFund(page, account);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/bills$/);
}

test('the account lists every bill\'s fund together, a short one with its missing part in red', async ({ page }) => {
  await page.clock.setSystemTime(at('2026-11-27'));
  await openAccount(page, { subtype: 'savings', name: TAGIHAN, balance: '2000000', opened: '2026-11-01' });
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '12400000', opened: '2026-11-01' });

  // A bill saving up: Car insurance, 4.500.000 every year, due in June. One Sinking fund row in its settings.
  await page.goto('/bills/new');
  await page.getByLabel('Name', { exact: true }).fill('Car insurance');
  await page.getByLabel('Amount', { exact: true }).fill('4500000');
  await pickBillCategory(page);
  await pickBillPaidFrom(page, 'BCA Tahapan');
  await page.getByLabel('Repeats').selectOption('yearly');
  await page.getByLabel('Month', { exact: true }).selectOption('6');
  await page.getByLabel('Due by').selectOption('15');
  await expect(page.getByTestId('sinking-fund-row')).toContainText('None');
  await expect(page.getByRole('checkbox', { name: 'Save up for it' })).toHaveCount(0);
  await expect(page.getByTestId('fund-already-saved')).toHaveCount(0);
  await pickSinkingFund(page, TAGIHAN);
  await expect(page.getByTestId('fund-line')).toHaveText('642.858 a month until June · on the Monthly budget');
  await page.getByTestId('sinking-fund-row').scrollIntoViewIfNeeded();
  await shot(page, '7-bill-settings');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/bills$/);

  // Its page: three rows — the fund with its bar and grey line, History, Reserve.
  await showRepeating(page);
  await page.getByTestId('yearly-bill-row').filter({ hasText: 'Car insurance' }).click();
  const billFund = page.getByTestId('sinking-saved');
  await expect(billFund).toContainText(TAGIHAN);
  await expect(billFund.getByTestId('fund-words')).toHaveText('642.858 of 4.500.000 · 642.858 a month · paid in June');
  await expect(page.getByTestId('sinking-history')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reserve', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Reserve', exact: true }).scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, 120));
  await shot(page, '8-bill-page');

  // The club's fund in the same account; on 1 December the two promise more than the account holds.
  await setUpClub(page, TAGIHAN);
  await page.clock.setSystemTime(at('2026-12-02'));
  await openWalletAccount(page, TAGIHAN);
  await expect(page.getByText('Sinking funds', { exact: true })).toBeVisible();
  const club = page.getByTestId(`fund-row-${CLUB}`);
  const car = page.getByTestId('fund-row-Car insurance');
  await expect(club.getByTestId('fund-words')).toHaveText('1.500.000 of 1.500.000 · paid in January');
  await expect(car.getByTestId('fund-words')).toHaveText('1.285.716 of 4.500.000 · paid in June');
  // The shortage lands on the fund listed last: its missing part is red beside the green saved part. No "Short by".
  await expect(car.getByTestId('fund-bar-missing')).toBeVisible();
  await expect(car.getByTestId('fund-bar-saved')).toBeVisible();
  await expect(page.getByText(/Short by/)).toHaveCount(0);
  const red = await car.getByTestId('fund-bar-missing').evaluate((node) => getComputedStyle(node).backgroundColor);
  expect(red).toMatch(/^rgb\(255, 59, 48\)$/);
  await car.scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, 120));
  await shot(page, '9-account-funds');
});
