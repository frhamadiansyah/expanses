import { expect, type Page, test } from '@playwright/test';
import { openAccount, openCard, walletCard } from './accounts';
import { addForm, addTransaction, saveButton } from './add-transaction';
import { chooseCardPayFrom } from './card-section';
import { mockRates } from './pockets';
import { holdAndMove, offset, openWalletMenu } from './wallet';
import { doubleClickInPlace } from './desk-double-click';
import { macV2 } from './mac-detail';

/*
 * Wallet on a wide screen (Mac Wallet): the Balance box and where the money sits over every card Wallet holds, each its
 * own face, grouped as bank accounts, cash & e-wallets, credit cards and foreign currency with each group's total. A
 * click opens a card's side peek, a double-click its page; List shows the same cards as rows; a face or row held and
 * moved among its group takes its new place. Invented figures.
 */

const peek = (page: Page) => page.getByTestId('wallet-peek');
const group = (page: Page, key: 'bank' | 'cash' | 'credit' | 'foreign') => page.getByTestId(`wallet-group-${key}`);

/** A face's name, read from its link. */
const faceNames = async (page: Page, key: 'bank' | 'cash' | 'credit' | 'foreign') =>
  (
    await group(page, key)
      .getByTestId('wallet-card')
      .getByRole('link')
      .evaluateAll((links) => links.map((link) => link.getAttribute('aria-label') ?? ''))
  ).map((name) => name.split(',')[0]);

test('the cards are grouped by what they are, each group adding up its faces, and the Balance, the split and the sidebar read the same money', async ({
  page,
}) => {
  // Group totals, the Balance box and the split are v2 parts of Mac Wallet.
  await macV2(page);
  await mockRates(page, { USD: 16_000 });
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '5000000' });
  await openAccount(page, { subtype: 'savings', name: 'Jenius', balance: '2000000' });
  await openAccount(page, { subtype: 'cash', name: 'Pocket cash', balance: '250000' });
  await openAccount(page, { subtype: 'ewallet', name: 'GoPay', balance: '150000' });
  await openAccount(page, { subtype: 'cash', name: 'Dollar cash', currency: 'USD', balance: '100', rate: '16000' });
  await openCard(page, { name: 'Blue Card', owed: '500000', last4: '4242' });

  await page.goto('/wallet');
  await expect(page.getByRole('heading', { name: 'Wallet', exact: true })).toBeVisible();
  // Every card a face, in its group, in Wallet's order within it.
  // With the v2 parts on, the faces sit in the Accounts box.
  await expect(page.getByRole('region', { name: 'Accounts' }).getByTestId('wallet-card')).toHaveCount(6);
  expect(await faceNames(page, 'bank')).toEqual(['BCA Tahapan', 'Jenius']);
  expect(await faceNames(page, 'cash')).toEqual(['Pocket cash', 'GoPay']);
  expect(await faceNames(page, 'credit')).toEqual(['Blue Card']);
  expect(await faceNames(page, 'foreign')).toEqual(['Dollar cash']);
  // Each face prints its own figure; the dollars in dollars.
  await expect(group(page, 'foreign').getByTestId('face-figure')).toContainText('100');
  await expect(group(page, 'credit').getByTestId('face-figure')).toContainText('500.000');

  // Each group's total is its faces added up, in rupiah; the cards' as owed.
  await expect(group(page, 'bank').getByTestId('wallet-group-total')).toHaveText(/7\.000\.000$/);
  await expect(group(page, 'cash').getByTestId('wallet-group-total')).toHaveText(/400\.000$/);
  await expect(group(page, 'credit').getByTestId('wallet-group-total')).toContainText('500.000');
  await expect(group(page, 'foreign').getByTestId('wallet-group-total')).toHaveText(/^≈ .*1\.600\.000$/);

  // The Balance: the money (7.000.000 + 400.000 + 1.600.000) less the card's 500.000; an estimate, dollars being in it.
  const box = page.getByTestId('wallet-balance');
  await expect(box.getByTestId('wallet-balance-figure')).toHaveText(/^≈ .*8\.500\.000$/);
  await expect(box.getByTestId('wallet-spending-row')).toContainText('9.000.000');
  await expect(box.getByTestId('wallet-cards-row')).toContainText('500.000');
  // The line's change over 30 days is the money that came in: every opening balance, within the month.
  await expect(box.getByTestId('wallet-balance-change')).toContainText('in 30 days');

  // Where the money sits: the two largest named, the other three folded together; whole percents adding to 100.
  const split = page.getByTestId('wallet-split').getByTestId('wallet-split-row');
  await expect(split).toHaveCount(3);
  await expect(split.nth(0)).toContainText('BCA Tahapan');
  await expect(split.nth(0)).toContainText('56%');
  await expect(split.nth(1)).toContainText('Jenius');
  await expect(split.nth(1)).toContainText('22%');
  await expect(split.nth(2)).toContainText('Others · 3 accounts');
  await expect(split.nth(2)).toContainText('22%');

  // The sidebar's Accounts read the same figures: the bank's 5 jt, the card's 500.000 owed.
  await page.getByRole('button', { name: 'Show accounts' }).click();
  const sections = page.getByRole('navigation', { name: 'Sections' });
  await expect(sections.getByRole('link', { name: /^BCA Tahapan/ })).toContainText('5 jt');
  await expect(sections.getByRole('link', { name: /^Blue Card/ })).toContainText('500.000');
});

