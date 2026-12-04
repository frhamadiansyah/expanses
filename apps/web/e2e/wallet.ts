import { expect, type Locator, type Page } from '@playwright/test';
import { openAccount, walletCard, showBalance, openFace, wideScreen } from './accounts';
import { addForm } from './add-transaction';
import { addBill } from './bill-pause';
import { openAssets } from './drawers';

/**
 * Wallet's two promises, walked once and run at both widths (`wallet.spec.ts`, `phone-wallet.spec.ts`).
 *
 * "For spending" off keeps an account as savings: it leaves Wallet, its Balance and every Paid with, and stays on Net
 * worth's Assets and in a transfer's To. The Balance box is the grid's, always shown there, with no eye.
 */

/** Opens Wallet's ⋯ — the second half of the capsule beside ＋ — and gives back its menu. */
export async function openWalletMenu(page: Page) {
  await page.getByRole('group', { name: 'Wallet tools' }).getByRole('button', { name: 'More', exact: true }).first().click();
  const menu = page.getByRole('menu', { name: 'More' });
  await expect(menu).toBeVisible();
  return menu;
}

/**
 * Picks a Wallet view from the ⋯ menu's View lines; the pile shows no Balance box, so a journey that reads it picks the
 * grid first. A wide screen has no Stack / Grid / Carousel: Mac Wallet always shows its Balance box over the cards, so
 * there is nothing to pick.
 */
export async function pickView(page: Page, name: 'Stack' | 'Grid' | 'Carousel') {
  if (wideScreen(page)) return;
  const menu = await openWalletMenu(page);
  await menu.getByRole('group', { name: 'View' }).getByRole('menuitemradio', { name, exact: true }).click();
  await expect(menu).toHaveCount(0);
}

