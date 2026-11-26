import { expect, type Page } from '@playwright/test';
import { openAccount, walletCard, showBalance, openFace, wideScreen } from './accounts';
import { addForm } from './add-transaction';
import { addBill } from './bill-pause';
import { openAssets } from './drawers';

/**
 * Wallet's two promises, walked once and run at both widths (`wallet.spec.ts`, `phone-wallet.spec.ts`).
 *
 * "For spending" off keeps an account as savings: it leaves Wallet, its Balance and every Paid with, and stays on Net
 * worth's Assets and in a transfer's To. The box over the cards (Balance, then Until payday) is over every view, with no eye.
 */

/**
 * Picks a Wallet view from the View corner. A wide screen has no View corner: Mac Wallet always shows its Balance box
 * over the cards, so there is nothing to pick.
 */
export async function pickView(page: Page, name: 'Stack' | 'Grid' | 'Carousel') {
  if (wideScreen(page)) return;
  // One tap steps Stack → Grid → Carousel → Stack; the button's name says which is in force.
  const view = page.getByRole('button', { name: /^View: / });
  for (let taps = 0; taps < 3; taps++) {
    if ((await view.getAttribute('aria-label')) === `View: ${name}`) return;
    await view.click();
  }
  await expect(view).toHaveAccessibleName(`View: ${name}`);
}

/** Opens the add form wherever this width keeps it: the Transactions page's button, or the phone's tab bar. */
async function openAdd(page: Page) {
  await page.goto('/transactions');
  await page.getByRole('button', { name: /^Add (a )?transaction$/ }).first().click();
  return addForm(page);
}

export async function forSpendingOff(page: Page) {
  page.on('dialog', (dialog) => void dialog.accept());
  await openAccount(page, { subtype: 'bank', name: 'Everyday', balance: '3000000' });
  await openAccount(page, { subtype: 'savings', name: 'Rainy day', balance: '5000000' });

  // Both are cards to begin with, and the Balance counts both — over the pile as over the grid (owner, 26 Nov 2026).
  await page.goto('/wallet');
  await expect(walletCard(page, 'Everyday')).toBeVisible();
  await expect(page.getByTestId('wallet-balance')).toContainText('8.000.000');
  await pickView(page, 'Grid');
  await expect(page.getByTestId('wallet-balance')).toContainText('8.000.000');

  // Opened from its card, the account's ⚙ is in Wallet's bar; the switch is in its Settings.
  await openFace(walletCard(page, 'Rainy day'));
  await expect(page).toHaveURL(/\/accounts\/[^/]+$/);
  await showBalance(page);
  await expect(page.getByTestId('balance-card')).toContainText('5.000.000');
  await page.locator('header').getByRole('link', { name: 'Settings', exact: true }).click();
  const forSpending = page.getByLabel('For spending');
  await expect(forSpending).toBeChecked();
  await forSpending.click();
  await expect(forSpending).not.toBeChecked();

  // Gone from Wallet and from its Balance: only Everyday is spending money now.
  await page.goto('/wallet');
  await expect(walletCard(page, 'Everyday')).toBeVisible();
  await expect(walletCard(page, 'Rainy day')).toHaveCount(0);
  await expect(page.getByTestId('wallet-balance')).toContainText('3.000.000');
  await expect(page.getByTestId('wallet-balance')).not.toContainText('8.000.000');

  // Still on Net worth's Assets, where it opens its own page as before.
  await openAssets(page);
  await expect(page.getByRole('link', { name: /^Rainy day/ }).first()).toBeVisible();

  // Not offered under Paid with…
  const form = await openAdd(page);
  await form.getByRole('button', { name: /^Payment method/ }).click();
  const paidWith = page.getByRole('dialog', { name: 'Payment method' });
  await expect(paidWith.getByRole('button', { name: 'Everyday', exact: true })).toBeVisible();
  await expect(paidWith.getByRole('button', { name: 'Rainy day', exact: true })).toHaveCount(0);
  await paidWith.getByRole('button', { name: 'Everyday', exact: true }).click();

  // …but a transfer still moves money into it.
  await form.getByRole('radio', { name: 'Transfer', exact: true }).click();
  await form.getByRole('button', { name: /^To/ }).click();
  await expect(page.getByRole('dialog', { name: 'To', exact: true }).getByRole('button', { name: 'Rainy day', exact: true })).toBeVisible();
}

