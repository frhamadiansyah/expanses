import { expect, type Locator, type Page } from '@playwright/test';

/** Whether the Budget page on show is the wide screen's (Mac Budget): a table typed into in place, a side peek. */
export async function deskBudget(page: Page): Promise<boolean> {
  await expect(page.getByTestId('budget-page')).toBeVisible();
  return (await page.getByTestId('budget-page').getAttribute('data-desk')) === 'true';
}

/** A category's row in the wide screen's Categories table: a root or a sub-category by name, a parent's own as "All <name>". */
export const budgetRow = (page: Page, name: string): Locator => page.getByTestId(`budget-row-${name}`);

/** A row's Budget, Spent and Left cells on the wide screen. */
export function budgetCells(page: Page, name: string) {
  const row = budgetRow(page, name);
  return { row, budget: row.getByTestId('budget-cell'), spent: row.getByTestId('spent-cell'), left: row.getByTestId('left-cell') };
}

/** Types a figure into a category's Budget cell on the wide screen and saves it with Return. */
export async function typeBudget(page: Page, name: string, figure: string) {
  await page.getByRole('button', { name: `Budget for ${name}`, exact: true }).click();
  const field = page.getByRole('textbox', { name: `Budget for ${name}`, exact: true });
  await field.fill(figure);
  await field.press('Enter');
  await expect(field).toHaveCount(0);
}

/** The Budget page's two tabs. */
export async function budgetTab(page: Page, tab: 'Spending' | 'Plan') {
  await page.getByRole('radiogroup', { name: 'Budget view' }).getByRole('radio', { name: tab }).click();
}

/** Month so far: what came in and went out, and what is left — opened by a tap on the Left to spend gauge, once; on a wide screen a box of the Plan view. */
export async function monthSoFar(page: Page) {
  await page.keyboard.press('Escape');
  if (await deskBudget(page)) {
    await budgetTab(page, 'Plan');
    return;
  }
  const card = page.getByTestId('left-to-spend-toggle');
  await expect(card).toBeVisible();
  if ((await card.getAttribute('aria-expanded')) === 'false') await card.click();
  await expect(page.getByTestId('month-so-far')).toBeVisible();
}

/** A category as the old picker named it ("— Groceries") or as the screens do ("Groceries"). */
const plain = (option: string) => option.replace(/^— /, '');

/** Opens Edit budgets from the Budget page's ✎ corner (the Mac's bar says Edit plan). */
export async function openEditBudgets(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: /^Edit (budgets|plan)$/ }).first().click();
  const screen = page.getByTestId('edit-budgets');
  await expect(screen).toBeVisible();
  return screen;
}

/** A category's field on the Mac's Edit plan panel: a root with sub-categories is "All <root>" there. */
export async function capField(screen: Locator, option: string): Promise<{ field: Locator; label: string }> {
  const name = plain(option);
  // The rows arrive once the month's sheet and its budgets are read; asked before then, every label is missing.
  await expect(screen.locator('[data-testid^="edit-row-"]').first()).toBeVisible();
  const all = screen.getByLabel(`All ${name}`, { exact: true });
  const label = (await all.count()) > 0 ? `All ${name}` : name;
  return { field: screen.getByLabel(label, { exact: true }), label };
}

/** The Plan tab (owner, 26 Nov 2026): the plan for every month, where budgets are set now that Edit budgets is gone; the Mac Budget's Plan cards. */
export async function openPlan(page: Page) {
  await page.keyboard.press('Escape');
  // The Mac Budget (v1) has no tabs: the Plan's cards sit under the month's, the take-home first. v2 keeps the tab.
  if ((await deskBudget(page)) && (await page.getByRole('radiogroup', { name: 'Budget view' }).count()) === 0) {
    await page.getByTestId('budget-plan').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('take-home-card')).toBeVisible();
    return;
  }
  await budgetTab(page, 'Plan');
  await expect(page.getByTestId('take-home-card')).toBeVisible();
}

/** Plan › ＋ Add: every spending category, the whole tree open. */
export async function openAddBudget(page: Page): Promise<Locator> {
  await openPlan(page);
  await page.getByTestId('add-budget-open').click();
  const sheet = page.getByRole('dialog', { name: 'Add a budget' });
  await expect(sheet).toBeVisible();
  return sheet;
}

