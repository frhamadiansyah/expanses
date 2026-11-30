import { expect, type Locator, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';
import { workspaceLine } from './workspace-page';

/*
 * A Business workspace's Cashflow Overview is the business chart (owner, 30 Nov 2026): money in › Revenue or Spent ›
 * COGS · OPEX · Operating profit › each cost's group, Tax and Net profit. Every column the same height, a name and a
 * small grey amount on each bar, and the margins in a line each under the chart, inside the same card. Expense and
 * Income stay as they are.
 *
 * A Work workspace's Cashflow has no chart and no tabs: the Paid back card (3h) — Still owed over all months, a bar,
 * Paid back X of Y spent — then the list.
 *
 * Invented month: Sales 4.000.000, Goods bought (Product cost) 2.000.000, Income tax 25.000. Gross and Operating profit
 * 2.000.000 (50%), Tax 25.000, Net profit 1.975.000 (49%). Work: a taxi of 800.000, 600.000 paid back.
 *
 * The Work workspace is made on New workspace; the reimbursement through the e2e build's hook until its own screen.
 */

const SHOTS = process.env.E2E_SHOTS ?? process.env.TASK6_SHOTS;

const radios = (page: Page) => page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio');

async function dismissBanners(page: Page) {
  const dismiss = page.getByRole('button', { name: 'Dismiss' });
  for (let i = 0; i < 4 && (await dismiss.count()) > 0; i += 1) await dismiss.first().click();
}

async function switchTo(page: Page, name: string) {
  await page.goto('/account');
  await workspaceLine(page, name).getByTestId('workspace-switch').click();
  await expect(workspaceLine(page, name).getByLabel('Open', { exact: true })).toBeVisible();
}

/** No two words on the chart sit on each other. */
async function expectNoOverlap(chart: Locator) {
  const boxes = await chart.locator('text').evaluateAll((nodes) =>
    nodes.map((node) => {
      const box = node.getBoundingClientRect();
      return { text: node.textContent ?? '', x: box.x, y: box.y, w: box.width, h: box.height };
    }),
  );
  const shown = boxes.filter((box) => box.text.trim() !== '');
  for (let i = 0; i < shown.length; i += 1) {
    for (let j = i + 1; j < shown.length; j += 1) {
      const a = shown[i]!;
      const b = shown[j]!;
      const apart = a.x + a.w <= b.x + 0.5 || b.x + b.w <= a.x + 0.5 || a.y + a.h <= b.y + 0.5 || b.y + b.h <= a.y + 0.5;
      expect(apart, `"${a.text}" and "${b.text}" overlap`).toBe(true);
    }
  }
}

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

test('by thumb: a Business Overview is the business chart with its margins; a Work Cashflow is the Paid back card', async ({ page }) => {
  test.setTimeout(180_000);
  await openAccount(page, { subtype: 'bank', name: 'Bank Satu', balance: '30000000' });

  // A Business workspace with the Business list.
  await page.goto('/account');
  await page.getByTestId('add-workspace').click();
  await page.getByTestId('new-workspace').click();
  const sheet = page.getByRole('dialog', { name: 'New workspace' });
  await sheet.getByLabel('Name', { exact: true }).fill('Toko');
  await expect(sheet.getByLabel('Categories')).toHaveValue('business');
  await sheet.getByRole('button', { name: 'Create workspace' }).click();
  await expect(sheet).toHaveCount(0);

  await page.goto('/transactions');
  await addTransaction(page, { mode: 'Income', description: 'Batik order', paidWith: 'Bank Satu', category: 'Sales', amount: '4000000' });
  await addTransaction(page, { description: 'Fabric stock', paidWith: 'Bank Satu', category: 'Goods bought', amount: '2000000' });
  await addTransaction(page, { description: 'Monthly tax', paidWith: 'Bank Satu', category: 'Income tax', amount: '25000' });
  await page.goto('/transactions');
  await dismissBanners(page);

  // The tabs are as they were; Overview is the business chart.
  await expect(radios(page)).toHaveText(['Overview', 'Expense', 'Income']);
  const flow = page.getByTestId('business-flow');
  await expect(flow.getByTestId('business-chart')).toBeVisible();
  await expect(page.getByTestId('overview-flow')).toHaveCount(0);
  const node = (id: string) => flow.getByTestId(`biz-node-${id}`);
  await expect(flow.locator('[data-testid^="biz-node-income:"]')).toHaveText(['Sales4.000.000']);
  await expect(node('middle')).toHaveText('Revenue4.000.000');
  await expect(node('cogs')).toHaveText('COGS2.000.000 · 50%');
  await expect(node('profit')).toHaveText('Operating profit2.000.000 · 50%');
  await expect(node('opex')).toHaveCount(0);
  await expect(flow.locator('[data-testid^="biz-node-group:cogs:"]')).toHaveText(['Product cost2.000.000']);
  await expect(node('profit-tax')).toHaveText('Tax25.000');
  await expect(node('net')).toHaveText('Net profit1.975.000');
  // Operating profit and Net profit in bold, the rest not.
  await expect(node('profit').locator('text').first()).toHaveAttribute('font-weight', '700');
  await expect(node('net').locator('text').first()).toHaveAttribute('font-weight', '700');
  await expect(node('cogs').locator('text').first()).toHaveAttribute('font-weight', '500');

  // Every column the same height: the bars of each add up to the middle's.
  const heights = await flow.getByTestId('business-chart').locator('rect[data-column]').evaluateAll((rects) => {
    const sums: number[] = [];
    for (const rect of rects) {
      const column = Number(rect.getAttribute('data-column'));
      sums[column] = (sums[column] ?? 0) + Number(rect.getAttribute('data-h'));
    }
    return sums;
  });
  expect(heights).toHaveLength(4);
  for (const height of heights) expect(Math.abs(height - heights[1]!)).toBeLessThanOrEqual(0.5);
  await expectNoOverlap(flow.getByTestId('business-chart'));

  // The three margins under the chart, one row each, the figure on the right; Net profit in the good colour.
  const lines = flow.getByTestId('business-line');
  await expect(lines).toHaveCount(3);
  await expect(lines.nth(0)).toHaveText('Gross profit2.000.000 · 50%');
  await expect(lines.nth(1)).toHaveText('Operating profit2.000.000 · 50%');
  await expect(lines.nth(2)).toHaveText('Net profit1.975.000 · 49%');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await dismissBanners(page);
  if (SHOTS) await flow.screenshot({ path: `${SHOTS}/task6-business-overview.png` });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/task6-business-page.png` });

  // Expense is still the ring.
  await page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: 'Expense', exact: true }).click();
  await expect(page.getByTestId('business-flow')).toHaveCount(0);
  await expect(page.getByTestId('spending-report').locator('svg[role="img"]').first()).toBeVisible();

  // A Work workspace, made on New workspace: a taxi paid, most of it paid back.
  await page.goto('/account');
  await page.getByTestId('add-workspace').click();
  await page.getByTestId('new-workspace').click();
  const work = page.getByRole('dialog', { name: 'New workspace' });
  await work.getByLabel('Name', { exact: true }).fill('Kantor');
  await work.getByRole('group', { name: 'Kind' }).getByRole('button', { name: 'Work', exact: true }).click();
  if (SHOTS) await work.screenshot({ path: `${SHOTS}/task7-new-workspace-work-phone.png` });
  await work.getByRole('button', { name: 'Create workspace' }).click();
  await expect(work).toHaveCount(0);
  await switchTo(page, 'Kantor');
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Taxi to the client', paidWith: 'Bank Satu', category: 'Taxi & ride-hailing', amount: '500000' });
  // An earlier month's claim is on the same list: the card is over all months, and there is no month to pick.
  await addTransaction(page, { description: 'Hotel in Medan', paidWith: 'Bank Satu', category: 'Lodging', amount: '300000', date: '2026-09-14' });
  await page.evaluate(() => window.__workspaceInject!.reimburse({ workspace: 'Kantor', into: 'Bank Satu', amountMinor: 600_000 }));
  await page.goto('/transactions');
  await dismissBanners(page);

  // No chart, no tabs: the Paid back card, then the list.
  const card = page.getByTestId('paid-back');
  await expect(card).toBeVisible();
  await expect(page.getByRole('radiogroup', { name: 'Show' })).toHaveCount(0);
  await expect(page.getByTestId('spending-report')).toHaveCount(0);
  await expect(card.getByTestId('paid-back-title')).toHaveText('Still owed');
  await expect(card.getByTestId('paid-back-owed')).toHaveText(/^Rp\s?200\.000$/);
  await expect(card.getByTestId('paid-back-paid')).toHaveText('Paid back 600.000');
  await expect(card.getByTestId('paid-back-spent')).toHaveText('of 800.000 spent');
  await expect(card.getByTestId('paid-back-bar')).toHaveAttribute('aria-label', 'Paid back 75%');
  await expect(page.getByText('Taxi to the client')).toBeVisible();
  await expect(page.getByText('Hotel in Medan')).toBeVisible();
  const cardBox = (await card.boundingBox())!;
  const rowBox = (await page.getByText('Taxi to the client').boundingBox())!;
  expect(rowBox.y).toBeGreaterThan(cardBox.y + cardBox.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await dismissBanners(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/task7-work-cashflow.png`, fullPage: true });

  // Back in the Business workspace, an empty month shows what an empty month always has.
  await switchTo(page, 'Toko');
  await page.goto('/transactions?month=2020-01');
  await expect(page.getByTestId('spending-report')).toContainText('Nothing recorded for');
  await expect(page.getByTestId('business-chart')).toHaveCount(0);
});

