import { expect, type Page, test } from '@playwright/test';
import { openCard, walletCard } from './accounts';
import { backToCardFromPlans, cardPage, saveCardTerms, startPlan, setUpRewardsByHand, showCardBack } from './card-section';

test('the three card screens draw at 390px without scrolling sideways', async ({ page }) => {
  const crashes: string[] = [];
  page.on('pageerror', (e) => crashes.push(String(e)));

  await openCard(page, { name: 'BCA KrisFlyer Visa Signature', statementDay: '28', dueDay: '15' });

  await page.goto('/wallet');
  const card = walletCard(page, 'BCA KrisFlyer Visa Signature');
  await expect(card).toBeVisible();
  const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(wide).toBe(false);

  await card.click();
  const title = page.getByRole('heading', { name: 'BCA KrisFlyer Visa Signature' });
  await expect(title).toBeVisible();
  // A name someone typed is read whole or not at all: one line, never broken over two at a phone's width.
  expect((await title.boundingBox())!.height).toBeLessThanOrEqual(36);
  // No tabs inside a card: its statement, its points and its settings are pages of their own.
  await expect(page.getByRole('radiogroup', { name: 'Card sections' })).toHaveCount(0);
  const wideCard = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(wideCard).toBe(false);
  for (const which of ['Statement', 'Settings'] as const) {
    await cardPage(page, which);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false);
    await page.goBack();
  }

  await page.goto('/cards/merchants');
  await expect(page.getByRole('heading', { name: 'Merchants', exact: true })).toBeVisible();
  await expect(page.getByRole('table')).toHaveCount(0);
  const wideMerchants = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(wideMerchants).toBe(false);

  expect(crashes).toEqual([]);
});

/** A credit card with a billing date, a points program and a rule, so its band has a figure to carry. */
async function addEarningCard(page: Page, name: string) {
  await openCard(page, { name });
  await page.goto('/wallet');
  await page.getByRole('region', { name: 'Cards' }).getByRole('link', { name: new RegExp(`^${name}(,|$)`) }).click();
  await cardPage(page, 'Settings');
  await page.getByLabel('Billing date').fill('25');
  await page.getByLabel('Due date').fill('12');
  await saveCardTerms(page);
  await setUpRewardsByHand(page);
  // The suggested base rule, so the card is set up and opens on Wallet's summary from now on.
  await page.getByRole('button', { name: 'Add rule' }).click();
  await page.getByRole('button', { name: 'Save rule' }).click();
}

const closeCard = (page: Page) => page.locator('header').getByRole('button', { name: 'Close', exact: true });
const NAMES = ['Alpha Card', 'Beta Card', 'Gamma Card'];

/**
 * The wall is Apple Wallet's stack, back to front: every card is a whole card at one width, each laid over the one
 * before it, so a covered card shows its own top band — its print and what it owes — and the front card comes last,
 * whole. Its points are on the line beside the stack, with its cycle.
 */
test('the stack overlaps real cards of one width, each band carrying what it owes', async ({ page }) => {
  const crashes: string[] = [];
  page.on('pageerror', (e) => crashes.push(String(e)));
  for (const name of NAMES) await addEarningCard(page, name);

  await page.goto('/wallet');
  const wall = page.getByRole('region', { name: 'Cards' });
  const cards = wall.getByTestId('wallet-card');
  await expect(cards).toHaveCount(3);
  const boxes = await Promise.all([0, 1, 2].map(async (at) => (await cards.nth(at).boundingBox())!));
  const viewport = page.viewportSize()!;

  // One width for every card: the phone's column inside the 16 px gutter, on a card's own shape.
  for (const box of boxes) {
    expect(Math.round(box.width)).toBe(viewport.width - 32);
    expect(Math.round((box.width / box.height) * 10)).toBe(16);
  }
  // Real overlap: each card starts inside the one before it, a band lower, and lies over it.
  for (let at = 1; at < boxes.length; at += 1) {
    expect(boxes[at]!.y).toBeLessThan(boxes[at - 1]!.y + boxes[at - 1]!.height);
    expect(Math.round(boxes[at]!.y - boxes[at - 1]!.y)).toBeGreaterThanOrEqual(56);
    expect(Math.round(boxes[at]!.y - boxes[at - 1]!.y)).toBeLessThanOrEqual(64);
  }
  // The front card is the last one, whole; the others are bands.
  await expect(cards.nth(2)).toHaveAttribute('data-front', '');

  // Each covered band prints the card's own name alone: no figure on the card.
  const bands = wall.getByTestId('card-band');
  await expect(bands).toHaveCount(2);
  for (const at of [0, 1]) {
    const band = cards.nth(at).getByTestId('card-band');
    await expect(band).toContainText(NAMES[at]!);
    await expect(band).not.toContainText(/Rp\s*0/);
    await expect(band).toBeInViewport();
  }
  // Every card is one link named by the card and its figure.
  for (const name of NAMES) await expect(wall.getByRole('link', { name: new RegExp(`^${name}, Rp\\s*0$`) })).toHaveCount(1);

  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)).toBe(false);
  expect(crashes).toEqual([]);
});

