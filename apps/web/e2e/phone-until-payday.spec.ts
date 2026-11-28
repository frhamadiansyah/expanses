import { expect, type Locator, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';
import { addBill } from './debt-plan';
import { pickView } from './wallet';

/*
 * Until payday (owner, 26 Nov 2026): Wallet's box opens on Balance, whose rows still filter the cards under it; a swipe
 * turns it to Until payday, set up once from there. Its strip and figures follow the pot, its own page lists today, the
 * spending since payday and the side income kept apart, and Add to the pot raises what is left and the day's amount.
 * Every name and figure is invented.
 *
 * PAYDAY_SHOTS=<dir> also saves the screens the owner reviews.
 */

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

const shots = process.env.PAYDAY_SHOTS;
async function shot(page: Page, name: string) {
  if (!shots) return;
  // The screens kept for the owner show the app, not the browser's install and backup notes.
  const dismiss = page.getByRole('button', { name: 'Dismiss' });
  for (let left = 3; left > 0 && (await dismiss.count()) > 0; left--) await dismiss.first().click();
  await page.mouse.move(5, 5);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${shots}/${name}.png` });
}

/** A finger dragged sideways across the box, through Chromium's own touch input so the scroller really moves. */
async function swipeLeft(page: Page, deck: Locator) {
  const box = (await deck.boundingBox())!;
  const y = box.y + 24;
  const [from, to] = [box.x + box.width - 30, box.x + 30];
  const cdp = await page.context().newCDPSession(page);
  const steps = 12;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from, y }] });
  for (let i = 1; i <= steps; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from + ((to - from) * i) / steps, y }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

/** A figure as the app prints it: id-ID grouping. */
const grouped = (n: number) => new Intl.NumberFormat('id-ID').format(n);

test('Wallet opens on Balance, swipes to Until payday, and Add to the pot raises what is left and the day’s amount', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Everyday', balance: '5000000' });
  await openAccount(page, { subtype: 'credit_card', name: 'Blue Card', balance: '200000', last4: '4242' });
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Kopi', paidWith: 'Everyday', category: 'Groceries', amount: '100000' });
  await addTransaction(page, { mode: 'Income', description: 'Logo job', paidWith: 'Everyday', category: 'Freelance & consulting', amount: '600000' });

  // The box is the grid's alone (owner, 26 Nov 2026): it opens on Balance, and its rows still filter the cards under it.
  await page.goto('/wallet');
  await pickView(page, 'Grid');
  const box = page.getByTestId('wallet-box');
  const balance = page.getByTestId('wallet-balance');
  await expect(balance).toBeVisible();
  await expect(balance).toContainText('Balance');
  await expect(box.getByRole('button', { name: 'Page 2 of 2: Until payday' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Cards' }).getByTestId('wallet-card')).toHaveCount(2);
  await shot(page, '1-wallet-balance');
  await balance.getByRole('button', { name: /^Spending money/ }).click();
  await expect(page.getByTestId('wallet-filter')).toContainText('Spending money · 1');
  await expect(page.getByRole('region', { name: 'Cards' }).getByTestId('wallet-card')).toHaveCount(1);
  await page.getByTestId('wallet-filter').getByRole('button', { name: 'Show all' }).click();
  await expect(page.getByRole('region', { name: 'Cards' }).getByTestId('wallet-card')).toHaveCount(2);

  // A swipe turns to Until payday: not set up yet, it asks for the payday and the pot, and shows no figures.
  await swipeLeft(page, box.getByTestId('chart-deck'));
  await expect(box.getByRole('button', { name: 'Page 1 of 2: Balance' })).toBeVisible();
  const prompt = box.getByTestId('payday-prompt');
  await expect(prompt).toBeInViewport();
  await expect(prompt).not.toContainText(/\d/);
  await shot(page, '5-not-set-up');

  // Set up: payday today (kept on a weekend too), a pot of 3.000.000, bills and trips left out.
  await prompt.getByRole('link', { name: 'Set up' }).click();
  await expect(page).toHaveURL(/\/wallet\/payday\/settings\?from=wallet$/);
  await expect(page.getByRole('button', { name: 'Wallet', exact: true })).toBeVisible();
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeDisabled();
  const today = new Date().getDate();
  await page.getByLabel('Payday', { exact: true }).selectOption(String(today));
  await page.getByLabel('On a weekend').selectOption('same');
  await page.getByLabel('Pot each payday').fill('3000000');
  await expect(page.getByLabel('Pot each payday')).toHaveValue('3.000.000');
  await expect(page.getByTestId('payday-leave-out-bills')).toBeChecked();
  await expect(page.getByTestId('payday-leave-out-events')).toBeChecked();
  await shot(page, '4-settings');
  await save.click();

  // Back on Wallet, still on Until payday: what is left, the day's amount from today, a block a day.
  await expect(page).toHaveURL(/\/wallet$/);
  const hero = box.getByTestId('payday-hero');
  await expect(hero).toBeInViewport();
  const title = await hero.getByTestId('payday-days-left').innerText();
  const days = Number(/^(\d+) DAYS? LEFT UNTIL PAYDAY$/i.exec(title.trim())?.[1]);
  expect(days).toBeGreaterThanOrEqual(28);
  await expect(hero.getByTestId('payday-left')).toContainText(grouped(2_900_000));
  await expect(hero.getByTestId('payday-daily')).toContainText(`${grouped(Math.floor(3_000_000 / days))} a day`);
  const blocks = hero.getByTestId('payday-strip').locator('i');
  await expect(blocks).toHaveCount(days);
  // The period starts today: today is its first block, ringed, within its share; the rest still to come.
  await expect(blocks.first()).toHaveAttribute('data-today', 'true');
  await expect(blocks.first()).toHaveAttribute('data-state', 'under');
  await expect(hero.getByTestId('payday-strip').locator('[data-state="ahead"]')).toHaveCount(days - 1);
  await shot(page, '2a-wallet-until-payday-first-day');

  // A tap opens its own page: today, spent since payday against the pot, the side income kept apart.
  // The box keeps its size on the way in (owner, 26 Nov 2026): the page's box is as tall as Wallet's was.
  const walletHeight = (await box.boundingBox())!.height;
  const walletStrip = (await hero.getByTestId('payday-strip').boundingBox())!;
  const walletBlock = (await blocks.first().boundingBox())!;
  await hero.click();
  await expect(page).toHaveURL(/\/wallet\/payday$/);
  await expect(page.getByRole('heading', { name: 'Until payday' })).toBeVisible();
  expect(Math.abs((await page.getByTestId('payday-box').boundingBox())!.height - walletHeight)).toBeLessThan(1);
  // And the day blocks with it (owner, 27 Nov 2026): the strip and each block are drawn the same size as on Wallet.
  const pageStrip = (await page.getByTestId('payday-strip').boundingBox())!;
  const pageBlock = (await page.getByTestId('payday-strip').locator('i').first().boundingBox())!;
  expect(Math.abs(pageStrip.height - walletStrip.height)).toBeLessThan(1);
  expect(Math.abs(pageStrip.width - walletStrip.width)).toBeLessThan(1);
  expect(Math.abs(pageBlock.height - walletBlock.height)).toBeLessThan(1);
  expect(Math.abs(pageBlock.width - walletBlock.width)).toBeLessThan(1);
  await expect(page.getByTestId('payday-today-row')).toHaveCount(1);
  await expect(page.getByTestId('payday-today-row')).toContainText('Kopi');
  await expect(page.getByTestId('payday-spent-row')).toHaveCount(1);
  await expect(page.getByTestId('payday-spent-row')).toContainText('Groceries');
  await expect(page.getByTestId('payday-spent-of')).toHaveText(`${grouped(100_000)} of ${grouped(3_000_000)}`);
  const side = page.getByTestId('payday-side-row');
  await expect(side).toHaveCount(1);
  await expect(side).toContainText('Freelance & consulting');
  await expect(side).toContainText(grouped(600_000));
  await shot(page, '3a-until-payday-page-first-day');

  // Add to the pot: left and the day's amount go up at once.
  await page.getByTestId('payday-add').click();
  const pageHero = page.getByTestId('payday-hero');
  await expect(pageHero.getByTestId('payday-left')).toContainText(grouped(3_500_000));
  await expect(pageHero.getByTestId('payday-daily')).toContainText(`${grouped(Math.floor(3_600_000 / days))} a day`);
  await expect(side).toContainText('In the pot');
  await expect(page.getByTestId('payday-spent-of')).toHaveText(`${grouped(100_000)} of ${grouped(3_600_000)}`);
  await shot(page, '3c-until-payday-added');

  // Undo takes it out again; added once more, its own row takes it out too, once the toast has gone.
  await page.getByTestId('payday-undo').getByRole('button', { name: 'Undo' }).click();
  await expect(pageHero.getByTestId('payday-left')).toContainText(grouped(2_900_000));
  await page.getByTestId('payday-add').click();
  await expect(pageHero.getByTestId('payday-left')).toContainText(grouped(3_500_000));
  // The toast waits while a pointer rests on it: moved off, it goes after its few seconds.
  await page.mouse.move(5, 5);
  await expect(page.getByTestId('payday-undo')).toHaveCount(0, { timeout: 10_000 });
  await page.getByTestId('payday-take-out').click();
  await expect(pageHero.getByTestId('payday-left')).toContainText(grouped(2_900_000));
  await expect(page.getByTestId('payday-add')).toBeVisible();

  // ⋯ opens the settings, as they were saved.
  await page.getByRole('link', { name: 'Until payday settings' }).click();
  await expect(page).toHaveURL(/\/wallet\/payday\/settings$/);
  await expect(page.getByLabel('Pot each payday')).toHaveValue('3.000.000');
  await expect(page.getByLabel('Payday', { exact: true })).toHaveValue(String(today));
});

/** A day `n` days before today, as the date field takes it. */
function daysAgo(n: number): string {
  const day = new Date();
  day.setDate(day.getDate() - n);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
}

// Only for the screens kept for the owner: a period twelve days old, with days under and over their share.
test('the screens of a period under way', async ({ page }) => {
  test.skip(!shots, 'screens only');
  test.setTimeout(300_000);
  await openAccount(page, { subtype: 'bank', name: 'Everyday', balance: '8000000' });
  await page.goto('/transactions');
  const spend = (description: string, category: string, amount: string, date: string) => addTransaction(page, { description, paidWith: 'Everyday', category, amount, date });
  await spend('Pasar pagi', 'Groceries', '80000', daysAgo(12));
  await spend('Dinner out', 'Restaurants', '260000', daysAgo(10));
  await spend('Pasar pagi', 'Groceries', '65000', daysAgo(8));
  await spend('Ride home', 'Ride hailing', '45000', daysAgo(7));
  await spend('Birthday cake', 'Restaurants', '180000', daysAgo(4));
  await spend('Ride home', 'Ride hailing', '38000', daysAgo(2));
  await spend('Kopi', 'Groceries', '35000', daysAgo(0));
  await addTransaction(page, { mode: 'Income', description: 'Logo job', paidWith: 'Everyday', category: 'Freelance & consulting', amount: '750000', date: daysAgo(6) });

  await page.goto('/wallet/payday/settings');
  await page.getByLabel('Payday', { exact: true }).selectOption(String(Number(daysAgo(12).slice(8))));
  await page.getByLabel('On a weekend').selectOption('same');
  await page.getByLabel('Pot each payday').fill('3000000');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/wallet\/payday$/);
  await page.goto('/wallet');
  // The box is the grid's alone.
  await pickView(page, 'Grid');
  const box = page.getByTestId('wallet-box');
  await box.getByRole('button', { name: 'Page 2 of 2: Until payday' }).click();
  await expect(box.getByTestId('payday-hero')).toBeInViewport();
  await expect(box.getByTestId('payday-strip').locator('[data-state="over"]').first()).toBeVisible();
  await shot(page, '2-wallet-until-payday');
  await box.getByTestId('payday-hero').click();
  await expect(page.getByTestId('payday-side-row')).toHaveCount(1);
  await shot(page, '3-until-payday-page');
});

/*
 * An Automatic pot (0137): left after the plan — the take-home less debt payments, goals and the bills due this pay
 * period. On 10 Dec 2026, paid on the 25th (the Friday before a weekend), the period is 25 Nov – 24 Dec and the last one
 * 23 Oct – 24 Nov: one salary of 8.000.000 in it, and no take-home typed, so that is the take-home. Internet, 300.000 on
 * the 1st, is due inside the period. Invented figures.
 */
test('Automatic works the pot out from the plan, hides Exclude bills, and lists what it is made of', async ({ page }) => {
  await page.clock.setSystemTime(new Date('2026-12-10T10:00:00'));
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '20000000', opened: '2026-10-01' });
  await page.goto('/transactions');
  const salary = (date: string) => addTransaction(page, { mode: 'Income', description: 'Gaji', paidWith: 'BCA Tahapan', category: 'Salary, wage, or pay', amount: '8000000', date });
  await salary('2026-10-23');
  await salary('2026-11-25');
  await addTransaction(page, { description: 'Pasar', paidWith: 'BCA Tahapan', category: 'Groceries', amount: '200000', date: '2026-12-05' });
  await addBill(page, { name: 'Internet', amount: '300000', outDay: '1' });

  await page.goto('/wallet/payday/settings');
  await page.getByLabel('Payday', { exact: true }).selectOption('25');
  // Manual first: the typed pot and both switches.
  await expect(page.getByLabel('Pot', { exact: true })).toHaveValue('manual');
  await expect(page.getByLabel('Pot each payday')).toBeVisible();
  await expect(page.getByTestId('payday-leave-out-bills')).toBeVisible();
  await page.getByLabel('Pot', { exact: true }).selectOption('automatic');

  // Automatic: no amount to type, no Exclude bills, and what the pot is made of.
  await expect(page.getByLabel('Pot each payday')).toHaveCount(0);
  await expect(page.getByTestId('payday-leave-out-bills')).toHaveCount(0);
  await expect(page.getByTestId('payday-leave-out-events')).toBeChecked();
  // No text outside the boxes (owner, 27 Nov 2026).
  await expect(page.getByText('Bills are taken off the pot up front.', { exact: false })).toHaveCount(0);
  const takeHome = page.getByTestId('payday-pot-take-home');
  await expect(takeHome).toContainText(grouped(8_000_000));
  await expect(takeHome).toContainText("From last pay period's income");
  await expect(page.getByTestId('payday-pot-debt')).toContainText('Debt payments');
  await expect(page.getByTestId('payday-pot-goals')).toContainText('Goal funding');
  // The pay period's bills, named as the Plan tab's Fixed budget (owner, 28 Nov 2026).
  await expect(page.getByTestId('payday-pot-bills')).toContainText('Fixed budget');
  await expect(page.getByTestId('payday-pot-bills')).toContainText(`− ${grouped(300_000)}`);
  await expect(page.getByTestId('payday-pot-total')).toContainText(grouped(7_700_000));
  await shot(page, '6-settings-automatic');
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  // Back on the page: what is left of the worked-out pot, and at its foot what the pot is made of, each row opening the Plan tab.
  await expect(page).toHaveURL(/\/wallet\/payday$/);
  await expect(page.getByTestId('payday-hero').getByTestId('payday-left')).toContainText(grouped(7_500_000));
  await expect(page.getByTestId('payday-spent-of')).toHaveText(`${grouped(200_000)} of ${grouped(7_700_000)}`);
  await expect(page.getByTestId('payday-pot-foot-total')).toHaveText(grouped(7_700_000));
  await expect(page.getByText('Pot · automatic')).toBeVisible();
  await expect(page.getByTestId('payday-pot-total')).toHaveCount(0);
  const bills = page.getByTestId('payday-pot-bills');
  await bills.scrollIntoViewIfNeeded();
  await shot(page, '7-until-payday-pot-foot');
  await bills.click();
  await expect(page).toHaveURL(/\/budget\?tab=plan$/);
  await expect(page.getByRole('radiogroup', { name: 'Budget view' }).getByRole('radio', { name: 'Plan' })).toHaveAttribute('aria-checked', 'true');

  // Back in the settings, Automatic is kept; Manual again shows the amount field, empty, since none was ever typed.
  await page.goto('/wallet/payday/settings');
  await expect(page.getByLabel('Pot', { exact: true })).toHaveValue('automatic');
  await page.getByLabel('Pot', { exact: true }).selectOption('manual');
  await expect(page.getByLabel('Pot each payday')).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
});
