import { expect, type Locator, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';

/*
 * The Mac Cashflow table like Sheets or Notion (owner 2026-12-04, mockup 2026-12-04-mac-paste-flow, P3 + S6): ⌘V on a
 * cell lands the rows there, column by column; a row with a date, an amount and a payment method is recorded at once;
 * one missing any of them waits in place with Mail's blue dot and a red corner on the empty cell, and records itself
 * once filled and left. A toast says what happened; ⌘Z takes the whole paste back. No pop-up, no Record button, no tick
 * circles, and nothing typed or pasted here goes to Review. Every name, figure and card here is invented.
 */

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
  await page.clock.setSystemTime(new Date('2026-10-20T12:00:00'));
});

const TEN = [
  ['2026-10-03', 'Ride Kilat', 'Parking', 'Bank Contoh', '10.000'],
  ['2026-10-04', 'Kedai Nasi', 'Restaurants', 'Bank Contoh', '17.500'],
  ['2026-10-05', 'Apotek Sehat', 'Groceries', 'Bank Contoh', '25.000'],
  ['2026-10-06', 'Roti Pagi', 'Groceries', '', '32.500'],
  ['2026-10-07', 'Kopi Senja', 'Restaurants', 'Bank Contoh', '40.000'],
  ['2026-10-08', 'Bensin Jaya', 'Parking', 'Bank Contoh', '47.500'],
  ['2026-10-09', 'Listrik Token', 'Groceries', '', '55.000'],
  ['2026-10-10', 'Kado Ulang', 'Restaurants', 'Bank Contoh', '62.500'],
  ['2026-10-11', 'Buku Pintar', '', 'Bank Contoh', '70.000'],
  ['2026-10-12', 'Parkir Mall', 'Parking', 'Bank Contoh', '77.500'],
];
const lines = (rows: readonly (readonly string[])[]) => rows.map((row) => row.join('\t')).join('\n');

