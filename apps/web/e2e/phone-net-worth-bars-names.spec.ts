import { expect, test } from '@playwright/test';
import { openAccount, openCard } from './accounts';

/*
 * Net worth › Bars without a key (owner, 2 Dec 2026, K1 + K4): the newest stack names its own parts beside it, each in
 * its colour; a tap on a month floats a bubble over the chart with the month's figure and its parts, the other months
 * dimmed, and a tap anywhere else closes it. Invented figures.
 */
test('by thumb: names beside the newest stack, a tap floats the month in a bubble, a tap away closes it', async ({ page }) => {
  test.setTimeout(180_000);
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '46000000' });
  await openCard(page, { name: 'Mandala Platinum', bank: 'Bank Mandala', owed: '3400000' });

  await page.goto('/net-worth');
  await page.getByRole('group', { name: 'Chart view' }).getByRole('button', { name: 'Bars' }).click();
  const bars = page.getByTestId('net-worth-bars');
  await expect(bars).toBeVisible();

  // No key under the drawing; the newest stack names what it holds, nothing it does not.
  await expect(page.getByTestId('net-worth-bars-key')).toHaveCount(0);
  const names = page.getByTestId('net-worth-bars-names');
  await expect(names.locator('text')).toHaveCount(2);
  await expect(names.locator('text[data-key="liquid"]')).toHaveText('Cash & equivalents');
  await expect(names.locator('text[data-key="credit_card"]')).toHaveText('Credit card');
  // Each name in its part's colour, and inside the drawing.
  const svg = (await bars.boundingBox())!;
  for (const key of ['liquid', 'credit_card']) {
    const name = names.locator(`text[data-key="${key}"]`);
    const block = bars.locator(`rect[data-key="${key}"]`).last();
    expect(await name.evaluate((el) => getComputedStyle(el).fill)).toBe(await block.evaluate((el) => getComputedStyle(el).fill));
    const at = (await name.boundingBox())!;
    expect(at.x + at.width).toBeLessThanOrEqual(svg.x + svg.width + 0.5);
  }

  // A tap on the newest month: the bubble with its figure and parts, the debt with a minus.
  await expect(page.getByTestId('net-worth-bubble')).toHaveCount(0);
  const plot = page.getByTestId('net-worth-plot');
  const scale = (await plot.boundingBox())!;
  await plot.tap({ position: { x: scale.width - 40, y: scale.height / 2 } });
  const bubble = page.getByTestId('net-worth-bubble');
  await expect(bubble).toBeVisible();
  await expect(page.getByTestId('net-worth-bubble-title')).toContainText('Rp 42.600.000');
  await expect(bubble.locator('[data-key="liquid"]')).toContainText('46.000.000');
  await expect(bubble.locator('[data-key="credit_card"]')).toContainText('−3.400.000');
  // It stays inside the card.
  const card = (await page.getByTestId('chart-box').boundingBox())!;
  const floated = (await bubble.boundingBox())!;
  expect(floated.x).toBeGreaterThanOrEqual(card.x - 0.5);
  expect(floated.x + floated.width).toBeLessThanOrEqual(card.x + card.width + 0.5);

  // A tap anywhere else closes it.
  await page.getByTestId('net-worth').tap();
  await expect(bubble).toHaveCount(0);
});
