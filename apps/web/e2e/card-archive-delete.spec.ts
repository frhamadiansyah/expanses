import { expect, test } from '@playwright/test';
import { openCard } from './accounts';
import { cardPage } from './card-section';

test('a credit card’s Settings archives it once nothing is owed, and deletes one added by mistake (owner, 8 Dec 2026)', async ({ page }) => {
  const said: string[] = [];
  page.on('dialog', (dialog) => {
    said.push(dialog.message());
    void dialog.accept();
  });

  // Owing Rp 500.000: Archive is grey and says why; nothing is archived.
  await openCard(page, { name: 'Mistake Card', owed: '500000', statementDay: '25', dueDay: '12' });
  await cardPage(page, 'Settings');
  await page.getByTestId('card-archive').click();
  expect(said.at(-1)).toBe('Archiving is available once nothing is owed on this card.');
  await expect(page.getByTestId('card-archive')).toBeVisible();

  // Nothing but its opening balance on it: Delete takes it away, back to Wallet.
  await page.getByTestId('card-delete').click();
  expect(said.at(-1)).toContain('Delete Mistake Card?');
  await expect(page).toHaveURL(/\/wallet/);
  await expect(page.getByText('Mistake Card')).toHaveCount(0);

  // A card owing nothing: Archive asks, then it leaves Wallet.
  await openCard(page, { name: 'Closed Card', statementDay: '25', dueDay: '12' });
  await cardPage(page, 'Settings');
  await page.getByTestId('card-archive').click();
  expect(said.at(-1)).toContain('Archive Closed Card?');
  await expect(page).toHaveURL(/\/wallet/);
  await expect(page.getByText('Closed Card')).toHaveCount(0);
});