/** ⌘V of rows copied from a sheet, with the typing row's cell for `column` clicked. */
async function pasteAt(page: Page, text: string, label = 'Row date') {
  const typing = page.getByTestId('typing-row');
  await expect(typing.getByLabel('Row payment method')).toBeEnabled();
  await typing.getByLabel(label).click();
  await typing.getByLabel(label).evaluate((input, plain) => {
    const data = new DataTransfer();
    data.setData('text/plain', plain);
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}

const draftRow = (page: Page, note: string) => page.getByTestId('not-recorded-row').filter({ has: page.locator(`input[value="${note}"]`) });
const recordedRow = (page: Page, note: string) => page.getByTestId('transaction-row').filter({ hasText: note });
const spent = (page: Page) => page.getByTestId('tile-spent');
const cellOf = (row: Locator, column: string) => row.locator(`[data-cell="${column}"]`);

/** The notes of the table's rows top to bottom, recorded or not, then the typing row. */
async function tableOrder(page: Page): Promise<string[]> {
  return page.getByRole('region', { name: 'Transactions' }).evaluate((box) =>
    [...box.querySelectorAll<HTMLElement>('[data-testid="transaction-row"], [data-testid="not-recorded-row"], [data-testid="typing-row"]')].map((row) => {
      if (row.dataset.testid === 'typing-row') return '(typing row)';
      const input = row.querySelector<HTMLInputElement>('input[aria-label="Row description"]');
      return input ? `${input.value} •` : (row.querySelector('[data-cell="description"]')?.textContent ?? '');
    }),
  );
}

test('ten rows pasted: eight recorded at once, two wait in place with a blue dot and a red corner; filled, one records itself', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000', opened: '2026-09-01' });
  await page.goto('/transactions');
  await expect(page.getByTestId('chart-month')).toHaveText('October 2026');
  const before = (await spent(page).textContent()) ?? '';

  await pasteAt(page, lines(TEN));
  // No pop-up: the rows are in the table.
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('transaction-row')).toHaveCount(8, { timeout: 20_000 });
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(2);
  const toast = page.getByTestId('paste-toast');
  await expect(toast).toContainText('Pasted 10 · 8 recorded · 2 need a payment method');
  await expect(toast.getByRole('button', { name: /Undo/ })).toContainText('⌘Z');
  // The boxes count what was recorded.
  await expect(spent(page)).not.toHaveText(before);
  await expect(spent(page)).toContainText('350.000');

  // In date order with the others, no grouping; the typing row last.
  expect(await tableOrder(page)).toEqual(['Ride Kilat', 'Kedai Nasi', 'Apotek Sehat', 'Roti Pagi •', 'Kopi Senja', 'Bensin Jaya', 'Listrik Token •', 'Kado Ulang', 'Buku Pintar', 'Parkir Mall', '(typing row)']);
  // Each waiting row: the blue dot saying what is missing, a red corner on the empty cell and its word in grey.
  for (const note of ['Roti Pagi', 'Listrik Token']) {
    const row = draftRow(page, note);
    await expect(row.getByTestId('not-recorded-dot')).toHaveAttribute('title', 'Not recorded — needs a payment method');
    await expect(row.getByTestId('missing-corner')).toHaveCount(1);
    await expect(cellOf(row, 'paid').getByTestId('missing-corner')).toHaveCount(1);
    await expect(row.getByLabel('Row payment method')).toHaveAttribute('placeholder', 'Payment method');
  }
  // A recorded row has no dot; a blank category records as Uncategorised and stays blank.
  await expect(page.getByTestId('transaction-row').getByTestId('not-recorded-dot')).toHaveCount(0);
  await expect(cellOf(recordedRow(page, 'Buku Pintar'), 'category')).toHaveText('');
  // No Record button, no Record N, no tick circles.
  await expect(page.getByTestId('record-ticked')).toHaveCount(0);
  await expect(page.getByTestId('waiting-tick')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Transactions' }).getByRole('button', { name: /^Record/ })).toHaveCount(0);
  await expect(page.getByTestId('desk-title-line')).toHaveText('October 2026 · 8 recorded · 2 not recorded');

  // The empty cell filled from its list and left: the row records itself, its dot gone.
  const roti = draftRow(page, 'Roti Pagi');
  await roti.getByLabel('Row payment method').click();
  await page.keyboard.type('Bank');
  await page.getByRole('listbox').getByRole('option', { name: /Bank Contoh/ }).click();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(1);
  await expect(recordedRow(page, 'Roti Pagi')).toHaveCount(1);
  await expect(spent(page)).toContainText('382.500');
  await expect(page.getByTestId('desk-title-line')).toHaveText('October 2026 · 9 recorded · 1 not recorded');

  // Review is the inbox for what came in by itself: nothing typed or pasted in the table is there.
  const nav = page.locator('aside').getByRole('navigation', { name: 'Sections' });
  await expect(nav.getByRole('link', { name: /^Review/ })).toHaveText(/^Review$/);
  await nav.getByRole('link', { name: /^Review/ }).click();
  await expect(page.getByTestId('review-page')).toBeVisible();
  await expect(page.getByTestId('review-page')).not.toContainText('Listrik Token');
  await expect(page.getByTestId('review-page')).not.toContainText('Roti Pagi');
});

test('⌘Z takes a fresh paste back whole: what it recorded and what waits', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000', opened: '2026-09-01' });
  await page.goto('/transactions');
  await expect(spent(page)).toContainText('Rp');
  const before = (await spent(page).textContent()) ?? '';
  await pasteAt(page, lines(TEN.slice(0, 4)));
  await expect(page.getByTestId('transaction-row')).toHaveCount(3, { timeout: 20_000 });
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(1);
  await expect(page.getByTestId('paste-toast')).toContainText('Pasted 4 · 3 recorded · 1 needs a payment method');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByTestId('transaction-row')).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(0);
  await expect(page.getByTestId('paste-toast')).toHaveCount(0);
  await expect(spent(page)).toHaveText(before);

  // The toast's own Undo does the same.
  await pasteAt(page, lines(TEN.slice(4, 7)));
  await expect(page.getByTestId('transaction-row')).toHaveCount(2, { timeout: 20_000 });
  await page.getByTestId('paste-toast').getByRole('button', { name: /Undo/ }).click();
  await expect(page.getByTestId('transaction-row')).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(0);
});

test('a paste lands from the cell clicked, column by column', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000', opened: '2026-09-01' });
  await page.goto('/transactions');
  // Clicked on Note: Note, Category, Payment method, Amount; no date, so it waits for one.
  await pasteAt(page, 'Teh Manis\tRestaurants\tBank Contoh\t8.000', 'Row description');
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(1, { timeout: 20_000 });
  const teh = draftRow(page, 'Teh Manis');
  await expect(teh.getByLabel('Row category')).toHaveValue('Restaurants');
  await expect(teh.getByLabel('Row payment method')).toHaveValue('Bank Contoh');
  await expect(teh.getByTestId('not-recorded-dot')).toHaveAttribute('title', 'Not recorded — needs a date');
  await expect(cellOf(teh, 'date').getByTestId('missing-corner')).toHaveCount(1);
  await expect(page.getByTestId('paste-toast')).toContainText('Pasted 1 · 0 recorded · 1 needs a date');
  // A date typed and the row left: recorded.
  await teh.getByLabel('Row date').fill('15 Oct');
  await teh.getByLabel('Row date').press('Enter');
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(0);
  await expect(recordedRow(page, 'Teh Manis')).toHaveCount(1);
});

