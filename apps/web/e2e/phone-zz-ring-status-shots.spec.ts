import { expect, type Page, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';
import { setBudget } from './budget';

/*
 * Screenshots only, for checking the ring shape setting (R2) and Budget's S3c colours against their mockups. Skipped
 * unless MOCK_SHOTS is set; MOCK_SHOTS_OUT is where they go (a folder and a name prefix). Invented figures.
 */
test.skip(!process.env.MOCK_SHOTS, 'screenshots for a mockup, run by hand');

const out = process.env.MOCK_SHOTS_OUT ?? 'test-results/ring-status-';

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
async function shots(page: Page, name: string, tall = 844) {
  await quiet(page);
  await page.setViewportSize({ width: 390, height: tall });
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${out}${name}-${scheme}.png` });
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 390, height: 844 });
}

const SPENDING: [string, string, string][] = [
  ['Warung Padang Sari', 'Restaurants', '3100000'],
  ['Uang sekolah', 'Tuition fees', '2350000'],
  ['Belanja bulanan', 'Groceries', '1950000'],
  ['Isi bensin', 'Fuel cost', '1650000'],
  ['Token listrik', 'Electricity', '1050000'],
  ['Bioskop', 'Movies', '880000'],
  ['Baju lebaran', 'Clothing', '790000'],
  ['Apotek Sehat', 'Pharmacy', '610000'],
  ['Premi jiwa', 'Life insurance', '480000'],
  ['Potong rambut', 'Grooming & haircuts', '420000'],
  ['Kado ulang tahun', 'Birthday', '310000'],
  ['Pajak motor', 'Motor vehicle tax', '210000'],
  ['Sedekah', 'Charity', '160000'],
];

test('ring shapes and budget colours, by day and night', async ({ page }) => {
  test.setTimeout(480_000);
  mkdirSync(out.slice(0, out.lastIndexOf('/') + 1) || '.', { recursive: true });
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '40000000' });
  await page.goto('/transactions');
  for (const [what, category, amount] of SPENDING) await addTransaction(page, { description: what, paidWith: 'BCA Tahapan', category, amount });

  await page.goto('/budget');
  await setBudget(page, 'Fuel cost', '1500000');
  await setBudget(page, 'Groceries', '2500000');
  await setBudget(page, 'Food & beverage', '3500000');
  await setBudget(page, 'Movies', '1000000');
  await setBudget(page, 'Tuition fees', '2500000');
  await page.reload();
  await expect(page.getByTestId('budget-boxes')).toBeVisible();
  await shots(page, 'budget-spending', 1100);

  await page.goto('/transactions');
  await page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: 'Expense' }).click();
  await expect(page.getByTestId('spending-report').locator('svg[role="img"]').first()).toBeVisible();
  await shots(page, 'cashflow-pills');
  await page.getByRole('button', { name: 'Against budget' }).click();
  await page.getByTestId('see-categories').click();
  await expect(page.getByTestId('report-row').first()).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await shots(page, 'cashflow-against-budget', 1300);

  await page.goto('/categories/colours');
  await expect(page.getByTestId('palette-preview')).toBeVisible();
  await shots(page, 'colours-pills', 1250);
  await page.getByTestId('ring-shape-thin').click();
  await shots(page, 'colours-thin', 1250);

  await page.goto('/transactions');
  await page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: 'Expense' }).click();
  await expect(page.getByTestId('spending-report').locator('svg[role="img"]').first()).toBeVisible();
  await shots(page, 'cashflow-thin');
});
