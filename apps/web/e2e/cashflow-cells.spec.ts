import { expect, type Locator, type Page, test } from '@playwright/test';
import { addChecked, queueRows } from './table-extras';
import { openAccount, openCard } from './accounts';
import { draftRow as reviewRow, recordDraft } from './review';

/*
 * Mac Cashflow's paste and blue cells (owner 2026-11-18): a Notion copy read right, a paste's empty categories guessed
 * and its unknown names learnt, pasted rows waiting in Cashflow and in Review alike, and a range of cells down a column
 * copied, pasted, filled down or given one choice. Every figure, place and card here is invented.
 */

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
  await page.clock.setSystemTime(new Date('2026-10-20T12:00:00'));
});

/** Pastes into the typing row's Note cell as ⌘V does, with the HTML a copy carries when it carries some. */
async function pasteInto(page: Page, text: string, html = '') {
  await expect(page.getByTestId('typing-row').getByLabel('Row payment method')).toBeEnabled();
  await page.getByTestId('typing-row').getByLabel('Row date').evaluate(
    (input, { text: plain, html: rich }) => {
      const data = new DataTransfer();
      data.setData('text/plain', plain);
      if (rich) data.setData('text/html', rich);
      input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    },
    { text, html },
  );  await addChecked(page);
}

/** ⌘V of text on the page itself (no field focused), as onto a range of blue cells. */
async function pasteOnPage(page: Page, text: string) {
  await page.evaluate((plain) => {
    const data = new DataTransfer();
    data.setData('text/plain', plain);
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}

/** What ⌘C puts on the clipboard from the page: read from the copy event the page answers. */
async function copyOnPage(page: Page): Promise<string> {
  return page.evaluate(() => {
    const data = new DataTransfer();
    document.body.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }));
    return data.getData('text/plain');
  });
}

const draftRow = (page: Page, note: string) => page.getByTestId('not-recorded-row').filter({ has: page.locator(`input[value="${note}"]`) });
/** A waiting row's figure, read as the recorded rows print it ("Rp 31.000") while its cell is not typed in. */
const money = (figure: string) => new RegExp(`^Rp\\s?${figure.replace(/\./g, '\\.')}$`);
/** A not-recorded row's blue dot: what hovering it says it still needs. */
const dotOf = (page: Page, note: string) => draftRow(page, note).getByTestId('not-recorded-dot');
const recordedRow = (page: Page, note: string) => page.getByTestId('transaction-row').filter({ hasText: note });
/** ⌘-click picks a waiting row, ⌫ discards it (option A: no ✕ on the row). */
async function discardRow(page: Page, note: string) {
  await draftRow(page, note).getByLabel('Row date').click({ modifiers: ['ControlOrMeta'] });
  await page.keyboard.press('Backspace');
}
const cellOf = (row: Locator, column: string) => row.locator(`[data-cell="${column}"]`);

/** Drags from one cell down to another in the same column: the blue range between them. */
async function dragCells(page: Page, from: Locator, to: Locator) {
  await from.hover({ position: { x: 6, y: 6 } });
  await page.mouse.down();
  await to.hover({ position: { x: 8, y: 8 } });
  await page.mouse.up();
}

test('three pasted rows with no category or payment method get one each, picked once for the range, and then record themselves', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000' });
  await page.goto('/transactions');
  await pasteInto(page, ['2026-10-14\tPasar Lama\t\t\t41.500', '2026-10-15\tKios Sayur\t\t\t17.250', '2026-10-16\tToko Beras\t\t\t96.000'].join('\n'));
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(3);
  // Only the payment method holds them back: a blank category would record under Uncategorised.
  for (const note of ['Pasar Lama', 'Kios Sayur', 'Toko Beras']) await expect(dotOf(page, note)).toHaveAttribute('title', 'Not recorded — needs a payment method');

  // The rows stand in date order: Pasar Lama, Kios Sayur, Toko Beras. A drag down the Category cells picks the three
  // (⇧-click picks rows; once two cells are blue, ⇧-click in their column stretches them).
  await dragCells(page, cellOf(draftRow(page, 'Pasar Lama'), 'category'), cellOf(draftRow(page, 'Kios Sayur'), 'category'));
  await expect(page.locator('[data-cell="category"][data-picked="true"]')).toHaveCount(2);
  await draftRow(page, 'Toko Beras').getByLabel('Row category').click({ modifiers: ['Shift'] });
  await expect(page.locator('[data-cell="category"][data-picked="true"]')).toHaveCount(3);
  await expect(page.getByTestId('cashflow-selection')).toHaveCount(0);
  await expect(page.getByTestId('table-note')).toContainText('3 cells');
  await page.screenshot({ path: test.info().outputPath('cashflow-range.png') });

  // Return opens the usual picker once; its choice goes to all three.
  await page.keyboard.press('Enter');
  await page.getByRole('dialog', { name: 'Category for 3 rows' }).getByRole('button', { name: 'Groceries', exact: true }).click();
  await expect(page.getByTestId('cell-change')).toContainText('Changed 3 cells');
  for (const note of ['Pasar Lama', 'Kios Sayur', 'Toko Beras']) await expect(draftRow(page, note).getByLabel('Row category')).toHaveValue('Groceries');
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(3);

  // Their Payment method cells the same way: whole, the three record themselves; one Undo puts them back waiting.
  await dragCells(page, cellOf(draftRow(page, 'Pasar Lama'), 'paid'), cellOf(draftRow(page, 'Toko Beras'), 'paid'));
  await expect(page.locator('[data-cell="paid"][data-picked="true"]')).toHaveCount(3);
  await page.keyboard.press('Enter');
  await page.getByRole('dialog', { name: 'Payment method, for 3 rows' }).getByRole('button', { name: /Bank Contoh/ }).first().click();
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByTestId('transaction-row')).toHaveCount(3);
  await page.getByTestId('cell-change').getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(3, { timeout: 20_000 });
  await expect(page.getByTestId('transaction-row')).toHaveCount(0);
  await expect(draftRow(page, 'Kios Sayur').getByLabel('Row category')).toHaveValue('Groceries');
  await expect(draftRow(page, 'Kios Sayur').getByLabel('Row payment method')).toHaveValue('');
});

