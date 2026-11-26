import { test } from '@playwright/test';
import { checkBudgetBox, checkEventApart, checkGuideSheet, checkHealthCard, checkIncomePage, checkThirdMark, seedMonth } from './essential-split';

test('Essential · Lifestyle · Debts & savings on Cashflow, the guide, Budget and Financial health', async ({ page }) => {
  test.setTimeout(180_000);
  await seedMonth(page);
  await checkIncomePage(page);
  await checkHealthCard(page);
  await checkGuideSheet(page);
  await checkBudgetBox(page);
  await checkThirdMark(page);
});

test('a trip paid this month is taken off the income before Essential · Lifestyle · Debts & savings', async ({ page }) => {
  test.setTimeout(180_000);
  await seedMonth(page);
  await checkEventApart(page);
});
