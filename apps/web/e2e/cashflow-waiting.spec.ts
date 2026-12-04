import { expect, type Locator, type Page, test } from '@playwright/test';
import { addChecked } from './table-extras';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';

/*
 * Mac Cashflow like Sheets (owner 2026-12-04, replacing option E's waiting rows above the typing row): the table reads
 * oldest at the top, and the typing row is its last row. A row with a date, an amount and a payment method is recorded
 * the moment it is pasted or left; one missing any of them waits not recorded in its own place, in date order, with a
 * blue dot — no circle, no Record N, no amber. A row recorded into another month than the one shown says so in a toast,
 * with Show › and Undo. Every figure, place and card here is invented.
 */

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
  await page.clock.setSystemTime(new Date('2026-11-18T12:00:00'));
});

async function pasteInto(page: Page, text: string) {
  await expect(page.getByTestId('typing-row').getByLabel('Row payment method')).toBeEnabled();
  await page.getByTestId('typing-row').getByLabel('Row date').evaluate((input, plain) => {
    const data = new DataTransfer();
    data.setData('text/plain', plain);
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
  await addChecked(page, 20_000);
}

const draftRow = (page: Page, note: string) => page.getByTestId('not-recorded-row').filter({ has: page.locator(`input[value="${note}"]`) });
const dotOf = (page: Page, note: string) => draftRow(page, note).getByTestId('not-recorded-dot');
const cellOf = (row: Locator, column: string) => row.locator(`[data-cell="${column}"]`);

/** The notes of the table's rows top to bottom — recorded, not recorded (•), then the typing row's — as the table reads. */
async function tableOrder(page: Page): Promise<string[]> {
  return page.getByRole('region', { name: 'Transactions' }).evaluate((box) =>
    [...box.querySelectorAll<HTMLElement>('[data-testid="transaction-row"], [data-testid="not-recorded-row"], [data-testid="typing-row"]')].map((row) => {
      if (row.dataset.testid === 'typing-row') return '(typing row)';
      const input = row.querySelector<HTMLInputElement>('input[aria-label="Row description"]');
      return input ? `${input.value} •` : (row.querySelector('[data-cell="description"]')?.textContent ?? '');
    }),
  );
}

/** Nothing amber or orange anywhere in the table: no missing-cell class, no warm background or ring. */
async function expectNoAmber(page: Page) {
  const warm = await page.getByRole('region', { name: 'Transactions' }).evaluate((box) => {
    const found: string[] = [];
    for (const el of box.querySelectorAll<HTMLElement>('*')) {
      if (/amber|orange|ph-warn/.test(el.getAttribute('class') ?? '')) found.push(`class ${el.className}`);
      const style = getComputedStyle(el);
      for (const colour of [style.backgroundColor, style.color, style.boxShadow, style.outlineColor]) {
        const rgb = /rgba?\((\d+), (\d+), (\d+)/.exec(colour);
        // Amber and orange: red high, green middling, blue low.
        if (rgb && Number(rgb[1]) > 200 && Number(rgb[2]) > 100 && Number(rgb[2]) < 215 && Number(rgb[3]) < 120) found.push(`${el.tagName} ${colour}`);
      }
    }
    return found;
  });
  expect(warm).toEqual([]);
}

test('rows pasted from two months back: the whole ones recorded into September at once, the one with no payment method waits there', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000', opened: '2026-08-01' });
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Warung Pagi', paidWith: 'Bank Contoh', category: 'Restaurants', amount: '27000', date: '2026-11-02' });
  await addTransaction(page, { description: 'Toko Siang', paidWith: 'Bank Contoh', category: 'Groceries', amount: '54000', date: '2026-11-10' });
  await page.goto('/transactions');
  await expect(page.getByTestId('chart-month')).toHaveText('November 2026');
  // Oldest at the top: said by the Date title's menu, not a line above the table (A4).
  await expect(page.getByTestId('table-head').locator('[data-head-col="date"]')).toHaveAttribute('aria-sort', 'ascending');

  // September's rows pasted while November is shown; Teh Contoh with no category, Kopi Contoh with no payment method.
  await pasteInto(
    page,
    ['2026-09-14\tKedai Contoh\tGroceries\tBank Contoh\t60.700', '2026-09-13\tBioskop Contoh\tMovies\tBank Contoh\t16.000', '2026-09-13\tTeh Contoh\t\tBank Contoh\t6.200', '2026-09-12\tKopi Contoh\t\t\t8.900'].join('\n'),
  );
  const toast = page.getByTestId('paste-toast');
  await expect(toast).toContainText('Pasted 4 · 3 recorded · 1 needs a payment method');
  // November's table is November's: nothing of September's in it.
  await expect.poll(() => tableOrder(page)).toEqual(['Warung Pagi', 'Toko Siang', '(typing row)']);
  await expect(page.getByTestId('desk-title-line')).toHaveText('November 2026 · 2 recorded · 1 not recorded');
  await expectNoAmber(page);

  // Show September ›: the three recorded and the one waiting, in date order, its blue dot saying what it needs.
  await toast.getByRole('button', { name: 'Show September ›' }).click();
  await expect(page.getByTestId('chart-month')).toHaveText('September 2026');
  await expect.poll(() => tableOrder(page)).toEqual(['Kopi Contoh •', 'Bioskop Contoh', 'Teh Contoh', 'Kedai Contoh', '(typing row)']);
  await expect(dotOf(page, 'Kopi Contoh')).toHaveAttribute('title', 'Not recorded — needs a payment method');
  await expect(draftRow(page, 'Kopi Contoh').getByLabel('Row date')).toHaveValue('12 Sep');
  // Teh Contoh is recorded under Uncategorised, its cell blank; Filter's "Waiting for a category" lists it alone.
  await expect(cellOf(page.getByTestId('transaction-row').filter({ hasText: 'Teh Contoh' }), 'category')).toHaveText('');
  await page.getByRole('button', { name: /^Filter/ }).click();
  await page.getByRole('dialog', { name: 'Filter' }).getByLabel('Waiting for a category (1)').check();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('transaction-row')).toHaveCount(1);
  await expect(page.getByTestId('transaction-row')).toContainText('Teh Contoh');
  await expectNoAmber(page);

  // At a phone's width Cashflow's box says so too: Uncategorised, 1.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/transactions');
  await expect(page.getByTestId('needs-category-card')).toHaveText(/Uncategorised\s*1/);
});

test('a row typed into the last row is recorded into the list above it, and the Date header still turns the order round', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000' });
  await page.goto('/transactions');
  const typing = page.getByTestId('typing-row');
  for (const [note, amount] of [
    ['Roti Contoh', '15000'],
    ['Sate Contoh', '42000'],
  ] as const) {
    await typing.getByLabel('Row description').fill(note);
    await typing.getByLabel('Row category').fill('Restaurants');
    await typing.getByLabel('Row category').press('Enter');
    // What paid carries down to the next row: picked once.
    if (note === 'Roti Contoh') {
      await typing.getByLabel('Row payment method').fill('Bank Contoh');
      await typing.getByLabel('Row payment method').press('Enter');
    }
    await typing.getByLabel('Row amount (IDR)').fill(amount);
    await typing.getByLabel('Row amount (IDR)').press('ControlOrMeta+Enter');
    await expect(page.getByTestId('transaction-row').filter({ hasText: note })).toHaveCount(1);
    // The typing row clears once the row is saved, keeping the day and what paid.
    await expect(typing.getByLabel('Row description')).toHaveValue('');
  }
  await expect(typing.getByLabel('Row date')).toHaveValue('18 Nov');
  expect(await tableOrder(page)).toEqual(['Roti Contoh', 'Sate Contoh', '(typing row)']);
  // The Date title's menu (A4, owner 2026-12-02): Sort new to old.
  await page.getByTestId('table-head').locator('[data-head-col="date"]').click({ position: { x: 14, y: 12 } });
  await page.getByRole('menu', { name: 'Date menu' }).getByRole('menuitemradio', { name: /new to old/ }).click();
  expect(await tableOrder(page)).toEqual(['Sate Contoh', 'Roti Contoh', '(typing row)']);
  await expect(page.getByTestId('table-head').locator('[data-head-col="date"]')).toHaveAttribute('aria-sort', 'descending');
});