test('a click opens a card’s side peek — its figure, what it is, Transfer and Edit, its last rows — ⌃ ⌄ and the arrows step, Esc closes, a double-click opens its page', async ({
  page,
}) => {
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '5000000' });
  await openAccount(page, { subtype: 'cash', name: 'Pocket cash', balance: '250000' });
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Noodle House', paidWith: 'BCA Tahapan', category: 'Groceries', amount: '50000' });

  await page.goto('/wallet');
  const bca = walletCard(page, 'BCA Tahapan');
  await bca.click();
  await expect(page).toHaveURL(/\/wallet$/);
  await expect(peek(page)).toBeVisible();
  await expect(peek(page).getByTestId('peek-title')).toHaveText('BCA Tahapan');
  await expect(peek(page).getByTestId('peek-figure')).toContainText('4.950.000');
  await expect(peek(page).getByTestId('peek-line')).toHaveText('Current account · IDR');
  await expect(bca).toHaveAttribute('aria-current', 'true');
  for (const name of ['Transfer', 'Edit', 'Open']) await expect(peek(page).getByRole('button', { name, exact: true })).toBeVisible();
  await expect(peek(page).getByRole('button', { name: 'Pay', exact: true })).toHaveCount(0);
  await expect(peek(page).getByRole('button', { name: 'Move', exact: true })).toHaveCount(0);
  // Its last rows, the purchase among them; the opening balance is not.
  await expect(peek(page).getByTestId('peek-recent-row')).toHaveCount(1);
  await expect(peek(page).getByTestId('peek-recent-row')).toContainText('Noodle House');
  await expect(peek(page).getByTestId('peek-recent-row')).toContainText(/-Rp\s?50\.000/);
  await expect(peek(page).getByRole('link', { name: 'All transactions' })).toHaveAttribute('href', /\/transactions\?account=/);

  // The page makes room: the peek covers no face.
  await expect
    .poll(async () => (await walletCard(page, 'Pocket cash').boundingBox())!.x + (await walletCard(page, 'Pocket cash').boundingBox())!.width)
    .toBeLessThan((await peek(page).boundingBox())!.x);

  // ⌄ steps to the next card in the page's order, ↑ back; Esc closes.
  await peek(page).getByRole('button', { name: 'Next account' }).click();
  await expect(peek(page).getByTestId('peek-title')).toHaveText('Pocket cash');
  await expect(peek(page).getByTestId('peek-line')).toHaveText('Cash · IDR');
  await page.keyboard.press('ArrowUp');
  await expect(peek(page).getByTestId('peek-title')).toHaveText('BCA Tahapan');
  await page.keyboard.press('Escape');
  await expect(peek(page)).toHaveCount(0);

  // Transfer opens a transfer from it.
  await bca.click();
  await peek(page).getByRole('button', { name: 'Transfer', exact: true }).click();
  await expect(page).toHaveURL(/\/transactions\/new\?.*mode=transfer/);

  // A double-click opens its own page, full width (Mac account pages); Back comes back to Mac Wallet.
  // At a 1280 window the first click's peek may move the face from under the pointer; the second is still BCA Tahapan's.
  await page.goto('/wallet');
  const bcaPage = await walletCard(page, 'BCA Tahapan').getAttribute('href');
  await doubleClickInPlace(page, walletCard(page, 'BCA Tahapan'));
  await expect(page).toHaveURL(new RegExp(`${bcaPage}$`));
  await expect(page).toHaveURL(/\/accounts\/[^/]+$/);
  await expect(page.getByTestId('account-desk')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/wallet$/);
  await expect(page.getByTestId('wallet-accounts')).toBeVisible();
});

