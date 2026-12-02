import { expect, type Page, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { openAccount, openCard } from './accounts';
import { addTransaction } from './add-transaction';
import { setBudget } from './budget';
import { todayIn } from './today';

/*
 * Screenshots only, for checking the Chart shape setting (owner, 2 Dec 2026), the Net worth line's fade and the bars'
 * names and bubble (K1 + K4) against their mockups. Skipped unless MOCK_SHOTS is set; MOCK_SHOTS_OUT is where they go (a
 * folder and a name prefix). Invented figures.
 */
test.skip(!process.env.MOCK_SHOTS, 'screenshots for a mockup, run by hand');

const out = process.env.MOCK_SHOTS_OUT ?? 'test-results/chart-shape-';

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

async function quiet(page: Page) {
  for (const name of ['Install Expanses', 'Not backed up']) {
    const notice = page.getByRole('status').filter({ hasText: name }).getByRole('button', { name: 'Dismiss' });
    if (await notice.isVisible()) await notice.tap();
  }
}

/** The same screen by day and by night. */
async function shots(page: Page, name: string, tall = 844, act?: () => Promise<void>) {
  await quiet(page);
  await page.setViewportSize({ width: 390, height: tall });
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(600);
    if (act) await act();
    await page.screenshot({ path: `${out}${name}-${scheme}.png` });
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 390, height: 844 });
}

const SPENDING: [string, string, string][] = [
  ['Warung Padang Sari', 'Restaurants', '1310000'],
  ['Uang sekolah', 'Tuition fees', '2150000'],
  ['Belanja bulanan', 'Groceries', '1720000'],
  ['Isi bensin', 'Fuel cost', '930000'],
  ['Token listrik', 'Electricity', '640000'],
  ['Bioskop', 'Movies', '380000'],
  ['Apotek Sehat', 'Pharmacy', '270000'],
];

async function setUp(page: Page) {
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '31700000', opened: await todayIn(page, 190) });
  await openAccount(page, { subtype: 'savings', name: 'Tabungan Emas', balance: '12400000', opened: await todayIn(page, 130) });
  await openCard(page, { name: 'Mandala Platinum', bank: 'Bank Mandala', owed: '2600000' });
  await page.goto('/transactions');
  // A few months of pay and spending, so the Net worth chart has a shape.
  for (const back of [160, 125, 95, 64, 33]) {
    await addTransaction(page, { mode: 'Income', description: 'Gaji', paidWith: 'BCA Tahapan', category: 'Salary & wages', amount: '14200000', date: await todayIn(page, back) });
    await addTransaction(page, { description: 'Belanja bulanan', paidWith: 'BCA Tahapan', category: 'Groceries', amount: String(6_100_000 + back * 9_000), date: await todayIn(page, back - 3) });
  }
  for (const [what, category, amount] of SPENDING) await addTransaction(page, { description: what, paidWith: 'BCA Tahapan', category, amount });
  await page.goto('/budget');
  await setBudget(page, 'Groceries', '2500000');
  await setBudget(page, 'Restaurants', '1100000');
  await setBudget(page, 'Fuel cost', '1500000');
}

async function pick(page: Page, shape: 'pills' | 'thin') {
  await page.goto('/categories/colours');
  await page.getByTestId(`chart-shape-${shape}`).click();
  await expect(page.getByTestId(`chart-shape-${shape}`)).toHaveAttribute('aria-checked', 'true');
}

test('chart shape, by day and night, in both shapes', async ({ page }) => {
  test.setTimeout(900_000);
  mkdirSync(out.slice(0, out.lastIndexOf('/') + 1) || '.', { recursive: true });
  await setUp(page);

  for (const shape of ['pills', 'thin'] as const) {
    await pick(page, shape);
    await shots(page, `colours-${shape}`);

    await page.goto('/transactions');
    await page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: 'Expense' }).click();
    const chart = page.getByTestId('spending-report');
    await expect(chart.locator('svg[role="img"]').first()).toBeVisible();
    await shots(page, `cashflow-ring-${shape}`);
    await chart.getByRole('button', { name: 'Page 2 of 3: Against budget' }).click();
    await expect(chart.getByTestId('gauge-arc')).toBeVisible();
    await shots(page, `cashflow-gauge-${shape}`);
    await chart.getByRole('button', { name: 'Page 3 of 3: Over time' }).click();
    await expect(chart.getByTestId('trend-bars')).toBeVisible();
    await shots(page, `cashflow-bars-${shape}`);

    await page.goto('/budget');
    await expect(page.getByTestId('left-to-spend')).toBeVisible();
    await shots(page, `budget-${shape}`, 1100);

    await page.goto('/net-worth');
    const views = page.getByRole('group', { name: 'Chart view' });
    await views.getByRole('button', { name: 'Line' }).click();
    await expect(page.getByTestId('net-worth-line').first()).toBeVisible();
    await shots(page, `networth-line-${shape}`);
    await views.getByRole('button', { name: 'Bars' }).click();
    await expect(page.getByTestId('net-worth-bars')).toBeVisible();
    await shots(page, `networth-bars-${shape}`);
    // A month tapped: its bubble, the other months dimmed.
    const plot = page.getByTestId('net-worth-plot');
    await shots(page, `networth-bubble-${shape}`, 844, async () => {
      const scale = (await plot.boundingBox())!;
      await plot.tap({ position: { x: scale.width * 0.45, y: scale.height / 2 } });
      await expect(page.getByTestId('net-worth-bubble')).toBeVisible();
    });
  }
  await pick(page, 'pills');
});
