import { expect, type Page, test } from '@playwright/test';
import { openAccount, openCard, openFace, walletCard } from './accounts';
import { saveCardTerms } from './card-section';

/*
 * A credit card with no billing date has no statements (owner, 4 Dec 2026): the round Statement button says so in a
 * centred alert, "Add billing date" leads to the card's Settings with the Billing date row lit, and the caption on the
 * Bill box and the Statement page's row lead to the same place. Once the date is set, Statement opens as before.
 * Written once for both shapes: it runs on the phone and on the wide screen.
 */

const actions = (page: Page) => page.getByRole('main').getByRole('group', { name: 'Actions' });
const alert = (page: Page) => page.getByRole('alertdialog', { name: 'No billing date' });
const billingRow = (page: Page) => page.locator('[data-text-row]').filter({ has: page.getByLabel('Billing date', { exact: true }) });

async function openCardWithoutDate(page: Page) {
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '20000000' });
  await openCard(page, { name: 'BCA Visa' });
  await page.goto('/wallet');
  await openFace(walletCard(page, 'BCA Visa'));
  await expect(page).toHaveURL(/\/cards\/[^/]+$/);
}

test('Statement on a card with no billing date asks for it, then opens once it is set', async ({ page }) => {
  await openCardWithoutDate(page);

  // The button is not a link while there is nothing to open.
  await actions(page).getByRole('button', { name: 'Statement', exact: true }).click();
  await expect(alert(page)).toContainText("Statements are cut on the billing date. Add it to see this card's statements and when each is due.");
  await expect(page.getByRole('button', { name: 'Add billing date' })).toBeVisible();

  // Not now closes it and stays on the card.
  await page.getByRole('button', { name: 'Not now' }).click();
  await expect(alert(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/cards\/[^/]+$/);

  // Add billing date goes to Settings with the row lit.
  await actions(page).getByRole('button', { name: 'Statement', exact: true }).click();
  await page.getByRole('button', { name: 'Add billing date' }).click();
  await expect(page.getByRole('heading', { name: 'Settings', exact: true }).first()).toBeVisible();
  await expect(page).toHaveURL(/\/settings\?focus=billing/);
  await expect(billingRow(page)).toHaveAttribute('data-lit', 'true');
  await expect(billingRow(page)).not.toHaveAttribute('data-lit', 'true', { timeout: 6000 });

  // Set the day, save, and the Statement button is a link to the statements.
  await page.getByLabel('Billing date').fill('28');
  await page.getByLabel('Due date').fill('15');
  await saveCardTerms(page);
  await page.goto('/wallet');
  await openFace(walletCard(page, 'BCA Visa'));
  await actions(page).getByRole('link', { name: 'Statement', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Statement', exact: true }).first()).toBeVisible();
});

test('The Statement page row and the Bill box caption lead to the lit Billing date row', async ({ page }) => {
  await openCardWithoutDate(page);
  const cardUrl = page.url();
  await page.goto(`${cardUrl}/statement`);
  await page.getByRole('link', { name: 'Add the billing date' }).click();
  await expect(page).toHaveURL(/\/settings\?focus=billing/);
  await expect(billingRow(page)).toHaveAttribute('data-lit', 'true');

  await page.goto(cardUrl);
  const caption = page.getByTestId('add-billing-date');
  const showBalance = page.getByRole('button', { name: /, show balance$/ });
  // The card's page drawn first: the caption in sight (the Mac's Statement box), or the phone's card turned to show it.
  await expect(caption.or(showBalance).first()).toBeAttached();
  if (!(await caption.isVisible())) await showBalance.click();
  await caption.click();
  await expect(page).toHaveURL(/\/settings\?focus=billing/);
  await expect(billingRow(page)).toHaveAttribute('data-lit', 'true');
});