test('Pay in a credit card’s peek opens “Pay credit card” filled with what it owes, and paying it clears Outstanding on cards', async ({ page }) => {
  // Reads the Balance box's rows (wallet-cards-row, wallet-spending-row), a v2 part of Mac Wallet.
  await macV2(page);
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '5000000' });
  await openCard(page, { name: 'Blue Card', owed: '500000', last4: '4242' });

  await page.goto('/wallet');
  await walletCard(page, 'Blue Card').click();
  await expect(peek(page).getByTestId('peek-title')).toHaveText('Blue Card');
  await expect(peek(page)).toContainText('Outstanding');
  await expect(peek(page).getByTestId('peek-figure')).toContainText('500.000');
  await expect(peek(page).getByTestId('peek-line')).toHaveText('Credit card · IDR · ···· 4242');
  for (const name of ['Pay', 'Statement', 'Edit', 'Open']) await expect(peek(page).getByRole('button', { name, exact: true })).toBeVisible();
  await expect(peek(page).getByRole('button', { name: 'Transfer', exact: true })).toHaveCount(0);

  await peek(page).getByRole('button', { name: 'Pay', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Pay credit card', exact: true })).toBeVisible();
  const form = addForm(page);
  await expect(form.getByTestId('pay-card-to')).toContainText('Blue Card');
  await expect(form.getByRole('textbox', { name: 'Amount' })).toHaveValue('500000');
  await chooseCardPayFrom(form, 'BCA Tahapan');
  await saveButton(form).click();
  await expect(form).toHaveCount(0);

  await page.goto('/wallet');
  await expect(page.getByTestId('wallet-cards-row')).toContainText('0');
  await expect(page.getByTestId('wallet-cards-row')).not.toContainText('500.000');
  await expect(page.getByTestId('wallet-spending-row')).toContainText('4.500.000');
});

test('List shows the same cards as rows in the same groups, a row opens the peek and a double-click the page, and the choice is kept', async ({ page }) => {
  // Reads List's group totals (wallet-group-total), a v2 part of Mac Wallet.
  await macV2(page);
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '5000000' });
  await openAccount(page, { subtype: 'ewallet', name: 'GoPay', balance: '150000' });
  await openCard(page, { name: 'Blue Card', owed: '500000', last4: '4242' });

  await page.goto('/wallet');
  await page.getByRole('radiogroup', { name: 'Wallet view' }).getByRole('radio', { name: 'List' }).click();
  const list = page.getByRole('region', { name: 'Accounts list' });
  await expect(list).toBeVisible();
  await expect(page.getByRole('region', { name: 'Cards' })).toHaveCount(0);
  const rows = list.getByTestId('wallet-list-row');
  await expect(rows).toHaveCount(3);
  await expect(list.getByTestId('wallet-list-bank')).toContainText('BCA Tahapan');
  await expect(list.getByTestId('wallet-list-bank')).toContainText('Current account · IDR');
  await expect(list.getByTestId('wallet-list-bank')).toContainText('5.000.000');
  await expect(list.getByTestId('wallet-list-cash')).toContainText('GoPay');
  await expect(list.getByTestId('wallet-list-credit')).toContainText('Blue Card');
  await expect(list.getByTestId('wallet-list-credit').getByTestId('wallet-group-total')).toContainText('500.000');

  // A row opens the peek; a double-click the card's page.
  await rows.filter({ hasText: 'GoPay' }).click();
  await expect(peek(page).getByTestId('peek-title')).toHaveText('GoPay');
  await expect(rows.filter({ hasText: 'GoPay' })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Escape');

  // Kept on this device.
  await page.reload();
  await expect(page.getByRole('radio', { name: 'List' })).toHaveAttribute('aria-checked', 'true');
  await expect(rows).toHaveCount(3);
  // The first click's peek may move the rows from under the pointer; the double-click is still Blue Card's (not the row now there).
  await doubleClickInPlace(page, rows.filter({ hasText: 'Blue Card' }));
  await expect(page).toHaveURL(/\/cards\/[^/]+$/);
  await page.goto('/wallet');
  // Back to the faces: Wallet view's Grid (Show has a Cards of its own); with the v2 parts on they sit in Accounts.
  await page.getByRole('radiogroup', { name: 'Wallet view' }).getByRole('radio', { name: 'Grid' }).click();
  await expect(page.getByRole('region', { name: /^(Cards|Accounts)$/ }).getByTestId('wallet-card')).toHaveCount(3);
});