/** A category's row in ＋ Add a budget: a parent by its name, a child as "— Groceries" or "Groceries". */
export function addRow(sheet: Locator, option: string): Locator {
  return sheet.getByTestId(`add-row-${plain(option)}`);
}

/** A category's budget sheet, opened from Plan › ＋ Add — empty for one with no budget yet. */
export async function openCapFromAdd(page: Page, option: string): Promise<Locator> {
  const sheet = await openAddBudget(page);
  await addRow(sheet, option).click();
  const cap = page.getByRole('dialog', { name: plain(option) });
  await expect(cap).toBeVisible();
  return cap;
}

/**
 * Opens a parent's folded heading on the Spending tab (budget tree B, owner 27 Nov 2026), if it is folded; on a wide
 * screen, unfolds its group.
 */
export async function openDrawer(page: Page, parent: string) {
  if (await deskBudget(page)) {
    const fold = page.getByRole('button', { name: `Unfold ${parent}`, exact: true });
    if (await fold.isVisible()) await fold.click();
    return;
  }
  await budgetTab(page, 'Spending');
  await expect(page.getByTestId('left-to-spend')).toBeVisible();
  const heading = page.getByTestId(`budget-group-${parent}`);
  if ((await heading.count()) === 0) return;
  if ((await heading.getAttribute('aria-expanded')) !== 'true') await heading.click();
}

export interface CapInput {
  /** The option as the picker lists it: a parent by name, a child as "— Groceries". */
  option: string;
  amount: string;
  /**
   * A unit, every few weeks as 'weeks-3' (Budget C), or every few months as 'months-6' (budget amounts). The Mac's Edit
   * plan panel keeps the units from before amounts, a quarter among them; the phone's sheet has every 3 months instead.
   */
  every?: 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'yearly' | `weeks-${number}` | `months-${number}`;
  thisMonthOnly?: boolean;
  /** Typed a key at a time, as a thumb types, rather than filled at once. */
  typed?: boolean;
}

/**
 * Sets one cap and saves it: from Plan › ＋ Add and the category's budget sheet (on the Mac, Edit plan's panel), or —
 * for one month alone — on the category's own sheet from Spending, which only a cap that already exists offers. Back
 * on the Spending tab (the Mac's Budget page) when it returns.
 */
