import { expect, type Page } from '@playwright/test';

/**
 * The Assets page's `+` opens the add-asset page now, not a form unrolled over the list: the picker asks what the
 * thing is, and only then draws the fields that answer needs — the same shape the Accounts page has always had.
 *
 * A walk says what it wants in the picker's own words ("Gold bullion", "Other receivables"). Typing narrows the
 * list to the things themselves, so choosing takes one click; on a phone the form then takes the list's place.
 */
export async function openNewAsset(page: Page, pick: string) {
  await page.goto('/net-worth/assets');
  await page.getByRole('link', { name: 'Add asset' }).click();
  await expect(page).toHaveURL(/\/net-worth\/assets\/new$/);
  await pickNewAsset(page, pick);
}

/** On the New asset page already: finds `pick` in the picker and opens its form. */
export async function pickNewAsset(page: Page, pick: string) {
  await expect(page.getByRole('heading', { name: 'New asset' })).toBeVisible();
  /*
   * On a phone the search is behind the corner's own button — the kit's pill, drawn in the title's row — so the field
   * is only there once it has been asked for. A wide screen draws it as the first thing on the page, and asking for it
   * there would be a click on nothing.
   */
  const search = page.getByPlaceholder('Search everything that can be owned');
  if ((await search.count()) === 0) await page.getByRole('button', { name: 'Search' }).click();
  // The picker matches word prefixes and drops punctuation when it splits a label into words, so a pick that
  // carries brackets is typed without them — the click still names the entry's own label, punctuation and all.
  await search.pressSequentially(pick.replace(/[^\p{L}\p{N}\s-]+/gu, ' ').replace(/\s+/g, ' ').trim());
  await page.getByRole('button', { name: pick }).click();
}

/**
 * Add asset's Paid with, set to "Not recorded" (owner, 27 Nov 2026): a purchase no account paid for — owned long ago,
 * a gift — which moves no account, as Past purchase did before the form lost its tabs. `nth` picks the purchase.
 */
export async function notRecorded(page: Page, nth = 0) {
  await page.getByTestId(`paid-with-${nth}`).getByRole('button').click();
  const sheet = page.getByRole('dialog', { name: 'Paid with' });
  await sheet.getByRole('button', { name: 'Not recorded', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByTestId(`paid-with-${nth}`)).toContainText('Not recorded');
}

/**
 * Add a holding (the ticker finder) still opens on New purchase, which records a buy made now from an account; a walk
 * that types what was owned before picks Past purchase first, whose rows move no account.
 */
export async function pastPurchase(page: Page) {
  await page.getByRole('radio', { name: 'Past purchase' }).click();
  await expect(page.getByRole('radio', { name: 'Past purchase' })).toBeChecked();
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A whole day as a date row reads it: "27 Nov 2026". */
export const dayLabel = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

/**
 * A day picked on an Acquired-style row — the row opens three wheels, Year, Month and Day — as the add form and an
 * asset's Edit screen draw it. `label` is the row's ("Acquired", "Date" on Add asset's purchase, "Bought" on Add a holding's); `nth` picks among several.
 * Leave out the day, or the month and day, by passing "2021-03" or "2021".
 */
export async function fillDay(page: Page, label: string, iso: string, nth = 0) {
  await page.getByRole('button', { name: new RegExp(`^${label}`) }).nth(nth).click();
  const sheet = page.getByRole('dialog');
  const pick = (wheel: string, option: string) => sheet.getByRole('listbox', { name: wheel }).getByRole('option', { name: option, exact: true }).click();
  await pick('Year', iso.slice(0, 4));
  await pick('Month', iso.length >= 7 ? MONTHS[Number(iso.slice(5, 7)) - 1]! : '—');
  // A row that opens on a whole day (Add asset's purchase starts on today) is cleared back to the month alone.
  if (iso.length >= 10) await pick('Day', String(Number(iso.slice(8, 10))));
  else if (iso.length >= 7) await pick('Day', '—');
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(sheet).toHaveCount(0);
}
