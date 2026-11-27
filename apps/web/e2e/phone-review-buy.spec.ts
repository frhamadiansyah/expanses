import { expect, type Page, test } from '@playwright/test';
import { openAccount, openCard } from './accounts';
import { openNewAsset, pickNewAsset } from './add-asset';
import { addTransaction, chooseInvestment, choosePayment, saveButton } from './add-transaction';
import { cardPage, payCard } from './card-section';
import { routeYahoo } from './listed-prices';
import { inject, notice } from './capture';

/*
 * A bond on instalments (owner, 28 Nov 2026, mockup sections 1-3). Invented, as the owner's example: a card notification
 * "TOKOPEDIA 12.000.000" on 4 Nov 2026 that was SBN ST014 bought with the card; Buy in Review records it as the buy; its
 * page's Instalments makes 3 × 4.000.000 from December; each month is a debt payment on Budget › Plan, and net worth
 * keeps the bond while the card's debt goes down by what was paid.
 */

test.use({ viewport: { width: 390, height: 844 } });

const SHOTS = process.env.SHOTS_DIR;
async function shot(page: Page, name: string, fullPage = false) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage });
}

/** The browser's own notices (install, backup) off the screen, so a shot shows the page. */
async function quiet(page: Page) {
  for (const name of ['Install Expanses', 'Not backed up']) {
    const notice = page.getByRole('status').filter({ hasText: name }).getByRole('button', { name: 'Dismiss' });
    if (await notice.isVisible()) await notice.tap();
  }
}

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

const CARD = 'Mandiri Visa Signature';
const SMS = 'Terima kasih utk trx kartukredit XXXX4417 tgl 04-11-2026 10:15:00 di TOKOPEDIA IDR12.000.000,00. Jika trx tidak Anda kenal, hub 10000';

