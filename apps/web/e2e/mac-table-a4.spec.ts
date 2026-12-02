import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { condition, filterIcon, head, openFilter, openMenu, rows, title, titles } from './mac-table-a4';
import { addChecked, notes, recordAll } from './table-extras';

/*
 * The Mac Cashflow table A4 (owner 2026-12-02, docs/mockups/2026-12-02-mac-table-a4-live.html): a menu on every column
 * title, columns resized, fitted, moved, hidden, shown and frozen, a filter per column shaped by its kind of data with
 * pills on the Transactions line, the top Filter keeping what is not a column; E1's paste check sheet and E5's Export.
 * Every place, figure and account is invented.
 */

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
  await page.clock.setSystemTime(new Date('2026-10-20T12:00:00'));
});

const LINES = [
  '2026-10-03\tGrab Ride\t\tBank Contoh\t38.000',
  '2026-10-05\tGrab Food\t\tBank Contoh\t92.500',
  '2026-10-09\tApotek Contoh\t\tBank Contoh\t24.000',
  '2026-10-14\tToko Contoh\tGroceries\tBank Contoh\t118.000',
];

/** Bank Contoh opened on 1 Oct with Rp 9.000.000, and four rows recorded after it. */
async function setUp(page: Page) {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000', opened: '2026-10-01' });
  await page.goto('/transactions');
  await paste(page, LINES);
  await addChecked(page, 15_000);
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(4, { timeout: 15_000 });
  await recordAll(page, 4);
}

