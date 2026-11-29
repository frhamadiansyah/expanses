import { expect, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addPriced } from './asset-page';
import { openHolding } from './goal-funding';
import { addPayment, editGoal, openGoalForm, openWorking, workingSettled } from './goals';
import { goalCard, goalRow, setAside } from './set-aside';

/*
 * The goal batch of 28 Nov 2026, small items, on a phone: the round buttons read Reserve and Tag (7, 7b), Use has no
 * "Left for the goal" row (12) and marks the earliest unpaid payment paid (13), the emergency fund's settings have no
 * Add a payment (15b), no months while its target is its own (15e) and the Calculator as an icon in the Target amount
 * row (16b), and the form's Funding sheet is two boxes (18). Names and figures invented. SHOTS_DIR saves the screens.
 */

const SHOTS = process.env.SHOTS_DIR;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

test('a goal of two payments: Reserve, Tag, Use marks the first payment paid, and Funding is two boxes', async ({ page }) => {
  await openAccount(page, { subtype: 'savings', name: 'Tabungan Ziarah', balance: '30000000' });
  await addPriced(page, 'Gold bullion', 'Emas Batangan', [['2026-03-09', '10', '18000000']]);
  await page.goto('/goals');
  await openGoalForm(page, 'Hajj or umrah');
  await page.getByLabel('Name', { exact: true }).fill('Umrah 2028');
  await page.getByLabel(/Cost today/).first().fill('9000000');
  await addPayment(page, { what: 'Hotel', cost: '6000000', dueOn: '2028-06-30' });
  await page.getByRole('button', { name: 'Save goal' }).last().click();
  await expect(goalRow(page, 'Umrah 2028')).toBeVisible();
  await setAside(page, 'Umrah 2028', 'Tabungan Ziarah', '12000000');

  // The round buttons: Reserve, Tag, Use (something is reserved), Monthly.
  let card = await goalCard(page, 'Umrah 2028');
  for (const name of ['Reserve', 'Tag', 'Use', 'Monthly']) await expect(card.getByRole('button', { name, exact: true }).first()).toBeVisible();
  await expect(card.getByRole('button', { name: 'Tag a purchase', exact: true })).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Set aside', exact: true })).toHaveCount(0);
  await shot(page, '1-goal-page-buttons');

  // Tag opens the sheet still called Tag a purchase.
  await card.getByRole('button', { name: 'Tag', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Tag a purchase' })).toBeVisible();
  await (await openHolding(page, 'Emas Batangan')).getByRole('button', { name: 'Tag 1', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Tag a purchase' })).toHaveCount(0);

  // Use: no Left for the goal row.
  card = await goalCard(page, 'Umrah 2028');
  await card.getByRole('button', { name: 'Use', exact: true }).click();
  const use = page.getByRole('dialog', { name: 'Use for Umrah 2028' });
  await expect(use).toBeVisible();
  await expect(use.getByText('Left for the goal')).toHaveCount(0);
  await use.getByLabel('Amount', { exact: true }).fill('9000000');
  await use.getByLabel('What for').fill('Flights');
  await use.getByLabel('Category').selectOption({ index: 1 });
  await shot(page, '2-use-sheet');
  await use.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(use).toHaveCount(0);

  // The earliest unpaid payment is marked paid, as "Yes — this is what I saved for" marks it; the second is not.
  await editGoal(page);
  await expect(page.getByTestId('payment-row').nth(0).getByLabel('Paid')).toBeVisible();
  await expect(page.getByTestId('payment-row').nth(1).getByLabel('Paid')).toHaveCount(0);

  // Funding: cash reserved in one box, ending in Reserve; the tagged gold in the other, ending in Tag a purchase.
  await page.getByRole('button', { name: /^Funding/ }).click();
  const funding = page.getByRole('dialog', { name: 'Funding' });
  await expect(funding.getByText('Cash and cash equivalents')).toBeVisible();
  await expect(funding.getByText('Bonds, shares and funds')).toBeVisible();
  const reserved = funding.getByTestId('funding-reserved-row');
  await expect(reserved).toHaveCount(1);
  await expect(reserved).toContainText('Tabungan Ziarah');
  await expect(reserved).toContainText('3.000.000');
  await expect(funding.getByTestId('funding-reserve-row')).toHaveText('Reserve');
  await expect(funding.getByTestId('tagged-row')).toContainText('Emas Batangan');
  await expect(funding.getByTestId('funding-tag-row')).toHaveText('Tag a purchase');
  // No figure is typed in the Funding sheet itself.
  await expect(funding.getByTestId('set-aside-row')).toHaveCount(0);
  await shot(page, '3-funding-two-boxes');

  // A reserved row opens the Reserve sheet on its own figure; ✕ asks first (something was typed), and Discard changes
  // puts back what was there.
  await reserved.click();
  const reserve = page.getByRole('dialog', { name: 'Reserve', exact: true });
  const box = reserve.getByLabel('Tabungan Ziarah', { exact: true });
  await expect(box).toBeFocused();
  await box.fill('5000000');
  await reserve.getByRole('button', { name: 'Close' }).click();
  await page.getByTestId('discard-changes').click();
  await expect(reserved).toContainText('3.000.000');
  // Done keeps a figure on the form; nothing is written until ✓.
  await funding.getByTestId('funding-reserve-row').click();
  await reserve.getByLabel('Tabungan Ziarah', { exact: true }).fill('5000000');
  await reserve.getByRole('button', { name: 'Done' }).click();
  await expect(reserved).toContainText('5.000.000');
  await funding.getByRole('button', { name: 'Done' }).click();
  // Left without ✓: nothing typed above was written.
  await page.goBack();
  card = await goalCard(page, 'Umrah 2028');
  await expect(card.getByTestId('goal-link').filter({ hasText: 'Tabungan Ziarah' })).toContainText('3.000.000');
});

test('the emergency fund settings: Calculator in the Target amount row, no months while the target is its own, no Add a payment', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Tabungan Kita', balance: '40000000' });
  await page.goto('/goals');
  await openGoalForm(page, 'Emergency fund');
  // A new goal has no Calculator yet.
  await expect(page.getByRole('button', { name: 'Calculator' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add a payment' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Save goal' }).last().click();
  await goalCard(page, 'Emergency fund');

  await openWorking(page);
  await page.getByLabel('Household').selectOption('couple');
  await page.getByLabel('Months of outgoings').fill('6');
  await page.getByLabel('What goes out a month', { exact: true }).fill('2400000');
  await page.getByRole('button', { name: 'Save goal' }).click();
  await workingSettled(page);
  await expect(page.getByTestId('goal-target')).toContainText('14.400.000');

  // Following the working: months asked, the icon at the end of Target amount, no separate Calculator row.
  await editGoal(page);
  await expect(page.getByLabel('Months of outgoings')).toBeVisible();
  const calculator = page.getByRole('button', { name: 'Calculator' });
  await expect(calculator).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Add a payment' })).toHaveCount(0);
  const [icon, target] = [await calculator.boundingBox(), await page.getByLabel('Target amount').boundingBox()];
  expect(Math.abs(icon!.y + icon!.height / 2 - (target!.y + target!.height / 2))).toBeLessThan(4);

  // A target of its own: the months row goes.
  await page.getByLabel('Target amount').fill('20000000');
  await expect(page.getByLabel('Months of outgoings')).toHaveCount(0);
  await shot(page, '4-emergency-settings');

  // The icon opens the Calculator as the old row did.
  await calculator.click();
  await expect(page.getByLabel('Household')).toHaveValue('couple');
});

test('with no Target row the Calculator is a row of its own: months of outgoings, and several payments (3b)', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'Tabungan Kita', balance: '40000000' });
  await page.goto('/goals');
  // Months typed by hand, no working yet: no Target row, so no icon — a Calculator row under the fields.
  await openGoalForm(page, 'Emergency fund');
  await page.getByRole('button', { name: 'Save goal' }).last().click();
  await goalCard(page, 'Emergency fund');
  await editGoal(page);
  await expect(page.getByLabel('Months of outgoings')).toBeVisible();
  await expect(page.getByTestId('goal-calculator')).toHaveCount(0);
  const row = page.getByTestId('goal-calculator-row');
  await expect(row).toHaveText(/Calculator/);
  await shot(page, '3b-calculator-row-months');
  await row.click();
  await expect(page.getByLabel('Household')).toBeVisible();

  // Education in two payments: no Target row either, the row sits under the Payments box.
  await page.goto('/goals');
  await openGoalForm(page, 'Education');
  await page.getByLabel('Name', { exact: true }).fill('Kuliah Sari');
  await page.getByLabel(/Cost today/).first().fill('60000000');
  await addPayment(page, { what: 'Second year', cost: '40000000', dueOn: '2037-08-01' });
  await page.getByRole('button', { name: 'Save goal' }).last().click();
  await goalCard(page, 'Kuliah Sari');
  await editGoal(page);
  await expect(page.getByTestId('payment-row')).toHaveCount(2);
  await expect(page.getByTestId('goal-calculator')).toHaveCount(0);
  await expect(page.getByTestId('goal-calculator-row')).toBeVisible();
  await shot(page, '3b-calculator-row-payments');
  await page.getByTestId('goal-calculator-row').click();
  await expect(page.getByTestId('goal-form')).toHaveCount(0);
});

test('a private goal’s Funded by ends with ＋ Reserve, as a shared goal’s own group does, and it opens the Reserve sheet', async ({ page }) => {
  await openAccount(page, { subtype: 'savings', name: 'Tabungan Liburan', balance: '15000000' });
  await page.goto('/goals');
  await openGoalForm(page, 'Holiday');
  await page.getByLabel('Name', { exact: true }).fill('Bali 2027');
  await page.getByLabel(/Cost today/).first().fill('8000000');
  await page.getByRole('button', { name: 'Save goal' }).last().click();
  await expect(goalRow(page, 'Bali 2027')).toBeVisible();

  // Nothing yet: the row still ends the list.
  let card = await goalCard(page, 'Bali 2027');
  let funding = card.getByTestId('goal-funding');
  await expect(funding.getByTestId('goal-set-aside-row')).toHaveCount(1);
  await expect(funding.getByTestId('goal-set-aside-row')).toHaveText(/Reserve/);

  await setAside(page, 'Bali 2027', 'Tabungan Liburan', '2500000');
  card = await goalCard(page, 'Bali 2027');
  funding = card.getByTestId('goal-funding');
  await expect(funding).toContainText('Tabungan Liburan');
  // One ＋ Reserve, the last row, under the account.
  const row = funding.getByTestId('goal-set-aside-row');
  await expect(row).toHaveCount(1);
  const [account, reserve] = [await funding.getByText('Tabungan Liburan').first().boundingBox(), await row.boundingBox()];
  expect(reserve!.y).toBeGreaterThan(account!.y);
  await shot(page, '6-private-funded-by-reserve');
  await row.click();
  const sheet = page.getByRole('dialog', { name: 'Reserve', exact: true });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByLabel('Tabungan Liburan', { exact: true })).toBeVisible();
});
