import { expect, type Page, test } from '@playwright/test';
import { openAccount } from './accounts';
import { openNewAsset, fillDay, notRecorded } from './add-asset';
import { addPayment, assumption, closeAssumptions, editGoal, markPaymentPaid, openAssumptions, openGoalForm, openWorking, setAssumption, workingSettled } from './goals';
import { openDrawers } from './drawers';
import { addSetAsideRow, closeSetAsideRows, goalCard, goalRow } from './set-aside';
import { localIsoDate } from './today';
import { openShortTrade, openTradeDetails, openTradeRow, recordShortTrade } from './trades';
import { chooseGoal } from './add-transaction';

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

async function addBank(page: Page) {
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '50000000' });
}

async function addGold(page: Page) {
  await openNewAsset(page, 'Gold bullion');
  await page.getByLabel('Name', { exact: true }).fill('Antam gold bars');
  await notRecorded(page);
  await fillDay(page, 'Date', '2026-03-09');
  await page.getByLabel('How much').fill('10');
  await page.getByLabel('Cost', { exact: true }).fill('18000000');
  await page.getByRole('button', { name: 'Add asset' }).last().click();
  // The row is inside its kind's drawer, which the list opens shut.
  await openDrawers(page);
  await expect(page.getByRole('link', { name: /Antam gold bars/ })).toBeVisible();
  // A price, so a goal funded with gold is worth something today.
  await page.goto('/net-worth/prices');
  await page.getByLabel(/Antam gold bars/).fill('1800000');
  await page.getByRole('button', { name: 'Save prices' }).click();
  // Saved once the box says where its price came from; only then back to the list.
  await expect(page.getByText(/· Typed/)).toBeVisible();
  await page.goto('/net-worth/assets');
  await expect(page.getByText(/18\.000\.000/).first()).toBeVisible();
}

/** The template a kind opens with, in the chooser the + shows. */
const TEMPLATE_OF: Record<string, string> = { hajj: 'Hajj or umrah', education: 'Education' };

async function addGoal(page: Page, kind: string, name: string, amount: string, dueOn: string) {
  await page.goto('/goals');
  await openGoalForm(page, TEMPLATE_OF[kind] ?? 'Emergency fund');
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel(/Cost today/).first().fill(amount);
  await page.getByLabel('Due by').first().fill(dueOn);
  await page.getByRole('button', { name: 'Save goal' }).last().click();
  await expect(goalRow(page, name)).toBeVisible();
}

/** Gold's own Buy sheet, with the goal chosen behind its "Add more details". */
async function buyGold(page: Page, grams: string, cost: string, goalName: string) {
  const sheet = await openShortTrade(page, 'buy', 'Antam gold bars');
  await sheet.getByLabel('Grams', { exact: true }).fill(grams);
  await sheet.getByLabel('Total paid', { exact: true }).pressSequentially(cost);
  await openTradeDetails(sheet);
  await chooseGoal(sheet, goalName);
  await recordShortTrade(page, 'buy');
}

test('a goal funded by a tagged gold buy shows progress and what it needs each month', async ({ page }) => {
  await addBank(page);
  await addGold(page);
  await addGoal(page, 'hajj', 'Hajj for two', '50000000', '2028-06-30');

  await buyGold(page, '5', '9000000', 'Hajj for two');

  await page.goto('/goals');
  // The row carries what is set aside; what funds it and the month it needs are read on the goal's own page.
  const hajj = await goalCard(page, 'Hajj for two');
  await expect(hajj.getByTestId('goal-link').filter({ hasText: 'Antam gold bars' })).toBeVisible();
  await expect(hajj.getByText(/9\.000\.000/).first()).toBeVisible();
  // What it needs a month is read in the Monthly sheet, opened from the Monthly row (owner, 28 Nov 2026).
  await expect(hajj.getByTestId('goal-monthly-row')).toBeVisible();
});

test('one holding funds two goals, by the tag on each buy', async ({ page }) => {
  await addBank(page);
  await addGold(page);
  await addGoal(page, 'hajj', 'Hajj for two', '50000000', '2028-06-30');
  await addGoal(page, 'education', 'University for Aisyah', '350000000', '2038-07-31');

  await buyGold(page, '2', '3600000', 'Hajj for two');
  await buyGold(page, '1', '1800000', 'University for Aisyah');

  await page.goto('/goals');
  const hajj = goalRow(page, 'Hajj for two');
  const education = goalRow(page, 'University for Aisyah');
  await expect(hajj.getByText(/3\.600\.000/).first()).toBeVisible();
  await expect(education.getByText(/1\.800\.000/).first()).toBeVisible();
});