/**
 * The View menu lays the same cards out three ways, and the choice outlives a reload. A grid is two faces to a row,
 * each captioned with its name and its figure, and a face opens the card's page as the stack does. A carousel is one
 * card at a time with a dot per card and the shown card's Recent under it, which follow the card scrolled to the
 * middle. Stack puts the pile back.
 */
export async function walletViews(page: Page) {
  // A bank account and cash: the stack's order puts the bank first. Each opening balance is a transaction of its own.
  await openAccount(page, { subtype: 'bank', name: 'Everyday', balance: '3000000' });
  await openAccount(page, { subtype: 'cash', name: 'Pocket cash', balance: '250000' });
  await page.goto('/wallet');
  const wall = page.getByRole('region', { name: 'Cards' });
  const faces = wall.getByTestId('wallet-card');
  const view = page.getByRole('button', { name: /^View: / });
  // No menu: each tap steps to the next view, and the button is named for the one in force.
  const ticked = async (name: string) => expect(view).toHaveAccessibleName(`View: ${name}`);
  const choose = async (name: 'Stack' | 'Grid' | 'Carousel') => {
    await view.click();
    await ticked(name);
  };

  // The stack to begin with, named as such: the pile alone, no row of facts under it.
  await expect(wall.locator('[data-place="slot"]')).toHaveCount(2);
  await expect(wall.getByTestId('wallet-facts')).toHaveCount(0);
  await ticked('Stack');

  // Grid: two whole faces side by side — one y, two x — each captioned with its name and its balance.
  await choose('Grid');
  await expect(page.getByTestId('wallet-grid')).toBeVisible();
  await expect(faces).toHaveCount(2);
  const [left, right] = [(await faces.nth(0).boundingBox())!, (await faces.nth(1).boundingBox())!];
  expect(Math.abs(left.y - right.y)).toBeLessThan(2);
  expect(right.x).toBeGreaterThanOrEqual(left.x + left.width);
  expect(Math.round(left.width)).toBe(Math.round(right.width));
  // No caption under a face: the face prints its own name and, top-right, its figure.
  await expect(page.getByTestId('wallet-caption')).toHaveCount(0);
  await expect(faces.nth(0).getByTestId('card-face')).toContainText('Everyday');
  await expect(faces.nth(0).getByTestId('face-figure')).toContainText('3.000.000');
  await expect(faces.nth(1).getByTestId('card-face')).toContainText('Pocket cash');
  await expect(faces.nth(1).getByTestId('face-figure')).toContainText('250.000');
  // The face is the card's art, as in the stack.
  await expect(faces.nth(1).getByTestId('card-face')).toBeVisible();

  // A face opens the same page the stack opens, under the raised card; ✕ comes back to the grid.
  await openFace(walletCard(page, 'Everyday'));
  await expect(page).toHaveURL(/\/accounts\/[^/]+$/);
  await showBalance(page);
  await expect(page.getByTestId('balance-card')).toContainText('3.000.000');
  await expect(wall.locator('[data-place="raised"]')).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page).toHaveURL(/\/wallet$/);
  await expect(page.getByTestId('wallet-grid')).toBeVisible();

  // Remembered on this device.
  await page.reload();
  await expect(page.getByTestId('wallet-grid')).toBeVisible();
  await expect(faces).toHaveCount(2);
  await ticked('Grid');

  // Carousel: a dot per card, and the first card's Recent under it (an opening balance is not listed).
  await choose('Carousel');
  await expect(page.getByTestId('wallet-carousel')).toBeVisible();
  await expect(page.getByTestId('wallet-grid')).toHaveCount(0);
  await expect(page.getByTestId('wallet-dot')).toHaveCount(2);
  // The box is over the carousel too (owner, 26 Nov 2026), with no eye.
  await expect(page.getByTestId('wallet-balance')).toBeVisible();
  await expect(page.getByRole('button', { name: /balance$/ })).toHaveCount(0);
  // On a phone the strip runs to the screen's edges, so the next card peeks in from the edge, not cut at the gutter.
  if (page.viewportSize()!.width < 768) {
    const strip = (await page.getByTestId('wallet-strip').boundingBox())!;
    expect(Math.round(strip.x)).toBe(0);
    expect(Math.round(strip.width)).toBe(page.viewportSize()!.width);
  }
  await expect(page.getByTestId('wallet-dot').nth(0)).toHaveAttribute('aria-current', 'true');
  await expect(wall.getByTestId('wallet-facts')).toContainText('Everyday');
  const recent = page.getByTestId('wallet-recent');
  await expect(recent.getByTestId('wallet-recent-row')).toHaveCount(0);
  await expect(recent).toContainText('No transactions yet');
  // The next card peeks: it starts to the right of the shown one, inside the screen.
  const [shown, next] = [(await faces.nth(0).boundingBox())!, (await faces.nth(1).boundingBox())!];
  expect(next.x).toBeGreaterThan(shown.x + shown.width);
  expect(next.x).toBeLessThan(page.viewportSize()!.width);

  // Scrolled to the second card, the dots and the Recent follow it.
  await faces.nth(1).evaluate((node) => node.scrollIntoView({ inline: 'center', block: 'nearest' }));
  await expect(page.getByTestId('wallet-dot').nth(1)).toHaveAttribute('aria-current', 'true');
  await expect(wall.getByTestId('wallet-facts')).toContainText('Pocket cash');
  await expect(recent).toContainText('No transactions yet');
  // The centred card opens its page.
  await openFace(walletCard(page, 'Pocket cash'));
  await expect(page).toHaveURL(/\/accounts\/[^/]+$/);
  await showBalance(page);
  await expect(page.getByTestId('balance-card')).toContainText('250.000');
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByTestId('wallet-carousel')).toBeVisible();

  // Stack: the pile is back, back to front.
  await choose('Stack');
  await expect(page.getByTestId('wallet-carousel')).toHaveCount(0);
  await expect(wall.locator('[data-place="slot"]')).toHaveCount(2);
  const [back, front] = [(await faces.nth(0).boundingBox())!, (await faces.nth(1).boundingBox())!];
  expect(Math.round(back.x)).toBe(Math.round(front.x));
  expect(front.y).toBeGreaterThan(back.y);
  expect(front.y).toBeLessThan(back.y + back.height);
  await expect(wall.getByTestId('wallet-facts')).toHaveCount(0);
  await page.reload();
  await expect(wall.locator('[data-place="slot"]')).toHaveCount(2);
}

