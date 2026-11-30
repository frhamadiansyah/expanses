import { expect, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addPriced } from './asset-page';
import { addPayment, editGoal, openGoalForm, openWorking, workingSettled } from './goals';
import { goalCard, goalRow, setAside } from './set-aside';

/*
 * The goal page batch of 28 Nov 2026, on a phone: an emergency fund's target no longer changes by itself after Due by
 * is moved (16a), its settings lose the Kind ⓘ and the currency sentence (15c, 15d), Target amount has its hairline
 * (15a), the Set aside sheet opens full (11), the Monthly figure has thousand dots (17) and two stages' bars end at
 * the same place (19). Names and figures invented. SHOTS_DIR saves the screens to look at.
 */

const SHOTS = process.env.SHOTS_DIR;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
};

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

test('an emergency fund keeps its working and its target when Due by moves; its settings read plainly', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Tabungan Kita', balance: '40000000' });
  await page.goto('/goals');
  await openGoalForm(page, 'Emergency fund');
  // No ⓘ beside Kind.
  await expect(page.getByRole('button', { name: 'About Kind' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Save goal' }).last().click();
  await goalCard(page, 'Emergency fund');

  // The working: married with no children, seven months of Rp 2.350.000.
  await openWorking(page);
  await page.getByLabel('Household').selectOption('couple');
  await page.getByLabel('Months of outgoings').fill('7');
  await page.getByLabel('What goes out a month', { exact: true }).fill('2350000');
  await page.getByRole('button', { name: 'Save goal' }).click();
  await workingSettled(page);
  await expect(page.getByTestId('goal-target')).toContainText('16.450.000');

  await setAside(page, 'Emergency fund', 'Tabungan Kita', '3000000');
  const card = await goalCard(page, 'Emergency fund');

  // Due by moved in Edit goal: the working stays, and the target with it.
  await editGoal(card);
  await expect(page.getByRole('button', { name: 'About Kind' })).toHaveCount(0);
  // Money is counted toward it, so the currency is shown, not offered, in the ink of the rows round it, with no sentence.
  const currency = page.getByTestId('goal-currency');
  await expect(currency).toContainText('IDR');
  await expect(currency.getByRole('button')).toHaveCount(0);
  await expect(page.getByText(/Money is already counted/)).toHaveCount(0);
  await shot(page, 'emergency-settings');
  await page.getByLabel('Due by').first().fill('2028-05-20');
  await page.getByRole('button', { name: 'Save goal' }).last().click();
  await expect(page).toHaveURL(/\/goals\/[^/]+$/);
  await expect(page.getByTestId('goal-target')).toContainText('16.450.000');

  // The Calculator still opens on the household and the figure it was given, not single, salaried and the average.
  await openWorking(page);
  await expect(page.getByLabel('Household')).toHaveValue('couple');
  await expect(page.getByLabel('Months of outgoings')).toHaveValue('7');
  await expect(page.getByLabel('What goes out a month', { exact: true })).toHaveValue('2.350.000');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.goBack();

  // Set aside from the page's round button opens a full-height sheet, as Tag a purchase does.
  const again = await goalCard(page, 'Emergency fund');
  await again.getByRole('button', { name: 'Reserve', exact: true }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Reserve', exact: true });
  await expect(sheet).toBeVisible();
  // Its rows by kind of account, as Tag a purchase has by kind of holding: All, then the kinds there are.
  await expect(sheet.getByRole('radiogroup', { name: 'Kind of account' }).getByRole('radio')).toHaveText(['All', 'Current']);
  const viewport = page.viewportSize()!;
  await expect.poll(async () => (await sheet.boundingBox())!.height).toBeGreaterThan(viewport.height * 0.8);
  await shot(page, 'set-aside-sheet-full');
  await sheet.getByRole('button', { name: 'Close' }).click();

  // Monthly: the figure is grouped as it is typed.
  await again.getByRole('button', { name: 'Monthly', exact: true }).click();
  const monthly = page.getByRole('dialog', { name: 'Monthly' });
  const each = monthly.getByLabel('Each month', { exact: true });
  await each.fill('');
  await each.pressSequentially('1250000');
  await expect(each).toHaveValue('1.250.000');
  await monthly.getByRole('button', { name: 'Close' }).click();
  await shot(page, 'goal-page-funded-by');
});

test('two stages: each bar ends at the same place, whatever its figures; Tag a purchase puts free holdings first', async ({ page }) => {
  // Two holdings, one of them already tagged to another goal.
  await addPriced(page, 'Gold bullion', 'Emas Batangan', [['2026-03-09', '10', '18000000']]);
  await addPriced(page, 'Gold bullion', 'Emas Lama', [['2025-07-14', '5', '8100000']]);
  await page.goto('/goals');
  await openGoalForm(page, 'Holiday');
  await page.getByLabel('Name', { exact: true }).fill('Bali trip');
  await page.getByLabel(/Cost today/).first().fill('15000000');
  await page.getByRole('button', { name: /^Funding/ }).click();
  const funding = page.getByRole('dialog', { name: 'Funding' });
  await funding.getByRole('button', { name: 'Tag a purchase' }).click();
  await page.getByRole('dialog', { name: 'Tag a purchase' }).getByTestId('taggable-holding').filter({ hasText: 'Emas Lama' }).click();
  await page.getByRole('dialog', { name: 'Emas Lama' }).getByRole('button', { name: 'Tag 1', exact: true }).click();
  await funding.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Save goal' }).last().click();
  await expect(goalRow(page, 'Bali trip')).toBeVisible();

  await openGoalForm(page, 'Hajj or umrah');
  await page.getByLabel('Name', { exact: true }).fill('Hajj fund');
  await page.getByLabel(/Cost today/).first().fill('25000000');
  await page.getByLabel('Due by').first().fill('2027-08-31');
  await addPayment(page, { what: 'Settlement', cost: '187500000', dueOn: '2031-03-31' });
  await page.getByRole('button', { name: 'Save goal' }).last().click();
  await expect(goalRow(page, 'Hajj fund')).toBeVisible();
  await goalCard(page, 'Hajj fund');
  const lines = page.getByTestId('stage-line');
  await expect(lines).toHaveCount(2);
  const bars = page.getByTestId('stage-line').getByRole('progressbar');
  await expect(bars).toHaveCount(2);
  const [first, second] = [await bars.nth(0).boundingBox(), await bars.nth(1).boundingBox()];
  expect(Math.round(first!.x + first!.width)).toBe(Math.round(second!.x + second!.width));
  expect(Math.round(first!.width)).toBe(Math.round(second!.width));
  await lines.first().scrollIntoViewIfNeeded();
  await shot(page, 'hajj-stages');

  // Tag a purchase: the kinds as a segmented control; the free holding first, in green words; the one on a goal last.
  await page.getByRole('button', { name: 'Tag', exact: true }).click();
  const tag = page.getByRole('dialog', { name: 'Tag a purchase' });
  await expect(tag.getByRole('radiogroup', { name: 'Kind' }).getByRole('radio')).toHaveText(['All', 'Gold']);
  const holdings = tag.getByTestId('taggable-holding');
  await expect(holdings).toHaveCount(2);
  await expect(holdings.nth(0)).toContainText('Emas Batangan');
  await expect(holdings.nth(0)).toContainText('1 of 1 free');
  await expect(holdings.nth(1)).toContainText('Emas Lama');
  await expect(holdings.nth(1)).toContainText('All on goals');
  await shot(page, 'tag-a-purchase-sheet');
});
