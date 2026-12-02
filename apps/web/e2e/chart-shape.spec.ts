import { expect, type Page, test } from '@playwright/test';
import { openAccount, openCard } from './accounts';
import { addTransaction } from './add-transaction';

/*
 * The chart shape on the Mac's wide layout (owner, 2 Dec 2026): the same per-device pick on Settings › Categories ›
 * Colours, and every chart following it — here the Cashflow ring and the Net worth stacks. Invented figures.
 */
const cashflowRing = (page: Page) => page.getByTestId('spending-report').locator('svg[role="img"] path[stroke]').first();

test('wide: Thin on Colours draws the Cashflow ring and the Net worth stacks thin; Pills brings them back', async ({ page }) => {
  test.setTimeout(240_000);
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '9000000' });
  await openCard(page, { name: 'Mandala Platinum', bank: 'Bank Mandala', owed: '1200000' });
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Warung Sate Mbok Yem', paidWith: 'BCA Tahapan', category: 'Restaurants', amount: '72000' });

  await page.goto('/categories/colours');
  await expect(page.getByTestId('chart-shape')).toContainText('Chart shape');
  await page.getByTestId('chart-shape-thin').click();
  await expect(page.getByTestId('chart-shape-thin')).toHaveAttribute('aria-checked', 'true');

  await page.goto('/transactions');
  await page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: 'Expense' }).click();
  await expect(cashflowRing(page)).toHaveAttribute('data-shape', 'thin');
  expect(await cashflowRing(page).evaluate((el) => getComputedStyle(el).strokeLinecap)).toBe('butt');

  await page.goto('/net-worth');
  await page.getByRole('group', { name: 'Chart view' }).getByRole('button', { name: 'Bars' }).click();
  await expect(page.getByTestId('net-worth-stacks')).toHaveAttribute('data-shape', 'thin');
  await expect(page.getByTestId('net-worth-bar-line').first()).toHaveAttribute('data-shape', 'thin');

  await page.goto('/categories/colours');
  await page.getByTestId('chart-shape-pills').click();
  await page.goto('/net-worth');
  await expect(page.getByTestId('net-worth-stacks')).toHaveAttribute('data-shape', 'pills');
});