/**
 * Opening a card is Wallet's selected state: the card's own element rises to the top at the width it had in the
 * stack, the others hide, and its page follows below it, laid out as Wallet lays out a pass. ✕, Escape and Back put
 * it back.
 */
test('a tapped card rises to the top at its own width and opens its page; ✕ and Escape put it back', async ({ page }) => {
  const crashes: string[] = [];
  page.on('pageerror', (e) => crashes.push(String(e)));
  for (const name of NAMES) await addEarningCard(page, name);

  await page.goto('/wallet');
  const wall = page.getByRole('region', { name: 'Cards' });
  const order = async () => wall.getByRole('link').evaluateAll((links) => links.map((link) => link.getAttribute('aria-label')));
  await expect(wall.getByRole('link')).toHaveCount(3);
  const before = await order();
  expect(before.map((label) => label?.replace(/\s+/g, ' '))).toEqual(['Alpha Card, Rp 0', 'Beta Card, Rp 0', 'Gamma Card, Rp 0']);
  const covered = wall.getByTestId('wallet-card').first();
  const inStack = (await covered.boundingBox())!;

  // Tap the rearmost card, the one showing only its band: THAT card's page opens.
  await wall.getByRole('link', { name: /^Alpha Card, / }).click();
  await expect(page).toHaveURL(/\/cards\/[^/]+$/);
  await expect(page.getByRole('heading', { name: 'Alpha Card', exact: true })).toBeFocused();
  await showCardBack(page);
  const raised = wall.locator('[data-place="raised"]');
  await expect(raised).toHaveCount(1);
  await expect(raised.getByRole('button', { name: /^Alpha Card.*, show (balance|card)$/ })).toBeVisible();
  // No title drawn and no back link: the card is the header, with ✕ on the left and ⚙ on the right.
  await expect(page.getByRole('main').getByRole('link', { name: 'Wallet', exact: true }).filter({ hasNotText: /\w/ })).toHaveCount(0);
  const bar = page.locator('header').filter({ has: page.getByRole('heading', { name: 'Alpha Card', exact: true }) });
  const [closeBox, gearBox] = [(await bar.getByRole('button', { name: 'Close', exact: true }).boundingBox())!, (await bar.getByRole('link', { name: 'Settings' }).boundingBox())!];
  expect(closeBox.x).toBeLessThan(gearBox.x);
  await expect(bar.getByRole('button', { name: 'More' })).toHaveCount(0);
  expect(closeBox.width).toBeGreaterThanOrEqual(44);
  // The same element, at the same width and the same edges, as in the stack.
  await expect.poll(async () => (await raised.boundingBox())!.y).toBeLessThanOrEqual(inStack.y + 1);
  const top = (await raised.boundingBox())!;
  expect(Math.abs(top.width - inStack.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(top.x - inStack.x)).toBeLessThanOrEqual(1);
  // An open card stands alone: the others are not drawn at all, so no pile is left over its page.
  await expect(wall.getByTestId('wallet-card')).toHaveCount(1);
  await expect(wall.locator('[data-place="hidden"]')).toHaveCount(0);
  await expect(wall).not.toHaveAttribute('data-moving');
  await expect(wall.getByRole('link', { name: /^(Alpha|Beta|Gamma) Card, / })).toHaveCount(0);
  await expect(page.getByText('Beta Card, 0 points')).toHaveCount(0);

  // The summary under the card: what is owed now, the round actions, this statement's points, the instalments and
  // the latest transactions.
  await showCardBack(page);
  await expect(page.getByTestId('tile-left-to-pay')).toContainText('Outstanding');
  const actions = page.getByRole('group', { name: 'Actions' });
  await expect(actions.getByRole('button')).toHaveText(['Pay']);
  await expect(actions.getByRole('link')).toHaveText(['Spend', 'Points', 'Statement']);
  await expect(actions.getByRole('link', { name: 'Spend' })).toHaveAttribute('href', /\/transactions\/new\?.*mode=expense/);
  // The fee, rewards and points rows live behind the buttons and the cog now; with no plan there is no Instalments box.
  await expect(page.getByTestId('this-statement-points')).toHaveCount(0);
  await expect(page.getByTestId('card-annual-fee')).toHaveCount(0);
  await expect(page.getByTestId('card-instalments')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add a plan' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Recent' })).toBeVisible();
  await expect(page.getByTestId('latest-transactions').getByRole('link', { name: 'See all' })).toBeVisible();

  // Statement, this statement's points, the programme's balance and the settings each open as a page of their own,
  // and ‹ comes back to the raised card.
  for (const [open, title] of [
    [() => actions.getByRole('link', { name: 'Statement', exact: true }).click(), 'Statement'],
    [() => page.getByTestId('latest-transactions').getByRole('link', { name: 'See all' }).click(), 'Statement'],
    [() => actions.getByRole('link', { name: 'Points', exact: true }).click(), "This statement's points"],
    [() => bar.getByRole('link', { name: 'Settings' }).click(), 'Settings'],
  ] as const) {
    await open();
    await expect(page.getByRole('heading', { name: title, exact: true }).first()).toBeVisible();
    await expect(page.getByRole('radiogroup', { name: 'Card sections' })).toHaveCount(0);
    await page.goBack();
    await expect(wall.locator('[data-place="raised"]')).toHaveCount(1);
    await expect(page.getByTestId('wallet-slot')).toBeVisible();
  }

  // The statement points page leads with the programme's row, which opens the programme; back returns to the points page.
  await actions.getByRole('link', { name: 'Points', exact: true }).click();
  await page.getByTestId('statement-points-programme').click();
  await expect(page.getByRole('heading', { name: 'Alpha Card rewards', exact: true }).first()).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: "This statement's points", exact: true }).first()).toBeVisible();
  await page.goBack();
  await expect(wall.locator('[data-place="raised"]')).toHaveCount(1);

  // Statement, then the page's own ‹ back to the card: ✕ still goes to the stack, not to the statement again.
  await actions.getByRole('link', { name: 'Statement', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Statement', exact: true }).first()).toBeVisible();
  await page.locator('header').getByRole('link', { name: /Alpha Card|Card/ }).first().click();
  await expect(wall.locator('[data-place="raised"]')).toHaveCount(1);
  await closeCard(page).click();
  await expect(page).toHaveURL(/\/wallet$/);
  await wall.getByRole('link', { name: /^Alpha Card, / }).click();
  await expect(wall.locator('[data-place="raised"]')).toHaveCount(1);

  // ✕ returns to the stack, in the order it had.
  const url = page.url();
  await closeCard(page).click();
  await expect(page).toHaveURL(/\/wallet$/);
  await expect(wall.locator('[data-place="raised"]')).toHaveCount(0);
  expect(await order()).toEqual(before);

  // Escape closes it too.
  await wall.getByRole('link', { name: /^Beta Card, / }).click();
  await expect(page.getByRole('heading', { name: 'Beta Card', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/wallet$/);
  expect(await order()).toEqual(before);

  // A tap on the raised card turns it over to its back (✕ and Escape put it down), and a tap on the corner button turns it back.
  await wall.getByRole('link', { name: /^Gamma Card, / }).click();
  await expect(page.getByRole('heading', { name: 'Gamma Card', exact: true })).toBeFocused();
  await wall.locator('[data-place="raised"]').getByRole('button', { name: /^Gamma Card.*, show balance$/ }).click();
  await expect(page).toHaveURL(/\/cards\//);
  await expect(page.getByTestId('tile-left-to-pay')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/wallet$/);
  expect(await order()).toEqual(before);

  // A deep link opens straight into the raised card, and ✕ still lands on the stack.
  await page.goto(url);
  await expect(wall.locator('[data-place="raised"]').getByRole('button', { name: /^Alpha Card.*, show balance$/ })).toBeVisible();
  await expect(wall.locator('[data-place="hidden"]')).toHaveCount(0);
  await closeCard(page).click();
  await expect(page).toHaveURL(/\/wallet$/);
  expect(await order()).toEqual(before);

  expect(crashes).toEqual([]);
});

/**
 * A card is printed, not themed: the ink on its art and on its band stays the colour it was printed in when the
 * reader is dark. The face reads its ink from the two print tokens, which the dark block never redefines.
 */
test.describe('in the dark', () => {
  test.use({ colorScheme: 'dark' });

  test('the print on a card and on its band keeps its own colour', async ({ page }) => {
    for (const name of ['Alpha Card', 'Beta Card']) await addEarningCard(page, name);

    await page.goto('/wallet');
    const wall = page.getByRole('region', { name: 'Cards' });
    // A card with no catalogue design is a dark bank colour, so it prints in white — in the dark as in the light.
    const front = wall.getByRole('img');
    await expect(front).toBeVisible();
    expect(await front.evaluate((node) => getComputedStyle(node).color)).toBe('rgb(255, 255, 255)');
    const band = wall.getByTestId('card-band');
    await expect(band).not.toContainText(/Rp\s*0/);
    expect(await band.evaluate((node) => getComputedStyle(node).color)).toBe('rgb(255, 255, 255)');
  });
});

test('an instalment plan opens its own page from its row, to be changed or removed; the bin is gone', async ({ page }) => {
  await openCard(page, { name: 'BCA KrisFlyer Visa Signature' });
  await page.goto('/wallet');
  await walletCard(page, 'BCA KrisFlyer Visa Signature').click();

  await startPlan(page);
  const sheet = page.getByRole('dialog', { name: 'New instalment plan' });
  await sheet.getByLabel('What it was').fill('Sofa');
  await sheet.getByLabel(/^Total/).fill('12000000');
  await sheet.getByLabel('Months').fill('12');
  await sheet.getByRole('button', { name: 'Save plan' }).click();
  await expect(sheet).toHaveCount(0);
  await backToCardFromPlans(page);

  const held = page.getByTestId('card-instalments');
  const plan = held.getByTestId('card-instalment');
  // Paid as the plan reads it, and what is left (0124): not the calendar.
  await expect(plan).toContainText(/\d+ of 12 paid · ends/);
  await expect(plan).toContainText(/Rp\s[\d.]+ left/);
  await expect(plan.getByRole('button', { name: 'Remove Sofa' })).toHaveCount(0);
  // The row opens the plan's own page; ✎ there opens the plan's sheet, which says the end month.
  await plan.getByRole('button', { name: 'Open Sofa' }).click();
  const planPage = page.getByTestId('instalment-plan-page');
  await page.getByRole('button', { name: 'Edit plan' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit instalment plan' });
  const endsBefore = (await edit.textContent())!.match(/Ends\s*([A-Z][a-z]+ \d{4})/)![1];
  await edit.getByLabel(/^Total/).fill('9000000');
  await edit.getByLabel('Months').fill('6');
  await edit.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(edit).toHaveCount(0);
  await expect(planPage.getByTestId('instalment-progress')).toContainText(/\d+ of 6 paid/);
  await expect(planPage.getByTestId('instalment-progress')).toContainText(/Rp\s1\.500\.000 a month/);

  await page.getByRole('button', { name: 'Edit plan' }).click();
  expect((await edit.textContent())!.match(/Ends\s*([A-Z][a-z]+ \d{4})/)![1]).not.toBe(endsBefore);
  await edit.getByRole('button', { name: 'Remove plan' }).click();
  await page.getByRole('alertdialog', { name: 'Remove plan' }).getByRole('button', { name: 'Remove plan' }).click();
  // Back on the card's page it was opened from.
  await expect(planPage).toHaveCount(0);
  await expect(held).toHaveCount(0);
});