test('⌘D fills down from the top cell, Delete clears drafts only, ⌘C copies the cells, ⌘V fills them, and Undo puts a change back', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000' });
  await page.goto('/transactions');
  await pasteInto(page, ['2026-10-14\tWarung Satu\tRestaurants\t\t21.000', '2026-10-15\tWarung Dua\t\t\t23.000', '2026-10-16\tWarung Tiga\t\t\t25.000'].join('\n'));
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(3);
  await expect(draftRow(page, 'Warung Satu').getByLabel('Row category')).toHaveValue('Restaurants');

  // A drag down the Category column picks the three cells.
  await dragCells(page, cellOf(draftRow(page, 'Warung Satu'), 'category'), cellOf(draftRow(page, 'Warung Tiga'), 'category'));
  await expect(page.locator('[data-cell="category"][data-picked="true"]')).toHaveCount(3);
  await page.keyboard.press('ControlOrMeta+d');
  for (const note of ['Warung Satu', 'Warung Dua', 'Warung Tiga']) await expect(draftRow(page, note).getByLabel('Row category')).toHaveValue('Restaurants');
  await expect(page.getByTestId('cell-change')).toContainText('Changed 2 cells');
  expect(await copyOnPage(page)).toBe('Restaurants\nRestaurants\nRestaurants');

  // Undo puts the two filled cells back as they were.
  await page.getByTestId('cell-change').getByRole('button', { name: 'Undo' }).click();
  await expect(draftRow(page, 'Warung Dua').getByLabel('Row category')).toHaveValue('');
  await expect(draftRow(page, 'Warung Satu').getByLabel('Row category')).toHaveValue('Restaurants');

  // Amounts: several lines fill the picked cells in order; one value fills them all; Delete clears them (drafts).
  await dragCells(page, cellOf(draftRow(page, 'Warung Satu'), 'amount'), cellOf(draftRow(page, 'Warung Tiga'), 'amount'));
  await pasteOnPage(page, '31.000\n32.000\n33.000\n');
  await expect(draftRow(page, 'Warung Satu').getByLabel('Row amount (IDR)')).toHaveValue(money('31.000'));
  await expect(draftRow(page, 'Warung Dua').getByLabel('Row amount (IDR)')).toHaveValue(money('32.000'));
  await expect(draftRow(page, 'Warung Tiga').getByLabel('Row amount (IDR)')).toHaveValue(money('33.000'));
  await pasteOnPage(page, '40.000');
  for (const note of ['Warung Satu', 'Warung Dua', 'Warung Tiga']) await expect(draftRow(page, note).getByLabel('Row amount (IDR)')).toHaveValue(money('40.000'));
  await page.keyboard.press('Delete');
  for (const note of ['Warung Satu', 'Warung Dua', 'Warung Tiga']) await expect(draftRow(page, note).getByLabel('Row amount (IDR)')).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-picked="true"]')).toHaveCount(0);
});