test('a card notification that was a bond: Buy in Review, Instalments from the buy, a debt payment each month', async ({ page }) => {
  await page.clock.setSystemTime(new Date('2026-11-04T12:00:00+07:00'));
  await openAccount(page, { subtype: 'bank', name: 'Bank Sentosa', balance: '50000000', opened: '2026-10-01' });
  await openCard(page, { name: 'Visa Signature', bank: 'Mandiri', last4: '4417', statementDay: '18', dueDay: '5' });
  await page.goto('/transactions');
  await addTransaction(page, { mode: 'Income', description: 'Gaji', paidWith: 'Bank Sentosa', category: 'Salary, wage, or pay', amount: '30000000', date: '2026-11-01' });

  // 1 · The notification arrives as an expense guess; Buy turns it into the buy, paid with the card, its figure and day kept.
  await page.goto('/review');
  await inject(page, [notice({ id: 'sms-sbn', app: 'BANKCONTOH', title: 'BANKCONTOH', capturedAt: '2026-11-04T10:16:00+07:00', body: SMS })]);
  await page.getByTestId('draft-row').filter({ hasText: 'TOKOPEDIA' }).click();
  const form = page.getByRole('form', { name: 'Review TOKOPEDIA' });
  const tabs = form.getByRole('radiogroup', { name: 'What this is' });
  for (const name of ['Expense', 'Income', 'Transfer', 'Buy']) await expect(tabs.getByRole('radio', { name, exact: true })).toBeVisible();
  await tabs.getByRole('radio', { name: 'Buy', exact: true }).click();
  await expect(form.getByRole('button', { name: /^Payment method/ })).toContainText('Visa Signature');
  await expect(form).toContainText('12.000.000');
  await quiet(page);
  await shot(page, '1-review-buy');

  // New investment: Add asset records the holding and this buy together; the notification takes it as its record.
  await form.getByRole('button', { name: /^Investment/ }).click();
  await page.getByRole('button', { name: 'New investment' }).click();
  await pickNewAsset(page, 'Government bonds');
  await page.getByLabel('Name', { exact: true }).fill('SBN ST014');
  await page.getByLabel('Par value', { exact: true }).fill('12000000');
  await expect(page.getByLabel('Purchase value', { exact: true })).toHaveValue('12.000.000');
  await expect(page.getByRole('button', { name: /^Paid with/ })).toContainText('Visa Signature');
  await page.getByRole('button', { name: 'Add asset' }).last().click();
  // The new holding's page opens once the save and the charge's record are done.
  await expect(page).toHaveURL(/\/net-worth\/assets\/(?!new)[^/?]+$/);
  await expect(page.getByRole('heading', { name: 'SBN ST014' })).toBeVisible();

  // Recorded once: nothing left to review, and the same notification is never offered again.
  await page.goto('/review');
  await expect(page.getByRole('heading', { name: 'Review' })).toBeVisible();
  await expect(page.getByTestId('draft-row').filter({ hasText: 'TOKOPEDIA' })).toHaveCount(0);
  const again = await inject(page, [notice({ id: 'sms-sbn-2', app: 'BANKCONTOH', title: 'BANKCONTOH', capturedAt: '2026-11-04T10:17:00+07:00', body: SMS })]);
  expect(again?.drafts ?? 0).toBe(0);
  await expect(page.getByTestId('draft-row').filter({ hasText: 'TOKOPEDIA' })).toHaveCount(0);

  // 2-3 · The buy's page: Instalments, None; its sheet asks months, the figure each month and the first month billed.
  await page.goto('/wallet');
  await page.getByRole('link', { name: new RegExp(`^${CARD}(,|$)`) }).click();
  await cardPage(page, 'Statement');
  await page.getByRole('button', { name: /^Actions for .*SBN ST014/ }).first().click();
  await page.getByRole('button', { name: 'Open receipt' }).click();
  const row = page.getByTestId('receipt-instalments');
  await expect(row).toContainText('None');
  await quiet(page);
  await shot(page, '2-buy-page');
  await row.click();
  const sheet = page.getByRole('dialog', { name: 'Instalments' });
  await sheet.getByRole('radio', { name: '3', exact: true }).click();
  await expect(sheet.getByLabel('First billed')).toHaveValue('2026-12');
  await expect(sheet).toContainText(/4\.000\.000/);
  await expect(sheet.getByText('Category')).toHaveCount(0);
  await expect(sheet.getByText('Purchase')).toHaveCount(0);
  await shot(page, '3-instalments-sheet');
  await sheet.getByTestId('turn-into-save').click();
  await expect(sheet).toHaveCount(0);
  await expect(row).toContainText(/3 × Rp\s4\.000\.000/);

  // 4 · December: the instalment is a debt payment on Budget › Plan, named by the plan, 2 of 3 left.
  await page.clock.setSystemTime(new Date('2026-12-20T12:00:00+07:00'));
  await page.goto('/transactions');
  await addTransaction(page, { mode: 'Income', description: 'Gaji', paidWith: 'Bank Sentosa', category: 'Salary, wage, or pay', amount: '30000000', date: '2026-12-01' });
  await page.goto('/budget');
  await page.getByRole('radiogroup', { name: 'Budget view' }).getByRole('radio', { name: 'Plan' }).tap();
  await expect(page.getByRole('heading', { name: /Debt payments/i })).toBeVisible();
  const debt = page.getByTestId('plan-debt-SBN ST014');
  await expect(debt).toContainText('4.000.000');
  await quiet(page);
  await shot(page, '4-plan-debt-payments', true);

  // 5 · Paid from the bank: the bond stays, the card owes what is left.
  await page.goto('/wallet');
  await page.getByRole('link', { name: new RegExp(`^${CARD}(,|$)`) }).click();
  await payCard(page, { from: 'Bank Sentosa', amount: '4000000' });
  await page.goto('/net-worth');
  await expect(page.getByRole('main')).toContainText(/InvestmentsRp\s12\.000\.000/);
  await expect(page.getByRole('main')).toContainText(/Credit cardRp\s8\.000\.000/);
  await quiet(page);
  await shot(page, '5-net-worth-month-1', true);
  // The card's own page: what it owes, and the plan with what is left of it.
  await page.goto('/wallet');
  await page.getByRole('link', { name: new RegExp(`^${CARD}(,|$)`) }).click();
  await expect(page.getByRole('main')).toContainText('8.000.000');
  await quiet(page);
  await shot(page, '6-card-month-1', true);
});

test('an expense already recorded from the charge, edited into a buy of a bond held: one record, never spending', async ({ page }) => {
  await page.clock.setSystemTime(new Date('2026-11-04T12:00:00+07:00'));
  await openAccount(page, { subtype: 'bank', name: 'Bank Sentosa', balance: '50000000', opened: '2026-10-01' });
  await openCard(page, { name: 'Visa Signature', bank: 'Mandiri', last4: '4417', statementDay: '18', dueDay: '5' });
  // A bond already held, bought from the bank.
  await openNewAsset(page, 'Government bonds');
  await page.getByLabel('Name', { exact: true }).fill('ORI025');
  await page.getByLabel('Par value', { exact: true }).fill('5000000');
  await page.getByLabel('Purchase value', { exact: true }).fill('5000000');
  await page.getByRole('button', { name: /^Paid with/ }).click();
  await choosePayment(page, 'Bank Sentosa', 'Paid with');
  await page.getByRole('button', { name: 'Add asset' }).last().click();
  await expect(page).toHaveURL(/\/net-worth\/assets$/);

  // The charge recorded as shopping, then corrected: Edit offers Buy, and the expense becomes the buy.
  await page.goto('/transactions');
  await addTransaction(page, { description: 'TOKOPEDIA', paidWith: CARD, category: 'Groceries', amount: '12000000', date: '2026-11-04' });
  await page.getByTestId('transaction-row').filter({ hasText: 'TOKOPEDIA' }).getByRole('button', { name: /^Groceries/ }).click();
  await page.getByRole('button', { name: 'Edit this transaction' }).click();
  const form = page.getByRole('form', { name: 'Edit a transaction' });
  const tabs = form.getByRole('radiogroup', { name: 'What this is' });
  // Buy and back: the expense keeps its category (review fix, 28 Nov 2026).
  await tabs.getByRole('radio', { name: 'Buy', exact: true }).click();
  await tabs.getByRole('radio', { name: 'Expense', exact: true }).click();
  await expect(form.getByRole('button', { name: /^Category/ })).toContainText('Groceries');
  await tabs.getByRole('radio', { name: 'Buy', exact: true }).click();
  await chooseInvestment(form, 'ORI025');
  await form.getByPlaceholder('Quantity', { exact: true }).fill('12000000');
  await saveButton(form).click();
  await expect(form).toHaveCount(0);

  // No spending left in Cashflow; the bond holds both buys, the card owes the charge once.
  await page.goto('/transactions');
  await expect(page.getByTestId('transaction-row').filter({ hasText: 'TOKOPEDIA' })).toHaveCount(0);
  await page.goto('/net-worth');
  await expect(page.getByRole('main')).toContainText(/InvestmentsRp\s17\.000\.000/);
  await expect(page.getByRole('main')).toContainText(/Credit cardRp\s12\.000\.000/);
});

