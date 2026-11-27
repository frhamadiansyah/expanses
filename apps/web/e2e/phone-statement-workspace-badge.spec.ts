import { expect, test } from '@playwright/test';
import { openAccount, openCard, walletCard } from './accounts';
import { addTransaction } from './add-transaction';
import { cardPage, saveCardTerms } from './card-section';
import { makeWorkspace } from './workspace-delete';

/*
 * A card used from two workspaces marks each statement row with its workspace's letter (owner, 27 Nov 2026): a name
 * too long for the line is the part cut short, never the letter after it. Every name and figure is invented.
 */
test('a long name on the statement is cut short and keeps its workspace letter in view', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '20000000' });
  await openCard(page, { name: 'BCA Visa' });
  await page.goto('/wallet');
  await walletCard(page, 'BCA Visa').click();
  await cardPage(page, 'Settings');
  await page.getByLabel('Billing date').fill('31');
  await page.getByLabel('Due date').fill('15');
  await saveCardTerms(page);

  const long = 'KOPI KENANGAN SENOPATI JAKARTA SELATAN IDN';
  await page.goto('/transactions');
  await addTransaction(page, { description: long, paidWith: 'BCA Visa', category: 'Restaurants', amount: '58000' });
  await makeWorkspace(page, 'Family', true);
  await page.goto('/transactions');
  await addTransaction(page, { description: 'Soto', paidWith: 'BCA Visa', category: 'Restaurants', amount: '30000' });

  await page.goto('/wallet');
  await walletCard(page, 'BCA Visa').click();
  await cardPage(page, 'Statement');
  const lines = page.getByTestId('statement-line');
  await expect(lines).toHaveCount(2);
  const row = lines.filter({ hasText: 'KOPI KENANGAN' });
  const badge = row.getByTestId('workspace-badge');
  await expect(badge).toHaveText('Personal');
  // Drawn inside the row, at full size: not pushed past the edge by the name.
  const rowBox = (await row.boundingBox())!;
  const badgeBox = (await badge.boundingBox())!;
  expect(badgeBox.width).toBeGreaterThan(14);
  expect(badgeBox.x + badgeBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width);
  await expect(badge).toBeInViewport({ ratio: 1 });
  await expect(lines.filter({ hasText: 'Soto' }).getByTestId('workspace-badge')).toHaveText('Family');
  await lines.first().locator('xpath=..').screenshot({ path: 'test-results/statement-long-name-badge.png' });
});