test('＋ Add credit card from the Payment method list: the new card comes back chosen and the row records itself', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000', opened: '2026-09-01' });
  await page.goto('/transactions');
  await pasteAt(page, lines([TEN[3]!]));
  const roti = draftRow(page, 'Roti Pagi');
  await expect(roti).toHaveCount(1, { timeout: 20_000 });
  await roti.getByLabel('Row payment method').click();
  await page.keyboard.type('Star');
  const list = page.getByRole('listbox');
  // Typing filters the list, which always ends with the two adds.
  await expect(list.getByTestId('combo-add')).toHaveText(['＋ Add credit card “Star”', '＋ Add account “Star”']);
  await list.getByRole('option', { name: '＋ Add credit card “Star”' }).click();
  const peek = page.getByTestId('new-paid-peek');
  await expect(peek.getByRole('heading')).toContainText('New credit card');
  await expect(peek.getByLabel('Name')).toHaveValue('Star');
  await peek.getByLabel('Last 4 digits').fill('0154');
  await peek.getByRole('button', { name: 'Add card' }).click();
  await expect(peek).toHaveCount(0);
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(0, { timeout: 20_000 });
  await expect(cellOf(recordedRow(page, 'Roti Pagi'), 'paid')).toContainText('Star');

  // With nothing typed, the list still ends with both adds.
  await page.getByTestId('typing-row').getByLabel('Row payment method').click();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('listbox').getByTestId('combo-add')).toHaveText(['＋ Add credit card', '＋ Add account']);
});

test('hovering a row shows the open icon: it opens the side peek; a click elsewhere in the row only picks the cell', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000', opened: '2026-09-01' });
  await page.goto('/transactions');
  await pasteAt(page, lines(TEN.slice(0, 4)));
  await expect(page.getByTestId('transaction-row')).toHaveCount(3, { timeout: 20_000 });
  const kedai = recordedRow(page, 'Kedai Nasi');
  // A click on a cell picks it; no peek.
  await cellOf(kedai, 'amount').click();
  await expect(page.locator('[data-picked="true"]')).toHaveCount(1);
  await expect(page.getByRole('complementary', { name: 'Transaction details' })).toHaveCount(0);
  // Hover: the icon, no word.
  await page.mouse.move(2, 2);
  await expect(kedai.getByTestId('open-row')).toHaveCSS('opacity', '0');
  await kedai.hover();
  await expect(kedai.getByTestId('open-row')).toHaveCSS('opacity', '1');
  await expect(kedai.getByTestId('open-row')).toHaveText('');
  await kedai.getByTestId('open-row').click();
  const peek = page.getByRole('complementary', { name: 'Transaction details' });
  await expect(peek.getByTestId('peek-title')).toHaveText('Kedai Nasi');
  await page.keyboard.press('Escape');
  await expect(peek).toHaveCount(0);

  // A row not recorded: its missing field first, Record once whole.
  const roti = draftRow(page, 'Roti Pagi');
  await roti.hover();
  await roti.getByTestId('open-row').click();
  const draft = page.getByTestId('draft-row-peek');
  await expect(draft.getByTestId('peek-subtitle')).toHaveText('Not recorded — needs a payment method');
  await expect(draft.locator('[data-testid^="peek-field-"]').first()).toHaveAttribute('data-testid', 'peek-field-paid');
  await expect(draft.getByRole('button', { name: 'Record' })).toBeDisabled();
  await draft.getByLabel('Payment method').click();
  await page.keyboard.type('Bank');
  await page.getByRole('listbox').getByRole('option', { name: /Bank Contoh/ }).click();
  await expect(draft.getByRole('button', { name: 'Record' })).toBeEnabled();
  await draft.getByRole('button', { name: 'Record' }).click();
  await expect(draft).toHaveCount(0);
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(0, { timeout: 20_000 });
  await expect(recordedRow(page, 'Roti Pagi')).toHaveCount(1);
});

