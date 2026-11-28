import { expect, type Page, test } from '@playwright/test';
import { openCard, walletCard } from './accounts';
import { addTransaction } from './add-transaction';
import { cardPage, saveCardTerms, setUpRewardsByHand } from './card-section';
import { makeWorkspace } from './workspace-delete';

/*
 * A card statement's phone row (owner, 28 Nov 2026, "b, revised"): the category icon with the workspace's letter on its
 * corner, the name alone on the first line, "1 of 6" in the grey line after the date, points under the amount, and the
 * pay circle at the far right. A tap anywhere but the circle opens the line's actions; there is no ⋮. Invented data.
 */

/** The day of a month this many months back, in YYYY-MM-DD, and its month. */
function monthsAgo(months: number, day: number): { date: string; month: string } {
  const now = new Date();
  const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, day));
  return { date: at.toISOString().slice(0, 10), month: at.toISOString().slice(0, 7) };
}

const line = (page: Page, what: string) => page.getByTestId('statement-line').filter({ hasText: what });

test('a statement row: icon with its workspace letter, name alone, 1 of 6 after the date, points under the amount, circle last', async ({ page }) => {
  // A card billing on the month's last day, earning 1 point per Rp 10.000.
  await openCard(page, { name: 'Kartu Contoh' });
  await page.goto('/wallet');
  await walletCard(page, 'Kartu Contoh').click();
  await cardPage(page, 'Settings');
  await page.getByLabel('Billing date').fill('31');
  await page.getByLabel('Due date').fill('15');
  await saveCardTerms(page);
  await setUpRewardsByHand(page);
  await page.getByRole('button', { name: 'Add rule' }).click();
  await page.getByLabel('Rule name').fill('Base');
  await page.getByLabel('Points', { exact: true }).fill('1');
  await page.getByLabel('Per spend').fill('10000');
  await page.getByRole('button', { name: 'Save rule' }).click();
  await expect(page.getByText('1 per Rp')).toBeVisible();

  // A sofa bought last month, turned into 6 months: its first instalment is on this month's statement.
  const bought = monthsAgo(1, 10);
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Toko Mebel Contoh', paidWith: 'Kartu Contoh', category: 'Decor & furnishings', amount: '4986000', date: bought.date });
  await page.goto(`/transactions?month=${bought.month}`);
  await page.getByTestId('transaction-row').filter({ hasText: 'Toko Mebel Contoh' }).click();
  await page.getByTestId('receipt-instalments').click();
  const turn = page.getByRole('dialog', { name: 'Turn into instalments' });
  await turn.getByRole('radio', { name: '6', exact: true }).click();
  await turn.getByTestId('turn-into-save').click();
  await expect(turn).toHaveCount(0);

  // This month, in Personal: one paid off, one to pick, one left as it is.
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Pasar Contoh', paidWith: 'Kartu Contoh', category: 'Groceries', amount: '614500' });
  await addTransaction(page, { description: 'Toko Gawai Contoh', paidWith: 'Kartu Contoh', category: 'Electronics', amount: '1253000' });
  await page.getByTestId('transaction-row').filter({ hasText: 'Pasar Contoh' }).getByRole('button', { name: /^Groceries/ }).click();
  const paidOff = page.getByRole('checkbox', { name: 'Paid off', exact: true });
  await paidOff.click();
  await expect(paidOff).toBeChecked();

  // A second workspace, and a coffee bought from it on the same card.
  await makeWorkspace(page, 'Family', true);
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Kedai Kopi Contoh', paidWith: 'Kartu Contoh', category: 'Cafe & dessert', amount: '46000' });

  await page.goto('/wallet');
  await walletCard(page, 'Kartu Contoh').click();
  await cardPage(page, 'Statement');
  await expect(page.getByTestId('statement-line')).toHaveCount(4);

  // Picked to pay: the circle at the far right, its own control beside the row's button.
  await page.getByLabel('Pay Toko Gawai Contoh').check();
  await expect(page.getByTestId('statement-select-bar')).toBeVisible();

  // Every row: the icon with the workspace's letter on its corner, no ⋮, the circle after the amount.
  for (const [what, ws] of [
    ['Pasar Contoh', 'Personal'],
    ['Toko Gawai Contoh', 'Personal'],
    ['Toko Mebel Contoh', 'Personal'],
    ['Kedai Kopi Contoh', 'Family'],
  ] as const) {
    const row = line(page, what);
    const face = row.getByRole('button', { name: `Actions for ${what}` });
    const mark = face.getByTestId('category-mark');
    const badge = face.getByTestId('workspace-badge');
    await expect(badge).toHaveText(ws);
    const markBox = (await mark.boundingBox())!;
    const badgeBox = (await badge.boundingBox())!;
    expect(badgeBox.x).toBeGreaterThan(markBox.x);
    expect(badgeBox.y).toBeGreaterThan(markBox.y);
    // The name line holds the name alone.
    await expect(face.getByText(what, { exact: true })).toBeVisible();
    // The circle is last, after the amount, and not inside the row's button.
    const faceBox = (await face.boundingBox())!;
    // The instalment is paid through its plan: its circle is drawn invisible, keeping the column so amounts align.
    const circle = what === 'Pasar Contoh' ? row.getByTestId('statement-paid-off') : row.locator('input[type="checkbox"]');
    const circleBox = (await circle.boundingBox())!;
    expect(circleBox.x).toBeGreaterThanOrEqual(faceBox.x + faceBox.width - 1);
    await expect(face.locator('input, label')).toHaveCount(0);
  }
  await expect(page.getByRole('button', { name: /^Actions for/ })).toHaveCount(4);

  // The instalment: "1 of 6" in the grey line right after the date, then its category; no pill.
  const sofa = line(page, 'Toko Mebel Contoh');
  await expect(sofa.getByTestId('instalment-count')).toHaveText('1 of 6');
  await expect(sofa).toContainText(/\d+ \w+ · 1 of 6 · Decor & furnishings/);
  await expect(page.getByTestId('instalment-pill')).toHaveCount(0);
  // Every other purchase names its category right after the date too (owner, 28 Nov 2026: 5b).
  await expect(line(page, 'Kedai Kopi Contoh')).toContainText(/\d+ \w+ · Cafe & dessert/);
  await expect(line(page, 'Toko Gawai Contoh').getByTestId('statement-category')).toHaveText('Electronics');

  // Points: under the amount, in their own line; none on the instalment, as before.
  const points = line(page, 'Toko Gawai Contoh').getByTestId('statement-points');
  await expect(points).toHaveText(/125/);
  const amountBox = (await line(page, 'Toko Gawai Contoh').getByText(/1\.253\.000/).boundingBox())!;
  const pointsBox = (await points.boundingBox())!;
  expect(pointsBox.y).toBeGreaterThanOrEqual(amountBox.y + amountBox.height - 1);
  await expect(sofa.getByTestId('statement-points')).toHaveCount(0);

  const shots = process.env.STATEMENT_ROWS_SHOTS ?? 'test-results';
  await page.screenshot({ path: `${shots}/statement-rows-390.png`, fullPage: true });

  // A tap on the instalment row opens its actions, Open plan first.
  await sofa.getByText('Toko Mebel Contoh').click();
  const sheet = page.getByRole('dialog', { name: 'Toko Mebel Contoh' });
  await expect(sheet).toBeVisible();
  // Open plan heads the list, then the purchase it came from.
  const listed = await sheet.getByRole('button').allTextContents();
  const named = listed.map((text) => text.trim()).filter(Boolean);
  expect(named.slice(0, 2)).toEqual(['Open plan', 'Open purchase']);
  if (process.env.STATEMENT_ROWS_SHOTS) await page.screenshot({ path: `${shots}/statement-row-actions-390.png` });
  await sheet.getByRole('button', { name: 'Open plan' }).click();
  await expect(page.getByTestId('instalment-plan-page')).toBeVisible();

  // A tap on a plain row: its actions, Open receipt first; a tap on the circle picks, never opens them.
  await page.goBack();
  await expect(page.getByTestId('statement-line')).toHaveCount(4);
  await line(page, 'Kedai Kopi Contoh').getByText('46.000').click();
  const coffee = page.getByRole('dialog', { name: 'Kedai Kopi Contoh' });
  await expect(coffee.getByRole('button', { name: 'Open receipt' })).toBeVisible();
  await coffee.getByRole('button', { name: 'Close' }).click();
  await expect(coffee).toHaveCount(0);
  await page.getByLabel('Pay Kedai Kopi Contoh').check();
  await expect(page.getByRole('dialog', { name: 'Kedai Kopi Contoh' })).toHaveCount(0);
});