test('a face, tile or row held and moved among its group takes its new place, kept over a reload; Move buttons do the same, a quick click still peeks, and no card leaves its group', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'First Bank', balance: '1000000' });
  await openAccount(page, { subtype: 'bank', name: 'Second Bank', balance: '2000000' });
  await openAccount(page, { subtype: 'cash', name: 'Pocket cash', balance: '250000' });
  await openCard(page, { name: 'Blue Card', owed: '500000', last4: '4242' });
  await openCard(page, { name: 'Green Card', owed: '100000', last4: '1111' });

  await page.goto('/wallet');
  await expect.poll(() => faceNames(page, 'bank')).toEqual(['First Bank', 'Second Bank']);
  expect(await faceNames(page, 'credit')).toEqual(['Blue Card', 'Green Card']);

  // Held still, Second Bank lifts and moves onto First Bank's place.
  const bank = group(page, 'bank').getByTestId('wallet-card');
  const { dx, dy } = await offset(bank, 1, 0);
  await holdAndMove(page, bank.nth(1), dx, dy);
  await expect.poll(() => faceNames(page, 'bank')).toEqual(['Second Bank', 'First Bank']);
  // The release opened nothing.
  await expect(peek(page)).toHaveCount(0);

  // A credit card held and carried over the bank tiles stays among the credit cards: nothing moves.
  const credit = group(page, 'credit').getByTestId('wallet-card');
  const tile = (await bank.nth(0).boundingBox())!;
  const face = (await credit.nth(1).boundingBox())!;
  await holdAndMove(page, credit.nth(1), tile.x - face.x, tile.y - face.y);
  expect(await faceNames(page, 'bank')).toEqual(['Second Bank', 'First Bank']);

  // Kept: a reload reads the new order.
  await page.reload();
  await expect.poll(() => faceNames(page, 'bank')).toEqual(['Second Bank', 'First Bank']);

  // The hold's twin for a keyboard: Green Card's Move up puts it before Blue Card. Pocket cash, alone, has none.
  await page.getByRole('button', { name: /^Move Green Card.* up$/ }).focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => faceNames(page, 'credit')).toEqual(['Green Card', 'Blue Card']);
  await expect(page.getByRole('button', { name: /^Move Pocket cash/ })).toHaveCount(0);
  await page.reload();
  await expect.poll(() => faceNames(page, 'credit')).toEqual(['Green Card', 'Blue Card']);

  // A quick click is still the peek.
  await walletCard(page, 'First Bank').click();
  await expect(peek(page).getByTestId('peek-title')).toHaveText('First Bank');
  await page.keyboard.press('Escape');

  // List: a row held and moved down its group, the same order.
  await page.getByRole('radiogroup', { name: 'Wallet view' }).getByRole('radio', { name: 'List' }).click();
  const rows = page.getByTestId('wallet-list-bank').getByTestId('wallet-list-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('Second Bank');
  const down = await offset(rows, 0, 1);
  await holdAndMove(page, rows.nth(0), 0, down.dy);
  await expect(rows.nth(0)).toContainText('First Bank');
  await expect(rows.nth(1)).toContainText('Second Bank');
  await page.getByRole('radiogroup', { name: 'Wallet view' }).getByRole('radio', { name: 'Grid' }).click();
  await expect.poll(() => faceNames(page, 'bank')).toEqual(['First Bank', 'Second Bank']);

  // The Reorder page is gone: the cards are put in order on themselves.
  await expect(page.getByRole('link', { name: 'Reorder', exact: true })).toHaveCount(0);
});