test('a waiting row says its date as a recorded row does: no year in this one, the year in another; a typed date reads back the same', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000' });
  await page.goto('/transactions');
  // No payment method: both wait, shown with every month's not-recorded rows.
  await pasteInto(page, ['2026-09-13\tTeh Contoh\tRestaurants\t\t6.200', '2025-12-02\tKue Contoh\t\t\t5.000'].join('\n'));
  await page.getByTestId('not-recorded-link').click();
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(2);
  const teh = draftRow(page, 'Teh Contoh');
  await expect(teh.getByLabel('Row date')).toHaveValue('13 Sep');
  await expect(draftRow(page, 'Kue Contoh').getByLabel('Row date')).toHaveValue('2 Dec 2025');
  // While typed in, the cell holds the same words; a date typed another way reads back in them once left.
  await teh.getByLabel('Row date').click();
  await expect(teh.getByLabel('Row date')).toHaveValue('13 Sep');
  await teh.getByLabel('Row date').fill('14/9');
  await teh.getByLabel('Row date').press('Tab');
  await expect(teh.getByLabel('Row description')).toBeFocused();
  await draftRow(page, 'Kue Contoh').getByLabel('Row description').click();
  await expect(teh.getByLabel('Row date')).toHaveValue('14 Sep');
});

test('Tab moves along the typing row; past Amount records the row and starts a fresh one; Tab in a waiting row goes on to the next row', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000' });
  await page.goto('/transactions');
  const typing = page.getByTestId('typing-row');
  await expect(typing.getByLabel('Row payment method')).toBeEnabled();
  // Date › Note › Category › Paid with › Amount, and ⇧Tab back; Tab in an open list takes its highlighted choice.
  await typing.getByLabel('Row date').focus();
  await page.keyboard.press('Tab');
  await expect(typing.getByLabel('Row description')).toBeFocused();
  await page.keyboard.type('Roti Contoh');
  await page.keyboard.press('Tab');
  await expect(typing.getByLabel('Row category')).toBeFocused();
  await page.keyboard.type('Restaurants');
  await expect(typing.getByRole('listbox')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(typing.getByLabel('Row payment method')).toBeFocused();
  await expect(typing.getByLabel('Row category')).toHaveValue('Restaurants');
  await page.keyboard.type('Bank Contoh');
  await page.keyboard.press('Tab');
  await expect(typing.getByLabel('Row amount (IDR)')).toBeFocused();
  await expect(typing.getByLabel('Row payment method')).toHaveValue('Bank Contoh');
  await page.keyboard.type('15000');
  await page.keyboard.press('Shift+Tab');
  await expect(typing.getByLabel('Row payment method')).toBeFocused();
  // Moving back along the row records nothing: still typing.
  await expect(page.getByTestId('transaction-row')).toHaveCount(0);
  await page.keyboard.press('Tab');
  await expect(typing.getByLabel('Row amount (IDR)')).toBeFocused();
  // Tab past Amount: the row is recorded, and a fresh row's Date takes the typing, the day and Paid with carried.
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('transaction-row').filter({ hasText: 'Roti Contoh' })).toHaveCount(1);
  await expect(typing.getByLabel('Row date')).toBeFocused();
  await expect(typing.getByLabel('Row date')).toHaveValue('18 Nov');
  await expect(typing.getByLabel('Row description')).toHaveValue('');
  // A second row with no payment method: Tab past Amount keeps it waiting, with its dot.
  await typing.getByLabel('Row payment method').fill('');
  await typing.getByLabel('Row description').fill('Sate Contoh');
  await typing.getByLabel('Row amount (IDR)').fill('42000');
  await typing.getByLabel('Row amount (IDR)').press('Tab');
  await expect(dotOf(page, 'Sate Contoh')).toHaveAttribute('title', 'Not recorded — needs a payment method');
  await expect(typing.getByLabel('Row date')).toBeFocused();
  await typing.getByLabel('Row description').fill('Kopi Contoh');
  await typing.getByLabel('Row amount (IDR)').fill('9000');
  await typing.getByLabel('Row amount (IDR)').press('Tab');
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(2);
  expect(await tableOrder(page)).toEqual(['Roti Contoh', 'Sate Contoh •', 'Kopi Contoh •', '(typing row)']);
  // In the waiting rows: past Amount to the next row's Date, ⇧Tab from a Date back to the row above's Amount.
  await draftRow(page, 'Sate Contoh').getByLabel('Row amount (IDR)').click();
  await page.keyboard.press('Tab');
  await expect(draftRow(page, 'Kopi Contoh').getByLabel('Row date')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(draftRow(page, 'Sate Contoh').getByLabel('Row amount (IDR)')).toBeFocused();
});

