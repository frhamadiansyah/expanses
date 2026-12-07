import { expect, type Locator, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';
import { pickBillCategory, pickBillPaidFrom } from './bill-form';
import { budgetTab, setBudget } from './budget';

/*
 * Left to spend, J2 + V4b (owner, 2 Dec 2026): Budget › Spending's top card is the gauge Cashflow's Against budget draws,
 * ‹ month › at its top (M2), and Left to spend = Budgeted − Spent − Bills still to pay. A bill paid for less leaves the
 * difference in Left to spend. The Essential · Lifestyle · Debts & savings box is gone from Spending.
 *
 * Invented month, December 2026: Groceries budget 5.000.000 and Utilities 2.000.000; bills Electricity 1.000.000 (the
 * 1st), Mobile phone 300.000 (the 8th) and Internet provider 700.000 (the 18th).
 * - 2 Dec: nothing spent or paid: 7.000.000 − 0 − 2.000.000 = 5.000.000 left, the stripes large.
 * - 10 Dec: groceries 1.000.000, Electricity paid 1.000.000, the phone paid only 200.000:
 *   7.000.000 − 2.200.000 − 700.000 = 4.100.000.
 * - Then 4.500.000 more on groceries: 6.700.000 spent + 700.000 to pay = 400.000 over.
 * - 5 Jan 2027, December looked back on: a past month counts no bills to pay, 7.000.000 − 6.700.000 = 300.000.
 *
 * LTS_SHOTS (a folder) saves the screens, light and dark, Pills and Thin.
 */

const SHOTS = process.env.LTS_SHOTS;
const at = (day: string) => new Date(`${day}T12:00:00`);
const rp = (figure: string) => new RegExp(`^Rp\\s?${figure.replace(/\./g, '\\.')}$`);

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

async function dismissBanners(page: Page) {
  const dismiss = page.getByRole('button', { name: /^Dismiss/ });
  await dismiss.first().waitFor({ timeout: 3_000 }).catch(() => undefined);
  for (let i = 0; i < 4 && (await dismiss.count()) > 0; i += 1) await dismiss.first().click();
}

async function addBill(page: Page, name: string, amount: string, category: string, day: string) {
  await page.goto('/bills/new');
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Amount', { exact: true }).fill(amount);
  await pickBillCategory(page, category);
  await pickBillPaidFrom(page, 'BCA Tahapan');
  await page.getByLabel('Bill date').selectOption(day);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/\/bills$/);
}

async function payBill(page: Page, name: string, amount?: string) {
  await page.goto('/bills');
  await page.getByTestId('bill-row').filter({ hasText: name }).first().click();
  await page.getByRole('group', { name: 'Actions' }).getByRole('button', { name: 'Pay', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: `Pay ${name}` });
  if (amount) await sheet.getByLabel('What it came to').fill(amount);
  await sheet.getByRole('button', { name: 'Record payment' }).click();
  await expect(page.getByTestId('just-paid')).toBeVisible();
}

/** The three figures under the arc, by their labels. */
const under = (scope: Locator, label: string) => scope.locator('div.flex-1', { has: scope.page().locator(`span:text-is("${label}")`) }).locator('b');

async function spending(page: Page) {
  await page.goto('/budget');
  await dismissBanners(page);
  const card = page.getByTestId('left-to-spend');
  await expect(card).toBeVisible();
  return card;
}

