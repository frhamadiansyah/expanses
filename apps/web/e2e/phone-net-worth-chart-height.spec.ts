import { test } from '@playwright/test';
import { openAccount, openCard } from './accounts';
import { expectOneHeight, readChartBoxPerRange } from './net-worth-chart-box';
import { todayIn } from './today';

/*
 * Net worth's chart is one height (owner, 2 Dec 2026): 6M, YTD, 1Y, 3Y, 5Y and ALL, in the line view and in the bars,
 * leave the box and the drawing in it exactly as tall, and the line still runs from the drawing's left edge to its
 * right. The household's own case — 3Y and 5Y reaching back past what a partner's phone sends — is in sharing.spec.ts.
 * Invented figures.
 */
test('by thumb: every range in both views keeps the chart box one height, and the line runs edge to edge', async ({ page }) => {
  test.setTimeout(180_000);
  // Opened ten months back, so ALL is more than one month and draws a line across.
  const opened = await todayIn(page, 300);
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '46000000', opened });
  await openCard(page, { name: 'Mandala Platinum', bank: 'Bank Mandala', owed: '3400000' });
  const today = await todayIn(page);
  const monthIndex = (iso: string) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7));
  const all = monthIndex(today) - monthIndex(opened) + 1;

  await page.goto('/net-worth');
  await page.getByTestId('net-worth-line-view').waitFor();
  expectOneHeight(await readChartBoxPerRange(page, { all, edges: true }));
});