test('a waiting row has a dot and no buttons of its own: ⌫ on the rows picked discards them, and Undo brings them back', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000' });
  await page.goto('/transactions');
  await pasteInto(page, ['2026-11-03\tRoti Contoh\tRestaurants\tBank Contoh\t15.000', '2026-11-04\tSate Contoh\tRestaurants\t\t42.000', '2026-11-05\tKopi Contoh\tRestaurants\t\t9.000'].join('\n'));
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(2);
  const sate = draftRow(page, 'Sate Contoh');
  await expect(sate.getByRole('button', { name: /^Record/ })).toHaveCount(0);
  await expect(sate.getByRole('button', { name: 'Discard' })).toHaveCount(0);
  // The typing row and the recorded rows have no dot, and nothing has a circle.
  await expect(page.getByTestId('typing-row').getByTestId('not-recorded-dot')).toHaveCount(0);
  await expect(page.getByTestId('not-recorded-dot')).toHaveCount(2);
  await expect(page.getByTestId('waiting-tick')).toHaveCount(0);

  // ⌘-click picks two, ⌫ discards both; Undo brings them back.
  await sate.getByLabel('Row date').click({ modifiers: ['ControlOrMeta'] });
  await draftRow(page, 'Kopi Contoh').getByLabel('Row date').click({ modifiers: ['ControlOrMeta'] });
  await page.keyboard.press('Backspace');
  const toast = page.getByTestId('discarded-toast');
  await expect(toast).toContainText('Discarded 2 waiting rows');
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(0);
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(2);
  // ⌫ in a cell being typed in only deletes text.
  await draftRow(page, 'Sate Contoh').getByLabel('Row description').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Backspace');
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(2);
  await expect(page.getByTestId('not-recorded-row').first().getByLabel('Row description')).toHaveValue('Sate Conto');
});

