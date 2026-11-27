import { expect, type Locator, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addEstimated } from './asset-page';
import { openDrawer } from './drawers';

/*
 * A line under a parent and between the rows under it (owner, 27 Nov): on the Net worth tree and the Assets list, each
 * child has a hairline above it, the first child's included, starting where the child's name starts — so the lines
 * under one parent are all the same length — while the lines between parents stay as wide as before.
 */

/** Where a row's own hairline starts and ends, and where its name starts. */
async function lineOf(row: Locator) {
  const line = (await row.getByTestId('row-line').first().boundingBox())!;
  return { left: line.x, right: line.x + line.width };
}
async function nameLeft(page: Page, row: Locator, name: string) {
  return (await row.getByText(name, { exact: true }).first().boundingBox())!.x;
}

test.beforeEach(async ({ page }) => {
  await page.route('https://api.frankfurter.dev/**', (route) => void route.abort());
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '9000000' });
  await openAccount(page, { subtype: 'bank', name: 'Mandiri Tabungan', balance: '4000000' });
  await addEstimated(page, 'Electronics', 'Laptop', '2024-01-05', '22000000', '14000000');
  await addEstimated(page, 'Electronics', 'Camera', '2024-02-05', '9000000', '7000000');
});

test('by thumb: the Assets list draws a line under an open kind and between its rows, from the names', async ({ page }) => {
  await page.goto('/net-worth/assets');
  await openDrawer(page, 'Electronics');
  const laptop = page.getByRole('link', { name: /^Laptop/ }).first();
  const camera = page.getByRole('link', { name: /^Camera/ }).first();
  const [first, second] = [await lineOf(camera), await lineOf(laptop)].sort((a, b) => a.left - b.left);
  // Both rows carry a line — the first one's is the line under the kind — and the two are the same length.
  expect(Math.abs(first!.left - second!.left)).toBeLessThan(1);
  expect(Math.abs(first!.right - second!.right)).toBeLessThan(1);
  expect(Math.abs(first!.left - (await nameLeft(page, laptop, 'Laptop')))).toBeLessThan(1.5);
});

test('by thumb: the Net worth tree draws a line under an open section and kind and between their rows', async ({ page }) => {
  await page.goto('/net-worth');
  const cash = page.getByTestId('type-drawer-section-liquid');
  await cash.click();
  await expect(cash).toHaveAttribute('aria-expanded', 'true');
  const kinds = page.getByTestId('sheet-section-liquid').locator('[data-testid^="type-drawer-"]');
  const kind = kinds.first();
  await kind.click();
  await expect(kind).toHaveAttribute('aria-expanded', 'true');

  // The kind under its section: a line from where its name starts.
  const kindBox = kind.locator('xpath=..');
  const kindLine = await lineOf(kindBox);
  const kindName = (await kind.locator('span.line-clamp-2').boundingBox())!.x;
  expect(Math.abs(kindLine.left - kindName)).toBeLessThan(1.5);

  // The accounts under the kind: a line above each, the first's included, all one length, from where the names start.
  const rows = page.getByTestId('sheet-section-liquid').getByRole('link').filter({ hasText: /BCA Tahapan|Mandiri Tabungan/ });
  await expect(rows).toHaveCount(2);
  const lines = [await lineOf(rows.nth(0)), await lineOf(rows.nth(1))];
  expect(Math.abs(lines[0]!.left - lines[1]!.left)).toBeLessThan(1);
  expect(Math.abs(lines[0]!.right - lines[1]!.right)).toBeLessThan(1);
  expect(Math.abs(lines[0]!.left - (await nameLeft(page, rows.nth(0), (await rows.nth(0).innerText()).includes('BCA') ? 'BCA Tahapan' : 'Mandiri Tabungan')))).toBeLessThan(1.5);
  // The next section, a parent, keeps its wide line: it starts left of every child's.
  const next = page.locator('[data-testid^="type-drawer-section-"]').nth(1);
  if ((await next.count()) > 0) expect((await lineOf(next.locator('xpath=..'))).left).toBeLessThan(kindLine.left);
});
