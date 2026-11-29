import { expect, type Locator, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addGoal, goalCard } from './set-aside';

/*
 * One sheet look (owner, 28 Nov 2026, Apple check 4b): ✕ at the left in a round button, the title in the middle, ✓ at the
 * right; every phone sheet pulls down to close, and one holding something typed asks Discard changes first. Every figure
 * and name is invented.
 */

test.describe.configure({ timeout: 180_000 });

/** Drags a sheet down by its grabber, as a finger does, by `distance` px. */
async function pullDown(page: Page, sheet: Locator, distance: number) {
  const grab = sheet.getByTestId('sheet-drag');
  const box = (await grab.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + 6;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= 8; step += 1) await page.mouse.move(x, y + (distance * step) / 8, { steps: 2 });
  await page.mouse.up();
}

async function monthlySheet(page: Page) {
  await openAccount(page, { subtype: 'bank', name: 'Bank Cempaka', balance: '40000000' });
  await addGoal(page, 'Hajj fund', '84000000', '2029-08-31');
  const goal = await goalCard(page, 'Hajj fund');
  await goal.getByRole('button', { name: 'Monthly', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Monthly' });
  await expect(sheet).toBeVisible();
  return sheet;
}

test('the header: ✕ at the left, the title centred, ✓ at the right, both round', async ({ page }) => {
  const sheet = await monthlySheet(page);
  const close = (await sheet.getByRole('button', { name: 'Close' }).boundingBox())!;
  const save = (await sheet.getByRole('button', { name: 'Save' }).boundingBox())!;
  const title = (await sheet.getByRole('heading', { name: 'Monthly' }).boundingBox())!;
  const panel = (await sheet.boundingBox())!;
  expect(close.x).toBeLessThan(title.x);
  expect(save.x).toBeGreaterThan(title.x + title.width);
  // Centred on the sheet, to a pixel or two.
  expect(Math.abs(title.x + title.width / 2 - (panel.x + panel.width / 2))).toBeLessThan(2);
  await expect(sheet.getByRole('button', { name: 'Close' })).toHaveCSS('border-radius', /px/);
  expect(close.width).toBe(44);
  await expect(sheet.getByRole('heading', { name: 'Monthly' })).toHaveCSS('font-size', '17px');
  await expect(sheet.getByRole('heading', { name: 'Monthly' })).toHaveCSS('font-weight', '600');
});

test('pulled down with nothing typed, a sheet closes; let go early, it stays', async ({ page }) => {
  const sheet = await monthlySheet(page);
  await pullDown(page, sheet, 40);
  await expect(sheet).toBeVisible();
  await pullDown(page, sheet, 260);
  await expect(sheet).toHaveCount(0);
});

test('with something typed, closing asks: Keep editing keeps the figure, Discard changes closes', async ({ page }) => {
  const sheet = await monthlySheet(page);
  await sheet.getByLabel('Each month').fill('2500000');

  // ✕ asks.
  await sheet.getByRole('button', { name: 'Close' }).click();
  const ask = page.getByTestId('discard-changes-menu');
  await expect(ask).toBeVisible();
  await expect(ask.getByRole('button', { name: 'Discard changes' })).toHaveCSS('color', /rgb/);
  await ask.getByRole('button', { name: 'Keep editing' }).click();
  await expect(ask).toHaveCount(0);
  await expect(sheet.getByLabel('Each month')).toHaveValue(/2[.,]500[.,]000/);

  // Pulling down asks too; Escape answers the ask, not the sheet.
  await pullDown(page, sheet, 260);
  await expect(ask).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(ask).toHaveCount(0);
  await expect(sheet).toBeVisible();

  // Discard changes closes the sheet and saves nothing.
  await sheet.getByRole('button', { name: 'Close' }).click();
  await ask.getByRole('button', { name: 'Discard changes' }).click();
  await expect(sheet).toHaveCount(0);
  await page.getByTestId('goal-page').getByRole('button', { name: 'Monthly', exact: true }).click();
  await expect(sheet.getByLabel('Each month')).not.toHaveValue(/2[.,]500[.,]000/);
});