test('a click on the first waiting row and ⇧-click on the last picks every waiting row between; ⌘-click still takes one out', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000' });
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Warung Pagi', paidWith: 'Bank Contoh', category: 'Restaurants', amount: '27000', date: '2026-11-02' });
  await page.goto('/transactions');
  await pasteInto(
    page,
    ['2026-11-08\tToko Buah Contoh\tGroceries\t\t412.300', '2026-11-09\tKedai Teh Contoh\t\t\t18.000', '2026-11-12\tApotek Contoh\tPharmacy\t\t75.500', '2026-11-14\tRoti Contoh\tGroceries\t\t32.000'].join('\n'),
  );
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(4);

  // Click the first (into its cell, as ever), ⇧-click the third: the three between, not the recorded row above them.
  await draftRow(page, 'Toko Buah Contoh').getByLabel('Row description').click();
  await expect(draftRow(page, 'Toko Buah Contoh').getByLabel('Row description')).toBeFocused();
  await draftRow(page, 'Apotek Contoh').getByLabel('Row description').click({ modifiers: ['Shift'] });
  const picked = page.getByTestId('cashflow-selection');
  await expect(picked.getByTestId('peek-title')).toHaveText('3 selected');
  await expect(page.locator('[data-testid="not-recorded-row"][data-selected="true"]')).toHaveCount(3);
  await expect(page.locator('[data-picked="true"]')).toHaveCount(0);
  // No Record many: a row records itself once whole.
  await expect(picked.getByTestId('record-many')).toHaveCount(0);

  // ⌘-click takes one out.
  await draftRow(page, 'Kedai Teh Contoh').getByLabel('Row date').click({ modifiers: ['ControlOrMeta'] });
  await expect(picked.getByTestId('peek-title')).toHaveText('2 selected');
});

test('Return ends a cell’s typing and leaves it picked; a row of the table it made whole records itself; ⌘Return records too', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000' });
  await page.goto('/transactions');
  await pasteInto(page, ['2026-11-16\tRoti Contoh\tRestaurants\t\t15.000', '2026-11-17\tSate Contoh\tRestaurants\t\t42.000'].join('\n'));
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(2);
  const recorded = page.getByTestId('transaction-row');

  // Return in a waiting row's cell: the typing ends, what was typed is kept, the cell is picked; still no payment method.
  const roti = draftRow(page, 'Roti Contoh');
  await roti.getByLabel('Row description').fill('Roti Bakar Contoh');
  await page.keyboard.press('Enter');
  const note = draftRow(page, 'Roti Bakar Contoh');
  await expect(note.getByLabel('Row description')).not.toBeFocused();
  await expect(note.locator('[data-cell="description"]')).toHaveAttribute('data-picked', 'true');
  await expect(recorded).toHaveCount(0);

  // Its payment method chosen and Return: whole, it records itself.
  await note.getByLabel('Row payment method').click();
  await page.keyboard.type('Bank Contoh');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(recorded.filter({ hasText: 'Roti Bakar Contoh' })).toHaveCount(1);
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(1);
  // ⌘Z puts it back waiting.
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(2);
  await expect(recorded).toHaveCount(0);
});
