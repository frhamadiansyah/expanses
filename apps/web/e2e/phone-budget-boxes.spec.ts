import { expect, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';
import { setBudget } from './budget';

/*
 * Budget › Spending's "Budgeted" as parent boxes, two to a row (owner, 28 Nov 2026, C6e): a tinted strip with the
 * parent's name that folds the box, what is left with "of …" under it and a ring, then each budget under the parent as
 * a short line. A parent with its own budget reads that budget, never its sub-budgets on top. Invented figures.
 * BOXES_SHOT (a .png path) also saves the page as a phone shows it; BOXES_SHOT_DARK the same in dark mode.
 */
test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

async function spend(page: Page, what: string, category: string, amount: string) {
  await addTransaction(page, { description: what, paidWith: 'BCA Tahapan', category, amount });
}

async function shot(page: Page, path: string | undefined) {
  if (!path) return;
  for (const name of ['Install Expanses', 'Not backed up']) {
    const notice = page.getByRole('status').filter({ hasText: name }).getByRole('button', { name: 'Dismiss' });
    if (await notice.isVisible()) await notice.tap();
  }
  await page.setViewportSize({ width: 390, height: 1400 });
  await page.waitForTimeout(700);
  await page.screenshot({ path });
  await page.setViewportSize({ width: 390, height: 844 });
}

test('each parent is a box: strip, what is left with its ring, then its budgets', async ({ page }) => {
  test.setTimeout(300_000);
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '30000000' });

  await page.goto('/transactions');
  await spend(page, 'Weekly shop', 'Groceries', '1250000');
  await spend(page, 'Soap and sponges', 'Supplies', '300000');
  await spend(page, 'Full tank', 'Fuel cost', '1700000');
  await spend(page, 'Dinner out', 'Restaurants', '650000');
  await spend(page, 'Cakes', 'Cafe & dessert', '350000');
  await spend(page, 'Cinema', 'Movies', '250000');

  await page.goto('/budget');
  await setBudget(page, 'Groceries', '5000000');
  await setBudget(page, 'Supplies', '1750000');
  await setBudget(page, 'Fuel cost', '1500000');
  await setBudget(page, 'Food & beverage', '2000000');
  await setBudget(page, 'Cafe & dessert', '300000');
  await setBudget(page, 'Movies', '250000');
  await setBudget(page, 'Personal care', '400000');
  await page.reload();
  await expect(page.getByTestId('left-to-spend')).toBeVisible();

  // Household: no budget of its own — its two budgets added up.
  const household = page.getByTestId('budget-box-Household');
  await expect(household.getByTestId('budget-figure').first()).toHaveText('5.200.000');
  await expect(household.getByTestId('box-of')).toHaveText('of 6.750.000');
  await expect(household.getByTestId('box-ring')).toHaveText('23%');
  await expect(page.getByTestId('line-Groceries')).toHaveAttribute('aria-label', 'Groceries, 3.750.000 left, 1.250.000 of 5.000.000');
  await expect(page.getByTestId('line-Groceries').getByTestId('budget-figure')).toHaveText('3.750.000');

  // Transportation: over — a "−", the share in the grey line, the ring full in its own colour with a triangle in place of the share.
  const transport = page.getByTestId('budget-box-Transportation');
  await expect(transport.getByTestId('budget-figure').first()).toHaveText('−200.000');
  await expect(transport.getByTestId('box-of')).toHaveText('113% of 1.500.000');
  await expect(transport.getByTestId('box-ring')).toHaveAttribute('data-over', 'true');
  await expect(transport.getByTestId('box-ring')).toHaveText('');

  // Food & beverage has its own budget: the box reads it alone, its figure opens its sheet, Cafe & dessert is a line.
  const food = page.getByTestId('budget-box-Food & beverage');
  await expect(page.getByTestId('line-Food & beverage')).toHaveAttribute('aria-label', 'Food & beverage, 1.000.000 left, 1.000.000 of 2.000.000');
  await expect(food.getByTestId('box-of')).toHaveText('of 2.000.000');
  await expect(page.getByTestId('line-Cafe & dessert').getByTestId('budget-figure')).toHaveText('−50.000');
  await expect(food.getByText('Own budget')).toHaveCount(0);

  // Personal care: a parent budget with nothing under it — the whole box opens its sheet, nothing to fold.
  await expect(page.getByTestId('budget-group-Personal care')).toHaveCount(0);
  await expect(page.getByTestId('budget-box-Personal care').getByTestId('box-ring')).toHaveText('0%');

  // Two boxes to a row.
  const first = (await household.boundingBox())!;
  const second = (await page.getByTestId('budget-box-Food & beverage').boundingBox())!;
  expect(Math.abs(first.width - second.width)).toBeLessThan(1);
  expect(first.width).toBeLessThan(200);

  // Folding Entertainment: its line gives way, the strip's chevron turns from ⌄ to ›, and the strip opens it again.
  const strip = page.getByTestId('budget-group-Entertainment');
  await expect(strip).toHaveAttribute('aria-expanded', 'true');
  await expect(strip.getByTestId('budget-chevron')).toHaveAttribute('data-direction', 'down');
  await strip.click();
  await expect(strip).toHaveAttribute('aria-expanded', 'false');
  await expect(strip.getByTestId('budget-chevron')).toHaveAttribute('data-direction', 'right');
  await expect(page.getByTestId('line-Movies')).toHaveCount(0);
  await expect(page.getByTestId('budget-folded-Entertainment')).toHaveCount(0);
  await expect(page.getByTestId('budget-box-Entertainment')).not.toContainText('budget ›');
  await expect(strip).toHaveAttribute('aria-label', 'Entertainment, 1 budget');
  await expect(page.getByTestId('budget-box-Entertainment').getByTestId('budget-figure')).toHaveText('0');
  // Spent to the rupiah: "100%" in the ring. The share keeps about 2 px clear of the ring's inner edge (34 px ring, 3.5 px
  // stroke: radius 12.25 inside), its corners too — "23%" as "100%".
  await expect(page.getByTestId('budget-box-Entertainment').getByTestId('box-ring')).toHaveText('100%');
  for (const parent of ['Entertainment', 'Household']) {
    const ring = page.getByTestId(`budget-box-${parent}`).getByTestId('box-ring');
    const outer = (await ring.boundingBox())!;
    const glyphs = await ring.getByTestId('box-ring-percent').evaluate((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      // The digits' own height, not the line's: about 0.72 of the type size.
      return { width: box.width, height: parseFloat(getComputedStyle(node).fontSize) * 0.72 };
    });
    const inside = (14 - 3.5 / 2) * (outer.width / 34);
    expect(Math.hypot(glyphs.width / 2, glyphs.height / 2), parent).toBeLessThanOrEqual(inside - 2);
  }

  await shot(page, process.env.BOXES_SHOT);
  if (process.env.BOXES_SHOT_DARK) {
    await page.emulateMedia({ colorScheme: 'dark' });
    await shot(page, process.env.BOXES_SHOT_DARK);
    await page.emulateMedia({ colorScheme: 'light' });
  }

  await strip.click();
  await expect(strip.getByTestId('budget-chevron')).toHaveAttribute('data-direction', 'down');
  if (process.env.BOXES_SHOT_OPEN) await shot(page, process.env.BOXES_SHOT_OPEN);
  await expect(page.getByTestId('line-Movies')).toBeVisible();

  // A line opens its budget's sheet; the own-budget figure row opens the parent's.
  await page.getByTestId('line-Groceries').click();
  await expect(page.getByRole('dialog', { name: 'Groceries' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByTestId('line-Food & beverage').click();
  await expect(page.getByRole('dialog', { name: 'Food & beverage' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByTestId('line-Personal care').click();
  await expect(page.getByRole('dialog', { name: 'Personal care' })).toBeVisible();
});
