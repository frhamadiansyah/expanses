import { showBalance } from './accounts';
import { expect, test } from '@playwright/test';
import { goalCard, jeniusWithTwoGoals, openAccountPage, openExpense, textOnWhite, typeAmount } from './set-aside';
import { saveButton } from './add-transaction';

/*
 * The laptop again, on the phone's own shell: the figure goes in on the keypad, digit by digit, and the question,
 * the goal card and the account page read the same figures the desktop reads.
 */

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

test('the laptop on a phone: borrowed from the Emergency fund, and the account page shows the split', async ({ page }) => {
  await jeniusWithTwoGoals(page);
  const form = await openExpense(page, 'Jenius');
  await typeAmount(page, form, '6800000');
  await expect(form.getByText(/1\.800\.000 more than is free/)).toBeVisible();
  await expect(saveButton(form)).toBeDisabled();
  await form.getByRole('button', { name: 'Take from Emergency fund' }).click();
  await form.getByRole('button', { name: 'No — borrowing from it' }).click();
  await form.getByRole('button', { name: /^Category/ }).click();
  await page.getByRole('dialog', { name: 'Select category' }).getByRole('button', { name: 'Groceries', exact: true }).click();
  await form.getByLabel('Remarks').pressSequentially('Laptop');
  await saveButton(form).click();
  await expect(form).toHaveCount(0);

  await page.goto('/goals');
  await expect((await goalCard(page, 'Emergency fund')).getByTestId('goal-missing')).toContainText(/Not in Jenius yet\s*Rp.1\.800\.000/);
  await expect((await goalCard(page, 'Umrah 2027')).getByText(/short by/i)).toHaveCount(0);

  await openAccountPage(page, 'Jenius');
  await showBalance(page);
  await expect(page.getByText(/35\.700\.000/).first()).toBeVisible();
  const free = page.getByText(/^-Rp.1\.800\.000$/);
  await expect(free).toBeVisible();
  await expect(free.locator('..')).toHaveClass(/ph-alarm-tone/);
  // B1, option 1 (owner, 5 Dec 2026): one line each, what is promised to it here, red where it is short; no "Short by"
  // words. The lines add up to Reserved: 30.000.000 + 7.500.000.
  await expect(page.getByTestId('set-aside-reserved')).toHaveText(/37\.500\.000$/);
  const efRow = page.getByRole('button', { name: /^Emergency fund, Goal, Rp.30\.000\.000, short$/ });
  await expect(efRow).toBeVisible();
  await expect(efRow.getByTestId('set-aside-figure')).toHaveAttribute('data-short', 'true');
  await expect(page.getByText(/Short by Rp/)).toHaveCount(0);
  const umrah = page.getByRole('button', { name: /^Umrah 2027, Goal, Rp.7\.500\.000/ });
  await expect(umrah).toBeVisible();
  await expect(umrah.getByTestId('set-aside-figure')).not.toHaveAttribute('data-short', 'true');

  // The probe sees the light page's white groups (so it can fail)...
  expect(await textOnWhite(page)).toContain('Free to spend');
  // ...and in the dark, the new rows and the bar sit on the kit's grounds: no text is left on a literal white.
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.getByText('Free to spend')).toBeVisible();
  expect(await textOnWhite(page)).toEqual([]);
});
