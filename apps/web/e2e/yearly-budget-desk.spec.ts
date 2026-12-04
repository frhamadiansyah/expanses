import { expect, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';
import { pickBillCategory, pickBillPaidFrom, pickSinkingFund } from './bill-form';
import { openCategory } from './categories';

/*
 * The Yearly budget on the Mac (owner, 3 Dec 2026), as on the phone: Monthly budget and Yearly budget, switched by the
 * round calendar at the title's right (1 or 12); the yearly page's boxes and plan; Set aside beside the month's box and
 * in the Plan. Invented bank, names and figures: Life insurance 6.000.000 a year (March, paid 15 March), Health insurance
 * 9.000.000 (June), Motor vehicle tax 2.400.000 a year saving up in Tabungan Tagihan; Bonus & benefits 20.000.000 received
 * 10 March. Today 20 April 2027.
 *
 * MAC_YEARLY_SHOTS (a folder) saves both pages, light and dark.
 */

const SHOTS = process.env.MAC_YEARLY_SHOTS;
const shots = async (page: Page, name: string) => {
  if (!SHOTS) return;
  // The page's top, under the title bar as it sits (a full-page shot draws the bar over the title).
  await page.setViewportSize({ width: 1280, height: 1100 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/${name}-light.png` });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/${name}-dark.png` });
  await page.emulateMedia({ colorScheme: 'light' });
};

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

const switchPage = (page: Page) => page.getByTestId('budget-page-switch');

/** A budget a year, due in `month`, from the Yearly budget's ＋ Add budget; with `fund`, saving up in that account. */
async function yearlyBudget(page: Page, category: string, amount: string, month: string, fund?: string) {
  await page.getByTestId('yearly-add-budget').click();
  const add = page.getByRole('dialog', { name: 'Add a yearly budget' });
  await add.getByTestId(`add-row-${category}`).click();
  const sheet = page.getByRole('dialog', { name: category });
  await expect(sheet.getByLabel('Every', { exact: true })).toHaveValue('yearly');
  await sheet.getByLabel('Amount', { exact: true }).fill(amount);
  await sheet.getByLabel('Starts in').selectOption(month);
  if (fund) await pickSinkingFund(page, fund, sheet);
  await page.getByRole('dialog', { name: category }).getByRole('button', { name: 'Save budget' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

test('Mac: Monthly and Yearly budget, the 1 | 12 button, Y2 against yearly income, its Plan, and Set aside beside the month', async ({ page }) => {
  await page.clock.setSystemTime(new Date('2027-03-01T10:00:00'));
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '100000000' });
  await openAccount(page, { subtype: 'savings', name: 'Tabungan Tagihan', balance: '5000000' });
  await page.clock.setSystemTime(new Date('2027-04-20T10:00:00'));
  await page.goto('/transactions');
  await addTransaction(page, { mode: 'Income', description: 'Year-end bonus', paidWith: 'BCA Tahapan', category: 'Bonus & benefits', amount: '20000000', date: '2027-03-10' });
  await addTransaction(page, { description: 'Life cover', paidWith: 'BCA Tahapan', category: 'Life insurance', amount: '6000000', date: '2027-03-15' });
  await openCategory(page, 'Bonus & benefits', 'income');
  await page.getByTestId('yearly-income-switch').click();
  await expect(page.getByTestId('yearly-income-switch')).toBeChecked();

  // The monthly page first: its title, a calendar reading 1.
  await page.goto('/budget');
  await expect(page.getByRole('heading', { name: 'Monthly budget', exact: true })).toBeVisible();
  await expect(switchPage(page).getByTestId('budget-page-glyph')).toHaveAttribute('data-figure', '1');

  // The yearly page: three budgets a year, one saving up in a fund (which makes it the month's, as Set aside).
  await switchPage(page).click();
  await expect(page.getByRole('heading', { name: 'Yearly budget', exact: true })).toBeVisible();
  await expect(switchPage(page).getByTestId('budget-page-glyph')).toHaveAttribute('data-figure', '12');
  await yearlyBudget(page, 'Life insurance', '6000000', '2027-03');
  await yearlyBudget(page, 'Health insurance', '9000000', '2027-06');
  await yearlyBudget(page, 'Motor vehicle tax', '2400000', '2028-01', 'Tabungan Tagihan');

  // Y2: 20.000.000 received − 6.000.000 paid − 9.000.000 still to pay = 5.000.000; the fund's budget is not here.
  const box = page.getByTestId('yearly-left-card');
  await expect(box.getByTestId('gauge-figure')).toHaveText('Rp 5.000.000');
  await expect(box.getByTestId('yearly-base')).toHaveText('Rp 20.000.000');
  await expect(box.getByTestId('yearly-paid')).toHaveText('Rp 6.000.000');
  await expect(box.getByTestId('yearly-still')).toHaveText('Rp 9.000.000');
  await expect(box).toContainText('8 months left');
  await expect(page.getByTestId('yearly-from-received')).toBeVisible();
  await expect(page.getByTestId('yearly-row-Life insurance')).toContainText('Paid 15 Mar');
  await expect(page.getByTestId('yearly-row-Health insurance')).toContainText('Jun');
  await expect(page.getByTestId('yearly-row-Motor vehicle tax')).toHaveCount(0);
  await expect(page.getByTestId('yearly-income-Bonus & benefits')).toContainText('10 Mar');

  // Its Plan: the yearly income typed like the take-home.
  await page.getByTestId('yearly-income-line').click();
  const income = page.getByRole('dialog', { name: 'Yearly income' });
  await income.getByLabel('Yearly income', { exact: true }).fill('35000000');
  await income.getByRole('button', { name: 'Save yearly income' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('yearly-income-figure')).toHaveText('Rp 35.000.000');
  await expect(page.getByTestId('yearly-plan-unplanned')).toContainText('20.000.000');
  await expect(page.getByTestId('yearly-plan-row-Health insurance')).toContainText('Jun');
  await shots(page, 'mac-yearly');

  // Back to the month: the fund beside the month's box, and in the Plan's Set aside; nothing yearly in either.
  await switchPage(page).click();
  await expect(page.getByRole('heading', { name: 'Monthly budget', exact: true })).toBeVisible();
  const aside = page.getByTestId('desk-set-aside');
  await expect(aside.getByTestId('set-aside-Motor vehicle tax')).toContainText('Kept in Tabungan Tagihan');
  await expect(page.getByTestId('plan-set-aside-Motor vehicle tax')).toContainText('2.400.000 a year · Jan · Kept in Tabungan Tagihan');
  await expect(page.getByTestId('set-aside-line')).toBeVisible();
  await expect(page.getByTestId('plan-budget-Life insurance')).toHaveCount(0);
  await expect(page.getByTestId('plan-budget-Health insurance')).toHaveCount(0);
  await shots(page, 'mac-monthly');

  // Remembered on this Mac.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Monthly budget', exact: true })).toBeVisible();
});

test('Mac: the yearly ＋ Add budget copies a bill every few months or a year, and the bill leaves the monthly Fixed budget', async ({ page }) => {
  await page.clock.setSystemTime(new Date('2027-04-20T10:00:00'));
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '30000000' });
  await page.goto('/bills/new');
  await page.getByLabel('Name', { exact: true }).fill('Academic fee');
  await page.getByLabel('Amount', { exact: true }).fill('12000000');
  await pickBillCategory(page, 'Tuition fees');
  await pickBillPaidFrom(page, 'BCA Tahapan');
  await page.getByLabel('Repeats').selectOption('yearly');
  await page.getByLabel('Month', { exact: true }).selectOption('7');
  await page.getByLabel('Due by').selectOption('10');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/bills$/);

  await page.goto('/budget');
  await expect(page.getByTestId('plan-bill-Academic fee')).toBeVisible();
  await switchPage(page).click();
  await page.getByTestId('yearly-add-budget').click();
  await page.getByRole('dialog', { name: 'Add a yearly budget' }).getByTestId('add-bill-Academic fee').click();
  const sheet = page.getByRole('dialog', { name: 'Tuition fees' });
  await expect(sheet.getByLabel('Amount', { exact: true })).toHaveValue('12.000.000');
  await expect(sheet.getByLabel('Every', { exact: true })).toHaveValue('yearly');
  await expect(sheet.getByLabel('Starts in')).toHaveValue('2027-07');
  await sheet.getByRole('button', { name: 'Save budget' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('yearly-plan-row-Tuition fees')).toContainText('12.000.000');
  await switchPage(page).click();
  await expect(page.getByTestId('plan-bill-Academic fee')).toHaveCount(0);
});
