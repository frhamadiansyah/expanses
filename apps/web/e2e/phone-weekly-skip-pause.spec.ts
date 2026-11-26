import { expect, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { pickBillCategory, pickBillPaidFrom } from './bill-form';

/*
 * Skip, Pause and "next = 3 weeks after the last top-up" on a bill by weeks (owner's mockups, 26 Nov 2026): a prepaid
 * electricity token, Rp 300.000 every 3 weeks from a debit account, bought 9 Oct, 30 Oct and 21 Nov. Invented bank and
 * figures. The browser's clock stands on Thu 26 Nov 2026, and later moves on to the day back from holiday.
 */

const SHOTS = process.env.SHOTS_DIR;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
};

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
  await page.clock.setSystemTime(new Date('2026-11-26T10:00:00'));
});

const actions = (page: Page) => page.getByRole('group', { name: 'Actions' });

async function payOn(page: Page, day: string) {
  await actions(page).getByRole('button', { name: 'Pay' }).click();
  const sheet = page.getByRole('dialog', { name: 'Pay Electricity' });
  await sheet.getByLabel('Paid on').fill(day);
  await sheet.getByRole('button', { name: 'Record payment' }).click();
  await expect(sheet).toHaveCount(0);
}

async function tokenPage(page: Page) {
  await openAccount(page, { subtype: 'bank', name: 'Bank Contoh', balance: '20000000', opened: '2026-10-01' });
  await page.goto('/bills/new');
  await page.getByLabel('Name', { exact: true }).fill('Electricity');
  await page.getByLabel('Amount', { exact: true }).fill('300000');
  await pickBillCategory(page, 'Electricity');
  await pickBillPaidFrom(page, 'Bank Contoh');
  await page.getByLabel('Repeats').selectOption({ label: 'Every few weeks' });
  await page.getByLabel('Starts on').fill('2026-10-09');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/\/bills$/);
  await page.getByTestId('bill-row').filter({ hasText: 'Electricity' }).click();
  await expect(page.getByRole('heading', { name: 'Electricity' })).toBeVisible();
  for (const day of ['2026-10-09', '2026-10-30', '2026-11-21']) await payOn(page, day);
  await page.getByTestId('just-paid').getByRole('button', { name: 'Undo' }).waitFor({ state: 'detached', timeout: 10_000 }).catch(() => undefined);
}

test('Skip and Undo, Pause with Skip greyed out, then Resume on the day back', async ({ page }) => {
  await tokenPage(page);
  const why = page.getByTestId('bill-why');
  const next = page.getByTestId('bill-date-next');

  // Rule C: 3 weeks after the last top-up, and the page says so.
  await expect(next).toContainText('Sat, 12 Dec');
  await expect(why).toHaveText('3 weeks after the last one, 21 Nov');
  await expect(actions(page).getByRole('button', { name: 'Skip' })).toBeEnabled();
  await shot(page, 'weekly-normal');

  // Skip: one tap, no sheet. The next is 3 weeks after the skipped date.
  await actions(page).getByRole('button', { name: 'Skip' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const toast = page.getByTestId('weekly-stop');
  await expect(toast).toContainText('Skipped Electricity for 12 Dec');
  await expect(next).toContainText('Sat, 2 Jan');
  await expect(why).toHaveText('3 weeks after the skipped one, 12 Dec');
  const skipped = page.getByTestId('bill-date-skipped');
  await expect(skipped).toContainText('Sat, 12 Dec');
  await expect(skipped).toContainText('Skipped');
  await expect(skipped.locator('.line-through')).toContainText('300.000');
  await shot(page, 'weekly-skipped');

  // Undo puts the date back.
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(next).toContainText('Sat, 12 Dec');
  await expect(skipped).toHaveCount(0);

  // Pause: one tap, no sheet, from today. Nothing is due, and Skip stays but cannot be pressed.
  await actions(page).getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('weekly-stop')).toContainText('Electricity paused');
  await expect(page.getByTestId('bill-hero')).toContainText('Paused');
  await expect(page.getByTestId('bill-status')).toHaveText('Since 26 Nov · Nothing due while paused');
  await expect(why).toHaveText('Resume when back; a top-up resumes it too');
  await expect(next).toHaveCount(0);
  await expect(actions(page).getByRole('button', { name: 'Skip' })).toBeDisabled();
  await expect(actions(page).getByRole('button', { name: 'Resume' })).toBeVisible();
  await expect(actions(page).getByRole('button', { name: 'Pause' })).toHaveCount(0);
  await expect(page.getByTestId('bill-date-paused')).toContainText('26 Nov');
  await page.getByTestId('weekly-stop').waitFor({ state: 'detached', timeout: 10_000 });
  await shot(page, 'weekly-paused');

  // On the list it sits with the paused bills.
  await page.goto('/bills');
  await expect(page.getByTestId('bills-paused').getByTestId('bill-row').filter({ hasText: 'Electricity' })).toContainText('Paused');

  // Back from holiday on 20 Dec: Resume, and the 3 weeks start again from today. The pause is one line.
  await page.clock.setSystemTime(new Date('2026-12-20T10:00:00'));
  await page.getByTestId('bill-row').filter({ hasText: 'Electricity' }).click();
  await actions(page).getByRole('button', { name: 'Resume' }).click();
  await expect(page.getByTestId('weekly-stop')).toContainText('Electricity resumed');
  await expect(next).toContainText('Sun, 10 Jan');
  await expect(why).toHaveText('3 weeks after resuming, 20 Dec');
  await expect(page.getByTestId('bill-date-paused')).toContainText('26 Nov – 20 Dec');
  await expect(page.getByTestId('bill-date-paused')).toContainText('Paused · 12 Dec not due');
  await page.getByTestId('weekly-stop').waitFor({ state: 'detached', timeout: 10_000 });
  await shot(page, 'weekly-resumed');
});

test('a top-up recorded while paused resumes the bill, and the next is 3 weeks after it', async ({ page }) => {
  await tokenPage(page);
  await actions(page).getByRole('button', { name: 'Pause' }).click();
  await expect(actions(page).getByRole('button', { name: 'Resume' })).toBeVisible();

  // Forgot to Resume: bought a token on 8 Dec.
  await page.clock.setSystemTime(new Date('2026-12-08T10:00:00'));
  await page.reload();
  await payOn(page, '2026-12-08');
  await expect(page.getByTestId('bill-date-next')).toContainText('Tue, 29 Dec');
  await expect(page.getByTestId('bill-why')).toHaveText('3 weeks after the last one, 8 Dec');
  await expect(actions(page).getByRole('button', { name: 'Pause' })).toBeVisible();
  await expect(actions(page).getByRole('button', { name: 'Skip' })).toBeEnabled();
  await expect(page.getByTestId('bill-date-paid').first()).toContainText('Paid · Bank Contoh · resumed');
  await expect(page.getByTestId('bill-date-paused')).toContainText('26 Nov – 8 Dec');
});
