import { expect, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { pickBillCategory, pickBillPaidFrom, pickSinkingFund } from './bill-form';
import { peekBill } from './bills-desk';
import { openPlan } from './budget';

/*
 * A sinking fund in one place, the bill (owner, 4 Dec 2026, 2A 5A), on the Mac: a bill every year saving up in its own
 * fund, with Reserved, sits under the Plan's Set aside at what the fund puts aside this month; its peek says Reserved,
 * which budget page it is on, and offers ＋ Reserve. A bill every year with no fund is a row of the Yearly budget page,
 * opening the bill. Invented banks, names and figures: Health insurance 1.200.000 every March (fund in City Savings,
 * 500.000 reserved), Car tax 2.400.000 every January (no fund). Today 3 December 2026.
 *
 * MAC_FUND_SHOTS (a folder) saves the peek, the Plan and the Yearly page, light and dark.
 */

const SHOTS = process.env.MAC_FUND_SHOTS;
const shots = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/${name}-light.png` });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/${name}-dark.png` });
  await page.emulateMedia({ colorScheme: 'light' });
};

const HEALTH = 'Health insurance';
const CAR = 'Car tax';
const CITY = 'City Savings';

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
  await page.setViewportSize({ width: 1280, height: 900 });
});

async function yearlyBill(page: Page, o: { name: string; amount: string; category: string; month: string; fund?: string; reserved?: string }) {
  await page.goto('/bills/new');
  await page.getByLabel('Name', { exact: true }).fill(o.name);
  await page.getByLabel('Amount', { exact: true }).fill(o.amount);
  await pickBillCategory(page, o.category);
  await pickBillPaidFrom(page, 'Bank Contoh');
  await page.getByLabel('Repeats').selectOption('yearly');
  await page.getByLabel('Month', { exact: true }).selectOption(o.month);
  await page.getByLabel('Due by').selectOption('15');
  if (o.fund) await pickSinkingFund(page, o.fund);
  if (o.reserved) await page.getByTestId('fund-already-saved').fill(o.reserved);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/bills$/);
}

test('Mac: a bill with its own fund is under Plan › Set aside, its peek says Reserved; one with no fund is on the Yearly page', async ({ page }) => {
  await page.clock.setSystemTime(new Date('2026-12-03T10:00:00'));
  await openAccount(page, { subtype: 'savings', name: CITY, balance: '3000000', opened: '2026-11-01' });
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '10000000', opened: '2026-11-01' });
  await yearlyBill(page, { name: HEALTH, amount: '1200000', category: HEALTH, month: '3', fund: CITY, reserved: '500000' });
  await yearlyBill(page, { name: CAR, amount: '2400000', category: 'Motor vehicle tax', month: '1' });

  // The bill's peek, from March's table: its fund, Reserved, the Monthly budget line, and ＋ Reserve.
  const next = page.getByRole('button', { name: 'Next month' });
  await next.click();
  await expect(page.getByText('January 2027', { exact: true }).first()).toBeVisible();
  await next.click();
  await next.click();
  await expect(page.getByText('March 2027', { exact: true }).first()).toBeVisible();
  const peek = await peekBill(page, HEALTH);
  const fund = peek.getByTestId('peek-fund');
  await expect(fund).toContainText(CITY);
  await expect(fund.getByTestId('fund-line')).toHaveText('233.334 a month until March · on the Monthly budget');
  await expect(peek.getByTestId('peek-reserved')).toContainText('500.000');
  await shots(page, 'bill-peek-reserved');
  await fund.getByRole('button', { name: 'Reserve' }).click();
  const reserve = page.getByRole('dialog', { name: 'Reserve' });
  await expect(reserve).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(reserve).toHaveCount(0);

  // The bill with no fund, from January's table: paid whole in January, on the Yearly budget; no Reserved, no ＋ Reserve.
  await page.getByTestId('bill-peek').getByRole('button', { name: 'Close' }).click().catch(() => undefined);
  const previous = page.getByRole('button', { name: 'Previous month' });
  await previous.click();
  await previous.click();
  await expect(page.getByText('January 2027', { exact: true }).first()).toBeVisible();
  const car = await peekBill(page, CAR);
  await expect(car.getByTestId('peek-fund').getByTestId('fund-line')).toHaveText('Paid whole in January · on the Yearly budget');
  await expect(car.getByTestId('peek-reserved')).toHaveCount(0);
  await expect(car.getByTestId('peek-fund').getByRole('button', { name: 'Reserve' })).toHaveCount(0);

  // Plan: Health insurance under Set aside at 233.334, how it is set and where; neither bill in Fixed budget.
  await page.goto('/budget');
  await expect(page.getByRole('heading', { name: 'Monthly budget', exact: true })).toBeVisible();
  await openPlan(page);
  const row = page.getByTestId(`plan-set-aside-${HEALTH}`);
  await expect(row).toContainText('233.334');
  await expect(row).toContainText(`1.200.000 a year · ${CITY}`);
  await expect(page.getByTestId('set-aside-line')).toContainText('233.334');
  await expect(page.getByTestId(`plan-bill-${HEALTH}`)).toHaveCount(0);
  await expect(page.getByTestId(`plan-bill-${CAR}`)).toHaveCount(0);
  await expect(page.getByTestId(`plan-set-aside-${CAR}`)).toHaveCount(0);
  await page.getByTestId('budget-plan').scrollIntoViewIfNeeded();
  await shots(page, 'plan-set-aside');
  await row.click();
  await expect(page).toHaveURL(/\/bills\/[^/]+$/);

  // The Yearly budget page: Car tax its own row, in Spending and in its Plan; Health insurance is not there.
  await page.goto('/budget');
  await page.getByTestId('budget-page-switch').click();
  await expect(page.getByRole('heading', { name: 'Yearly budget', exact: true })).toBeVisible();
  // 2027, the year it is due in.
  await page.getByRole('button', { name: 'Next month' }).click();
  await expect(page.getByText(/^2027 · /).first()).toBeVisible();
  await expect(page.getByTestId(`yearly-row-${CAR}`)).toContainText('2.400.000');
  await expect(page.getByTestId(`yearly-plan-row-${CAR}`)).toContainText('2.400.000');
  await expect(page.getByTestId(`yearly-row-${HEALTH}`)).toHaveCount(0);
  await page.evaluate(() => window.scrollTo(0, 0));
  await shots(page, 'yearly-bill-row');
  // A bill's row opens its bill, not a budget sheet.
  await page.getByTestId(`yearly-row-${CAR}`).click();
  await expect(page).toHaveURL(/\/bills\/[^/]+$/);
  await expect(page.getByRole('dialog', { name: 'Motor vehicle tax' })).toHaveCount(0);
});