async function paste(page: Page, lines: readonly string[]) {
  await expect(page.getByTestId('typing-row').getByLabel('Row payment method')).toBeEnabled();
  await page.getByTestId('typing-row').getByLabel('Row description').evaluate((input, plain) => {
    const data = new DataTransfer();
    data.setData('text/plain', plain);
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, lines.join('\n'));
}

const width = async (page: Page, column: string) => (await title(page, column).boundingBox())!.width;
const firstRowCols = (page: Page) => rows(page).first().locator(':scope > [data-col]').evaluateAll((cells) => cells.map((cell) => (cell as HTMLElement).dataset.col));

test('a column’s title is one menu: a click or a right-click, its two sorts ticked on the right, no mark on the title', async ({ page }) => {
  await setUp(page);
  // No sort line above the table, and no ⌄ or arrow on any title.
  await expect(page.getByTestId('table-note')).toHaveText('');
  await expect(head(page)).not.toContainText('↓');
  await expect(head(page)).not.toContainText('↑');
  expect(await titles(page)).toEqual(['date', 'description', 'category', 'paid', 'amount']);
  await expect(head(page)).toContainText('Payment method');

  // Amount: high to low, ticked; the title says nothing of it.
  let menu = await openMenu(page, 'amount', 'Amount');
  await expect(menu.getByRole('menuitemradio')).toHaveText(['Sort low to high', 'Sort high to low']);
  await menu.getByRole('menuitemradio', { name: /Sort high to low/ }).click();
  expect(await notes(page)).toEqual(['Toko Contoh', 'Grab Food', 'Grab Ride', 'Apotek Contoh']);
  await expect(title(page, 'amount')).toHaveAttribute('aria-sort', 'descending');
  await expect(title(page, 'amount')).not.toContainText('↓');
  menu = await openMenu(page, 'amount', 'Amount');
  await expect(menu.getByRole('menuitemradio', { name: /Sort high to low/ })).toHaveAttribute('aria-checked', 'true');
  await expect(menu.getByRole('menuitemradio', { name: /Sort high to low/ })).toContainText('✓');
  // Hide column is never offered on Date or Amount.
  await expect(menu.getByRole('menuitem', { name: 'Hide column' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // A right-click on Note's cell opens the same menu: A to Z.
  await title(page, 'description').click({ button: 'right' });
  menu = page.getByRole('menu', { name: 'Note menu' });
  await expect(menu.getByRole('menuitemradio')).toHaveText(['Sort A to Z', 'Sort Z to A']);
  await menu.getByRole('menuitemradio', { name: 'Sort A to Z' }).click();
  expect(await notes(page)).toEqual(['Apotek Contoh', 'Grab Food', 'Grab Ride', 'Toko Contoh']);

  // Date's words, and Reset puts the order back (oldest at the top).
  menu = await openMenu(page, 'date', 'Date');
  await expect(menu.getByRole('menuitemradio')).toHaveText(['Sort old to new', 'Sort new to old']);
  await menu.getByRole('menuitem', { name: 'Reset' }).click();
  expect(await notes(page)).toEqual(['Grab Ride', 'Grab Food', 'Apotek Contoh', 'Toko Contoh']);
});

test('a border drags a width (one thin line down the table while over it), a double-click fits it, and it is kept', async ({ page }) => {
  await setUp(page);
  const before = await width(page, 'description');
  const grip = head(page).locator('[data-grip="description"]');
  await grip.hover();
  await expect(page.getByTestId('resize-line')).toBeVisible();
  const lineBox = (await page.getByTestId('resize-line').boundingBox())!;
  expect(lineBox.height).toBeGreaterThan(150);
  const box = (await grip.boundingBox())!;
  await page.mouse.move(box.x + 5, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 65, box.y + 10, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => width(page, 'description')).toBeGreaterThan(before + 40);
  const dragged = await width(page, 'description');

  // A double-click fits it to its longest words ("Apotek Contoh"): narrower than the drag left it.
  await grip.dblclick();
  await expect.poll(() => width(page, 'description')).toBeLessThan(dragged - 40);
  const fitted = await width(page, 'description');

  // Kept on this device: the width is there after a reload.
  await page.reload();
  await expect(rows(page)).toHaveCount(4);
  expect(Math.abs((await width(page, 'description')) - fitted)).toBeLessThan(2);
});

test('a title dragged moves its column: a chip of its name follows, a blue line says where it lands, the rows follow', async ({ page }) => {
  await setUp(page);
  const amount = (await title(page, 'amount').boundingBox())!;
  const note = (await title(page, 'description').boundingBox())!;
  await page.mouse.move(amount.x + 20, amount.y + amount.height / 2);
  await page.mouse.down();
  await page.mouse.move(note.x + 30, note.y + note.height / 2, { steps: 8 });
  await expect(page.getByTestId('column-chip')).toHaveText('Amount');
  await expect(page.getByTestId('drop-line')).toBeVisible();
  // No menu opens from a drag.
  await page.mouse.up();
  await expect(page.getByRole('menu', { name: 'Amount menu' })).toHaveCount(0);
  await expect(page.getByTestId('column-chip')).toHaveCount(0);
  expect(await titles(page)).toEqual(['date', 'amount', 'description', 'category', 'paid']);
  expect(await firstRowCols(page)).toEqual(['lead', 'date', 'amount', 'description', 'category', 'paid', 'last']);
  // The typing row's cells follow too.
  expect(await page.getByTestId('typing-row').locator('[data-quick-row] > [data-col]').evaluateAll((cells) => cells.map((cell) => (cell as HTMLElement).dataset.col))).toEqual(['date', 'amount', 'description', 'category', 'paid']);
  // Reset puts the columns back.
  await (await openMenu(page, 'paid', 'Payment method')).getByRole('menuitem', { name: 'Reset' }).click();
  expect(await titles(page)).toEqual(['date', 'description', 'category', 'paid', 'amount']);
});

test('Hide column and Show column ›: rows that never move, an eye that flips, the extra columns and a running Balance', async ({ page }) => {
  await setUp(page);
  await (await openMenu(page, 'category', 'Category')).getByRole('menuitem', { name: 'Hide column' }).click();
  expect(await titles(page)).toEqual(['date', 'description', 'paid', 'amount']);
  expect(await firstRowCols(page)).toEqual(['lead', 'date', 'description', 'paid', 'amount', 'last']);

  const menu = await openMenu(page, 'description', 'Note');
  await menu.getByRole('menuitem', { name: /Show column/ }).hover();
  const show = page.getByRole('menu', { name: 'Show column' });
  expect(await show.getByRole('menuitemcheckbox').evaluateAll((items) => items.map((item) => (item as HTMLElement).dataset.colRow))).toEqual(['date', 'description', 'category', 'paid', 'amount', 'workspace', 'event', 'goal', 'balance']);
  await expect(show.getByRole('menuitemcheckbox', { name: /Category/ })).toHaveAttribute('aria-checked', 'false');
  await show.getByRole('menuitemcheckbox', { name: /Category/ }).click();
  await show.getByRole('menuitemcheckbox', { name: /Balance/ }).click();
  await show.getByRole('menuitemcheckbox', { name: /Workspace/ }).click();
  // Date and Amount's eyes are locked: always shown.
  await expect(show.locator('[data-col-row="date"]')).toHaveAttribute('aria-disabled', 'true');
  await expect(show.locator('[data-col-row="amount"]')).toHaveAttribute('aria-checked', 'true');
  expect(await show.getByRole('menuitemcheckbox').evaluateAll((items) => items.map((item) => (item as HTMLElement).dataset.colRow))).toEqual(['date', 'description', 'category', 'paid', 'amount', 'workspace', 'event', 'goal', 'balance']);
  await page.keyboard.press('Escape');
  expect(await titles(page)).toEqual(['date', 'description', 'category', 'paid', 'amount', 'balance', 'workspace']);

  // Balance: what Bank Contoh held right after each row (Rp 9.000.000 from 1 Oct).
  const balances = await rows(page).locator('[data-col="balance"]').allInnerTexts();
  expect(balances.map((text) => text.replace(/\s/g, ''))).toEqual(['Rp8.962.000', 'Rp8.869.500', 'Rp8.845.500', 'Rp8.727.500']);
  await expect(rows(page).first().locator('[data-col="workspace"]')).toHaveText('Personal');
  // Sorted by Balance, high to low.
  await (await openMenu(page, 'balance', 'Balance')).getByRole('menuitemradio', { name: /Sort high to low/ }).click();
  expect(await notes(page)).toEqual(['Grab Ride', 'Grab Food', 'Apotek Contoh', 'Toko Contoh']);
  await (await openMenu(page, 'balance', 'Balance')).getByRole('menuitemradio', { name: /Sort low to high/ }).click();
  expect(await notes(page)).toEqual(['Toko Contoh', 'Apotek Contoh', 'Grab Food', 'Grab Ride']);
});

test('Freeze column keeps the left edge up to it while the table slides sideways', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await setUp(page);
  // Every extra column on, the table wider than its box.
  const menu = await openMenu(page, 'description', 'Note');
  await menu.getByRole('menuitem', { name: /Show column/ }).hover();
  const show = page.getByRole('menu', { name: 'Show column' });
  for (const name of ['Workspace', 'Event', 'Goal', 'Balance']) await show.getByRole('menuitemcheckbox', { name }).click();
  await page.keyboard.press('Escape');
  for (const column of ['workspace', 'event', 'goal']) {
    const grip = head(page).locator(`[data-grip="${column}"]`);
    const box = (await grip.boundingBox())!;
    await page.mouse.move(box.x + 5, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + 125, box.y + 10, { steps: 4 });
    await page.mouse.up();
  }
  await (await openMenu(page, 'description', 'Note')).getByRole('menuitem', { name: 'Freeze column' }).click();
  await expect(page.locator('style[data-testid="frozen-columns"]')).toHaveCount(1);
  const scroller = page.locator('[data-desk-table]').locator('..');
  await expect.poll(() => scroller.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  const noteBefore = (await rows(page).first().locator('[data-col="description"]').boundingBox())!.x;
  const amountBefore = (await rows(page).first().locator('[data-col="amount"]').boundingBox())!.x;
  await scroller.evaluate((el) => (el.scrollLeft = 300));
  await expect.poll(async () => (await rows(page).first().locator('[data-col="amount"]').boundingBox())!.x).toBeLessThan(amountBefore - 200);
  expect(Math.abs((await rows(page).first().locator('[data-col="description"]').boundingBox())!.x - noteBefore)).toBeLessThan(2);
  expect(Math.abs((await title(page, 'description').boundingBox())!.x - (await rows(page).first().locator('[data-col="description"]').boundingBox())!.x)).toBeLessThan(2);
  // Unfreeze lets it slide with the rest.
  await scroller.evaluate((el) => (el.scrollLeft = 0));
  await (await openMenu(page, 'date', 'Date')).getByRole('menuitem', { name: 'Unfreeze column' }).click();
  await expect(page.locator('style[data-testid="frozen-columns"]')).toHaveCount(0);
});

test('every kind of filter: Note’s words, Amount’s and Balance’s figures, Date’s days, the lists; together they narrow (AND)', async ({ page }) => {
  await setUp(page);
  const total = page.getByTestId('table-total');

  // Text.
  let pop = await openFilter(page, 'Note');
  await expect(pop.getByRole('button', { name: /^Condition:/ })).toHaveText('contains');
  await pop.getByLabel('Note value').fill('grab');
  await expect(rows(page)).toHaveCount(2);
  await expect(pop.getByTestId('filter-count')).toHaveText('2 rows');
  await condition(pop, 'does not contain');
  await expect(rows(page)).toHaveCount(2);
  expect(await notes(page)).toEqual(['Apotek Contoh', 'Toko Contoh']);
  await condition(pop, 'starts with');
  await pop.getByLabel('Note value').fill('Toko');
  await expect(rows(page)).toHaveCount(1);
  await condition(pop, 'is empty');
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByText('Nothing matches the search and filters.')).toBeVisible();
  await pop.getByRole('button', { name: 'Clear' }).click();
  await expect(rows(page)).toHaveCount(4);
  await page.keyboard.press('Escape');

  // Number: the icon blue while on.
  pop = await openFilter(page, 'Amount');
  await condition(pop, '>');
  await pop.getByLabel('Amount', { exact: true }).fill('50000');
  await expect(pop.getByLabel('Amount', { exact: true })).toHaveValue('50.000');
  await expect(rows(page)).toHaveCount(2);
  await expect(total).toContainText('2 shown');
  await expect(total).toContainText(/Rp\s?210\.500/);
  await expect(filterIcon(page, 'Amount')).toHaveAttribute('aria-pressed', 'true');
  await condition(pop, 'between');
  await pop.getByLabel('From').fill('30000');
  await pop.getByLabel('To').fill('100000');
  expect(await notes(page)).toEqual(['Grab Ride', 'Grab Food']);
  // Between with one side left open.
  await pop.getByLabel('To').fill('');
  await expect(rows(page)).toHaveCount(3);
  await condition(pop, '=');
  await pop.getByLabel('Amount', { exact: true }).fill('24000');
  expect(await notes(page)).toEqual(['Apotek Contoh']);
  await pop.getByRole('button', { name: 'Clear' }).click();
  await page.keyboard.press('Escape');
  await expect(filterIcon(page, 'Amount')).toHaveAttribute('aria-pressed', 'false');

  // Date: no day until one is picked (the field's shape in grey), a calendar to pick it.
  pop = await openFilter(page, 'Date');
  await expect(pop.getByRole('button', { name: 'Date', exact: true })).toHaveText('dd mmm yyyy');
  await expect(rows(page)).toHaveCount(4);
  await pop.getByRole('button', { name: 'Date', exact: true }).click();
  await pop.getByRole('button', { name: '9 Oct 2026', exact: true }).click();
  await expect(pop.getByRole('button', { name: 'Date', exact: true })).toHaveText('9 Oct 2026');
  expect(await notes(page)).toEqual(['Apotek Contoh']);
  await condition(pop, 'before');
  expect(await notes(page)).toEqual(['Grab Ride', 'Grab Food']);
  await condition(pop, 'on or after');
  expect(await notes(page)).toEqual(['Apotek Contoh', 'Toko Contoh']);
  // Between keeps the day picked as its first side: from 3 Oct to 9 Oct.
  await condition(pop, 'between');
  await expect(pop.getByRole('button', { name: 'From date' })).toHaveText('9 Oct 2026');
  await pop.getByRole('button', { name: 'From date' }).click();
  await pop.getByRole('button', { name: '3 Oct 2026', exact: true }).click();
  await pop.getByRole('button', { name: 'To date' }).click();
  await pop.getByRole('button', { name: '9 Oct 2026', exact: true }).click();
  expect(await notes(page)).toEqual(['Grab Ride', 'Grab Food', 'Apotek Contoh']);
  await condition(pop, 'is relative');
  await pop.getByRole('menuitemradio', { name: 'Past 7 days' }).click();
  expect(await notes(page)).toEqual(['Toko Contoh']);
  await pop.getByRole('menuitemradio', { name: 'This month' }).click();
  await expect(rows(page)).toHaveCount(4);
  await pop.getByRole('menuitemradio', { name: 'Last month' }).click();
  await expect(rows(page)).toHaveCount(0);
  await pop.getByRole('menuitemradio', { name: 'Yesterday' }).click();
  await expect(rows(page)).toHaveCount(0);
  await pop.getByRole('menuitemradio', { name: 'Today' }).click();
  await expect(rows(page)).toHaveCount(0);
  await pop.getByRole('button', { name: 'Clear' }).click();
  await page.keyboard.press('Escape');

  // Lists: Category (a search, ✓ on the right), Payment method, Workspace, Event, Goal.
  pop = await openFilter(page, 'Category');
  await expect(pop.getByRole('button', { name: /^Condition:/ })).toHaveText('is any of');
  await pop.getByLabel('Find').fill('grocer');
  await pop.getByRole('menuitemcheckbox', { name: /Groceries/ }).first().click();
  expect(await notes(page)).toEqual(['Toko Contoh']);
  await condition(pop, 'is none of');
  await expect(rows(page)).toHaveCount(3);
  await condition(pop, 'is empty');
  await expect(rows(page)).toHaveCount(3);
  await pop.getByRole('button', { name: 'Clear' }).click();
  await page.keyboard.press('Escape');
  pop = await openFilter(page, 'Payment method');
  await pop.getByRole('menuitemcheckbox', { name: /Bank Contoh/ }).click();
  await expect(rows(page)).toHaveCount(4);
  await condition(pop, 'is none of');
  await expect(rows(page)).toHaveCount(0);
  await pop.getByRole('button', { name: 'Clear' }).click();
  await page.keyboard.press('Escape');

  // The extra columns filter too, shown or not: Event is empty everywhere; Balance over Rp 8.800.000.
  await (await openMenu(page, 'description', 'Note')).getByRole('menuitem', { name: /Show column/ }).hover();
  const show = page.getByRole('menu', { name: 'Show column' });
  for (const name of ['Workspace', 'Event', 'Goal', 'Balance']) await show.getByRole('menuitemcheckbox', { name }).click();
  await page.keyboard.press('Escape');
  pop = await openFilter(page, 'Event');
  await condition(pop, 'is empty');
  await expect(rows(page)).toHaveCount(4);
  await page.keyboard.press('Escape');
  pop = await openFilter(page, 'Workspace');
  await pop.getByRole('menuitemcheckbox', { name: 'Personal' }).click();
  await expect(rows(page)).toHaveCount(4);
  await page.keyboard.press('Escape');
  pop = await openFilter(page, 'Goal');
  await condition(pop, 'is empty');
  await page.keyboard.press('Escape');
  pop = await openFilter(page, 'Balance');
  await condition(pop, '>');
  await pop.getByLabel('Balance', { exact: true }).fill('8800000');
  await page.keyboard.press('Escape');
  expect(await notes(page)).toEqual(['Grab Ride', 'Grab Food', 'Apotek Contoh']);
  // AND: Note contains "grab" on top.
  pop = await openFilter(page, 'Note');
  await pop.getByLabel('Note value').fill('food');
  await page.keyboard.press('Escape');
  expect(await notes(page)).toEqual(['Grab Food']);
});

test('the filters on are pills on the Transactions line: whole words, a click opens one, ✕ takes it off; the top Filter keeps the rest', async ({ page }) => {
  await setUp(page);
  let pop = await openFilter(page, 'Note');
  await pop.getByLabel('Note value').fill('grab');
  await page.keyboard.press('Escape');
  pop = await openFilter(page, 'Amount');
  await condition(pop, '≥');
  await pop.getByLabel('Amount', { exact: true }).fill('40000');
  await page.keyboard.press('Escape');
  pop = await openFilter(page, 'Payment method');
  await pop.getByRole('menuitemcheckbox', { name: /Bank Contoh/ }).click();
  await page.keyboard.press('Escape');
  const pills = page.getByRole('group', { name: 'Filters on' });
  await expect(pills.locator('[data-testid^="pill-"]')).toHaveText([/Note: contains “grab”/, /Payment method: Bank Contoh/, /Amount: ≥ Rp\s?40\.000/]);
  expect(await notes(page)).toEqual(['Grab Food']);
  // The pill opens its filter.
  await page.getByTestId('pill-description').getByRole('button', { name: /Note: contains/ }).click();
  await expect(page.getByRole('dialog', { name: 'Note filter' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Clear the Amount filter' }).click();
  await expect(pills.locator('[data-testid^="pill-"]')).toHaveCount(2);
  expect(await notes(page)).toEqual(['Grab Ride', 'Grab Food']);

  // Kept as the page's filters are: back on Back.
  await page.getByRole('link', { name: 'Budget' }).first().click();
  await expect(page).toHaveURL(/\/budget/);
  await page.goBack();
  await expect(pills.locator('[data-testid^="pill-"]')).toHaveCount(2);

  // The top Filter: no category or payment lists, only what is not a column, and Clear all filters.
  await page.getByRole('button', { name: /^Filter/ }).click();
  const menu = page.getByRole('dialog', { name: 'Filter' });
  await expect(menu.getByLabel('Find a category or account')).toHaveCount(0);
  await expect(menu).toContainText('Show deleted');
  await expect(menu.getByTestId('not-monthly-cycle')).toBeVisible();
  await expect(menu).not.toContainText('Category');
  await expect(page.getByTestId('filter-dot')).toBeVisible();
  await menu.getByRole('button', { name: 'Clear all filters' }).click();
  await expect(pills.locator('[data-testid^="pill-"]')).toHaveCount(0);
  await expect(rows(page)).toHaveCount(4);
  await expect(page.getByTestId('filter-dot')).toHaveCount(0);
});

test('a paste is checked in a sheet first: ⚠ on rows it cannot read, a row’s category picked or unticked, then Add N rows', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000' });
  await page.goto('/transactions');
  await paste(page, ['28/09\tRoti Contoh\t\tBank Contoh\t45.000', '29/09\tBensin Contoh\t\tBank Contoh\t250.000', '30/09\tKado Contoh\t\tBank Contoh\t2O.OOO', '30/09\tKopi Contoh\t\tKartu Lama\t18.000']);
  const sheet = page.getByRole('dialog', { name: 'Check pasted rows' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('heading')).toHaveText('Check 4 rows');
  const lines = sheet.getByTestId('check-row');
  await expect(lines).toHaveCount(4);
  await expect(lines.nth(0)).toContainText('28 Sep');
  await expect(lines.nth(0)).toContainText(/Rp\s?45\.000/);
  await expect(lines.nth(2).getByTestId('check-warning')).toHaveText('⚠ Amount not read: “2O.OOO”');
  await expect(lines.nth(3).getByTestId('check-warning')).toHaveText('⚠ Payment method not found: “Kartu Lama”');
  // The category picked for Bensin Contoh; Kopi Contoh's payment method picked; Roti Contoh unticked.
  const pick = async (select: ReturnType<typeof lines.nth>, words: string) => select.selectOption((await select.locator('option', { hasText: words }).first().getAttribute('value'))!);
  await pick(lines.nth(1).getByLabel('Category'), 'Groceries');
  await pick(lines.nth(3).getByLabel('Payment method'), 'Bank Contoh');
  await expect(lines.nth(3).getByTestId('check-warning')).toHaveCount(0);
  await lines.nth(0).getByRole('checkbox').uncheck();
  // A click beside the sheet keeps it, and the picks made in it: only Cancel or Esc leaves it.
  await page.mouse.click(10, 10);
  await expect(sheet).toBeVisible();
  await expect(lines.nth(0).getByRole('checkbox')).not.toBeChecked();
  await expect(lines.nth(3).getByTestId('check-warning')).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Add 3 rows' }).click();
  await expect(sheet).toBeHidden();
  const waiting = page.getByTestId('not-recorded-row');
  await expect(waiting).toHaveCount(3);
  await expect(waiting.nth(0).getByLabel('Row description')).toHaveValue('Bensin Contoh');
  await expect(waiting.nth(0).getByLabel('Row category')).toHaveValue('Groceries');
  await expect(waiting.nth(2).getByLabel('Row payment method')).toHaveValue(/Bank Contoh/);

  // Cancel lands nothing.
  await paste(page, ['01/10\tTeh Contoh\t\tBank Contoh\t9.000', '02/10\tSusu Contoh\t\tBank Contoh\t21.000']);
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Cancel' }).click();
  await expect(sheet).toBeHidden();
  await expect(waiting).toHaveCount(3);
  // Esc leaves it too, landing nothing.
  await paste(page, ['03/10\tAir Contoh\t\tBank Contoh\t5.000']);
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(waiting).toHaveCount(3);
});

test('Export…: CSV or Excel of the columns as on screen, the rows shown when a filter is on', async ({ page }) => {
  await setUp(page);
  // Amount moved first, Note filtered to the Grab rows.
  const amount = (await title(page, 'amount').boundingBox())!;
  const date = (await title(page, 'date').boundingBox())!;
  await page.mouse.move(amount.x + 20, amount.y + amount.height / 2);
  await page.mouse.down();
  await page.mouse.move(date.x + 10, date.y + date.height / 2, { steps: 8 });
  await page.mouse.up();
  const pop = await openFilter(page, 'Note');
  await pop.getByLabel('Note value').fill('grab');
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'More for the table' }).click();
  await page.getByRole('button', { name: 'Export…' }).click();
  const sheet = page.getByRole('dialog', { name: 'Export' });
  await expect(sheet.getByRole('checkbox')).toBeChecked();
  await expect(sheet).toContainText('Only rows shown (filter on: Note: contains “grab”)');
  await expect(sheet.getByTestId('export-columns')).toHaveText('Columns as on screen: Amount · Date · Note · Category · Payment method');
  await sheet.getByRole('radio', { name: 'CSV' }).click();
  const [csv] = await Promise.all([page.waitForEvent('download'), sheet.getByRole('button', { name: 'Export' }).click()]);
  expect(csv.suggestedFilename()).toBe('Cashflow October 2026.csv');
  const text = await readFile((await csv.path())!, 'utf8');
  expect(text).toBe('﻿Amount,Currency,Left out,Date,Note,Category,Payment method\r\n-38000,IDR,,2026-10-03,Grab Ride,Uncategorised,Bank Contoh\r\n-92500,IDR,,2026-10-05,Grab Food,Uncategorised,Bank Contoh\r\n');

  // Excel, every row (Only rows shown unticked).
  await page.getByRole('button', { name: 'More for the table' }).click();
  await page.getByRole('button', { name: 'Export…' }).click();
  await expect(sheet.getByRole('radio', { name: 'Excel (.xlsx)' })).toHaveAttribute('aria-checked', 'true');
  await sheet.getByRole('checkbox').uncheck();
  const [xlsx] = await Promise.all([page.waitForEvent('download'), sheet.getByRole('button', { name: 'Export' }).click()]);
  expect(xlsx.suggestedFilename()).toBe('Cashflow October 2026.xlsx');
  const bytes = await readFile((await xlsx.path())!);
  expect([...bytes.subarray(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
  const raw = bytes.toString('latin1');
  expect(raw).toContain('[Content_Types].xml');
  expect(raw).toContain('xl/worksheets/sheet1.xml');
  // Stored, not packed: the sheet's words can be read in the file. All four rows, Toko Contoh's Groceries too.
  for (const note of ['Grab Ride', 'Grab Food', 'Apotek Contoh', 'Toko Contoh', 'Groceries', '<v>-118000</v>']) expect(raw).toContain(note);
});