async function shoot(page: Page, card: Locator, name: string) {
  if (!SHOTS) return;
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

/** Light, dark, and Thin, of the screen as it is. */
async function shootAll(page: Page, name: string) {
  if (!SHOTS) return;
  let card = await spending(page);
  await shoot(page, card, `${name}-pills-light`);
  await page.emulateMedia({ colorScheme: 'dark' });
  await shoot(page, card, `${name}-pills-dark`);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.evaluate(() => localStorage.setItem('expanses.ring-shape', 'thin'));
  card = await spending(page);
  await shoot(page, card, `${name}-thin-light`);
  await page.emulateMedia({ colorScheme: 'dark' });
  await shoot(page, card, `${name}-thin-dark`);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.evaluate(() => localStorage.removeItem('expanses.ring-shape'));
}

test('by thumb: the Left to spend gauge takes off the bills still to pay, a cheaper bill’s difference joins it, over budget past a tick', async ({ page }) => {
  test.setTimeout(300_000);
  await page.clock.setSystemTime(at('2026-12-02'));
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '30000000' });
  await addBill(page, 'Electricity', '1000000', 'Electricity', '1');
  await addBill(page, 'Mobile phone', '300000', 'Mobile phone', '8');
  await addBill(page, 'Internet provider', '700000', 'Internet provider', '18');
  await page.goto('/budget');
  await setBudget(page, 'Groceries', '5000000');
  await setBudget(page, 'Utilities', '2000000');

  // 2 Dec: all three bills still to pay, nothing spent.
  let card = await spending(page);
  const gauge = card.getByTestId('budget-gauge');
  await expect(card.getByTestId('gauge-figure')).toHaveText(rp('5.000.000'));
  await expect(gauge).toHaveAttribute('aria-label', /^Rp\s?5\.000\.000 left to spend for 30 days, Rp\s?2\.000\.000 of bills still to pay$/);
  await expect(under(card, 'Budgeted')).toHaveText(rp('7.000.000'));
  await expect(under(card, 'Spent')).toHaveText(rp('0'));
  await expect(under(card, 'Bills to pay')).toHaveText(rp('2.000.000'));
  await expect(card.getByTestId('gauge-words')).toHaveText('Left to spend for 30 days');
  // Green, then the bills' stripes; nothing spent, so no solid grey. No key.
  await expect(card.locator('[data-piece="left"]')).toHaveCount(1);
  await expect(card.locator('[data-piece="bills"]')).toHaveCount(1);
  await expect(card.locator('[data-piece="spent"]')).toHaveCount(0);
  await expect(card.getByTestId('gauge-knob')).toHaveCount(1);
  // Pills: the grey is round at both its ends, after the gap as at the arc's right end (owner, 3 Dec 2026), and the
  // bills' stripes are drawn, each at the same angle to the band (owner, 5 Dec 2026, option 1).
  await expect(card.getByTestId('gauge-end-gap')).toHaveCount(1);
  await expect(card.getByTestId('gauge-end-end')).toHaveCount(1);
  await expect(card.getByTestId('gauge-stripes-bills')).toHaveCount(1);
  // The month at the top of the gauge's card (M2), and no split box on Spending.
  const month = card.getByTestId('budget-month');
  await expect(month).toHaveText('December 2026');
  const cardBox = (await card.boundingBox())!;
  const monthBox = (await month.boundingBox())!;
  expect(monthBox.y).toBeGreaterThan(cardBox.y);
  expect(monthBox.y).toBeLessThan((await gauge.boundingBox())!.y);
  await expect(page.getByTestId('needs-box')).toHaveCount(0);
  await expect(page.getByText('Essential · Lifestyle', { exact: false })).toHaveCount(0);
  await shootAll(page, 'early-month');

  // 10 Dec: groceries, Electricity paid as planned, the phone for only 200.000.
  await page.clock.setSystemTime(at('2026-12-10'));
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Pasar pagi', paidWith: 'BCA Tahapan', category: 'Groceries', amount: '1000000' });
  await payBill(page, 'Electricity');
  await payBill(page, 'Mobile phone', '200000');
  card = await spending(page);
  await expect(card.getByTestId('gauge-figure')).toHaveText(rp('4.100.000'));
  await expect(card.getByTestId('budget-gauge')).toHaveAttribute('aria-label', /^Rp\s?4\.100\.000 left to spend for 22 days, Rp\s?700\.000 of bills still to pay$/);
  await expect(under(card, 'Budgeted')).toHaveText(rp('7.000.000'));
  await expect(under(card, 'Spent')).toHaveText(rp('2.200.000'));
  await expect(under(card, 'Bills to pay')).toHaveText(rp('700.000'));
  await expect(card.getByTestId('gauge-words')).toHaveText('Left to spend for 22 days');
  await expect(card.locator('[data-piece="spent"]')).toHaveCount(1);
  await shootAll(page, 'mid-month-cheaper-bill');

  // ‹ › step the month inside the card; Plan has no month.
  await card.getByRole('button', { name: 'Previous month' }).tap();
  await expect(card.getByTestId('budget-month')).toHaveText('November 2026');
  await card.getByRole('button', { name: 'Next month' }).tap();
  await expect(card.getByTestId('budget-month')).toHaveText('December 2026');
  await expect(card.getByTestId('gauge-figure')).toHaveText(rp('4.100.000'));
  await budgetTab(page, 'Plan');
  await expect(page.getByTestId('budget-month')).toHaveCount(0);
  await expect(page.getByTestId('left-to-spend')).toHaveCount(0);
  await budgetTab(page, 'Spending');

  // Cashflow › Expense › Against budget: the same gauge, the same figures.
  await page.goto('/transactions');
  await page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: 'Expense' }).click();
  await page.getByRole('button', { name: 'Against budget' }).click();
  const report = page.getByTestId('spending-report');
  await expect(report.getByTestId('gauge-figure')).toHaveText(rp('4.100.000'));
  await expect(under(report, 'Budgeted')).toHaveText(rp('7.000.000'));
  await expect(under(report, 'Spent')).toHaveText(rp('2.200.000'));
  await expect(under(report, 'Bills to pay')).toHaveText(rp('700.000'));
  await expect(report.locator('[data-piece="bills"]')).toHaveCount(1);
  await expect(report.getByTestId('budget-gauge')).toBeInViewport({ ratio: 1 });
  await page.waitForTimeout(600);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/cashflow-against-budget.png` });

  // Over budget: the part over at the left end past a tick, plain ink, no green.
  await addTransaction(page, { description: 'Belanja bulanan', paidWith: 'BCA Tahapan', category: 'Groceries', amount: '4500000' });
  card = await spending(page);
  await expect(card.getByTestId('budget-gauge')).toHaveAttribute('aria-label', /^Over budget by Rp\s?400\.000$/);
  await expect(card.getByTestId('gauge-figure')).toHaveText(/^\u2212Rp\s?400\.000$/);
  await expect(card.locator('[data-piece="past"]')).toHaveCount(1);
  await expect(card.locator('[data-piece="left"]')).toHaveCount(0);
  await expect(card.getByTestId('gauge-knob')).toHaveCount(0);
  const ink = await page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--ph-ink)';
    document.body.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  });
  expect(await card.getByTestId('gauge-figure').evaluate((el) => getComputedStyle(el).fill)).toBe(ink);
  await shootAll(page, 'over-budget');

  // A month already over counts no bills still to pay (owner, 2 Dec 2026): on 5 January, December is Budgeted − Spent,
  // the internet's 700.000 never paid not taken off.
  await page.clock.setSystemTime(at('2027-01-05'));
  card = await spending(page);
  await card.getByRole('button', { name: 'Previous month' }).tap();
  await expect(card.getByTestId('budget-month')).toHaveText('December 2026');
  await expect(card.getByTestId('gauge-figure')).toHaveText(rp('300.000'));
  await expect(card.getByTestId('budget-gauge')).toHaveAttribute('aria-label', /^Rp\s?300\.000 left to spend$/);
  await expect(card.locator('[data-piece="bills"]')).toHaveCount(0);
  await expect(under(card, 'Bills to pay')).toHaveText(rp('0'));
  await expect(card.getByTestId('gauge-words')).toHaveText('Left to spend');
});