/** Which view the ⋯ menu ticks: opens it, reads the View line in force, and closes it again. */
export async function viewTicked(page: Page, name: 'Stack' | 'Grid' | 'Carousel') {
  const menu = await openWalletMenu(page);
  const view = menu.getByRole('group', { name: 'View' });
  await expect(view.getByRole('menuitemradio')).toHaveCount(3);
  await expect(view.getByRole('menuitemradio', { name, exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(view.getByRole('menuitemradio', { checked: true })).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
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

  // Both are cards to begin with, and the Balance counts both (the box is the grid's; the pile shows none).
  await page.goto('/wallet');
  await expect(walletCard(page, 'Everyday')).toBeVisible();
  // The phone's pile has no Balance box; Mac Wallet always has it.
  if (!wideScreen(page)) await expect(page.getByTestId('wallet-balance')).toHaveCount(0);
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
  // The ⋯ menu's View lines: the three views, the one in force ticked; choosing one sets it.
  const ticked = async (name: 'Stack' | 'Grid' | 'Carousel') => viewTicked(page, name);
  const choose = async (name: 'Stack' | 'Grid' | 'Carousel') => {
    await pickView(page, name);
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
  // The carousel is the cards alone: no Balance box over it, and no eye.
  await expect(page.getByTestId('wallet-balance')).toHaveCount(0);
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

export async function balanceOnGridOnly(page: Page) {
  await openAccount(page, { subtype: 'cash', name: 'Pocket cash', balance: '250000' });
  await page.goto('/wallet');
  const box = page.getByTestId('wallet-balance');
  const noEye = () => expect(page.getByRole('button', { name: /balance$/ })).toHaveCount(0);
  // The pile is the cards alone: no Balance box over it, and no eye anywhere.
  await expect(page.getByRole('region', { name: 'Cards' }).locator('[data-place="slot"]')).toHaveCount(1);
  await expect(box).toHaveCount(0);
  await noEye();

  // The grid prints no figure on a face, so the box is always over it, with nothing to hide it with.
  await pickView(page, 'Grid');
  await expect(box).toBeVisible();
  await noEye();
  await page.reload();
  await expect(box).toBeVisible();

  // The carousel, like the pile, is the cards alone.
  await pickView(page, 'Carousel');
  await expect(box).toHaveCount(0);
  await noEye();
}

/**
 * Wallet's corner (owner's C2, 3 Dec 2026), as iOS 26 apps draw it: ＋ alone first, then one capsule — a single pill
 * the round button's height and fill, a hairline between its halves — holding Points and ⋯, each its own button. The
 * ⋯ holds View, its three choices with the one in force ticked, then Merchants and Which card?.
 */
export async function walletCorners(page: Page) {
  await openAccount(page, { subtype: 'bank', name: 'Everyday', balance: '3000000' });
  await page.goto('/wallet');
  const add = page.getByRole('link', { name: 'Add', exact: true });
  const capsule = page.getByRole('group', { name: 'Wallet tools' });
  const points = capsule.getByRole('link', { name: 'Points', exact: true });
  const more = capsule.getByRole('button', { name: 'More', exact: true });
  await expect(add).toBeVisible();
  await expect(points).toBeVisible();
  await expect(more).toBeVisible();
  // No View button any more: the view is chosen in the ⋯.
  await expect(page.getByRole('button', { name: /^View/ })).toHaveCount(0);
  await expect(capsule.getByTestId('capsule-hairline')).toHaveCount(1);

  // ＋, then the capsule, on one line: Points before ⋯ inside it; the pill as tall as the round ＋, in the same fill.
  const [plus, pill, left, right] = [(await add.boundingBox())!, (await capsule.boundingBox())!, (await points.boundingBox())!, (await more.boundingBox())!];
  expect(plus.x + plus.width).toBeLessThanOrEqual(pill.x);
  expect(Math.round(pill.height)).toBe(Math.round(plus.height));
  expect(Math.abs(pill.y - plus.y)).toBeLessThan(1);
  expect(left.x + left.width).toBeLessThanOrEqual(right.x);
  expect(left.x).toBeGreaterThanOrEqual(pill.x);
  expect(right.x + right.width).toBeLessThanOrEqual(pill.x + pill.width + 0.5);
  const fill = (locator: Locator) => locator.evaluate((node) => getComputedStyle(node).backgroundColor);
  expect(await fill(capsule)).toBe(await fill(add));
  // The halves have no fill of their own: the capsule is one pill, not two rounds side by side.
  expect(await fill(points)).toBe('rgba(0, 0, 0, 0)');
  expect(await fill(more)).toBe('rgba(0, 0, 0, 0)');
  expect(await capsule.evaluate((node) => parseFloat(getComputedStyle(node).borderTopLeftRadius))).toBeGreaterThanOrEqual(pill.height / 2 - 0.5);

  // The ⋯: View with Stack ticked, Grid and Carousel; then Merchants and Which card?. Points and Reorder cards are not in it.
  const menu = await openWalletMenu(page);
  const view = menu.getByRole('group', { name: 'View' });
  await expect(view.getByRole('menuitemradio')).toHaveText(['Stack', 'Grid', 'Carousel']);
  await expect(view.getByRole('menuitemradio', { name: 'Stack', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(view.getByRole('menuitemradio', { name: 'Grid', exact: true })).toHaveAttribute('aria-checked', 'false');
  await expect(menu.getByRole('menuitem')).toHaveText(['Merchants', 'Which card?']);
  await expect(menu.getByRole('menuitem', { name: 'Reorder cards' })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: 'Points' })).toHaveCount(0);
  // Choosing a view sets it, no cycling: Carousel straight from Stack, and it is the one ticked next time.
  await view.getByRole('menuitemradio', { name: 'Carousel', exact: true }).click();
  await expect(page.getByTestId('wallet-carousel')).toBeVisible();
  await viewTicked(page, 'Carousel');
  await pickView(page, 'Stack');
  await expect(page.getByRole('region', { name: 'Cards' }).locator('[data-place="slot"]')).toHaveCount(1);

  // Points is one tap, as it was.
  await points.click();
  await expect(page).toHaveURL(/\/cards\/points$/);
}

/**
 * Holds `card` (a Wallet card's element) still for longer than the hold, moves it by (`dx`, `dy`) and lets go, as a
 * mouse on the Mac does it: down, wait, move, up. Checks the card lifted before it moved.
 */
export async function holdAndMove(page: Page, card: Locator, dx: number, dy: number) {
  await card.scrollIntoViewIfNeeded();
  const box = (await card.boundingBox())!;
  // Near the card's top-left, so a move of a whole card's width stays on the screen.
  const start = { x: box.x + Math.min(40, box.width / 4), y: box.y + 18 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.waitForTimeout(650);
  await expect(card).toHaveAttribute('data-hold-lifted', '');
  await page.mouse.move(start.x + dx, start.y + dy, { steps: 14 });
  await page.mouse.up();
  await expect(page.locator('[data-hold-lifted]')).toHaveCount(0);
}

/** How far the card at `from` is from the card at `to`, among `faces`, top-left to top-left (with `from` in sight). */
export async function offset(faces: Locator, from: number, to: number) {
  await faces.nth(from).scrollIntoViewIfNeeded();
  const [a, b] = [(await faces.nth(from).boundingBox())!, (await faces.nth(to).boundingBox())!];
  return { dx: b.x - a.x, dy: b.y - a.y };
}

/**
 * Hold and move (owner, 3 Dec 2026), Apple Wallet's way of putting the cards in order, in place of the Reorder cards
 * page: a card held lifts, moves to a new place, and is kept there when let go — one list, money and credit cards
 * mixed, read by all three views. Up and down the pile, to any cell of the grid, along the strip. A quick tap still
 * opens a card, and the Move buttons do the same move for a keyboard and a screen reader. The order outlives a reload.
 */
export async function walletHoldMove(page: Page) {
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

  // No Reorder cards any more: the ⋯ holds View, Merchants and Which card?.
  const menu = await openWalletMenu(page);
  await expect(menu.getByRole('menuitem', { name: 'Reorder cards' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // Stack: by default the money comes first and the credit card after it, in front.
  await order(['Everyday', 'Pocket app', 'Blue Card']);
  // The credit card held and moved to the top of the pile.
  const toTop = await offset(faces, 2, 0);
  await holdAndMove(page, faces.nth(2), 0, toTop.dy);
  await order(['Blue Card', 'Everyday', 'Pocket app']);
  // A hold let go where it was moves nothing.
  await holdAndMove(page, faces.nth(1), 0, 0);
  await order(['Blue Card', 'Everyday', 'Pocket app']);
  // Kept: a reload draws the same pile.
  await page.reload();
  await order(['Blue Card', 'Everyday', 'Pocket app']);
  // A quick tap still opens a card.
  await faces.nth(1).locator('a').first().click();
  await expect(page).toHaveURL(/\/accounts\/[^/]+$/);
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page).toHaveURL(/\/wallet$/);
  await order(['Blue Card', 'Everyday', 'Pocket app']);

  // Move down, from the keyboard: the screen reader's way, the hold's twin.
  await page.getByRole('button', { name: 'Move Blue Card down', exact: true }).focus();
  await page.keyboard.press('Enter');
  await order(['Everyday', 'Blue Card', 'Pocket app']);
  // Focus stays on the button, so it can be pressed again; at the top Move up refuses.
  await expect(page.getByRole('button', { name: 'Move Blue Card down', exact: true })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Move Everyday up', exact: true })).toBeDisabled();
  await page.keyboard.press('Enter');
  await order(['Everyday', 'Pocket app', 'Blue Card']);
  await expect(page.getByRole('button', { name: 'Move Blue Card down', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Move Blue Card up', exact: true })).toBeFocused();

  // Grid: the bottom-left face held and moved to the top-left cell.
  await pickView(page, 'Grid');
  await expect(page.getByTestId('wallet-grid')).toBeVisible();
  await order(['Everyday', 'Pocket app', 'Blue Card']);
  const toCorner = await offset(faces, 2, 0);
  expect(toCorner.dy).toBeLessThan(0);
  await holdAndMove(page, faces.nth(2), toCorner.dx, toCorner.dy);
  await order(['Blue Card', 'Everyday', 'Pocket app']);
  // Across a row: the top-left face to the top-right cell.
  const across = await offset(faces, 0, 1);
  expect(Math.abs(across.dy)).toBeLessThan(2);
  await holdAndMove(page, faces.nth(0), across.dx, 0);
  await order(['Everyday', 'Blue Card', 'Pocket app']);
  // The grid's quick tap opens the card too.
  await faces.nth(0).locator('a').first().click();
  await expect(page).toHaveURL(/\/accounts\/[^/]+$/);
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByTestId('wallet-grid')).toBeVisible();

  // Carousel: the first card held and moved one place to the right; it stays the card shown.
  await pickView(page, 'Carousel');
  await expect(page.getByTestId('wallet-carousel')).toBeVisible();
  await order(['Everyday', 'Blue Card', 'Pocket app']);
  const right = await offset(faces, 0, 1);
  await holdAndMove(page, faces.nth(0), right.dx, 0);
  await order(['Blue Card', 'Everyday', 'Pocket app']);
  await expect(faces.nth(1)).toHaveAttribute('data-current', '');
  await expect(wall.getByTestId('wallet-facts')).toContainText('Everyday');
  // Along the strip the Move buttons are Move left and Move right.
  await page.getByRole('button', { name: 'Move Everyday left', exact: true }).focus();
  await page.keyboard.press('Enter');
  await order(['Everyday', 'Blue Card', 'Pocket app']);
  await expect(page.getByTestId('wallet-dot').nth(0)).toHaveAccessibleName('Everyday');

  // Kept in every view: a reload, and the pile.
  await page.reload();
  await expect(page.getByTestId('wallet-carousel')).toBeVisible();
  await order(['Everyday', 'Blue Card', 'Pocket app']);
  await pickView(page, 'Stack');
  await order(['Everyday', 'Blue Card', 'Pocket app']);
  // The old page is gone.
  await page.goto('/wallet/reorder');
  await expect(page.getByRole('heading', { name: 'Reorder cards' })).toHaveCount(0);
}

/**
 * A swipe is still a swipe (phone): a touch that moves at once, with no hold, scrolls the page over the pile and turns
 * the carousel to the next card, and puts nothing in a new order. Driven as a real touch scroll (Chromium's own
 * gesture), so the browser decides as it does on a phone.
 */
export async function swipeStillScrolls(page: Page) {
  for (const name of ['Everyday', 'Rainy day', 'Travel', 'Pocket cash', 'Groceries', 'Bills']) await openAccount(page, { subtype: 'bank', name, balance: '1000000' });
  await page.setViewportSize({ width: 390, height: 520 });
  await page.goto('/wallet');
  const wall = page.getByRole('region', { name: 'Cards' });
  const faces = wall.getByTestId('wallet-card');
  await expect(faces).toHaveCount(6);
  const names = async () => faces.evaluateAll((nodes) => nodes.map((node) => node.querySelector('a, button')?.getAttribute('aria-label') ?? ''));
  const before = await names();
  const cdp = await page.context().newCDPSession(page);

  // The pile: a quick upward swipe starting on a card scrolls the page.
  const box = (await faces.nth(1).boundingBox())!;
  await cdp.send('Input.synthesizeScrollGesture', { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + 20), yDistance: -240, gestureSourceType: 'touch', speed: 1200 });
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(40);
  await expect(page.locator('[data-hold-lifted]')).toHaveCount(0);
  expect(await names()).toEqual(before);
  await page.evaluate(() => window.scrollTo(0, 0));

  // The carousel: a quick sideways swipe on the card turns to the next one.
  await pickView(page, 'Carousel');
  const strip = page.getByTestId('wallet-strip');
  const at = (await faces.nth(0).boundingBox())!;
  await cdp.send('Input.synthesizeScrollGesture', { x: Math.round(at.x + at.width / 2), y: Math.round(at.y + at.height / 2), xDistance: -260, gestureSourceType: 'touch', speed: 1200 });
  await expect.poll(() => strip.evaluate((node) => node.scrollLeft)).toBeGreaterThan(100);
  await expect(page.locator('[data-hold-lifted]')).toHaveCount(0);
  expect(await names()).toEqual(before);
}

/**
 * Flat cards (owner, 3 Dec 2026), as Apple Wallet's are: no face draws an edge line round itself and no card in the
 * pile casts a shadow — in the pile, the grid and the carousel. A covering card is parted from the card under it by a
 * hairline of the page's ground instead, so the pile's bands still read as separate cards.
 */
export async function flatCards(page: Page) {
  await openAccount(page, { subtype: 'bank', name: 'Everyday', balance: '3000000' });
  await openAccount(page, { subtype: 'bank', name: 'Rainy day', balance: '5000000' });
  await openAccount(page, { subtype: 'credit_card', name: 'Blue Card', balance: '500000', last4: '4242' });
  await page.goto('/wallet');
  const wall = page.getByRole('region', { name: 'Cards' });
  await expect(wall.getByTestId('wallet-card')).toHaveCount(3);
  /** Every element in the cards that draws a box shadow. */
  const shadows = () => wall.evaluate((root) => [...root.querySelectorAll('*')].filter((node) => getComputedStyle(node).boxShadow !== 'none').length);
  expect(await shadows()).toBe(0);
  // The two covering cards each carry the ground's hairline; the rearmost, with nothing under it, does not.
  await expect(wall.getByTestId('card-gap')).toHaveCount(2);
  await pickView(page, 'Grid');
  await expect(page.getByTestId('wallet-grid').getByTestId('card-face')).toHaveCount(3);
  expect(await shadows()).toBe(0);
  await pickView(page, 'Carousel');
  await expect(page.getByTestId('wallet-carousel').getByTestId('card-face')).toHaveCount(3);
  expect(await shadows()).toBe(0);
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