test('"2 not recorded" filters the table to those rows, with a pill whose ✕ takes it off', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000', opened: '2026-09-01' });
  await page.goto('/transactions');
  await pasteAt(page, lines(TEN));
  await expect(page.getByTestId('transaction-row')).toHaveCount(8, { timeout: 20_000 });
  await page.getByTestId('not-recorded-link').click();
  await expect(page.getByTestId('transaction-row')).toHaveCount(0);
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(2);
  const pill = page.getByTestId('pill-not-recorded');
  await expect(pill).toContainText('Not recorded');
  await pill.getByRole('button', { name: 'Clear the Not recorded filter' }).click();
  await expect(page.getByTestId('transaction-row')).toHaveCount(8);
  await expect(page.getByTestId('pill-not-recorded')).toHaveCount(0);
});

test('a row typed by hand records when it is left, never mid-typing; one missing a payment method waits with its dot', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000', opened: '2026-09-01' });
  await page.goto('/transactions');
  const typing = page.getByTestId('typing-row');
  await expect(typing.getByLabel('Row payment method')).toBeEnabled();
  await typing.getByLabel('Row description').fill('Sate Malam');
  await typing.getByLabel('Row payment method').click();
  await page.keyboard.type('Bank');
  await page.keyboard.press('Enter');
  await typing.getByLabel('Row amount (IDR)').fill('42000');
  // Still typing: nothing recorded yet.
  await expect(page.getByTestId('transaction-row')).toHaveCount(0);
  // Return leaves it: recorded, and a fresh row takes the typing.
  await typing.getByLabel('Row amount (IDR)').press('Enter');
  await expect(recordedRow(page, 'Sate Malam')).toHaveCount(1);
  await expect(typing.getByLabel('Row description')).toHaveValue('');

  // A row with no payment method, left by a click elsewhere: it waits, with its dot.
  await typing.getByLabel('Row payment method').fill('');
  await typing.getByLabel('Row description').fill('Es Teh');
  await typing.getByLabel('Row amount (IDR)').fill('5000');
  await page.getByTestId('desk-title-line').click();
  await expect(draftRow(page, 'Es Teh')).toHaveCount(1);
  await expect(draftRow(page, 'Es Teh').getByTestId('not-recorded-dot')).toHaveAttribute('title', 'Not recorded — needs a payment method');
});

/* Review fixes (4 Dec): what a paste's ⌘Z and its toast's Undo take back, whatever happened to its rows since. */

test('a row filled in from what another taught records with it, and one ⌘Z puts them all back waiting', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000', opened: '2026-09-01' });
  await page.goto('/transactions');
  await expect(spent(page)).toContainText('Rp');
  const before = (await spent(page).textContent()) ?? '';
  // A payment method no account here is named: the three wait for it.
  await pasteAt(page, lines([['2026-10-03', 'Toko Satu', 'Groceries', 'Kartu Kawan', '11.000'], ['2026-10-04', 'Toko Dua', 'Groceries', 'Kartu Kawan', '12.000'], ['2026-10-05', 'Toko Tiga', 'Groceries', 'Kartu Kawan', '13.000']]));
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(3, { timeout: 20_000 });
  // Bank Contoh picked on the first and the row left: "Kartu Kawan" is learnt, the other two fill in, and all three record.
  await draftRow(page, 'Toko Satu').getByLabel('Row payment method').click();
  await page.keyboard.type('Bank Contoh');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('transaction-row')).toHaveCount(3, { timeout: 20_000 });
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(0);
  // One ⌘Z: the three wait again; another: the paste is gone, and nothing was spent.
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(3, { timeout: 20_000 });
  await expect(page.getByTestId('transaction-row')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByTestId('transaction-row')).toHaveCount(0);
  await expect(spent(page)).toHaveText(before);
});

test('⌘Z takes a paste back even after one of its rows was edited: the edit is voided where it stands', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000', opened: '2026-09-01' });
  await page.goto('/transactions');
  await expect(spent(page)).toContainText('Rp');
  const before = (await spent(page).textContent()) ?? '';
  await pasteAt(page, lines(TEN.slice(0, 2)));
  await expect(page.getByTestId('transaction-row')).toHaveCount(2, { timeout: 20_000 });
  // The amount of one changed in its cell: the edit replaces the transaction under another id.
  await cellOf(recordedRow(page, 'Kedai Nasi'), 'amount').click();
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData('text/plain', '20.000');
    (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(recordedRow(page, 'Kedai Nasi')).toContainText('20.000', { timeout: 20_000 });
  // ⌘Z puts the amount back; ⌘Z again takes the whole paste back — the row edited twice included.
  await page.keyboard.press('ControlOrMeta+z');
  await expect(recordedRow(page, 'Kedai Nasi')).toContainText('17.500', { timeout: 20_000 });
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByTestId('transaction-row')).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(0);
  await expect(spent(page)).toHaveText(before);
});

