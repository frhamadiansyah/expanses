import { expect, type Page } from '@playwright/test';
import { addPriced } from './asset-page';
import { newGoal, openHolding } from './goal-funding';
import { mockRates, openWithPockets } from './pockets';
import { addMoneyAccount, goalCard, goalRow, setAside, setAsideBar } from './set-aside';

/**
 * Funded by is one tap a row (owner, 28 Nov): every own row opens its account or holding's page from the whole row, with
 * the ordinary › beside the figure and no second target; Set aside has its own ways in. A multicurrency account's row
 * opens and shuts its currencies, and each currency opens its pocket's page. From a page opened here, ‹ comes back to
 * the goal, not to Assets. Walked the same on a phone and a desktop. Names and figures invented.
 */
export async function fundedByOneTap(page: Page) {
  await mockRates(page, {});
  await openWithPockets(page, {
    name: 'Kas Valas',
    pockets: [
      { currency: 'USD', balance: '900,00', rate: '15900' },
      { currency: 'IDR', balance: '6000000' },
    ],
  });
  await addMoneyAccount(page, 'Tabungan Harian', 'savings', '8000000');
  await addPriced(page, 'Gold bullion', 'Emas Batangan', [['2026-03-09', '10', '18000000']]);

  // A goal with the gold tagged to it from the form, then three set-asides from its page.
  await newGoal(page, 'Hajj 2031');
  await page.getByRole('button', { name: /^Funding/ }).click();
  const funding = page.getByRole('dialog', { name: 'Funding' });
  await funding.getByRole('button', { name: 'Tag a purchase' }).click();
  const buys = await openHolding(page, 'Emas Batangan');
  await buys.getByRole('button', { name: 'Tag 1', exact: true }).click();
  await funding.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Save goal' }).last().click();
  await expect(goalRow(page, 'Hajj 2031')).toBeVisible();
  await setAside(page, 'Hajj 2031', 'Tabungan Harian', '3000000');
  await setAside(page, 'Hajj 2031', 'Kas Valas · USD', '500,00');
  await setAside(page, 'Hajj 2031', 'Kas Valas · IDR', '4000000');

  let hajj = await goalCard(page, 'Hajj 2031');
  const goal = page.url();
  const sheet = page.getByRole('dialog', { name: 'Reserve', exact: true });
  // No header over the list: what each row holds is on the row (owner, 28 Nov).
  await expect(hajj.getByRole('heading', { name: 'Funded by' })).toHaveCount(0);
  await expect(hajj.getByTestId('row-detail')).toHaveCount(0);

  // A plain account: the whole row is one link to its page, never Set aside.
  const tabungan = hajj.getByTestId('goal-link').filter({ hasText: 'Tabungan Harian' });
  await expect(tabungan.getByRole('button')).toHaveCount(0);
  await expect(tabungan.getByRole('link')).toHaveCount(1);
  await tabungan.getByRole('link').click();
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(/\/net-worth\/assets\/[^/]+$/);
  await expect(page.getByRole('heading', { name: 'Tabungan Harian' }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).first().click();
  await expect(page).toHaveURL(goal);

  // The multicurrency account: the row opens and shuts its currencies, and has no › of its own.
  hajj = await goalCard(page, 'Hajj 2031');
  const valas = hajj.getByTestId('goal-link-account');
  await expect(valas.getByRole('link')).toHaveCount(0);
  await valas.getByRole('button').click();
  await expect(valas).toHaveAttribute('data-open', 'true');
  const currencies = hajj.getByTestId('goal-link-currency');
  await expect(currencies).toHaveCount(2);
  await valas.getByRole('button').click();
  await expect(currencies).toHaveCount(0);
  await expect(sheet).toHaveCount(0);

  // A currency under it opens that pocket's page from the whole row.
  await valas.getByRole('button').click();
  const usd = hajj.getByTestId('goal-link-currency').filter({ has: page.getByText('USD', { exact: true }) });
  await expect(usd.getByRole('button')).toHaveCount(0);
  await usd.getByRole('link').click();
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(/\/net-worth\/assets\/[^/]+$/);
  await page.goBack();

  // The round Set aside still opens the sheet, full height.
  hajj = await goalCard(page, 'Hajj 2031');
  await hajj.getByRole('button', { name: 'Reserve', exact: true }).first().click();
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('textbox').and(page.locator(':focus'))).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Close' }).click();

  // The gold: the same one link as the set-aside rows, and its › ends where theirs does.
  const gold = hajj.getByTestId('goal-link').filter({ hasText: 'Emas Batangan' });
  await expect(gold.getByRole('button')).toHaveCount(0);
  const [goldBox, tabunganBox] = [await gold.getByRole('link').boundingBox(), await hajj.getByTestId('goal-link').filter({ hasText: 'Tabungan Harian' }).getByRole('link').boundingBox()];
  expect(goldBox!.x + goldBox!.width).toBe(tabunganBox!.x + tabunganBox!.width);
  await gold.getByRole('link').click();
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(/\/net-worth\/assets\/[^/]+$/);
  await expect(page.getByRole('heading', { name: 'Emas Batangan' }).first()).toBeVisible();
  // A holding's ‹ goes back where it was opened from — the goal — not to Assets (owner, 28 Nov).
  await page.getByRole('button', { name: 'Back', exact: true }).first().click();
  await expect(page).toHaveURL(goal);
}