/** ⌘C and ⌘V as the page gets them where the keyboard rests (the blue cells' hidden box), with the text they carry. */
async function copyHere(page: Page): Promise<string> {
  return page.evaluate(() => {
    const data = new DataTransfer();
    (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }));
    return data.getData('text/plain');
  });
}
async function pasteHere(page: Page, text: string) {
  await page.evaluate((plain) => {
    const data = new DataTransfer();
    data.setData('text/plain', plain);
    (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}

test('Esc picks the cell being typed in: ⌘C copies it, the arrows move it, ⇧↓ stretches it, ⌘V fills, Return or a letter types again, Esc lets go', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000' });
  await page.goto('/transactions');
  await pasteInto(
    page,
    ['2026-10-13\tWarung Satu\tRestaurants\t\t21.000', '2026-10-14\tWarung Dua\t\t\t23.000', '2026-10-15\tWarung Tiga\t\t\t25.000', '2026-10-16\tWarung Empat\t\t\t27.000'].join('\n'),
  );
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(4);
  const picked = page.locator('[data-picked="true"]');
  const blueAt = (note: string, column: string) => cellOf(draftRow(page, note), column);

  // A click types in the cell at once, as before.
  const satu = draftRow(page, 'Warung Satu').getByLabel('Row category');
  await satu.click();
  await expect(satu).toBeFocused();
  await expect(picked).toHaveCount(0);

  // Esc: no more typing; the cell is blue, and the keys say what they do.
  await page.keyboard.press('Escape');
  await expect(satu).not.toBeFocused();
  await expect(picked).toHaveCount(1);
  await expect(blueAt('Warung Satu', 'category')).toHaveAttribute('data-picked', 'true');
  await expect(page.getByTestId('table-note')).toContainText('1 cell · ⌘C copies');
  await expect(satu).toHaveValue('Restaurants');

  // ⌘C copies the one cell, which keeps a dashed line.
  expect(await copyHere(page)).toBe('Restaurants');
  await expect(blueAt('Warung Satu', 'category')).toHaveAttribute('data-copied', 'true');

  // ↓ moves the blue; ⇧↓ ⇧↓ stretches it down the column.
  await page.keyboard.press('ArrowDown');
  await expect(picked).toHaveCount(1);
  await expect(blueAt('Warung Dua', 'category')).toHaveAttribute('data-picked', 'true');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  await expect(picked).toHaveCount(3);
  for (const note of ['Warung Dua', 'Warung Tiga', 'Warung Empat']) await expect(blueAt(note, 'category')).toHaveAttribute('data-picked', 'true');
  await expect(page.getByTestId('table-note')).toContainText('3 cells');
  await page.screenshot({ path: test.info().outputPath('cell-pick-stretched.png') });

  // ⌘V: the one value copied fills all three, with Undo on the line under the table; the dashed line goes.
  await pasteHere(page, 'Restaurants');
  await expect(page.getByTestId('cell-change')).toContainText('Changed 3 cells');
  for (const note of ['Warung Dua', 'Warung Tiga', 'Warung Empat']) await expect(draftRow(page, note).getByLabel('Row category')).toHaveValue('Restaurants');
  await expect(page.locator('[data-copied="true"]')).toHaveCount(0);

  // → → leaves one cell, Amount on the row last reached; a paste into the one cell sets it.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(picked).toHaveCount(1);
  await expect(blueAt('Warung Empat', 'amount')).toHaveAttribute('data-picked', 'true');
  await pasteHere(page, '45.000');
  await expect(draftRow(page, 'Warung Empat').getByLabel('Row amount (IDR)')).toHaveValue(money('45.000'));
  await expect(page.getByTestId('cell-change')).toContainText('Changed 1 cell');

  // Return types in the cell again; Esc picks it again, what was typed kept.
  await page.keyboard.press('Enter');
  const amount = draftRow(page, 'Warung Empat').getByLabel('Row amount (IDR)');
  await expect(amount).toBeFocused();
  await expect(picked).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(amount).not.toBeFocused();
  await expect(blueAt('Warung Empat', 'amount')).toHaveAttribute('data-picked', 'true');

  // A letter types in the cell in place of what it held, as a sheet does; Esc keeps it.
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
  await expect(blueAt('Warung Empat', 'description')).toHaveAttribute('data-picked', 'true');
  await page.keyboard.press('K');
  const note = page.getByTestId('not-recorded-row').nth(3).getByLabel('Row description');
  await expect(note).toBeFocused();
  await expect(note).toHaveValue('K');
  await page.keyboard.type('edai Empat');
  await page.keyboard.press('Escape');
  await expect(note).toHaveValue('Kedai Empat');
  await expect(note).not.toBeFocused();
  await expect(picked).toHaveCount(1);

  // Esc again lets go: nothing blue, nothing typed in.
  await page.keyboard.press('Escape');
  await expect(picked).toHaveCount(0);
  await expect(page.getByTestId('table-note')).not.toContainText('cell');
  await expect(draftRow(page, 'Kedai Empat')).toHaveCount(1);
});

/** Presses the fill square and moves the pointer down to the middle of a cell, holding the button. */
async function dragSquareTo(page: Page, to: Locator) {
  const square = page.locator('[data-fill-square]');
  await square.hover();
  await page.mouse.down();
  const box = (await to.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 6 });
}

test('the fill square, dragged down three rows, fills them with the picked cell’s value; Undo puts them back; Esc mid-drag fills nothing', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000' });
  await page.goto('/transactions');
  await pasteInto(
    page,
    ['2026-10-12\tKedai Satu\tRestaurants\t\t21.000', '2026-10-13\tKedai Dua\t\t\t23.000', '2026-10-14\tKedai Tiga\t\t\t25.000', '2026-10-15\tKedai Empat\t\t\t27.000', '2026-10-16\tKedai Lima\t\t\t29.000'].join('\n'),
  );
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(5);
  const square = page.locator('[data-fill-square]');
  const category = (note: string) => draftRow(page, note).getByLabel('Row category');

  // Typing in a cell: no square. Esc picks it, and the square sits at its corner.
  await category('Kedai Satu').click();
  await expect(square).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(cellOf(draftRow(page, 'Kedai Satu'), 'category').locator('[data-fill-square]')).toHaveCount(1);

  // Esc while dragging: the dashed cells go, nothing is filled, and the cell stays picked.
  await dragSquareTo(page, cellOf(draftRow(page, 'Kedai Tiga'), 'category'));
  await expect(page.locator('[data-cell="category"][data-reach]')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator('[data-reach]')).toHaveCount(0);
  await expect(page.getByTestId('cell-change')).toHaveCount(0);
  for (const note of ['Kedai Dua', 'Kedai Tiga']) await expect(category(note)).toHaveValue('');
  await expect(page.locator('[data-picked="true"]')).toHaveCount(1);
  await expect(page.getByTestId('peek-amount')).toHaveCount(0);

  // Dragged down three rows and let go: the three take Restaurants, and the four stay picked, the square at their foot.
  await dragSquareTo(page, cellOf(draftRow(page, 'Kedai Empat'), 'category'));
  await expect(page.locator('[data-cell="category"][data-reach]')).toHaveCount(3);
  await page.screenshot({ path: test.info().outputPath('fill-square-drag.png') });
  await page.mouse.up();
  await expect(page.getByTestId('cell-change')).toContainText('Changed 3 cells');
  for (const note of ['Kedai Dua', 'Kedai Tiga', 'Kedai Empat']) await expect(category(note)).toHaveValue('Restaurants');
  await expect(category('Kedai Lima')).toHaveValue('');
  await expect(page.locator('[data-cell="category"][data-picked="true"]')).toHaveCount(4);
  await expect(cellOf(draftRow(page, 'Kedai Empat'), 'category').locator('[data-fill-square]')).toHaveCount(1);
  // The press on the square picked no rows and opened no peek.
  await expect(page.getByTestId('cashflow-selection')).toHaveCount(0);
  await expect(page.getByTestId('peek-amount')).toHaveCount(0);

  // One Undo puts all three back.
  await page.getByTestId('cell-change').getByRole('button', { name: 'Undo' }).click();
  for (const note of ['Kedai Dua', 'Kedai Tiga', 'Kedai Empat']) await expect(category(note)).toHaveValue('');
  await expect(category('Kedai Satu')).toHaveValue('Restaurants');
});

