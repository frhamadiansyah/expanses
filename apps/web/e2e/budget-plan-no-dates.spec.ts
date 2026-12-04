import { expect, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addCap, openPlan } from './budget';
import { pickBillCategory, pickBillPaidFrom } from './bill-form';

/*
 * Plan without dates on the Mac's wide layout (owner, 3 Dec 2026, N1 + Qb): every bill at its usual month, a grey line
 * saying how one that is not monthly is set, a red one when a bill is above its budget. Invented bank, names and figures.
 *
 * PLAN_SHOTS=<file.png> also saves the Plan tab.
 */

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

async function addBill(page: Page, o: { name: string; amount: string; category: string; day: string; yearlyIn?: string; weeksFrom?: string }) {
  await page.goto('/bills/new');
  await page.getByLabel('Name', { exact: true }).fill(o.name);
  await page.getByLabel('Amount', { exact: true }).fill(o.amount);
  await pickBillCategory(page, o.category);
  await pickBillPaidFrom(page, 'BCA Tahapan');
  if (o.weeksFrom) {
    await page.getByLabel('Repeats').selectOption({ label: 'Every few weeks' });
    await page.getByLabel('Starts on').fill(o.weeksFrom);
  } else if (o.yearlyIn) {
    await page.getByLabel('Repeats').selectOption('yearly');
    await page.getByLabel('Month', { exact: true }).selectOption(o.yearlyIn);
    await page.getByLabel('Due by').selectOption(o.day);
  } else await page.getByLabel('Bill date').selectOption(o.day);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/\/bills$/);
}

test('Plan without dates: bills at their usual month, how each is set, and one above its budget', async ({ page }) => {
  await page.clock.setSystemTime(new Date('2026-12-03T10:00:00'));
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '30000000' });
  await addBill(page, { name: 'Car tax', amount: '2400000', category: 'Motor vehicle tax', day: '20', yearlyIn: '1' });
  await addBill(page, { name: 'Power token', amount: '900000', category: 'Electricity', day: '3', weeksFrom: '2026-11-03' });
  await addBill(page, { name: 'School fee', amount: '3050000', category: 'Tuition fees', day: '1' });
  await page.goto('/budget');
  await addCap(page, { option: 'Tuition fees', amount: '3000000' });
  await addCap(page, { option: 'Groceries', amount: '3500000' });
  await openPlan(page);

  // ≈1.300.000 + 3.050.000, the same in every month. Car tax, 2.400.000 a year with no sinking fund, is paid whole in
  // January from yearly income: the Yearly budget's, never in the monthly Fixed budget (owner, 4 Dec 2026, 5A).
  await expect(page.getByTestId('fixed-line')).toContainText('4.350.000');
  await expect(page.getByTestId('plan-bill-Car tax')).toHaveCount(0);
  await expect(page.getByTestId('plan-bill-Power token').getByTestId('budget-figure')).toHaveText('≈1.300.000');
  await expect(page.getByTestId('plan-bill-Power token-setting')).toHaveText('900.000 every 3 weeks');
  await expect(page.getByTestId('plan-bill-School fee-over')).toHaveText('50.000 above Tuition fees budget');
  // The grey and red lines sit under the bill's name, inside its row.
  const row = await page.getByTestId('plan-bill-School fee').boundingBox();
  const over = await page.getByTestId('plan-bill-School fee-over').boundingBox();
  const name = await page.getByTestId('plan-bill-School fee-name').boundingBox();
  expect(over!.y).toBeGreaterThan(name!.y + name!.height - 1);
  expect(over!.y + over!.height).toBeLessThanOrEqual(row!.y + row!.height);
  expect(Math.abs(over!.x - name!.x)).toBeLessThan(1);
  await expect(page.getByTestId('caps-total')).toContainText('3.500.000');
  if (process.env.PLAN_SHOTS) await page.screenshot({ path: process.env.PLAN_SHOTS, fullPage: true });
});