export async function addCap(page: Page, input: CapInput) {
  if (input.thisMonthOnly) {
    const sheet = await openCapOf(page, input.option);
    await sheet.getByLabel('Just this month').check();
    await sheet.getByLabel('Amount', { exact: true }).fill(input.amount);
    await sheet.getByRole('button', { name: 'Save budget' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    return;
  }
  if (await deskBudget(page)) {
    // The Mac (option B): Edit plan's panel, one box a row, Save budgets at its foot.
    const screen = await openEditBudgets(page);
    const { field, label } = await capField(screen, input.option);
    await screen.getByLabel(`${label} every`).selectOption(input.every ?? 'monthly');
    if (input.typed) {
      await field.click();
      await field.clear();
      await field.pressSequentially(input.amount, { delay: 30 });
    } else await field.fill(input.amount);
    await page.getByRole('button', { name: 'Save budgets' }).click();
    await expect(page.getByTestId('edit-budgets')).toHaveCount(0);
    await expect(page.getByTestId('budget-page')).toBeVisible();
    return;
  }
  const sheet = await openCapFromAdd(page, input.option);
  // A budget set as a % opens on %; the figure here is an amount.
  if ((await sheet.getByRole('textbox', { name: /^Share(,|$)/ }).count()) > 0) await sheet.getByRole('radio', { name: 'Rp' }).click();
  const field = sheet.getByLabel('Amount', { exact: true });
  if (input.typed) {
    await field.click();
    await field.clear();
    await field.pressSequentially(input.amount, { delay: 30 });
  } else await field.fill(input.amount);
  await sheet.getByLabel('Every', { exact: true }).selectOption(input.every ?? 'monthly');
  await sheet.getByRole('button', { name: 'Save budget' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // Back on Spending, where Edit budgets used to return to.
  await budgetTab(page, 'Spending');
  await expect(page.getByTestId('budget-page')).toBeVisible();
}

/**
 * Sets a cap on a category from Plan › ＋ Add, and waits for its sheet to read it back.
 *
 * The sheet closes once the write is stored; the page's own re-read is a second round trip, and on a loaded machine
 * it can answer with the plan as it was. So the walk waits for the fast path and, failing that, reloads — safe,
 * because the write is known to be stored by then.
 */
export async function setBudget(page: Page, category: string, amount: string, thisMonthOnly = false) {
  await addCap(page, { option: category, amount, thisMonthOnly });
  const figure = amount.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const sheet = await openCapOf(page, category);
  try {
    await expect(sheet.getByLabel('Amount', { exact: true })).toHaveValue(figure, { timeout: 2500 });
  } catch {
    await page.keyboard.press('Escape');
    await page.reload();
    await expect((await openCapOf(page, category)).getByLabel('Amount', { exact: true })).toHaveValue(figure);
  }
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/**
 * The cap sheet of a category, opened from its own row on the Spending tab: its capped row (a folded parent opened
 * first), or its row under No budget yet. On a wide screen: its name in the Categories table opens its side peek, and
 * the peek's Edit budget the same sheet.
 */
export async function openCapOf(page: Page, option: string): Promise<Locator> {
  const name = plain(option);
  await page.keyboard.press('Escape');
  await budgetTab(page, 'Spending');
  if (await deskBudget(page)) {
    for (const fold of await page.getByRole('button', { name: /^Unfold / }).all()) await fold.click();
    await budgetRow(page, name).getByRole('button', { name, exact: true }).click();
    const peek = page.getByTestId('category-peek');
    await expect(peek.getByTestId('peek-title')).toHaveText(name);
    await peek.getByRole('button', { name: 'Edit budget', exact: true }).click();
    const sheet = page.getByRole('dialog', { name });
    await expect(sheet).toBeVisible();
    return sheet;
  }
  const capped = page.getByTestId(`line-${name}`).first();
  const uncapped = page.getByTestId(`uncapped-${name}`);
  // isVisible does not wait: the rows (or a folded parent holding them) must be on the page before it is asked.
  // A folded heading of either list: the budgeted one's, or No budget yet's (folded until tapped, owner 27 Nov 2026).
  const folded = page.locator('[data-testid^="budget-group-"][aria-expanded="false"], [data-testid^="no-budget-group-"][aria-expanded="false"]');
  await expect(capped.or(uncapped).or(folded).first()).toBeVisible();
  if (!(await capped.isVisible()) && !(await uncapped.isVisible())) {
    for (const heading of await folded.all()) await heading.click();
  }
  await ((await capped.isVisible()) ? capped : uncapped).click();
  const sheet = page.getByRole('dialog', { name });
  await expect(sheet).toBeVisible();
  return sheet;
}

/** Sets a category's budget as a % from Plan › ＋ Add: of its parent's budget when that has one, else of take-home. */
export async function addShare(page: Page, option: string, percent: string) {
  const sheet = await openCapFromAdd(page, option);
  await sheet.getByRole('radio', { name: '%' }).click();
  await sheet.getByRole('textbox', { name: /^Share(,|$)/ }).fill(percent);
  await sheet.getByRole('button', { name: 'Save budget' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/**
 * Each row stands wholly above the figures riding on the keyboard, once scrolled to as a thumb would: the strip never
 * hides a row of the sheet under it (the Every row did, owner 27 Nov 2026).
 */
export async function expectClearOfStrip(page: Page, rows: readonly Locator[]) {
  const strip = page.getByRole('listbox', { name: 'Figures to use' });
  await expect(strip).toBeVisible();
  for (const row of rows) {
    // Retried: the sheet makes its room a moment after the strip comes.
    await expect(async () => {
      await row.scrollIntoViewIfNeeded();
      const top = (await strip.boundingBox())!.y;
      const box = (await row.boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(top);
    }).toPass({ timeout: 3000 });
  }
}