/*
 * A month with a loss (October 2026, invented): Sales 1.500.000 and 200.000 paid back in; 1.000.000 of stock, 600.000
 * of ads, 400.000 rent, 90.000 packaging, 30.000 local transport and 7.500 tax out. More went out than came in, so the
 * middle is Spent and the gap is a red Loss; six groups on the right still each get a name that touches no other.
 */
test('by thumb: a month with a loss reads Spent, a red Loss, and the losses under the chart', async ({ page }) => {
  test.setTimeout(180_000);
  await openAccount(page, { subtype: 'bank', name: 'Bank Satu', balance: '30000000' });
  await page.goto('/account');
  await page.getByTestId('add-workspace').click();
  await page.getByTestId('new-workspace').click();
  const sheet = page.getByRole('dialog', { name: 'New workspace' });
  await sheet.getByLabel('Name', { exact: true }).fill('Toko');
  await sheet.getByRole('button', { name: 'Create workspace' }).click();
  await expect(sheet).toHaveCount(0);

  await page.goto('/transactions');
  const spend = (description: string, category: string, amount: string, date: string) => addTransaction(page, { description, paidWith: 'Bank Satu', category, amount, date });
  await addTransaction(page, { mode: 'Income', description: 'Batik order', paidWith: 'Bank Satu', category: 'Sales', amount: '1500000', date: '2026-10-03' });
  await spend('Fabric stock', 'Goods bought', '1000000', '2026-10-04');
  await spend('Ads', 'Online ads', '600000', '2026-10-05');
  await spend('Kiosk rent', 'Rent', '400000', '2026-10-06');
  await spend('Boxes', 'Packaging', '90000', '2026-10-07');
  await spend('Ojek', 'Local transport', '30000', '2026-10-08');
  await spend('Monthly tax', 'Income tax', '7500', '2026-10-09');
  await page.evaluate(() => window.__workspaceInject!.reimburse({ workspace: 'Toko', into: 'Bank Satu', amountMinor: 200_000, date: '2026-10-15' }));
  await page.goto('/transactions?month=2026-10');
  await dismissBanners(page);

  const flow = page.getByTestId('business-flow');
  const node = (id: string) => flow.getByTestId(`biz-node-${id}`);
  await expect(node('middle')).toHaveText('Spent2.127.500');
  await expect(node('reimbursement')).toHaveText('Reimbursement200.000');
  await expect(node('gap')).toHaveText('Loss427.500');
  await expect(node('gap').locator('text').first()).toHaveAttribute('fill', 'var(--mean-bad-ink)');
  await expect(node('gap').locator('text').first()).toHaveAttribute('font-weight', '700');
  await expect(node('profit')).toHaveCount(0);
  await expect(node('tax')).toHaveText('Tax7.500 · <1%');
  await expect(flow.locator('[data-testid^="biz-node-group:"]')).toHaveCount(6);
  await expectNoOverlap(flow.getByTestId('business-chart'));

  const lines = flow.getByTestId('business-line');
  await expect(lines).toHaveText(['Gross profit500.000 · 33%', 'Operating loss420.000', 'Net loss427.500', 'Paid back200.000 of 2.127.500']);
  await dismissBanners(page);
  if (SHOTS) await flow.screenshot({ path: `${SHOTS}/task6-business-loss.png` });
});
