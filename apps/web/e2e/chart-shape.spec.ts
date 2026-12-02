import { expect, type Page, test } from '@playwright/test';
import { openAccount, openCard } from './accounts';
import { addTransaction } from './add-transaction';
import { macV2 } from './mac-detail';

/*
 * The chart shape on the Mac's wide layout (owner, 2 Dec 2026): the same per-device pick on Settings › Categories ›
 * Colours, and every chart following it — here the Mac Cashflow ring, the Mac Budget gauge and the Net worth stacks
 * (the Mac's v2 chart). Invented figures.
 */
const cashflowRing = (page: Page) => page.getByTestId('cashflow-ring').locator('circle[data-shape]');
const budgetArc = (page: Page) => page.getByTestId('left-to-spend').getByTestId('gauge-arc');

test('wide: Thin on Colours draws the Cashflow ring and the Net worth stacks thin; Pills brings them back', async ({ page }) => {
  test.setTimeout(240_000);
  await macV2(page);
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '9000000' });
  await openCard(page, { name: 'Mandala Platinum', bank: 'Bank Mandala', owed: '1200000' });
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Warung Sate Mbok Yem', paidWith: 'BCA Tahapan', category: 'Restaurants', amount: '72000' });

  await page.goto('/categories/colours');
  await expect(page.getByTestId('chart-shape')).toContainText('Chart shape');
  await page.getByTestId('chart-shape-thin').click();
  await expect(page.getByTestId('chart-shape-thin')).toHaveAttribute('aria-checked', 'true');

  await page.goto('/transactions');
  await expect(cashflowRing(page)).toHaveAttribute('data-shape', 'thin');
  // Twelve fifteenths of the Pills ring's 16.
  await expect(cashflowRing(page)).toHaveAttribute('stroke-width', '12.8');

  // The Mac Budget's plain gauge: thinner and square-ended, and still no knob and no tick.
  await page.goto('/budget');
  await expect(budgetArc(page)).toHaveAttribute('data-shape', 'thin');
  expect(await budgetArc(page).evaluate((el) => getComputedStyle(el).strokeLinecap)).toBe('butt');
  await expect(page.getByTestId('left-to-spend').getByTestId('gauge-knob')).toHaveCount(0);
  await expect(page.getByTestId('left-to-spend').getByTestId('gauge-tick')).toHaveCount(0);

  await page.goto('/net-worth');
  await page.getByRole('radiogroup', { name: 'Chart view' }).getByRole('radio', { name: 'Bars' }).click();
  await expect(page.getByTestId('net-worth-stacks')).toHaveAttribute('data-shape', 'thin');
  await expect(page.getByTestId('net-worth-bar-line').first()).toHaveAttribute('data-shape', 'thin');

  await page.goto('/categories/colours');
  await page.getByTestId('chart-shape-pills').click();
  await page.goto('/net-worth');
  await expect(page.getByTestId('net-worth-stacks')).toHaveAttribute('data-shape', 'pills');
  await page.goto('/budget');
  await expect(budgetArc(page)).toHaveAttribute('data-shape', 'pills');
  expect(await budgetArc(page).evaluate((el) => getComputedStyle(el).strokeLinecap)).toBe('round');
  await expect(page.getByTestId('left-to-spend').getByTestId('gauge-knob')).toHaveCount(0);
});
