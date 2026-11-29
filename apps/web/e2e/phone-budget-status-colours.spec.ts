import { expect, type Locator, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addTransaction } from './add-transaction';
import { setBudget } from './budget';

/*
 * Budget's fine and over (owner, 28 Nov 2026, S3c): every budget bar and ring is drawn in its category's colour, fine or
 * over — never status green or red. Over is the triangle in the ring, the "−" figure and "…% of …". Left to spend, which
 * has no category, is a neutral grey bar. Cashflow's Against budget rows follow. Invented figures.
 */
test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

async function spend(page: Page, what: string, category: string, amount: string) {
  await addTransaction(page, { description: what, paidWith: 'BCA Tahapan', category, amount });
}

const markColour = async (page: Page, description: string) => {
  const mark = page.getByTestId('transaction-row').filter({ hasText: description }).getByTestId('category-mark').first();
  await expect(mark).toBeVisible();
  return mark.evaluate((el) => getComputedStyle(el).color);
};
const strokeOf = (at: Locator) => at.evaluate((el) => getComputedStyle(el).stroke);
const fillOf = (at: Locator) => at.evaluate((el) => getComputedStyle(el).backgroundColor);
/** A token's colour as the page draws it, resolved by a probe element. */
const token = (page: Page, name: string) =>
  page.evaluate((variable) => {
    const probe = document.createElement('span');
    probe.style.color = `var(${variable})`;
    document.body.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  }, name);

test('an over budget keeps its category colour on its ring and bar, never red; Left to spend is grey', async ({ page }) => {
  test.setTimeout(240_000);
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '20000000' });
  await page.goto('/transactions');
  await spend(page, 'Isi bensin', 'Fuel cost', '1700000');
  await spend(page, 'Belanja mingguan', 'Groceries', '400000');
  const transport = await markColour(page, 'Isi bensin');
  const household = await markColour(page, 'Belanja mingguan');

  await page.goto('/budget');
  await setBudget(page, 'Fuel cost', '1500000');
  await setBudget(page, 'Groceries', '2000000');
  await page.reload();
  await expect(page.getByTestId('left-to-spend')).toBeVisible();
  const red = await token(page, '--mean-bad');
  const green = await token(page, '--mean-good');

  // Transportation is over: the triangle, the "−" and "…% of …" say so; the ring is full in Transportation's colour.
  const box = page.getByTestId('budget-box-Transportation');
  await expect(box.getByTestId('box-ring')).toHaveAttribute('data-over', 'true');
  await expect(box.getByTestId('budget-figure').first()).toHaveText('−200.000');
  await expect(box.getByTestId('box-of')).toHaveText('113% of 1.500.000');
  const ring = box.getByTestId('box-ring-full');
  expect(await strokeOf(ring)).toBe(transport);
  expect(await strokeOf(ring)).not.toBe(red);
  // Its Fuel cost line: full, in its own mark's colour, which follows Transportation's.
  const over = page.getByTestId('line-Fuel cost').getByTestId('use-bar-fill');
  expect(await fillOf(over)).toBe(transport);
  expect(await over.evaluate((el) => el.style.width)).toBe('100%');
  // The figures stay ink.
  const ink = await token(page, '--ph-ink');
  expect(await page.getByTestId('line-Fuel cost').getByTestId('budget-figure').evaluate((el) => getComputedStyle(el).color)).toBe(ink);

  // Groceries is fine: Household's colour, not green.
  const fine = page.getByTestId('line-Groceries').getByTestId('use-bar-fill');
  expect(await fillOf(fine)).toBe(household);
  expect(await fillOf(fine)).not.toBe(green);

  // Left to spend has no category: a neutral grey bar.
  const grey = await token(page, '--ph-ink-3');
  expect(await fillOf(page.getByTestId('left-to-spend').getByTestId('use-bar-fill'))).toBe(grey);

  // Night: the same rule in the dark lifts.
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(() => token(page, '--mean-bad')).not.toBe(red);
  const redAtNight = await token(page, '--mean-bad');
  expect(await strokeOf(ring)).not.toBe(redAtNight);
  expect(await strokeOf(ring)).toBe(await fillOf(over));
  await page.emulateMedia({ colorScheme: 'light' });

  // Cashflow's Against budget: Transportation's bar in its own colour, over or not.
  await page.goto('/transactions');
  await page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: 'Expense' }).click();
  await page.getByRole('button', { name: 'Against budget' }).click();
  await page.getByTestId('see-categories').click();
  const row = page.getByTestId('report-row').filter({ hasText: 'Transportation' });
  await expect(row).toContainText(/Rp\s?200\.000 over/);
  expect(await fillOf(row.getByTestId('cap-bar'))).toBe(transport);
  expect(await fillOf(page.getByTestId('report-row').filter({ hasText: 'Household' }).getByTestId('cap-bar'))).toBe(household);
});