test('the toast’s Undo takes back a row of the paste recorded since, as ⌘Z would', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000', opened: '2026-09-01' });
  await page.goto('/transactions');
  await pasteAt(page, lines([TEN[3]!, TEN[6]!]));
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(2, { timeout: 20_000 });
  const roti = draftRow(page, 'Roti Pagi');
  await roti.getByLabel('Row payment method').click();
  await page.keyboard.type('Bank Contoh');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(recordedRow(page, 'Roti Pagi')).toHaveCount(1, { timeout: 20_000 });
  await page.getByTestId('paste-toast').getByRole('button', { name: /Undo/ }).click();
  await expect(page.getByTestId('transaction-row')).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(0);
  // Nothing of it is left for ⌘Z to bring back.
  await page.keyboard.press('ControlOrMeta+z');
  await page.waitForTimeout(1_000);
  await expect(page.getByTestId('transaction-row')).toHaveCount(0);
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(0);
});

test('⌘Z pressed while a paste is still landing takes that paste back, not the change before it', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000', opened: '2026-09-01' });
  await page.goto('/transactions');
  const typing = page.getByTestId('typing-row');
  await expect(typing.getByLabel('Row payment method')).toBeEnabled();
  await typing.getByLabel('Row description').fill('Sate Malam');
  await typing.getByLabel('Row payment method').click();
  await page.keyboard.type('Bank Contoh');
  await page.keyboard.press('Enter');
  await typing.getByLabel('Row amount (IDR)').fill('42000');
  await typing.getByLabel('Row amount (IDR)').press('Enter');
  await expect(recordedRow(page, 'Sate Malam')).toHaveCount(1);
  await pasteAt(page, lines(TEN));
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByTestId('transaction-row')).toHaveCount(1, { timeout: 30_000 });
  await expect(recordedRow(page, 'Sate Malam')).toHaveCount(1);
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(0);
  await expect(page.getByTestId('paste-toast')).toHaveCount(0);
});

test('a row made whole in its peek records itself once the peek is left', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000', opened: '2026-09-01' });
  await page.goto('/transactions');
  await pasteAt(page, lines([TEN[3]!]));
  const roti = draftRow(page, 'Roti Pagi');
  await expect(roti).toHaveCount(1, { timeout: 20_000 });
  await roti.hover();
  await roti.getByTestId('open-row').click();
  const peek = page.getByTestId('draft-row-peek');
  await peek.getByLabel('Payment method').click();
  await page.keyboard.type('Bank');
  await page.getByRole('listbox').getByRole('option', { name: /Bank Contoh/ }).click();
  // Still open, still waiting; ✕ leaves it, and whole, it records itself.
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(1);
  await peek.getByRole('button', { name: 'Close' }).click();
  await expect(peek).toHaveCount(0);
  await expect(recordedRow(page, 'Roti Pagi')).toHaveCount(1, { timeout: 20_000 });
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(0);
});

/* Re-review (4 Dec): what the toast's Undo leaves on the stack, and leaving a peek for ＋ Add. */

/** The Payment method cells of these not-recorded rows, dragged blue, given Bank Contoh at once (one change). */
async function payAllWithBank(page: Page, first: Locator, last: Locator) {
  await cellOf(first, 'paid').hover({ position: { x: 6, y: 6 } });
  await page.mouse.down();
  await cellOf(last, 'paid').hover({ position: { x: 8, y: 8 } });
  await page.mouse.up();
  await page.keyboard.press('Enter');
  await page.getByRole('dialog', { name: /^Payment method, for \d rows$/ }).getByRole('button', { name: /Bank Contoh/ }).first().click();
}