test('retagging a buy moves it between goals without touching the ledger', async ({ page }) => {
  await addBank(page);
  await addGold(page);
  await addGoal(page, 'hajj', 'Hajj for two', '50000000', '2028-06-30');
  await addGoal(page, 'education', 'University for Aisyah', '350000000', '2038-07-31');
  await buyGold(page, '2', '3600000', 'Hajj for two');

  await page.goto('/net-worth/assets');
  const valueBefore = await page.getByText(/21\.600\.000/).first().textContent();

  // The buy's line on Income opens its holding; the line's ⋮ there says the goal it has, and Goals… changes it.
  const bought = await openTradeRow(page, 'Bought Antam gold bars', /Bought 2 g/, 'Hajj for two');
  await bought.getByRole('button', { name: /^Goals…/ }).click();
  await page.getByRole('dialog', { name: 'Goals' }).getByLabel('Goal for this buy').selectOption({ label: 'University for Aisyah' });
  await expect(page.getByTestId('trade-notice')).toContainText('University for Aisyah');
  // Kept, and said again where it was changed: the ⋮ now names the new goal.
  await page.getByRole('button', { name: /^More for Bought 2 g/ }).click();
  await expect(page.getByRole('button', { name: /^Goals…/ })).toContainText('University for Aisyah');
  await page.keyboard.press('Escape');

  await page.goto('/goals');
  const education = goalRow(page, 'University for Aisyah');
  await expect(education.getByText(/3\.600\.000/).first()).toBeVisible();

  await page.goto('/net-worth/assets');
  await expect(page.getByText(/21\.600\.000/).first()).toHaveText(valueBefore ?? '');
});

test('refuses a sell the goal cannot cover', async ({ page }) => {
  await addBank(page);
  await addGold(page);
  await addGoal(page, 'hajj', 'Hajj for two', '50000000', '2028-06-30');
  await buyGold(page, '2', '3600000', 'Hajj for two');

  const sheet = await openShortTrade(page, 'sell', 'Antam gold bars');
  await sheet.getByLabel('Grams', { exact: true }).fill('5');
  await sheet.getByLabel('Received', { exact: true }).pressSequentially('9500000');
  await openTradeDetails(sheet);
  await chooseGoal(sheet, 'Hajj for two');
  await page.getByRole('button', { name: 'Record sell', exact: true }).click();

  await expect(page.getByText(/Hajj for two holds/)).toBeVisible();
});

test('a template button opens that template, not the first one', async ({ page }) => {
  await page.goto('/goals');
  await openGoalForm(page, 'Hajj or umrah');

  await expect(page.getByLabel('Kind', { exact: true })).toHaveValue('hajj');
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Hajj or umrah');
});

test('a new goal’s return follows when it is needed, until one is typed', async ({ page }) => {
  const yearsAhead = (years: number) => {
    const date = new Date();
    date.setFullYear(date.getFullYear() + years);
    return localIsoDate(date);
  };
  await page.goto('/goals');
  await openGoalForm(page, 'Holiday');
  const expectedReturn = () => assumption(page, 'Expected return a year');
  expect(await expectedReturn()).toBe('4');
  await expect(page.getByRole('button', { name: /^Assumptions/ })).toContainText('Return 4%');

  await page.getByLabel('Due by').first().fill(yearsAhead(4));
  await expect.poll(expectedReturn).toBe('6');
  await expect(page.getByRole('button', { name: /^Assumptions/ })).toContainText('Return 6%');
  const sheet = await openAssumptions(page);
  await sheet.getByRole('button', { name: 'About Expected return a year' }).click();
  await expect(sheet.getByText(/^6% · 3 to 5 years/)).toBeVisible();
  await sheet.getByLabel('Expected return a year', { exact: true }).fill('');
  await sheet.getByLabel('Expected return a year', { exact: true }).pressSequentially('5');
  await closeAssumptions(page);
  await page.getByLabel('Due by').first().fill(yearsAhead(8));
  expect(await expectedReturn()).toBe('5');
});

test('only a new goal’s first payment moves its return: not a later payment, not a saved goal’s dates', async ({ page }) => {
  const yearsAhead = (years: number) => {
    const date = new Date();
    date.setFullYear(date.getFullYear() + years);
    return localIsoDate(date);
  };
  await page.goto('/goals');
  await openGoalForm(page, 'Holiday');
  const expectedReturn = () => assumption(page, 'Expected return a year');
  expect(await expectedReturn()).toBe('4');
  await page.getByLabel(/Cost today/).first().fill('10000000');

  await addPayment(page, { what: 'Balance', cost: '5000000', dueOn: yearsAhead(8) });
  expect(await expectedReturn()).toBe('4');
  await page.getByRole('button', { name: 'Save goal' }).last().click();
  await expect(goalRow(page, 'Holiday')).toBeVisible();

  await editGoal(await goalCard(page, 'Holiday'));
  expect(await expectedReturn()).toBe('4');
  // Two payments: each is a row, and the first one's date is edited in its sheet.
  await page.getByTestId('payment-row').first().click();
  await page.getByRole('dialog', { name: 'Payment' }).getByLabel('Due by').fill(yearsAhead(4));
  await page.getByRole('dialog', { name: 'Payment' }).getByRole('button', { name: 'Save payment' }).click();
  expect(await expectedReturn()).toBe('4');
});

