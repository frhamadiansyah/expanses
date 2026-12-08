import { expect, test } from '@playwright/test';
import { addEstimated, addPriced, openAsset, typePrice } from './asset-page';

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

// Invented figures: gold bought and priced by hand, a laptop valued by an estimate.
test('the Assets total says what the investments gained, and its line opens Gain and loss: each holding, and things apart', async ({ page }, info) => {
  await page.route('https://api.frankfurter.dev/**', (route) => void route.abort());
  await addPriced(page, 'Gold bullion', 'Antam gold bars', [['2025-04-14', '10', '17400000']]);
  await openAsset(page, 'Antam gold bars');
  await typePrice(page, '2396000');
  await addEstimated(page, 'Electronics', 'Laptop', '2024-02-07', '21000000', '13500000');

  await page.goto('/net-worth/assets');
  // Gold alone: 23.960.000 against 17.400.000 put in. The laptop's loss is in nothing here.
  const line = page.getByTestId('assets-gain-line');
  await expect(line).toHaveText('▲ Rp 6.560.000 (37,7%) gain ›');
  if (info.project.name === 'phone') await page.screenshot({ path: process.env.ASSETS_SHOT ?? 'test-results/assets-gain.png' });
  await line.click();

  await expect(page.getByRole('heading', { name: 'Gain and loss' })).toBeVisible();
  const total = page.getByTestId('gain-total');
  await expect(total).toHaveAttribute('data-tone', 'gain');
  await expect(total).toContainText('Gain, held now');
  await expect(total).toContainText('Rp 6.560.000');
  await expect(total).toContainText('+37,7% on Rp 17.400.000 put in');
  await expect(total).toContainText('Rp 23.960.000');
  await expect(page.getByTestId('gain-' + (await idOf(page, 'Antam gold bars')))).toHaveText('+Rp 6.560.000+37,7%');
  await expect(page.getByText('Now Rp 23.960.000')).toBeVisible();
  await expect(page.getByText('Other assets', { exact: true })).toBeVisible();
  await expect(page.getByText('Cost Rp 21.000.000')).toBeVisible();
  await expect(page.getByText('Valued by an estimate, not by a market, so not in the total above.')).toBeVisible();
  if (info.project.name === 'phone') await page.screenshot({ path: process.env.GAIN_SHOT ?? 'test-results/gain-loss.png', fullPage: true });

  // A row opens the holding's own page.
  await page.getByRole('link', { name: /^Antam gold bars/ }).click();
  await expect(page.getByText('Value now')).toBeVisible();
});

const idOf = async (page: import('@playwright/test').Page, name: string) => {
  const href = await page.getByRole('link', { name: new RegExp(`^${name}`) }).getAttribute('href');
  return href!.split('/').pop()!;
};
