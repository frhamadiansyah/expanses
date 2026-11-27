import { expect, type Page } from '@playwright/test';
import { openAccount } from './accounts';
import { fillDay, openNewAsset, notRecorded } from './add-asset';
import { openDrawers } from './drawers';
import { openGoalForm } from './goals';
import { addSetAsideRow, closeSetAsideRows, goalCard, goalRow } from './set-aside';

/** A bank account, and a gold holding bought once for no goal. */
export async function bankAndGold(page: Page) {
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '50000000' });
  await openNewAsset(page, 'Gold bullion');
  await page.getByLabel('Name', { exact: true }).fill('Antam gold bars');
  await notRecorded(page);
  await fillDay(page, 'Date', '2026-03-09');
  await page.getByLabel('How much').fill('10');
  await page.getByLabel('Cost', { exact: true }).fill('18000000');
  await page.getByRole('button', { name: 'Add asset' }).last().click();
  await openDrawers(page);
  await expect(page.getByRole('link', { name: /Antam gold bars/ })).toBeVisible();
  await page.goto('/net-worth/prices');
  await page.getByLabel(/Antam gold bars/).fill('1800000');
  await page.getByRole('button', { name: 'Save prices' }).click();
  await expect(page.getByText(/· Typed/)).toBeVisible();
}

export async function newGoal(page: Page, name: string) {
  await page.goto('/goals');
  await openGoalForm(page, 'Hajj or umrah');
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel(/Cost today/).first().fill('50000000');
}

/** In the open Tag a purchase list, opens one holding's buys and returns the sheet they are in. */
export async function openHolding(page: Page, name: string) {
  await page.getByRole('dialog', { name: 'Tag a purchase' }).getByTestId('taggable-holding').filter({ hasText: name }).click();
  return page.getByRole('dialog', { name, exact: true });
}

/**
 * The Funding sheet on a new goal: cash and a tagged purchase held on the form, written when the check mark creates the
 * goal; and a second goal asked before it takes a purchase another goal already serves.
 */
export async function fundingSheetWalk(page: Page) {
  await bankAndGold(page);

  await newGoal(page, 'Hajj for two');
  const funding = page.getByRole('button', { name: /^Funding/ });
  await expect(funding).toContainText('None');
  await funding.click();
  const sheet = page.getByRole('dialog', { name: 'Funding' });
  // Two boxes: cash reserved (none yet on a new goal, only the Reserve row), and the purchases tagged.
  await expect(sheet.getByText('Cash and cash equivalents')).toBeVisible();
  await expect(sheet.getByTestId('funding-reserved-row')).toHaveCount(0);
  await expect(sheet.getByTestId('funding-reserve-row')).toHaveText('Reserve');
  await expect(sheet.getByText('Bonds, shares and funds')).toBeVisible();

  // Tag a purchase lists the earlier buys with their date, size and goal.
  await sheet.getByRole('button', { name: 'Tag a purchase' }).click();
  const list = page.getByRole('dialog', { name: 'Tag a purchase' });
  await expect(list.getByRole('radiogroup', { name: 'Kind' }).getByRole('radio')).toHaveText(['All', 'Gold']);
  await expect(list.getByTestId('taggable-holding')).toContainText('1 of 1 free');
  await list.getByRole('searchbox').fill('zzz');
  await expect(list.getByTestId('taggable-holding')).toHaveCount(0);
  await list.getByRole('searchbox').fill('antam');
  const holding = await openHolding(page, 'Antam gold bars');
  const buy = holding.getByTestId('taggable-row').first();
  await expect(buy).toContainText('Bought');
  await expect(buy).toContainText('No goal');
  await expect(buy).toHaveAttribute('aria-checked', 'true');
  await holding.getByRole('button', { name: 'Tag 1', exact: true }).click();
  await expect(sheet.getByTestId('tagged-row')).toHaveCount(1);
  await expect(sheet.getByTestId('tagged-row')).toContainText('Antam gold bars');

  await addSetAsideRow(page, 'BCA Tahapan');
  // The Reserve sheet over the form lists the accounts under Can add, with what each has free.
  await expect(page.getByRole('dialog', { name: 'Reserve', exact: true }).getByText('Can add', { exact: true })).toBeVisible();
  await page.getByLabel('BCA Tahapan', { exact: true }).fill('1500000');
  await page.getByRole('dialog', { name: 'Reserve', exact: true }).getByRole('button', { name: 'Done' }).click();
  // Back on Funding: the account is a row of its own, with its figure; nothing is written yet.
  await expect(sheet.getByTestId('funding-reserved-row').filter({ hasText: 'BCA Tahapan' })).toContainText('1.500.000');
  await closeSetAsideRows(page);
  await expect(funding).toContainText('1.500.000 + 1 purchase');

  await page.getByRole('button', { name: 'Save goal' }).last().click();
  await expect(goalRow(page, 'Hajj for two')).toBeVisible();
  const first = await goalCard(page, 'Hajj for two');
  await expect(first.getByTestId('goal-link').filter({ hasText: 'Antam gold bars' })).toBeVisible();
  await expect(first.getByTestId('goal-link').filter({ hasText: 'BCA Tahapan' })).toBeVisible();

  // A second goal: the buy already serves Hajj for two, so tagging it asks first.
  await newGoal(page, 'Umrah');
  await page.getByRole('button', { name: /^Funding/ }).click();
  const second = page.getByRole('dialog', { name: 'Funding' });
  await second.getByRole('button', { name: 'Tag a purchase' }).click();
  const buys = await openHolding(page, 'Antam gold bars');
  await expect(buys.getByTestId('taggable-row').first()).toContainText('Hajj for two');
  await buys.getByRole('button', { name: 'Tag 1', exact: true }).click();
  const ask = page.getByRole('dialog', { name: 'Move this purchase?' });
  await expect(ask).toBeVisible();
  await expect(ask).toContainText('Hajj for two');
  await ask.getByRole('button', { name: 'Keep where they are' }).click();
  await expect(second.getByTestId('tagged-row')).toHaveCount(0);
  await buys.getByRole('button', { name: 'Tag 1', exact: true }).click();
  await page.getByRole('dialog', { name: 'Move this purchase?' }).getByRole('button', { name: 'Move to this goal' }).click();
  await expect(second.getByTestId('tagged-row')).toHaveCount(1);
  await second.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('button', { name: /^Funding/ })).toContainText('1 purchase');
  await page.getByRole('button', { name: 'Save goal' }).last().click();
  await expect(goalRow(page, 'Umrah')).toBeVisible();
  const umrah = await goalCard(page, 'Umrah');
  await expect(umrah.getByTestId('goal-link').filter({ hasText: 'Antam gold bars' })).toBeVisible();
}