test('working a retirement goal out keeps the return its owner typed', async ({ page }) => {
  await page.goto('/goals');
  await openGoalForm(page, 'Retirement');
  await page.getByLabel('Name', { exact: true }).fill('Retirement');
  await page.getByLabel(/Cost today/).first().fill('1000000000');
  await page.getByLabel('Due by').first().fill('2046-09-13');
  await setAssumption(page, 'Expected return a year', '9');
  await page.getByRole('button', { name: 'Save goal' }).last().click();
  await expect(goalRow(page, 'Retirement')).toBeVisible();

  const retirement = await goalCard(page, 'Retirement');
  await openWorking(page);
  await expect(page.getByLabel('Return while saving (%)')).toHaveValue('9');
  await page.getByLabel('Yearly spending in retirement').fill('120000000');
  await page.getByLabel('Years until retirement').fill('20');
  await page.getByLabel('Years in retirement').fill('20');
  await page.getByRole('button', { name: 'Use this amount' }).click();

  await openWorking(page);
  await expect(page.getByLabel('Return while saving (%)')).toHaveValue('9');
  await page.getByRole('button', { name: 'Use this amount' }).click();
  await workingSettled(page);
  await editGoal(retirement);
  expect(await assumption(page, 'Expected return a year')).toBe('9');
});

test('works out a retirement target from your own figures', async ({ page }) => {
  await page.goto('/goals');
  await openGoalForm(page, 'Retirement');
  await page.getByLabel('Name', { exact: true }).fill('Retirement');
  await page.getByLabel(/Cost today/).first().fill('1000000000');
  await page.getByLabel('Due by').first().fill('2046-09-13');
  await page.getByRole('button', { name: 'Save goal' }).last().click();
  await expect(goalRow(page, 'Retirement')).toBeVisible();

  await goalCard(page, 'Retirement');
  await openWorking(page);
  // Three rates, opening at the agreed figures: 3.5% inflation, 10% while saving, 5% while retired.
  await expect(page.getByLabel('Inflation a year (%)')).toHaveValue('3.5');
  await expect(page.getByLabel('Return while saving (%)')).toHaveValue('10');
  await expect(page.getByLabel('Return while retired (%)')).toHaveValue('5');
  await page.getByLabel('Yearly spending in retirement').fill('120000000');
  await page.getByLabel('Years until retirement').fill('20');
  await page.getByLabel('Years in retirement').fill('20');
  await page.getByLabel('Inflation a year (%)').fill('5');
  await page.getByLabel('Return while retired (%)').fill('8');
  await page.getByRole('button', { name: 'Use this amount' }).click();

  // The working reopens as it was saved.
  await openWorking(page);
  await expect(page.getByLabel('Yearly spending in retirement')).toHaveValue('120.000.000');
  await expect(page.getByLabel('Return while retired (%)')).toHaveValue('8');
  await expect(page.getByLabel('Inflation a year (%)')).toHaveValue('5');
});

test('typing an amount by hand stops the goal being worked out', async ({ page }) => {
  await page.goto('/goals');
  await openGoalForm(page, 'Retirement');
  await page.getByLabel('Name', { exact: true }).fill('Retirement');
  await page.getByLabel(/Cost today/).first().fill('1000000000');
  await page.getByLabel('Due by').first().fill('2046-09-13');
  await page.getByRole('button', { name: 'Save goal' }).last().click();
  await expect(goalRow(page, 'Retirement')).toBeVisible();

  const retirement = await goalCard(page, 'Retirement');
  await openWorking(page);
  await page.getByLabel('Yearly spending in retirement').fill('120000000');
  await page.getByLabel('Years until retirement').fill('20');
  await page.getByLabel('Years in retirement').fill('20');
  await page.getByLabel('Inflation a year (%)').fill('5');
  await page.getByLabel('Return while retired (%)').fill('8');
  await page.getByRole('button', { name: 'Use this amount' }).click();

  await workingSettled(page);
  await editGoal(retirement);
  await page.getByLabel(/Cost today/).first().fill('3000000000');
  await page.getByRole('button', { name: 'Save goal' }).click();

});