test('the fill square on recorded rows fills them by their own edit and opens no peek', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000' });
  await page.goto('/transactions');
  await pasteInto(page, ['2026-10-16\tToko E\tRestaurants\tBank Contoh\t11.000', '2026-10-15\tToko F\tGroceries\tBank Contoh\t12.000', '2026-10-14\tToko G\tGroceries\tBank Contoh\t13.000'].join('\n'));
  // Whole, they are recorded as they land.
  await expect(page.getByTestId('transaction-row')).toHaveCount(3);
  const recorded = (note: string) => page.getByTestId('transaction-row').filter({ hasText: note });
  // Whatever order the table reads them in, the top two Category cells are picked and the square dragged to the third:
  // the top cell's value fills the two below it.
  const order = await page.getByTestId('transaction-row').allTextContents();
  const [first, second, third] = ['Toko E', 'Toko F', 'Toko G'].sort((a, b) => order.findIndex((t) => t.includes(a)) - order.findIndex((t) => t.includes(b)));
  await dragCells(page, cellOf(recorded(first!), 'category'), cellOf(recorded(second!), 'category'));
  await expect(page.locator('[data-cell="category"][data-picked="true"]')).toHaveCount(2);
  const topValue = (await cellOf(recorded(first!), 'category').textContent())!.includes('Restaurants') ? 'Restaurants' : 'Groceries';
  await dragSquareTo(page, cellOf(recorded(third!), 'category'));
  await page.mouse.up();
  await expect(page.getByTestId('cell-change')).toBeVisible();
  for (const note of [second!, third!]) await expect(recorded(note)).toContainText(topValue);
  await expect(page.getByTestId('peek-amount')).toHaveCount(0);
  await expect(page.getByTestId('cashflow-selection')).toHaveCount(0);
});

test('once a cell is picked, ⌘-click adds Note cells apart from it, and a letter opens one value for them all', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000' });
  await page.goto('/transactions');
  await pasteInto(page, ['2026-10-14\tGrab\t\t\t21.000', '2026-10-15\tToko Antara\t\t\t23.000', '2026-10-16\tGrab\t\t\t25.000'].join('\n'));
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(3);
  const rows = page.getByTestId('not-recorded-row');
  // With nothing picked, ⌘-click still picks the row (Record many).
  await rows.nth(0).getByLabel('Row date').click({ modifiers: ['ControlOrMeta'] });
  await expect(page.getByTestId('cashflow-selection')).toHaveCount(0);
  await rows.nth(0).getByLabel('Row date').click({ modifiers: ['ControlOrMeta'] });
  // Esc picks the first Note; ⌘-click adds the third, leaving the one between alone.
  await rows.nth(0).getByLabel('Row description').click();
  await page.keyboard.press('Escape');
  await cellOf(rows.nth(2), 'description').click({ modifiers: ['ControlOrMeta'] });
  await expect(page.locator('[data-cell="description"][data-picked="true"]')).toHaveCount(2);
  await expect(cellOf(rows.nth(1), 'description')).not.toHaveAttribute('data-picked', 'true');
  await page.keyboard.type('GrabFood');
  await expect(page.getByRole('dialog', { name: 'Note for 2 rows' }).getByRole('textbox')).toHaveValue('GrabFood');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('cell-change')).toContainText('Changed 2 cells');
  await expect(rows.nth(0).getByLabel('Row description')).toHaveValue('GrabFood');
  await expect(rows.nth(1).getByLabel('Row description')).toHaveValue('Toko Antara');
  await expect(rows.nth(2).getByLabel('Row description')).toHaveValue('GrabFood');
  // Esc in the field lets it go, nothing changed.
  await page.keyboard.type('X');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Note for 2 rows' })).toHaveCount(0);
  await expect(rows.nth(0).getByLabel('Row description')).toHaveValue('GrabFood');
});

test('a range of recorded rows changes them by their own edit, never clears them, and Undo puts them back', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000' });
  await page.goto('/transactions');
  await pasteInto(page, ['2026-10-16\tToko A\tGroceries\tBank Contoh\t11.000', '2026-10-15\tToko B\tGroceries\tBank Contoh\t12.000'].join('\n'));
  await expect(page.getByTestId('transaction-row')).toHaveCount(2);
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(0);

  const recorded = (note: string) => page.getByTestId('transaction-row').filter({ hasText: note });
  await dragCells(page, cellOf(recorded('Toko A'), 'category'), cellOf(recorded('Toko B'), 'category'));
  await expect(page.locator('[data-cell="category"][data-picked="true"]')).toHaveCount(2);
  // A recorded row's cells are never cleared.
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('cell-change')).toContainText('2 skipped: 2 recorded (Delete clears drafts only)');
  await page.keyboard.press('Enter');
  await page.getByRole('dialog', { name: 'Category for 2 rows' }).getByRole('button', { name: 'Restaurants', exact: true }).click();
  await expect(page.getByTestId('cell-change')).toContainText('Changed 2 cells');
  await expect(recorded('Toko A')).toContainText('Restaurants');
  await expect(recorded('Toko B')).toContainText('Restaurants');
  await page.getByTestId('cell-change').getByRole('button', { name: 'Undo' }).click();
  await expect(recorded('Toko A')).toContainText('Groceries');
  await expect(recorded('Toko B')).toContainText('Groceries');
});