/**
 * One box over the cards in every view (owner, 26 Nov 2026): Balance, the page Wallet opens on, with no line under it
 * and no eye, and Until payday a swipe away. The cards stay under it as they were.
 */
export async function boxOverEveryView(page: Page) {
  await openAccount(page, { subtype: 'cash', name: 'Pocket cash', balance: '250000' });
  await page.goto('/wallet');
  const box = page.getByTestId('wallet-balance');
  const noEye = () => expect(page.getByRole('button', { name: /balance$/ })).toHaveCount(0);
  // Over the pile, which is still the pile.
  await expect(page.getByRole('region', { name: 'Cards' }).locator('[data-place="slot"]')).toHaveCount(1);
  await expect(box).toBeVisible();
  await expect(box).toContainText('250.000');
  await expect(box.locator('svg')).toHaveCount(0);
  await noEye();
  // Its page bars: Balance in view, Until payday the other one.
  await expect(page.getByTestId('wallet-box').getByTestId('page-bar')).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Page 2 of 2: Until payday' })).toBeVisible();

  await pickView(page, 'Grid');
  await expect(box).toBeVisible();
  await noEye();
  await page.reload();
  await expect(box).toBeVisible();

  await pickView(page, 'Carousel');
  await expect(box).toBeVisible();
  await noEye();
}

/**
 * Reorder cards (owner's "A2"): ⋯ → Reorder cards lists every Wallet card as one mixed list. A credit card moved to the
 * top with Move up — the keyboard's and a screen reader's way, the drag's twin — leads all three views once Done
 * keeps it: the pile's first card, the grid's top-left face, the carousel's first card. The order outlives a reload,
 * and ‹ leaves without keeping what was moved.
 */
