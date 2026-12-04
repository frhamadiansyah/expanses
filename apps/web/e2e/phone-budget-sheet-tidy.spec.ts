import { expect, type Locator, type Page, test } from '@playwright/test';
import { addCap, budgetTab, openCapFromAdd } from './budget';

/*
 * The budget sheet tidied (owner, 27 Nov 2026): no lines under the fields, Add an amount a button like Remove budget,
 * the % row one line with what the share comes to, and on the Plan tab ＋ Add budget as the list's last row. Invented
 * figures; the clock stands on 25 Nov 2026.
 */

const SHOTS = process.env.SHOTS_DIR;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
  await page.clock.setSystemTime(new Date('2026-11-25T10:00:00'));
});

async function setTakeHome(page: Page, figure: string) {
  await budgetTab(page, 'Plan');
  await page.getByTestId('income-line').click();
  const sheet = page.getByRole('dialog', { name: 'Take-home' });
  await sheet.getByLabel('Take-home', { exact: true }).fill(figure);
  await sheet.getByRole('button', { name: 'Save take-home' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/** The Share row: one line, the label, the grey figure, the field and the Rp | % switch all inside it. */
async function expectShareRowOneLine(sheet: Locator) {
  const field = sheet.getByRole('textbox', { name: /^Share(,|$)/ });
  const row = field.locator('xpath=ancestor::*[@data-text-row][1]');
  const box = (await row.boundingBox())!;
  // As tall as the Amount row it replaces: the Rp | % switch sets it (54), one line, no line under it.
  expect(box.height).toBeLessThanOrEqual(56);
  const centre = async (part: Locator) => {
    const b = (await part.boundingBox())!;
    return b.y + b.height / 2;
  };
  expect(Math.abs((await centre(sheet.getByText('Share', { exact: true }))) - (await centre(sheet.getByTestId('share-figure'))))).toBeLessThanOrEqual(2);
  expect(Math.abs((await centre(sheet.getByText('Share', { exact: true }))) - (await centre(field)))).toBeLessThanOrEqual(2);
  for (const part of [sheet.getByText('Share', { exact: true }), sheet.getByTestId('share-figure'), field, sheet.getByTestId('unit-pill')]) {
    const inner = (await part.boundingBox())!;
    expect(inner.x).toBeGreaterThanOrEqual(box.x);
    expect(inner.x + inner.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
    expect(inner.y).toBeGreaterThanOrEqual(box.y);
    expect(inner.y + inner.height).toBeLessThanOrEqual(box.y + box.height);
  }
  // The grey figure starts after the label and ends before the field: never over it.
  const figure = (await sheet.getByTestId('share-figure').boundingBox())!;
  expect(figure.x + figure.width).toBeLessThanOrEqual((await field.boundingBox())!.x);
  expect(figure.height).toBeLessThanOrEqual(23);
}

test('one amount: no lines under it, Add an amount a button, the % row one line with its figure', async ({ page }) => {
  await page.goto('/budget');
  await setTakeHome(page, '10000000');
  await addCap(page, { option: 'Groceries', amount: '1500000', every: 'months-6' });

  // Every 6 months with no sinking fund is the Yearly budget's (owner, 3 Dec 2026): its sheet opens from there.
  await page.getByTestId('budget-page-switch').click();
  await budgetTab(page, 'Plan');
  await page.getByTestId('yearly-plan-row-Groceries').click();
  const sheet = page.getByRole('dialog', { name: 'Groceries' });
  await expect(sheet.getByLabel('Every', { exact: true })).toHaveValue('months-6');
  await expect(sheet.getByText(/Due in/)).toHaveCount(0);
  await expect(sheet.getByText(/Copied from/)).toHaveCount(0);
  const add = sheet.getByRole('button', { name: 'Add an amount' });
  const remove = sheet.getByRole('button', { name: 'Remove budget' });
  const [a, r] = [(await add.boundingBox())!, (await remove.boundingBox())!];
  expect(Math.abs(a.width - r.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(a.height - r.height)).toBeLessThanOrEqual(1);
  await page.keyboard.press('Escape');
  await page.getByTestId('budget-page-switch').click();

  // Monthly, then as a % of take-home.
  const rp = await openCapFromAdd(page, 'Restaurants');
  await rp.getByLabel('Amount', { exact: true }).fill('3000000');
  await rp.getByLabel('Amount', { exact: true }).blur();
  await shot(page, '1-one-amount-rp');
  await rp.getByRole('radio', { name: '%' }).click();
  await expect(rp.getByRole('textbox', { name: /^Share(,|$)/ })).toHaveValue('30');
  await expect(rp.getByTestId('share-figure')).toHaveText('· 3.000.000');
  await expect(rp.getByRole('textbox', { name: 'Share, 30% of take-home, 3.000.000' })).toBeVisible();
  await expect(rp.getByText(/= Rp/)).toHaveCount(0);
  await expectShareRowOneLine(rp);
  await rp.getByRole('textbox', { name: /^Share(,|$)/ }).blur();
  await shot(page, '2-one-amount-percent');

  // A narrow phone and a long figure: the grey figure is cut short, never wrapped, and the field stays whole.
  await page.setViewportSize({ width: 360, height: 780 });
  await rp.getByRole('textbox', { name: /^Share(,|$)/ }).fill('100');
  await expect(rp.getByTestId('share-figure')).toHaveText('· 10.000.000');
  await expectShareRowOneLine(rp);
  await page.keyboard.press('Escape');
});

test('no take-home: the Share row is just Share', async ({ page }) => {
  await page.goto('/budget');
  const sheet = await openCapFromAdd(page, 'Restaurants');
  await sheet.getByRole('radio', { name: '%' }).click();
  await sheet.getByRole('textbox', { name: /^Share(,|$)/ }).fill('20');
  await expect(sheet.getByTestId('share-figure')).toHaveCount(0);
  await expect(sheet.getByRole('textbox', { name: 'Share', exact: true })).toBeVisible();
});

test('Plan: ＋ Add budget is the list’s last row, alone while there is no budget', async ({ page }) => {
  await page.goto('/budget?tab=plan');
  // The budgets' group is Flexible budget (owner, 28 Nov 2026).
  await expect(page.getByRole('heading', { name: 'Flexible budget', exact: true })).toBeVisible();
  const add = page.getByTestId('add-budget-open');
  await expect(add).toHaveText('Add budget');
  await expect(page.locator('[data-testid^="plan-budget-"][data-testid$="-name"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add', exact: true })).toHaveCount(0);

  await addCap(page, { option: 'Groceries', amount: '5000000' });
  await addCap(page, { option: 'Restaurants', amount: '1500000', every: 'weekly' });
  await budgetTab(page, 'Plan');
  await expect(page.locator('[data-testid^="plan-budget-"][data-testid$="-name"]')).toHaveCount(2);
  // Under the last row, one line, as tall as a budget row; the whole row opens the sheet.
  const rows = page.locator('[data-testid^="plan-budget-"], [data-testid^="budget-group-"][aria-expanded]');
  // A row's test id sits on its text; the row is the button around it.
  const last = (await rows.last().locator('xpath=ancestor-or-self::button[1]').boundingBox())!;
  const box = (await add.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(last.y + last.height - 1);
  expect(Math.abs(box.height - last.height)).toBeLessThanOrEqual(1);
  expect(box.height).toBeLessThanOrEqual(45);
  const colour = await add.getByText('Add budget').evaluate((node) => getComputedStyle(node).color);
  const tint = await page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--ph-tint)';
    document.body.append(probe);
    const out = getComputedStyle(probe).color;
    probe.remove();
    return out;
  });
  expect(colour).toBe(tint);
  await add.scrollIntoViewIfNeeded();
  await shot(page, '5-plan-add-budget-row');
  // Measured again once scrolled to: the Fixed budget group above makes the page taller than the screen.
  const shown = (await add.boundingBox())!;
  await page.mouse.click(shown.x + shown.width - 20, shown.y + shown.height / 2);
  await expect(page.getByRole('dialog', { name: 'Add a budget' })).toBeVisible();
});