test('rows pasted into the table wait there and not in Review; an import waits in both, and recorded or discarded in one leaves the other', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000' });
  await page.goto('/transactions');
  // No payment method: the two wait in the table. Review is the inbox for what came in by itself (owner 2026-12-04).
  await pasteInto(page, ['2026-10-16\tToko C\tGroceries\t\t13.000', '2026-10-15\tToko D\tGroceries\t\t14.000'].join('\n'));
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(2);
  await expect(page.getByTestId('month-review')).toHaveText('0');
  const nav = page.locator('aside').getByRole('navigation', { name: 'Sections' });
  await expect(nav.getByRole('link', { name: /^Review/ })).toHaveText('Review');
  await page.reload();
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(2);

  // Two rows of a statement import: in Review's queue, and in Cashflow's table among the rest, each with its dot.
  await queueRows(page, ['2026-10-12\tToko E\t\tBank Contoh\t21.000', '2026-10-13\tToko F\t\tBank Contoh\t22.000']);
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(4);
  await expect(draftRow(page, 'Toko E').getByTestId('not-recorded-dot')).toHaveAttribute('title', 'Not recorded — waiting in Review');
  await expect(page.getByTestId('month-review')).toHaveText('2');
  await expect(nav.getByRole('link', { name: /^Review/ })).toHaveText(/^Review\s*2$/);

  await nav.getByRole('link', { name: /^Review/ }).click();
  await expect(page.getByTestId('review-to-review-count')).toHaveText('2');
  await expect(page.getByTestId('draft-row')).toHaveCount(2);
  await expect(reviewRow(page, 'Toko C')).toHaveCount(0);
  await recordDraft(page, 'Toko E');
  await expect(page.getByTestId('draft-row')).toHaveCount(1);
  await expect(nav.getByRole('link', { name: /^Review/ })).toHaveText(/^Review\s*1$/);

  // Recorded in Review, it is a row of its month in Cashflow; ⌫ in Cashflow discards the other from Review too.
  await nav.getByRole('link', { name: /^Cashflow/ }).click();
  await expect(page.getByTestId('transaction-row').filter({ hasText: 'Toko E' })).toHaveCount(1);
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(3);
  await discardRow(page, 'Toko F');
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(2);
  await expect(page.getByTestId('month-review')).toHaveText('0');
  await expect(nav.getByRole('link', { name: /^Review/ })).toHaveText('Review');

  await nav.getByRole('link', { name: /^Review/ }).click();
  await expect(page.getByTestId('draft-row')).toHaveCount(0);
  await page.getByRole('radio', { name: 'Recorded' }).click();
  await expect(page.getByTestId('resolved-row').filter({ hasText: 'Toko E' })).toHaveCount(1);
  await page.getByRole('radio', { name: 'Discarded' }).click();
  await expect(page.getByTestId('resolved-row').filter({ hasText: 'Toko F' })).toHaveCount(1);
});

test('a Notion copy reads right: its header names, YYYY/MM/DD dates, a card by its last four digits, a relation’s link left out', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000' });
  await openCard(page, { name: 'Kartu Contoh', owed: '0', last4: '7316' });
  await page.goto('/transactions');
  const notion = [
    'Date\tName\tSub Categories\tAccount\tAmount',
    '2026/10/03\tToko Sumber Rejeki\tGroceries (https://www.notion.so/Groceries-0a1b2c3d4e5f60718293a4b5c6d7e8f9)\t7316\t123,400',
    '2026/10/04\t[Kedai Kopi Senja](https://www.notion.so/9f8e7d6c)\tCafe\t····7316\t36,000',
    '2026/10/05\tParkir Mal\tParking\t0000\t5,000',
  ].join('\n');
  await pasteInto(page, notion);
  // Read whole, the two on the card are recorded at once; the third waits.
  await expect(page.getByTestId('paste-toast')).toContainText('Pasted 3 · 2 recorded · 1 needs a payment method');
  const toko = recordedRow(page, 'Toko Sumber Rejeki');
  await expect(cellOf(toko, 'date')).toHaveText('3 Oct');
  await expect(cellOf(toko, 'category')).toHaveText('Groceries');
  await expect(cellOf(toko, 'paid')).toContainText('Kartu Contoh');
  await expect(cellOf(toko, 'amount')).toHaveText(money('123.400'));
  await expect(cellOf(recordedRow(page, 'Kedai Kopi Senja'), 'paid')).toContainText('Kartu Contoh');
  // Digits no card or account shows: the cell stays to be filled, never guessed.
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(1);
  await expect(draftRow(page, 'Parkir Mal').getByLabel('Row payment method')).toHaveValue('');
  await expect(dotOf(page, 'Parkir Mal')).toHaveAttribute('title', 'Not recorded — needs a payment method');
});