test('the bar holds Points and ⋯ in one capsule beside Add account; the ⋯ holds View with Grid and List ticked, Merchants and Which card?', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Everyday', balance: '3000000' });
  await openCard(page, { name: 'Blue Card', owed: '500000', last4: '4242' });
  await page.goto('/wallet');
  const bar = page.getByTestId('desk-bar');
  const capsule = bar.getByRole('group', { name: 'Wallet tools' });
  const points = capsule.getByRole('link', { name: 'Points', exact: true });
  const more = capsule.getByRole('button', { name: 'More', exact: true });
  await expect(points).toBeVisible();
  await expect(more).toBeVisible();
  await expect(capsule.getByTestId('capsule-hairline')).toHaveCount(1);
  await expect(bar.getByRole('link', { name: /Add account/ })).toBeVisible();

  // One pill: as tall and as filled as the bar's other pills, its halves without a fill of their own, Points before ⋯.
  const fill = (locator: ReturnType<typeof page.locator>) => locator.evaluate((node) => getComputedStyle(node).backgroundColor);
  const workspace = page.getByTestId('wallet-workspace');
  expect(await fill(capsule)).toBe(await fill(workspace));
  expect(await fill(points)).toBe('rgba(0, 0, 0, 0)');
  expect(await fill(more)).toBe('rgba(0, 0, 0, 0)');
  const [pill, left, right, other] = [(await capsule.boundingBox())!, (await points.boundingBox())!, (await more.boundingBox())!, (await workspace.boundingBox())!];
  expect(Math.round(pill.height)).toBe(Math.round(other.height));
  expect(left.x + left.width).toBeLessThanOrEqual(right.x);
  expect(right.x + right.width).toBeLessThanOrEqual(pill.x + pill.width + 0.5);

  // The ⋯: View with Grid ticked and List, then Merchants and Which card?.
  const menu = await openWalletMenu(page);
  const view = menu.getByRole('group', { name: 'View' });
  await expect(view.getByRole('menuitemradio')).toHaveText(['Grid', 'List']);
  await expect(view.getByRole('menuitemradio', { name: 'Grid', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(menu.getByRole('menuitem')).toHaveText(['Merchants', 'Which card?']);
  if (process.env.MAC196_SHOTS) await page.screenshot({ path: `${process.env.MAC196_SHOTS}/desk-wallet-menu.png` });
  // List from the menu: the rows, the bar's switch on List, and List ticked next time.
  await view.getByRole('menuitemradio', { name: 'List', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Accounts list' })).toBeVisible();
  await expect(page.getByRole('radiogroup', { name: 'Wallet view' }).getByRole('radio', { name: 'List' })).toHaveAttribute('aria-checked', 'true');
  const again = await openWalletMenu(page);
  await expect(again.getByRole('group', { name: 'View' }).getByRole('menuitemradio', { name: 'List', exact: true })).toHaveAttribute('aria-checked', 'true');
  await again.getByRole('menuitemradio', { name: 'Grid', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Accounts list' })).toHaveCount(0);

  // Merchants opens its page; Points opens the Points page.
  await (await openWalletMenu(page)).getByRole('menuitem', { name: 'Merchants' }).click();
  await expect(page).toHaveURL(/\/cards\/merchants$/);
  await page.goto('/wallet');
  await capsule.getByRole('link', { name: 'Points', exact: true }).click();
  await expect(page).toHaveURL(/\/cards\/points$/);
});

test('the faces are flat: no shadow under a credit card face or a v2 face, only the blue ring of the one peeked', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Everyday', balance: '3000000' });
  await openCard(page, { name: 'Blue Card', owed: '500000', last4: '4242' });
  await page.goto('/wallet');
  const credit = group(page, 'credit').getByTestId('wallet-card');
  await expect(credit).toHaveCount(1);
  /** Every element in a face that draws a box shadow. */
  const shadows = (faces: ReturnType<typeof page.locator>) =>
    faces.evaluateAll((nodes) => nodes.flatMap((node) => [node, ...node.querySelectorAll('*')]).filter((node) => getComputedStyle(node).boxShadow !== 'none').length);
  expect(await shadows(credit)).toBe(0);
  // The peeked face is ringed, and only it.
  await walletCard(page, 'Blue Card').click();
  await expect(peek(page)).toBeVisible();
  expect(await shadows(credit)).toBe(1);
  await page.keyboard.press('Escape');

  // v2: every card its own face, all flat.
  await macV2(page);
  await page.goto('/wallet');
  const faces = page.getByRole('region', { name: 'Cards' }).getByTestId('wallet-card');
  await expect(faces).toHaveCount(2);
  expect(await shadows(faces)).toBe(0);
});
