import { expect, type Locator, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';
import { setBudget } from './budget';
import { markNeed } from './categories';
import { openIncomeSplit } from './essential-split';

/*
 * Over budget, O1 (owner, 1 Dec 2026): never orange — it is Lifestyle's own colour in every palette. A bar past its
 * limit keeps its own colour up to the budget, a thin tick at the limit, then the part over in the same colour, darker
 * and striped; the figure is plain ink, not bold, no colour. Not spent yet below nought reads with a real minus, plain
 * ink. The money flow's Overspent bar is a neutral grey, striped darker. Invented month: Rp 15.000.000 pay; groceries
 * Rp 7.400.000 against a Rp 6.800.000 budget; restaurants Rp 1.700.000 against Rp 1.700.000.
 */

const SHOTS = process.env.O1_SHOTS;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/o1-built-${name}.png` });
};

async function dismissBanners(page: Page) {
  const dismiss = page.getByRole('button', { name: /^Dismiss/ });
  await dismiss.first().waitFor({ timeout: 3_000 }).catch(() => undefined);
  for (let i = 0; i < 4 && (await dismiss.count()) > 0; i += 1) await dismiss.first().click();
}

async function pick(page: Page, name: string) {
  await page.goto('/categories/colours');
  await page.getByRole('button', { name, exact: true }).click();
  await expect(page.getByTestId(`palette-${name === 'Default' ? 'iphone' : name.toLowerCase()}`).getByTestId('palette-ticked')).toBeVisible();
}

const token = (page: Page, name: string) =>
  page.evaluate((variable) => {
    const probe = document.createElement('span');
    probe.style.color = `var(${variable})`;
    document.body.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  }, name);
const styleOf = (at: Locator, property: 'color' | 'backgroundColor' | 'backgroundImage' | 'fontWeight') => at.evaluate((el, p) => getComputedStyle(el)[p], property);

/** The Spending tab with the gauge and the Budgeted boxes in view (the Essential · Lifestyle box left it, 2 Dec 2026). */
async function spending(page: Page) {
  await page.goto('/budget');
  await dismissBanners(page);
  const card = page.getByTestId('left-to-spend');
  await expect(card).toBeVisible();
  await expect(page.getByTestId('needs-box')).toHaveCount(0);
  await card.scrollIntoViewIfNeeded();
  return card;
}

/** The O1 rule on the Spending tab, in whichever palette is on: no orange anywhere over is said. */
async function checkOver(page: Page, card: Locator) {
  const ink = await token(page, '--ph-ink');
  const orange = await token(page, '--chart-lifestyle');
  // Left to spend: the figure with a "−" in plain ink; the gauge has no green, its part over striped darker past a tick
  // at the budget (V4b over, owner 2 Dec 2026).
  await expect(card.getByTestId('budget-gauge')).toHaveAttribute('aria-label', /^Over budget by Rp\s?600\.000$/);
  const figure = card.getByTestId('gauge-figure');
  await expect(figure).toHaveText(/^\u2212Rp\s?600\.000$/);
  expect(await styleOf(figure, 'color')).toBe(ink);
  await expect(card.locator('[data-piece="past"]')).toHaveCount(1);
  await expect(card.locator('[data-piece="left"]')).toHaveCount(0);
  // Household's box: the ring's part over darker, never orange; its Groceries line striped past the budget.
  const household = page.getByTestId('budget-box-Household');
  expect(await household.getByTestId('box-ring-past').evaluate((el) => getComputedStyle(el).stroke)).not.toBe(orange);
  await expect(page.getByTestId('line-Groceries').getByTestId('use-bar-past')).toHaveCount(1);
}

test('by thumb: over budget keeps its own colour, a tick and a darker striped part, plain ink figures — Default and Nusantara', async ({ page }) => {
  test.setTimeout(300_000);
  page.on('dialog', (dialog) => void dialog.accept());
  await openAccount(page, { subtype: 'bank', name: 'Bank Satu', balance: '30000000' });
  await page.goto('/transactions');
  await addTransaction(page, { mode: 'Income', description: 'Monthly pay', paidWith: 'Bank Satu', category: 'Salary & wages', amount: '15000000' });
  await addTransaction(page, { description: 'Market run', paidWith: 'Bank Satu', category: 'Groceries', amount: '7400000' });
  await addTransaction(page, { description: 'Dinner out', paidWith: 'Bank Satu', category: 'Restaurants', amount: '1700000' });
  await markNeed(page, 'Food & beverage', 'Lifestyle');
  await page.goto('/budget');
  await setBudget(page, 'Groceries', '6800000');
  await setBudget(page, 'Food & beverage', '1700000');

  let box = await spending(page);
  await checkOver(page, box);
  await shot(page, 'default');

  // The rings a step smaller inside (owner, 1 Dec 2026): the share at 6.5px ("100%" 5.5px), the triangle 10px and thin.
  const food = page.getByTestId('budget-box-Food & beverage').getByTestId('box-ring-percent');
  await expect(food).toHaveText('100%');
  expect(await food.evaluate((el) => getComputedStyle(el).fontSize)).toBe('5.5px');
  const triangle = page.getByTestId('budget-box-Household').getByTestId('box-ring-triangle');
  expect(Math.round((await triangle.boundingBox())!.width)).toBe(10);
  expect(await triangle.getAttribute('stroke-width')).toBe('1.8');
  if (SHOTS) {
    const left = (await page.getByTestId('budget-box-Household').boundingBox())!;
    const right = (await page.getByTestId('budget-box-Food & beverage').boundingBox())!;
    await page.screenshot({ path: `${SHOTS}/ring-small.png`, clip: { x: left.x, y: left.y, width: right.x + right.width - left.x, height: Math.max(left.height, right.height) } });
  }

  await pick(page, 'Nusantara');
  box = await spending(page);
  await checkOver(page, box);
  await shot(page, 'nusantara');
  await pick(page, 'Balanced');
  box = await spending(page);
  await checkOver(page, box);
  await pick(page, 'Soft');
  box = await spending(page);
  await checkOver(page, box);
  await pick(page, 'Default');

  // More went out than came in.
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Market again', paidWith: 'Bank Satu', category: 'Groceries', amount: '7700000' });

  // Cashflow › Income: amounts and the overspend line in plain ink.
  const split = await openIncomeSplit(page);
  const overspent = split.getByTestId('split-overspent');
  await expect(overspent).toHaveText(/Spent Rp\s?1\.800\.000 more than earned/);
  expect(await styleOf(overspent, 'color')).toBe(await token(page, '--ph-ink'));

  // The money flow's Overspent bar: neutral grey, striped, never the over orange.
  await page.goto('/transactions');
  await dismissBanners(page);
  const flow = page.getByTestId('overview-flow');
  await expect(flow.getByTestId('flow-source-over').locator('rect')).toHaveAttribute('fill', /^url\(#.+-over\)$/);
  await shot(page, 'flow-overspent');
});