test('a paste names a card switched off For spending, by name or last four digits, and records on it; picking by hand does not offer it', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000' });
  await openCard(page, { name: 'Kartu Simpan', owed: '0', last4: '4417' });
  const cardId = /\/cards\/([^/?#]+)$/.exec(page.url())?.[1];
  await page.getByRole('main').getByRole('link', { name: 'Settings', exact: true }).first().click();
  await page.getByRole('checkbox', { name: 'For spending' }).click();
  await expect(page.getByRole('checkbox', { name: 'For spending' })).not.toBeChecked();
  await page.goto('/transactions');

  // By hand, the card is not among the choices.
  const typed = page.getByTestId('typing-row').getByLabel('Row payment method');
  await typed.fill('Kartu Simpan');
  await expect(page.getByRole('listbox').getByRole('option', { name: /^Kartu Simpan/ })).toHaveCount(0);
  await typed.press('Escape');

  // Pasted by name or by its digits, both name the card, and record on it at once.
  await pasteInto(page, ['2026/10/03\tToko Lama\tGroceries\tKartu Simpan\t45,000', '2026/10/04\tKedai Lama\tCafe\t····4417\t12,000'].join('\n'));
  await expect(page.getByTestId('paste-toast')).toContainText('Pasted 2 · 2 recorded');
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(0);
  await expect(recordedRow(page, 'Toko Lama')).toContainText('Kartu Simpan');
  await expect(recordedRow(page, 'Kedai Lama')).toContainText('Kartu Simpan');

  // On the card's own table, cell by cell, the recorded row names its only plastic and the cell shows the card.
  await page.goto(`/transactions?account=${cardId}`);
  await page.getByRole('button', { name: 'Table' }).click();
  const recorded = page.getByTestId('table-row').filter({ has: page.locator('input[value="Toko Lama"]') });
  await expect(recorded.getByLabel('Row payment method')).toHaveValue('Kartu Simpan');
});

test('Notion’s whole rows (page links, no cells) are not pasted as notes: a line says how to copy cells', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000' });
  await page.goto('/transactions');
  const html = '<meta charset="utf-8"><p><a href="https://app.notion.com/p/Toko-0a1b2c">Toko Contoh</a></p><p><a href="https://app.notion.com/p/Kopi-3d4e5f">Kopi Contoh</a></p>';
  await pasteInto(page, '# Toko Contoh\n\nToko Contoh\n\nKopi Contoh', html);
  await expect(page.getByTestId('paste-notice')).toHaveText('Copied Notion rows, not cells — select the cells (click one, Shift-click the last) and copy again');
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(0);
  await expect(page.getByTestId('typing-row').getByLabel('Row description')).toHaveValue('');
});

test('a paste’s empty category is guessed from the place’s last purchase; a name no category has records blank, as Uncategorised', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000' });
  await page.goto('/transactions');
  await pasteInto(page, ['2026-10-10\tWarung Bu Sri\tRestaurants\tBank Contoh\t22.000', '2026-10-11\tKantin Kantor\tMakan\tBank Contoh\t19.000'].join('\n'));
  // "Makan" is no category's name: never guessed — recorded under Uncategorised, its cell blank.
  await expect(page.getByTestId('transaction-row')).toHaveCount(2);
  await expect(cellOf(recordedRow(page, 'Kantin Kantor'), 'category')).toHaveText('');
  await expect(cellOf(recordedRow(page, 'Warung Bu Sri'), 'category')).toHaveText('Restaurants');

  // Rows with no payment method wait, so the guesses can be seen on them.
  await pasteInto(page, ['2026-10-12\tWarung Bu Sri\t\t\t24.000', '2026-10-14\tToko Baru Sekali\t\t\t9.000'].join('\n'));
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(2);
  const sri = draftRow(page, 'Warung Bu Sri').getByLabel('Row category');
  await expect(sri).toHaveValue('Restaurants');
  await expect(sri).toHaveAttribute('data-guessed', 'true');
  await expect(sri).toHaveAttribute('title', 'Category guessed from the last time this was bought here');
  // No history for that place and nothing named: blank.
  await expect(draftRow(page, 'Toko Baru Sekali').getByLabel('Row category')).toHaveValue('');
  await expect(draftRow(page, 'Toko Baru Sekali').getByLabel('Row category')).not.toHaveAttribute('data-guessed', 'true');
});