/**
 * §3.3: a set-aside is in the account's own money, on the way in as well as on the way out.
 *
 * The box was labelled with the account's currency and parsed with the workspace's base one, so typing
 * `100,03` into a dollar box met `IDR allows 0 decimal places` out of core, and a foreign set-aside could
 * not be entered on this form at all. The mirror image of the chip that printed one back under `Rp`.
 */
test('money set aside on a foreign account is typed, saved and read back in that currency', async ({ page }) => {
  await page.route('https://api.frankfurter.dev/**', (route) => void route.abort());
  await openAccount(page, { subtype: 'bank', name: 'Wise USD', currency: 'USD', balance: '500', rate: '16000' });

  await addGoal(page, 'education', 'University for Aisyah', '350000000', '2038-07-31');

  const goal = await goalCard(page, 'University for Aisyah');
  await editGoal(goal);
  // The box says USD, so an amount with cents is what belongs in it.
  await addSetAsideRow(page, 'Wise USD');
  const box = page.getByLabel('Wise USD', { exact: true });
  await box.fill('100,03');
  await closeSetAsideRows(page);
  await page.getByRole('button', { name: 'Save goal' }).click();

  // Saved at all is the first assertion: this used to end in `IDR allows 0 decimal places`.
  await expect(page.getByRole('alert')).toHaveCount(0);
  // The funding line is a row of the goal's own page now: the name, what kind of funding it is and the figure are
  // three parts of one row rather than one run of text, so the line is named rather than matched whole.
  const fundedBy = page.getByTestId('goal-link').filter({ hasText: 'Wise USD' }).first();
  await expect(fundedBy).toBeVisible();
  // The row no longer says "set aside"; the figure in its own currency is what is read.
  await expect(fundedBy).toContainText('US$100,03');

  // And the form opens on the figure it stored, in the same currency it asked for.
  await editGoal(goal);
  await expect(page.getByRole('button', { name: /^Funding/ })).toContainText('US$100,03');
  await page.getByRole('button', { name: /^Funding/ }).click();
  // The Funding sheet lists it with its figure; a tap opens the Reserve sheet on it.
  const reserved = page.getByRole('dialog', { name: 'Funding' }).getByTestId('funding-reserved-row').filter({ hasText: 'Wise USD' });
  await expect(reserved).toContainText('US$100,03');
  await reserved.click();
  await expect(page.getByRole('dialog', { name: 'Reserve', exact: true }).getByLabel('Wise USD', { exact: true })).toHaveValue('100,03');
});

test('a Stages row only reads: marking paid is done in Edit goal, and a goal with every payment paid is Done', async ({ page }) => {
  const yearsAhead = (years: number) => {
    const date = new Date();
    date.setFullYear(date.getFullYear() + years);
    return localIsoDate(date);
  };
  await page.goto('/goals');
  await openGoalForm(page, 'Holiday');
  await page.getByLabel('Name', { exact: true }).fill('Two payments');
  await page.getByLabel(/Cost today/).first().fill('10000000');
  await addPayment(page, { what: 'Balance', cost: '5000000', dueOn: yearsAhead(2) });
  await page.getByRole('button', { name: 'Save goal' }).last().click();
  await goalCard(page, 'Two payments');

  // A tap on a row changes nothing, and the row is not a button.
  const lines = page.getByTestId('stage-line');
  await expect(lines).toHaveCount(2);
  await expect(page.getByRole('button', { name: /Balance/ })).toHaveCount(0);
  await expect(page.getByTestId('goal-paid')).toHaveCount(0);
  await expect(page.getByTestId('goal-saved')).toBeVisible();
  await lines.first().click({ force: true });
  await expect(lines.first()).not.toContainText('Paid');
  await expect(page.getByTestId('goal-status')).not.toHaveText('Done');

  // Paid on, in Edit goal, marks it; the last one marks the goal Done.
  await markPaymentPaid(page, 0, localIsoDate(new Date()));
  await expect(lines.first()).toContainText('Paid');
  // The hero's legend names the paid part, and says nothing about it before then.
  await expect(page.getByTestId('goal-paid')).toBeVisible();
  await expect(page.getByTestId('goal-status')).not.toHaveText('Done');
  await markPaymentPaid(page, 1, localIsoDate(new Date()));
  await expect(lines.nth(1)).toContainText('Paid');
  await expect(page.getByTestId('goal-status')).toHaveText('Done');

  // Cleared again, the payment is not paid and the goal is not Done.
  await editGoal(page);
  await page.getByTestId('payment-row').nth(1).click();
  await page.getByRole('dialog', { name: 'Payment' }).getByRole('button', { name: 'Mark not paid' }).click();
  await page.getByRole('dialog', { name: 'Payment' }).getByRole('button', { name: 'Save payment' }).click();
  await page.getByRole('button', { name: 'Save goal' }).last().click();
  await expect(page.getByTestId('goal-status')).not.toHaveText('Done');
});
