import { expect, test } from '@playwright/test';
import { addPriced } from './asset-page';
import { openDrawers } from './drawers';

/*
 * A holding whose price is out of date keeps its row to one line: a small ↻ in the warning colour before the figure,
 * the figure itself in the ink, and no "Update price" under the name (owner, 27 Nov).
 */
test('by thumb: a holding with no fresh price shows ↻ before an ink figure, on one line', async ({ page }) => {
  // No world gold price can be read, so the bars stand at what they cost: a figure out of date.
  await page.route('https://api.frankfurter.dev/**', (route) => void route.abort());
  await addPriced(page, 'Gold bullion', 'Antam gold bars', [['2026-03-09', '10', '18000000']]);
  await openDrawers(page);

  const row = page.getByRole('link', { name: /^Antam gold bars/ }).first();
  await expect(row).toBeVisible();
  await expect(row.getByRole('img', { name: 'Price out of date' })).toBeVisible();
  await expect(row).not.toContainText('Update price');
  // The figure is in the page's ink; only the ↻ wears the warning.
  const ink = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ph-ink').trim());
  const figure = row.getByTestId('stale-mark').locator('xpath=..');
  const color = await figure.evaluate((node) => getComputedStyle(node).color);
  const inkColor = await page.evaluate((value) => {
    const probe = document.createElement('span');
    probe.style.color = value;
    document.body.append(probe);
    const read = getComputedStyle(probe).color;
    probe.remove();
    return read;
  }, ink);
  expect(color).toBe(inkColor);
});