test('a Notion relation’s page links are picked once and remembered: the other rows naming them fill in, and so does the next paste', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000' });
  await page.goto('/transactions');
  // Invented page ids: a category relation shared by two rows, another for the third, and an account relation.
  const food = 'https://app.notion.com/0f1e2d3c4b5a69788796a5b4c3d2e1f0';
  const other = 'https://www.notion.so/Other-aaaabbbbccccddddeeeeffff00001111?pvs=21';
  const bank = 'https://app.notion.com/11112222333344445555666677778888';
  const rows = [`2026/10/14\tPasar Contoh\t${food}\t${bank}\t41,500`, `2026/10/15\tKios Contoh\t${food}\t${bank}\t17,250`, `2026/10/16\tToko Contoh\t${other}\t\t9,000`].join('\n');
  await pasteInto(page, rows);
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(3);
  // A light grey count in the box header, no colour.
  const links = page.getByTestId('links-to-pick');
  await expect(links).toHaveText('3 Notion links to pick');
  // No address is put into a cell.
  for (const note of ['Pasar Contoh', 'Kios Contoh', 'Toko Contoh']) {
    await expect(draftRow(page, note).getByLabel('Row category')).toHaveValue('');
    await expect(draftRow(page, note).getByLabel('Row payment method')).toHaveValue('');
  }
  await expect(page.locator('input[value*="notion"]')).toHaveCount(0);

  // A category picked on one row, kept as not recorded (the row left): the other row with the same link fills in.
  const pasar = draftRow(page, 'Pasar Contoh');
  await pasar.getByLabel('Row category').fill('Groceries');
  await pasar.getByLabel('Row category').press('Enter');
  await page.getByRole('heading', { name: 'Cashflow' }).click();
  const kios = draftRow(page, 'Kios Contoh');
  await expect(kios.getByLabel('Row category')).toHaveValue('Groceries');
  await expect(kios.getByLabel('Row category')).toHaveAttribute('data-guessed', 'true');
  await expect(kios.getByLabel('Row category')).toHaveAttribute('title', 'Category remembered for this Notion link');
  await expect(draftRow(page, 'Toko Contoh').getByLabel('Row category')).toHaveValue('');
  await expect(links).toHaveText('2 Notion links to pick');

  // Paid with, the same way: Pasar Contoh, whole, records itself as it is left; Kios Contoh fills in and records too.
  await pasar.getByLabel('Row payment method').fill('Bank Contoh');
  await pasar.getByLabel('Row payment method').press('Enter');
  await page.getByRole('heading', { name: 'Cashflow' }).click();
  await expect(recordedRow(page, 'Pasar Contoh')).toContainText('Bank Contoh');
  await expect(recordedRow(page, 'Kios Contoh')).toContainText('Bank Contoh', { timeout: 20_000 });
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(1);
  await expect(links).toHaveText('1 Notion link to pick');

  // Pasted again: the known links fill in on their own, and those rows record at once.
  await pasteInto(page, rows);
  await expect(page.getByTestId('paste-toast')).toContainText('Pasted 3 · 2 recorded · 1 needs a payment method');
  await expect(recordedRow(page, 'Pasar Contoh')).toHaveCount(2);
  await expect(recordedRow(page, 'Kios Contoh')).toHaveCount(2);
  for (const row of await recordedRow(page, 'Kios Contoh').all()) await expect(cellOf(row, 'category')).toHaveText('Groceries');
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(2);
});

test('a row recorded with its place’s history guess teaches its Notion link, and the next paste naming the link fills in', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000' });
  await page.goto('/transactions');
  // History for the first place only: one purchase there recorded as Restaurants.
  await pasteInto(page, '2026-10-08\tWarung Pak Darmo\tRestaurants\tBank Contoh\t27.000');
  await expect(page.getByTestId('transaction-row')).toHaveCount(1);

  // Two places sharing one invented category link, not known on this device yet; the second has no payment method.
  const meals = 'https://app.notion.com/5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b';
  await pasteInto(page, [`2026/10/15\tWarung Pak Darmo\t${meals}\tBank Contoh\t31,500`, `2026/10/16\tGerobak Bakso Contoh\t${meals}\t\t16,000`].join('\n'));
  // Darmo, whole with its history guess, is recorded at once: the guess is the owner's yes, so the link is learnt and
  // the row still waiting with that link fills in.
  await expect(recordedRow(page, 'Warung Pak Darmo')).toHaveCount(2);
  const bakso = draftRow(page, 'Gerobak Bakso Contoh');
  await expect(bakso.getByLabel('Row category')).toHaveValue('Restaurants');
  await expect(bakso.getByLabel('Row category')).toHaveAttribute('title', 'Category remembered for this Notion link');
  await expect(page.getByTestId('links-to-pick')).toHaveCount(0);
  await expect(dotOf(page, 'Gerobak Bakso Contoh')).toHaveAttribute('title', 'Not recorded — needs a payment method');
});

test('a pasted category is matched with accents left out and “&” as “and”, and nothing looser', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000' });
  await page.goto('/transactions');
  // No payment method, so they wait and their cells can be read.
  await pasteInto(page, ['2026-10-10\tWarung Contoh\tRESTAURANTS\t\t22.000', '2026-10-11\tKedai Contoh\tGroçeries\t\t19.000', '2026-10-12\tToko Contoh\tCafé and Dessert\t\t9.000', '2026-10-13\tKue Contoh\tDesert\t\t7.000'].join('\n'));
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(4);
  await expect(draftRow(page, 'Toko Contoh').getByLabel('Row category')).toHaveValue('Cafe & dessert');
  await expect(draftRow(page, 'Warung Contoh').getByLabel('Row category')).toHaveValue('Restaurants');
  await expect(draftRow(page, 'Kedai Contoh').getByLabel('Row category')).toHaveValue('Groceries');
  // A misspelling stays blank.
  await expect(draftRow(page, 'Kue Contoh').getByLabel('Row category')).toHaveValue('');
});

