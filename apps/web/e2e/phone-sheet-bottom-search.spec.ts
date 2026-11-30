import { expect, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { addForm } from './add-transaction';

/*
 * A picker sheet on a phone (owner, 1 Dec 2026): it opens at half height, a scroll on its list lifts it to full height
 * before the list moves, and its search is a pill at its foot. A tap on the pill hides the title row and tabs; the round
 * ✕ beside it ends the search; a picked row closes the sheet.
 *
 * SHEET_SHOTS=<folder> saves a picture of each moment there, to hold against the mockup.
 */
const shots = process.env.SHEET_SHOTS;
const shoot = async (page: Page, name: string) => {
  if (!shots) return;
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${shots}/bs-build-${name}.png` });
};

/** A finger on the list, moved `dy` px (negative is up), in small steps as a real drag is. */
async function touchDrag(page: Page, x: number, y: number, dy: number) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let step = 1; step <= 12; step += 1) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + (dy * step) / 12 }] });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

test('Paid with grows on a scroll, and searches from the pill at its foot', async ({ page }) => {
  for (const name of ['Bank Satu', 'Tabungan Dua', 'Bank Empat', 'Dana Darurat']) await openAccount(page, { subtype: 'bank', name });
  for (const name of ['Dompet Hijau', 'Dompet Biru']) await openAccount(page, { subtype: 'ewallet', name });
  await page.goto('/transactions/new');
  await addForm(page).getByRole('button', { name: 'Payment method' }).click();
  const sheet = page.getByRole('dialog', { name: 'Payment method' });
  const tabs = sheet.getByRole('radiogroup', { name: 'Payment method: which kind' });
  const pill = sheet.getByRole('searchbox', { name: 'Search payment method' });

  // Half height, with no ⌕ in the corner: the search is the pill at the sheet's foot, ✕ still at the top left.
  await expect(sheet).toHaveAttribute('data-detent', 'medium');
  await expect(sheet.getByRole('button', { name: 'Search', exact: true })).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: 'Close', exact: true })).toBeVisible();
  await expect(pill).toBeVisible();
  const foot = async () => {
    const box = (await pill.boundingBox())!;
    return page.viewportSize()!.height - (box.y + box.height);
  };
  expect(await foot()).toBeLessThan(40);
  await shoot(page, 'half');

  // A wheel turned down on the list lifts the sheet to full height first.
  const list = sheet.getByTestId('payment-sections');
  const box = (await list.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 40);
  await page.mouse.wheel(0, 200);
  await expect(sheet).toHaveAttribute('data-detent', 'large');
  await expect(sheet.getByRole('heading', { name: 'Payment method' })).toBeVisible();
  expect(await foot()).toBeLessThan(40);
  await shoot(page, 'full');

  // A finger pulling the list down from its top brings it back to half height; pushing it up lifts it again.
  const at = (await list.boundingBox())!;
  await touchDrag(page, at.x + at.width / 2, at.y + 60, 220);
  await expect(sheet).toHaveAttribute('data-detent', 'medium');
  await page.waitForTimeout(400);
  const again = (await list.boundingBox())!;
  await touchDrag(page, again.x + again.width / 2, again.y + 120, -300);
  await expect(sheet).toHaveAttribute('data-detent', 'large');

  // A tap on the pill: the title row and the tabs go, and a round ✕ stands beside the pill.
  await pill.click();
  await expect(pill).toBeFocused();
  await expect(sheet.getByRole('heading', { name: 'Payment method' })).toHaveCount(0);
  await expect(tabs).toHaveCount(0);
  const end = sheet.getByRole('button', { name: 'Close search' });
  await expect(end).toBeVisible();
  await shoot(page, 'search');

  // Typing narrows the list the way the search always has, with Add account still last.
  await pill.pressSequentially('Ban');
  await expect(sheet.getByRole('button', { name: 'Bank Satu', exact: true })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Bank Empat', exact: true })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Tabungan Dua', exact: true })).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: 'Add account' })).toBeVisible();
  await shoot(page, 'typed');

  // A scroll on the results puts the keyboard away and keeps what was typed.
  const results = (await list.boundingBox())!;
  await touchDrag(page, results.x + results.width / 2, results.y + 40, -30);
  await expect(pill).not.toBeFocused();
  await expect(pill).toHaveValue('Ban');

  // The round ✕ ends the search: emptied, and the title and tabs come back.
  await end.click();
  await expect(pill).toHaveValue('');
  await expect(end).toHaveCount(0);
  await expect(sheet.getByRole('heading', { name: 'Payment method' })).toBeVisible();
  await expect(tabs).toBeVisible();

  // Searched again, a picked row closes the sheet and the form shows it.
  await pill.click();
  await pill.fill('satu');
  await sheet.getByRole('button', { name: 'Bank Satu', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(addForm(page).getByRole('button', { name: 'Payment method' })).toContainText('Bank Satu');
  await shoot(page, 'picked');
});