test('after the toast’s Undo, ⌘Z and ⇧⌘Z bring back nothing of the paste, whatever was done to its rows since', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000', opened: '2026-09-01' });
  await page.goto('/transactions');
  await pasteAt(page, lines([TEN[3]!, TEN[6]!]));
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(2, { timeout: 20_000 });
  // Both payment methods filled as one change: whole, both record.
  await payAllWithBank(page, draftRow(page, 'Roti Pagi'), draftRow(page, 'Listrik Token'));
  await expect(page.getByTestId('transaction-row')).toHaveCount(2, { timeout: 20_000 });
  await page.getByTestId('paste-toast').getByRole('button', { name: /Undo/ }).click();
  await expect(page.getByTestId('transaction-row')).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await page.waitForTimeout(1_500);
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await page.waitForTimeout(1_500);
  await expect(page.getByTestId('transaction-row')).toHaveCount(0);
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(0);
});

test('after the toast’s Undo, ⌘Z does not trip over a recorded row of the paste edited since', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000', opened: '2026-09-01' });
  await page.goto('/transactions');
  await pasteAt(page, lines([TEN[1]!]));
  await expect(page.getByTestId('transaction-row')).toHaveCount(1, { timeout: 20_000 });
  await cellOf(recordedRow(page, 'Kedai Nasi'), 'amount').click();
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData('text/plain', '20.000');
    (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(recordedRow(page, 'Kedai Nasi')).toContainText('20.000', { timeout: 20_000 });
  await page.getByTestId('paste-toast').getByRole('button', { name: /Undo/ }).click();
  await expect(page.getByTestId('transaction-row')).toHaveCount(0, { timeout: 20_000 });
  await page.keyboard.press('ControlOrMeta+z');
  await page.waitForTimeout(1_500);
  await expect(page.getByTestId('transaction-row')).toHaveCount(0);
  await expect(page.getByText(/already void/)).toHaveCount(0);
});

test('the toast’s Undo leaves a row of another paste its ⌘Z, though one change recorded both', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000', opened: '2026-09-01' });
  await page.goto('/transactions');
  // Two pastes, each a row naming a payment method no account here is named: both wait.
  await pasteAt(page, lines([['2026-10-03', 'Toko Satu', 'Groceries', 'Kartu Kawan', '11.000']]));
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(1, { timeout: 20_000 });
  await pasteAt(page, lines([['2026-10-04', 'Toko Dua', 'Groceries', 'Kartu Kawan', '12.000']]));
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(2, { timeout: 20_000 });
  // Bank Contoh picked on the first paste's row: "Kartu Kawan" is learnt, the second paste's row fills in — one change.
  await draftRow(page, 'Toko Satu').getByLabel('Row payment method').click();
  await page.keyboard.type('Bank Contoh');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('transaction-row')).toHaveCount(2, { timeout: 20_000 });
  // The second paste taken back from its toast: its row goes, the first paste's row stays recorded.
  await page.getByTestId('paste-toast').getByRole('button', { name: /Undo/ }).click();
  await expect(page.getByTestId('transaction-row')).toHaveCount(1, { timeout: 20_000 });
  await expect(recordedRow(page, 'Toko Satu')).toHaveCount(1);
  // ⌘Z still puts the first paste's row back waiting; the second paste's row does not come back.
  await page.keyboard.press('ControlOrMeta+z');
  await expect(draftRow(page, 'Toko Satu')).toHaveCount(1, { timeout: 20_000 });
  await expect(page.getByTestId('transaction-row')).toHaveCount(0);
  await expect(draftRow(page, 'Toko Dua')).toHaveCount(0);
});

test('choosing ＋ Add credit card in the peek is no leaving of the row: cancelled, it still waits', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '9000000', opened: '2026-09-01' });
  await page.goto('/transactions');
  await pasteAt(page, lines([TEN[3]!]));
  const roti = draftRow(page, 'Roti Pagi');
  await expect(roti).toHaveCount(1, { timeout: 20_000 });
  await roti.hover();
  await roti.getByTestId('open-row').click();
  const peek = page.getByTestId('draft-row-peek');
  const paid = peek.getByLabel('Payment method');
  await paid.click();
  await page.keyboard.type('Bank');
  await page.getByRole('listbox').getByRole('option', { name: /Bank Contoh/ }).click();
  // Then, in the same box, a new card instead — and that form cancelled.
  await paid.click();
  await paid.fill('Star');
  await page.getByRole('listbox').getByRole('option', { name: '＋ Add credit card “Star”' }).click();
  const form = page.getByTestId('new-paid-peek');
  await expect(form).toBeVisible();
  await form.getByRole('button', { name: 'Cancel' }).click();
  await expect(form).toHaveCount(0);
  await page.waitForTimeout(1_500);
  await expect(page.getByTestId('transaction-row')).toHaveCount(0);
  await expect(page.getByTestId('not-recorded-row')).toHaveCount(1);
});
