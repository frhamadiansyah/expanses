import { expect, type Locator, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addEstimated } from './asset-page';
import { openDrawers } from './drawers';

/*
 * A line under a parent and between the rows under it (owner, 27 Nov): on the Net worth tree and the Assets list, each
 * child has a hairline above it, the first child's included, while the lines between parents stay as wide as before.
 * The line between children starts where the child's name starts; the one directly under the open parent — the first
 * child's — starts at the parent's name (owner, 28 Nov 2026: "wider, up until the parent Cash 'C'").
 * Invented figures.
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
  await addEstimated(page, 'Electronics', 'Phone', '2024-03-05', '12000000', '8000000');
});

/** A kind's rows on the Assets list, top to bottom: each one's line, and where its name starts. */
async function kindRows(page: Page, names: readonly string[]) {
  const rows = await Promise.all(
    names.map(async (name) => {
      const row = page.getByRole('link', { name: new RegExp(`^${name}`) }).first();
      return { name, row, y: (await row.boundingBox())!.y, line: await lineOf(row), nameX: await nameLeft(page, row, name) };
    }),
  );
  return rows.sort((a, b) => a.y - b.y);
}

/** The open drawer a row sits under: the last drawer above it. */
async function drawerAbove(page: Page, name: string): Promise<Locator> {
  const rowTop = (await page.getByRole('link', { name: new RegExp(`^${name}`) }).first().boundingBox())!.y;
  const drawers = page.locator('[data-testid^="type-drawer-"]');
  let found = drawers.first();
  let best = -Infinity;
  for (let index = 0; index < (await drawers.count()); index += 1) {
    const top = (await drawers.nth(index).boundingBox())?.y ?? Infinity;
    if (top < rowTop && top > best) [best, found] = [top, drawers.nth(index)];
  }
  return found;
}

test('by thumb: the Assets list draws a line under an open kind and between its rows, the first from the kind’s name', async ({ page }) => {
  await page.goto('/net-worth/assets');
  await openDrawers(page);

  // Accounts under their kind: the line under the kind starts at the kind's name, the line between the accounts at the
  // account's own name; all end on one edge. (Alone, a row under a kind has no circle, so the two edges are one; in a
  // joint household each keeps a ringed circle and the second line starts further in — sharing.spec.ts checks that.)
  const banks = await kindRows(page, ['BCA Tahapan', 'Mandiri Tabungan']);
  const bankKind = await drawerAbove(page, banks[0]!.name);
  const bankKindName = (await bankKind.locator('span.line-clamp-2').boundingBox())!.x;
  expect(Math.abs(banks[0]!.line.left - bankKindName)).toBeLessThan(1.5);
  expect(Math.abs(banks[1]!.line.left - banks[1]!.nameX)).toBeLessThan(1.5);
  expect(Math.abs(banks[0]!.line.right - banks[1]!.line.right)).toBeLessThan(1);

  // Items with no circle of their own: every line from the names, which stand on the kind's name edge.
  const items = await kindRows(page, ['Laptop', 'Camera', 'Phone']);
  const itemKindName = (await (await drawerAbove(page, items[0]!.name)).locator('span.line-clamp-2').boundingBox())!.x;
  expect(Math.abs(items[0]!.line.left - itemKindName)).toBeLessThan(1.5);
  for (const row of items.slice(1)) expect(Math.abs(row.line.left - row.nameX)).toBeLessThan(1.5);
  for (const row of items) expect(Math.abs(row.line.right - items[0]!.line.right)).toBeLessThan(1);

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

  // The first kind under its section: the line under the section, from where the section's name starts.
  const kindBox = kind.locator('xpath=..');
  const kindLine = await lineOf(kindBox);
  const sectionName = (await cash.locator('span.line-clamp-2').boundingBox())!.x;
  expect(Math.abs(kindLine.left - sectionName)).toBeLessThan(1.5);

  // The accounts under the kind: a line above each, the first's included, all ending on one edge; the first one's (under
  // the kind) from the kind's name, the next from its own name.
  const rows = page.getByTestId('sheet-section-liquid').getByRole('link').filter({ hasText: /BCA Tahapan|Mandiri Tabungan/ });
  await expect(rows).toHaveCount(2);
  const lines = [await lineOf(rows.nth(0)), await lineOf(rows.nth(1))];
  expect(Math.abs(lines[0]!.right - lines[1]!.right)).toBeLessThan(1);
  expect(Math.abs(lines[0]!.left - (await kind.locator('span.line-clamp-2').boundingBox())!.x)).toBeLessThan(1.5);
  expect(Math.abs(lines[1]!.left - (await nameLeft(page, rows.nth(1), (await rows.nth(1).innerText()).includes('BCA') ? 'BCA Tahapan' : 'Mandiri Tabungan')))).toBeLessThan(1.5);
  // The next section, a parent, keeps its wide line: it starts left of every child's.
  const next = page.locator('[data-testid^="type-drawer-section-"]').nth(1);
  if ((await next.count()) > 0) expect((await lineOf(next.locator('xpath=..'))).left).toBeLessThan(kindLine.left);
});
