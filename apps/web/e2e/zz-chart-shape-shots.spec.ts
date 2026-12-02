import { expect, type Page, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { openAccount, openCard } from './accounts';
import { addTransaction } from './add-transaction';
import { setBudget } from './budget';
import { todayIn } from './today';

/*
 * Screenshots only: the Mac's wide layout in each chart shape (owner, 2 Dec 2026) — Budget, Cashflow and Net worth.
 * Skipped unless MOCK_SHOTS is set; MOCK_SHOTS_OUT is where they go. Invented figures.
 */
test.skip(!process.env.MOCK_SHOTS, 'screenshots for a mockup, run by hand');

const out = process.env.MOCK_SHOTS_OUT ?? 'test-results/chart-shape-';

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

async function pick(page: Page, shape: 'pills' | 'thin') {
  await page.goto('/categories/colours');
  await page.getByTestId(`chart-shape-${shape}`).click();
  await expect(page.getByTestId(`chart-shape-${shape}`)).toHaveAttribute('aria-checked', 'true');
}

test('wide: Budget, Cashflow and Net worth in each chart shape', async ({ page }) => {
  test.setTimeout(600_000);
  mkdirSync(out.slice(0, out.lastIndexOf('/') + 1) || '.', { recursive: true });
  await page.setViewportSize({ width: 1280, height: 860 });
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '31700000', opened: await todayIn(page, 160) });
  await openCard(page, { name: 'Mandala Platinum', bank: 'Bank Mandala', owed: '2600000' });
  await page.goto('/transactions');
  for (const back of [125, 95, 64, 33]) {
    await addTransaction(page, { mode: 'Income', description: 'Gaji', paidWith: 'BCA Tahapan', category: 'Salary & wages', amount: '14200000', date: await todayIn(page, back) });
    await addTransaction(page, { description: 'Belanja bulanan', paidWith: 'BCA Tahapan', category: 'Groceries', amount: String(6_100_000 + back * 9_000), date: await todayIn(page, back - 3) });
  }
  for (const [what, category, amount] of [
    ['Warung Padang Sari', 'Restaurants', '1310000'],
    ['Belanja bulanan', 'Groceries', '1720000'],
    ['Isi bensin', 'Fuel cost', '930000'],
    ['Token listrik', 'Electricity', '640000'],
  ] as const)
    await addTransaction(page, { description: what, paidWith: 'BCA Tahapan', category, amount });
  await page.goto('/budget');
  await setBudget(page, 'Groceries', '2500000');
  await setBudget(page, 'Restaurants', '1100000');

  for (const shape of ['pills', 'thin'] as const) {
    await pick(page, shape);
    await page.goto('/budget');
    await expect(page.getByTestId('left-to-spend')).toBeVisible();
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${out}mac-budget-${shape}.png` });
    await page.goto('/transactions');
    await page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: 'Expense' }).click();
    await expect(page.getByTestId('spending-report').locator('svg[role="img"]').first()).toBeVisible();
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${out}mac-cashflow-${shape}.png` });
    await page.goto('/net-worth');
    await page.getByRole('group', { name: 'Chart view' }).getByRole('button', { name: 'Bars' }).click();
    await expect(page.getByTestId('net-worth-bars')).toBeVisible();
    const plot = page.getByTestId('net-worth-plot');
    const scale = (await plot.boundingBox())!;
    await page.mouse.move(scale.x + scale.width * 0.6, scale.y + scale.height / 2);
    await expect(page.getByTestId('net-worth-bubble')).toBeVisible();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}mac-networth-${shape}.png` });
  }
  await pick(page, 'pills');
});