export async function walletReorder(page: Page) {
  await openAccount(page, { subtype: 'bank', name: 'Everyday', balance: '3000000' });
  await openAccount(page, { subtype: 'ewallet', name: 'Pocket app', balance: '150000' });
  await openAccount(page, { subtype: 'credit_card', name: 'Blue Card', balance: '500000', last4: '4242' });
  await page.goto('/wallet');
  const wall = page.getByRole('region', { name: 'Cards' });
  const faces = wall.getByTestId('wallet-card');
  /** The card at `index`, by the name its link (or, off-centre in the carousel, its button) reads. */
  const nameAt = (index: number) => faces.nth(index).locator('a, button').first();
  const order = async (names: readonly string[]) => {
    await expect(faces).toHaveCount(names.length);
    for (const [index, name] of names.entries()) await expect(nameAt(index)).toHaveAccessibleName(new RegExp(`^${name}`));
  };

  // By default the money comes first and the credit card after it.
  await pickView(page, 'Stack');
  await order(['Everyday', 'Pocket app', 'Blue Card']);

  const openReorder = async () => {
    await page.getByRole('button', { name: 'More' }).first().click();
    await page.getByRole('menu', { name: 'More' }).getByRole('menuitem', { name: 'Reorder cards' }).click();
    await expect(page).toHaveURL(/\/wallet\/reorder$/);
    await expect(page.getByRole('heading', { name: 'Reorder cards' })).toBeVisible();
  };
  const rows = page.getByTestId('reorder-row');
  /** Moves a card one place with its Move button, reached from the keyboard. */
  const move = async (name: string, way: 'up' | 'down') => {
    const button = page.getByRole('button', { name: `Move ${name} ${way}` });
    await button.focus();
    await page.keyboard.press('Enter');
  };

  // Every card, in Wallet's order, each with its face, what it is and its digits, and a handle to drag it by.
  await openReorder();
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('Everyday');
  await expect(rows.nth(1)).toContainText('Pocket app');
  await expect(rows.nth(2)).toContainText('Blue Card');
  await expect(rows.nth(2)).toContainText('Credit card');
  await expect(rows.nth(2)).toContainText('4242');
  await expect(rows.nth(2).getByTestId('card-face')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reorder Blue Card' })).toBeVisible();
  // The top card cannot go up, nor the bottom one down.
  await expect(page.getByRole('button', { name: 'Move Everyday up' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Move Blue Card down' })).toBeDisabled();

  // The credit card to the top, in front of the bank account: one mixed list. Done keeps it and goes back to Wallet.
  await move('Blue Card', 'up');
  await expect(rows.nth(1)).toContainText('Blue Card');
  await move('Blue Card', 'up');
  await expect(rows.nth(0)).toContainText('Blue Card');
  await expect(rows.nth(1)).toContainText('Everyday');
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page).toHaveURL(/\/wallet$/);

  // Stack: the credit card is the pile's first card.
  await order(['Blue Card', 'Everyday', 'Pocket app']);

  // Grid: it is the top-left face, the bank account beside it.
  await pickView(page, 'Grid');
  await expect(page.getByTestId('wallet-grid')).toBeVisible();
  await order(['Blue Card', 'Everyday', 'Pocket app']);
  const [first, second] = [(await faces.nth(0).boundingBox())!, (await faces.nth(1).boundingBox())!];
  expect(Math.abs(first.y - second.y)).toBeLessThan(2);
  expect(first.x).toBeLessThan(second.x);
  await expect(page.getByRole('region', { name: 'Cards' }).getByTestId('wallet-card').nth(0).getByTestId('card-face')).toContainText('Blue Card');

  // Carousel: it is the first card shown.
  await pickView(page, 'Carousel');
  await expect(page.getByTestId('wallet-carousel')).toBeVisible();
  await expect(faces.nth(0)).toHaveAttribute('data-current', '');
  await order(['Blue Card', 'Everyday', 'Pocket app']);
  await expect(page.getByTestId('wallet-dot').nth(0)).toHaveAccessibleName('Blue Card');
  await expect(wall.getByTestId('wallet-facts')).toContainText('Blue Card');

  // Kept: a reload draws the same order.
  await page.reload();
  await expect(page.getByTestId('wallet-carousel')).toBeVisible();
  await order(['Blue Card', 'Everyday', 'Pocket app']);
  await pickView(page, 'Stack');
  await order(['Blue Card', 'Everyday', 'Pocket app']);

  // ‹ leaves without keeping what was moved.
  await openReorder();
  await expect(rows.nth(0)).toContainText('Blue Card');
  await move('Pocket app', 'up');
  await expect(rows.nth(1)).toContainText('Pocket app');
  await page.getByRole('button', { name: 'Wallet', exact: true }).first().click();
  await expect(page).toHaveURL(/\/wallet$/);
  await order(['Blue Card', 'Everyday', 'Pocket app']);
  await openReorder();
  await expect(rows.nth(1)).toContainText('Everyday');
  await expect(rows.nth(2)).toContainText('Pocket app');
}

/**
 * The Balance box's rows (owner, 12 Nov): Spending money and Outstanding on cards filter the grid to the cards they are made
 * of — ✓ on the one tapped, a header with its count and Show all — and Bills still to pay takes this month's unpaid
 * bills off the Balance and opens them as a sheet, clearing a filter first. A row tapped again, or Show all, brings
 * every card back.
 */
export async function balanceRows(page: Page) {
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '5000000' });
  await openAccount(page, { subtype: 'ewallet', name: 'Pocket app', balance: '300000' });
  await openAccount(page, { subtype: 'credit_card', name: 'Blue Card', balance: '500000', last4: '4242' });
  await addBill(page, 'Phone', '150000', 'Mobile phone');
  await addBill(page, 'Gym', '350000', 'Sports & fitness');

  await page.goto('/wallet');
  await pickView(page, 'Grid');
  const box = page.getByTestId('wallet-balance');
  const spending = box.getByRole('button', { name: /^Spending money/ });
  const cards = box.getByRole('button', { name: /^Outstanding on cards/ });
  const bills = box.getByRole('button', { name: /^Bills still to pay/ });
  // The phone's grid, or Mac Wallet's faces: the cards the box's rows filter.
  const faces = page.getByRole('region', { name: 'Cards' }).getByTestId('wallet-card');
  const header = page.getByTestId('wallet-filter');

  // 5.300.000 to spend, 500.000 on the card and 500.000 of bills still to come out: 4.300.000.
  await expect(box).toContainText('4.300.000');
  await expect(spending).toContainText('5.300.000');
  await expect(cards).toContainText('500.000');
  await expect(bills).toContainText('500.000');
  await expect(faces).toHaveCount(3);
  await expect(header).toHaveCount(0);

  // Spending money: only the money, under a header that counts it.
  await spending.click();
  await expect(spending).toHaveAttribute('aria-pressed', 'true');
  await expect(cards).toHaveAttribute('aria-pressed', 'false');
  await expect(header).toContainText('Spending money · 2');
  await expect(faces).toHaveCount(2);
  await expect(walletCard(page, 'Blue Card')).toHaveCount(0);

  // Outstanding on cards: only the credit card; the same row again brings every card back.
  await cards.click();
  await expect(cards).toHaveAttribute('aria-pressed', 'true');
  await expect(spending).toHaveAttribute('aria-pressed', 'false');
  await expect(header).toContainText('Outstanding on cards · 1');
  await expect(faces).toHaveCount(1);
  await expect(walletCard(page, 'Blue Card')).toBeVisible();
  await cards.click();
  await expect(cards).toHaveAttribute('aria-pressed', 'false');
  await expect(header).toHaveCount(0);
  await expect(faces).toHaveCount(3);

  // Show all clears a filter too.
  await spending.click();
  await expect(faces).toHaveCount(2);
  await header.getByRole('button', { name: 'Show all' }).click();
  await expect(faces).toHaveCount(3);
  await expect(spending).toHaveAttribute('aria-pressed', 'false');

  // Bills still to pay opens its sheet, and a filter on is cleared first.
  await spending.click();
  await expect(faces).toHaveCount(2);
  await bills.click();
  const sheet = page.getByRole('dialog', { name: 'Bills still to pay' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByTestId('bill-to-pay')).toHaveCount(2);
  await expect(sheet).toContainText('Phone');
  await expect(sheet).toContainText('Gym');
  await expect(sheet).toContainText('Bills not yet paid this month. A bill drops off once paid; paid with a credit card, it is counted in Outstanding on cards instead. Skipped and paused bills are left out.');
  await expect(spending).toHaveAttribute('aria-pressed', 'false');
  await expect(faces).toHaveCount(3);

  // A row opens the bill's own page.
  await sheet.getByTestId('bill-to-pay').filter({ hasText: 'Gym' }).click();
  await expect(page).toHaveURL(/\/bills\/[^/]+$/);
}
