import { expect, test } from '@playwright/test';
import { showMonthly, showRepeating } from './bill-form';
import { addFarYearlyBill, addMonthlyBill } from './recurring-slider';

test('on a phone, the Monthly and Repeating hero cards are the same height, every legend part named even at 0', async ({ page }) => {
  // Every part is named even when it holds nothing (owner, 25 Nov 2026): Overdue, Due soon and Paid on Monthly, Set
  // aside and Not set aside on Repeating, and both reserve three lines.
  await addFarYearlyBill(page, 'Domain');
  await addMonthlyBill(page, 'Water');
  await showMonthly(page);
  const monthly = (await page.getByTestId('bills-summary').boundingBox())!;
  await expect(page.getByTestId('bills-legend').locator('li')).toHaveCount(3);
  await expect(page.getByTestId('bills-legend')).toContainText('Paid');
  await showRepeating(page);
  const repeating = (await page.getByTestId('repeating-summary').boundingBox())!;
  await expect(page.getByTestId('repeating-legend').locator('li')).toHaveCount(2);
  await expect(page.getByTestId('repeating-legend')).toContainText('Set aside');
  expect(Math.abs(monthly.height - repeating.height)).toBeLessThanOrEqual(1);
  // Each legend keeps three 26 px lines.
  expect((await page.getByTestId('repeating-legend').boundingBox())!.height).toBeGreaterThanOrEqual(78);
});