test('a pasted card or account not in cicis yet stays on its rows, is added from the cell in the side peek, and fills every row naming it', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000', opened: '2026-09-01' });
  await page.goto('/transactions');
  await pasteInto(page, ['2026-10-14\tToko Buah Contoh\tGroceries\t5512\t412.300', '2026-10-13\tKedai Teh Contoh\tGroceries\t····5512\t58.000', '2026-10-12\tParkir Contoh\tParking\tJago\t15.000'].join('\n'));
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(3);
  const buah = draftRow(page, 'Toko Buah Contoh');
  const teh = draftRow(page, 'Kedai Teh Contoh');
  const parkir = draftRow(page, 'Parkir Contoh');
  // The pasted text stays in the cell with a dashed line; the row waits for a payment method it names.
  await expect(buah.getByTestId('paid-pending')).toHaveText('•• 5512');
  await expect(teh.getByTestId('paid-pending')).toHaveText('•• 5512');
  await expect(parkir.getByTestId('paid-pending')).toHaveText('Jago');
  await expect(buah.getByLabel('Row payment method')).toHaveAttribute('title', 'Not in cicis yet');
  for (const row of [buah, teh, parkir]) await expect(row.getByTestId('not-recorded-dot')).toHaveAttribute('title', 'Not recorded — needs a payment method');
  // Kept over a reload.
  await page.reload();
  await expect(buah.getByTestId('paid-pending')).toHaveText('•• 5512');

  // The cell's picker: what to add first, with the rows waiting for it, then the ways to pay already there, then the
  // two adds every list ends with.
  await buah.getByLabel('Row payment method').click();
  const list = page.getByRole('listbox');
  await expect(list.getByRole('option')).toHaveText([/^＋ Add a credit card ending 5512\s*2 rows$/, '＋ Add a debit card or account ending 5512', /^Bank Contoh/, '＋ Add credit card', '＋ Add account']);
  await list.getByRole('option', { name: /Add a credit card ending 5512/ }).click();
  const peek = page.getByTestId('new-paid-peek');
  await expect(peek.getByRole('heading')).toContainText('New credit card');
  await expect(peek.getByTestId('new-paid-line')).toHaveText('From the pasted rows · 2 rows wait for it');
  await expect(peek.getByLabel('Last 4 digits')).toHaveValue('5512');
  await expect(peek.getByRole('button', { name: 'Add card' })).toBeDisabled();
  await peek.getByLabel('Name').fill('Kartu Baru');
  await peek.getByRole('button', { name: 'Add card' }).click();
  await expect(peek).toHaveCount(0);
  // Both rows naming 5512 fill in and, whole, record themselves; Jago still waits.
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(1, { timeout: 20_000 });
  await expect(page.getByTestId('transaction-row').filter({ hasText: 'Toko Buah Contoh' })).toContainText('Kartu Baru');
  await expect(page.getByTestId('transaction-row').filter({ hasText: 'Kedai Teh Contoh' })).toContainText('Kartu Baru');

  // A name works the same way: an account named Jago.
  await parkir.getByLabel('Row payment method').click();
  await expect(page.getByRole('listbox').getByRole('option').first()).toHaveText(/^＋ Add an account named Jago\s*1 row$/);
  await page.getByRole('option', { name: /Add an account named Jago/ }).click();
  await expect(peek.getByRole('heading')).toContainText('New account');
  await expect(peek.getByLabel('Name')).toHaveValue('Jago');
  await peek.getByRole('button', { name: 'Add account' }).click();
  await expect(peek).toHaveCount(0);
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByTestId('transaction-row').filter({ hasText: 'Parkir Contoh' })).toContainText('Jago');

  // A later paste naming 5512 (any mask) or Jago matches what was added, and records at once.
  await pasteInto(page, ['2026-10-15\tToko Lagi Contoh\tGroceries\txxxx 5512\t10.000', '2026-10-16\tParkir Lagi Contoh\tParking\tjago\t5.000'].join('\n'));
  await expect(page.getByTestId('paste-toast')).toContainText('Pasted 2 · 2 recorded');
  await expect(page.getByTestId('transaction-row').filter({ hasText: 'Toko Lagi Contoh' })).toContainText('Kartu Baru');
  await expect(page.getByTestId('transaction-row').filter({ hasText: 'Parkir Lagi Contoh' })).toContainText('Jago');
});

test('the Paid with list closes when another cell is clicked, whether a click on pasted text or ↓ opened it', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000' });
  await page.goto('/transactions');
  await pasteInto(page, ['2026-09-14\tToko Buah Contoh\tGroceries\t7731\t41.300'].join('\n'));
  const buah = draftRow(page, 'Toko Buah Contoh');
  // Opened by a click on the pasted card digits: what to add, then the ways to pay already there.
  await buah.getByLabel('Row payment method').click();
  await expect(page.getByRole('listbox')).toBeVisible();
  await buah.getByLabel('Row description').click();
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(buah.getByTestId('paid-pending')).toHaveText('•• 7731');
  // Opened with ↓ in the typing row's empty cell, nothing typed.
  const typing = page.getByTestId('typing-row');
  await typing.getByLabel('Row payment method').click();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('listbox')).toBeVisible();
  await typing.getByLabel('Row description').click();
  await expect(page.getByRole('listbox')).toHaveCount(0);
});

test('a category picked from a cell’s list with the mouse picks no cells: the press on the list starts no range', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000' });
  await page.goto('/transactions');
  await pasteInto(page, ['2026-10-14\tPasar Lama\t\tBank Contoh\t41.500', '2026-10-15\tKios Sayur\t\tBank Contoh\t17.250', '2026-10-16\tToko Beras\t\tBank Contoh\t96.000'].join('\n'));
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(3);
  const beras = draftRow(page, 'Toko Beras').getByLabel('Row category');
  await beras.click();
  await page.keyboard.type('Groc');
  const option = page.getByRole('listbox').getByRole('option', { name: /Groceries/ });
  const box = (await option.boundingBox())!;
  // A hand pressing a choice (owner's video, 24 Nov): the list goes on the press, and the pointer, still down, now rests
  // on another row's Category cell that the list had covered.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  const under = (await cellOf(draftRow(page, 'Pasar Lama'), 'category').boundingBox())!;
  await page.mouse.move(under.x + under.width / 2, under.y + under.height / 2);
  await page.mouse.up();
  await expect(beras).toHaveValue('Groceries');
  await expect(page.locator('[data-picked="true"]')).toHaveCount(0);
});