/** The notification in To review, opened and turned to Buy; returns the form. */
async function reviewAsBuy(page: Page) {
  await page.clock.setSystemTime(new Date('2026-11-04T12:00:00+07:00'));
  await openAccount(page, { subtype: 'bank', name: 'Bank Sentosa', balance: '50000000', opened: '2026-10-01' });
  await openCard(page, { name: 'Visa Signature', bank: 'Mandiri', last4: '4417', statementDay: '18', dueDay: '5' });
  await page.goto('/review');
  await inject(page, [notice({ id: 'sms-sbn', app: 'BANKCONTOH', title: 'BANKCONTOH', capturedAt: '2026-11-04T10:16:00+07:00', body: SMS })]);
  await page.getByTestId('draft-row').filter({ hasText: 'TOKOPEDIA' }).click();
  const form = page.getByRole('form', { name: 'Review TOKOPEDIA' });
  await form.getByRole('radiogroup', { name: 'What this is' }).getByRole('radio', { name: 'Buy', exact: true }).click();
  await form.getByRole('button', { name: /^Investment/ }).click();
  await page.getByRole('button', { name: 'New investment' }).click();
}

const stillToReview = async (page: Page) => {
  await page.goto('/review');
  await expect(page.getByRole('heading', { name: 'Review' })).toBeVisible();
  await expect(page.getByTestId('draft-row').filter({ hasText: 'TOKOPEDIA' })).toHaveCount(1);
};

test('New investment with Paid with moved off the card: refused, nothing written, the charge still to review', async ({ page }) => {
  await reviewAsBuy(page);
  await pickNewAsset(page, 'Government bonds');
  await page.getByLabel('Name', { exact: true }).fill('SBN ST014');
  await page.getByLabel('Par value', { exact: true }).fill('12000000');
  await page.getByRole('button', { name: /^Paid with/ }).click();
  await choosePayment(page, 'Bank Sentosa', 'Paid with');
  await page.getByRole('button', { name: 'Add asset' }).last().click();
  await expect(page.getByRole('alert')).toContainText('Paid with stays the account the charge was on');
  await expect(page).toHaveURL(/\/net-worth\/assets\/new/);
  await page.goto('/net-worth');
  await expect(page.getByRole('main')).not.toContainText('Investments');
  await stillToReview(page);
});

test('New investment, a listed share: the charge goes along to Add a holding, and the buy is its record', async ({ page }) => {
  await routeYahoo(page, { close: 12_000 });
  await reviewAsBuy(page);
  await pickNewAsset(page, 'Listed shares');
  await expect(page).toHaveURL(/\/net-worth\/investments\/new\?.*charge=/);
  await page.getByRole('button', { name: /^Ticker/ }).click();
  await page.getByLabel('Ticker or name').pressSequentially('BBCA');
  await page.getByRole('button', { name: /^BBCA\b/ }).first().click();
  // Paid with starts as the card, and its day as the charge's.
  await expect(page.getByRole('button', { name: /^Paid with/ })).toContainText('Visa Signature');
  await page.getByLabel('Broker name').pressSequentially('Stockbit');
  await page.getByLabel(/^(Lots|Shares)$/).pressSequentially('10');
  await page.getByLabel(/^Price per share/).pressSequentially('12.000');
  await page.getByRole('button', { name: 'Add holding' }).click();
  // A share held at one broker opens on its holding's page (SecurityPage hands over to it), otherwise on the security.
  await expect(page).toHaveURL(/\/net-worth\/(investments\/security|assets)\//);
  await page.goto('/review');
  await expect(page.getByRole('heading', { name: 'Review' })).toBeVisible();
  await expect(page.getByTestId('draft-row').filter({ hasText: 'TOKOPEDIA' })).toHaveCount(0);
});
