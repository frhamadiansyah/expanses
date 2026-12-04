import { expect, type Locator, type Page, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';
import { pickBillCategory, pickBillPaidFrom } from './bill-form';
import { setBudget } from './budget';

/*
 * Screenshots only, for checking the Left to spend gauge's round ends and the bills' stripes (owner, 3 Dec 2026) against
 * the V4b mockup. Skipped unless GAUGE_SHOTS is set: a folder and a name prefix (e.g. /tmp/gauge/before-). Each state is
 * shot light and dark, Pills and Thin: the whole gauge, and close-ups of its right end and of the stripes.
 *
 * Invented month, December 2026: Groceries 5.000.000 and Utilities 2.000.000 budgeted; one bill, Internet provider
 * 700.000 on the 18th.
 */
test.skip(!process.env.GAUGE_SHOTS, 'screenshots for a mockup, run by hand');

const out = process.env.GAUGE_SHOTS ?? 'test-results/gauge-';
const at = (day: string) => new Date(`${day}T12:00:00`);

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

async function quiet(page: Page) {
  const dismiss = page.getByRole('button', { name: /^Dismiss/ });
  await dismiss.first().waitFor({ timeout: 3_000 }).catch(() => undefined);
  for (let i = 0; i < 4 && (await dismiss.count()) > 0; i += 1) await dismiss.first().click();
}

async function spending(page: Page): Promise<Locator> {
  await page.goto('/budget');
  await quiet(page);
  const card = page.getByTestId('left-to-spend');
  await expect(card).toBeVisible();
  return card.getByTestId('budget-gauge');
}

/** The whole gauge, then its right end and the middle of its top right (where the stripes are), each zoomed in. */
async function shoot(page: Page, gauge: Locator, name: string) {
  await gauge.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await gauge.screenshot({ path: `${out}${name}.png` });
  const box = (await gauge.boundingBox())!;
  const s = box.width / 320;
  await page.screenshot({ path: `${out}${name}-end.png`, clip: { x: box.x + 248 * s, y: box.y + 110 * s, width: 44 * s, height: 56 * s } });
  await page.screenshot({ path: `${out}${name}-top.png`, clip: { x: box.x + 150 * s, y: box.y + 20 * s, width: 140 * s, height: 110 * s } });
}

async function shootAll(page: Page, name: string, where: (page: Page) => Promise<Locator> = spending) {
  for (const shape of ['pills', 'thin'] as const) {
    await page.evaluate((s) => (s === 'thin' ? localStorage.setItem('expanses.ring-shape', 'thin') : localStorage.removeItem('expanses.ring-shape')), shape);
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      const gauge = await where(page);
      await shoot(page, gauge, `${name}-${shape}-${scheme}`);
    }
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await page.evaluate(() => localStorage.removeItem('expanses.ring-shape'));
}

async function againstBudget(page: Page): Promise<Locator> {
  await page.goto('/transactions');
  await quiet(page);
  await page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: 'Expense' }).click();
  await page.getByRole('button', { name: 'Against budget' }).click();
  const gauge = page.getByTestId('spending-report').getByTestId('budget-gauge');
  await expect(gauge).toBeVisible();
  await page.waitForTimeout(600);
  return gauge;
}

test('the gauge’s ends and stripes, in every state, light and dark, Pills and Thin', async ({ page }) => {
  test.setTimeout(600_000);
  mkdirSync(out.slice(0, out.lastIndexOf('/') + 1) || '.', { recursive: true });
  await page.clock.setSystemTime(at('2026-12-10'));
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '30000000' });
  await page.goto('/bills/new');
  await page.getByLabel('Name', { exact: true }).fill('Internet provider');
  await page.getByLabel('Amount', { exact: true }).fill('700000');
  await pickBillCategory(page, 'Internet provider');
  await pickBillPaidFrom(page, 'BCA Tahapan');
  await page.getByLabel('Bill date').selectOption('18');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/\/bills$/);
  await page.goto('/budget');
  await setBudget(page, 'Groceries', '5000000');
  await setBudget(page, 'Utilities', '2000000');
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Pasar pagi', paidWith: 'BCA Tahapan', category: 'Groceries', amount: '1500000' });

  // Left, bills to pay, spent to the right end.
  await shootAll(page, 'bills-spent');
  await shootAll(page, 'cashflow', againstBudget);

  // The bill paid: no bills to pay.
  await page.goto('/bills');
  await page.getByTestId('bill-row').filter({ hasText: 'Internet provider' }).first().click();
  await page.getByRole('group', { name: 'Actions' }).getByRole('button', { name: 'Pay', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Pay Internet provider' });
  await sheet.getByRole('button', { name: 'Record payment' }).click();
  await expect(page.getByTestId('just-paid')).toBeVisible();
  await shootAll(page, 'no-bills');

  // Everything spent, nothing left.
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Belanja bulanan', paidWith: 'BCA Tahapan', category: 'Groceries', amount: '4800000' });
  await shootAll(page, 'only-spent');

  // Over budget (O1).
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Belanja lagi', paidWith: 'BCA Tahapan', category: 'Groceries', amount: '900000' });
  await shootAll(page, 'over');
});
