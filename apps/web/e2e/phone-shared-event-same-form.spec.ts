import { type Browser, expect, type Page, test, type TestInfo } from '@playwright/test';
import { expectWalletFigure, openAccount } from './accounts';
import { choosePayment, fillAmount, openAmount, saveButton } from './add-transaction';
import { corner, eventually, newEvent, openTrip, sharedCard, showBalances, spendingRow } from './shared-events';

/*
 * The Add form keeps its layout when a shared event is picked (owner, 26 Nov 2026; mockup
 * docs/mockups/2026-11-26-shared-event-same-form.html). Rina and Andi each have the app; Budi is a name without it.
 * Picking the shared trip on the Event row keeps the tabs and every row in place, three rows changing their words; the
 * Event row is a way back (None keeps the amount and the remarks); Payment method lists Budi, never Andi, under Paid by
 * someone else; and a dinner Budi paid is recorded as the shared card recorded it: Budi paid, split three ways, no
 * account of Rina's touched. Invented names and figures. With E2E_SHOTS set, the 390px screens go there.
 */

test.describe.configure({ timeout: 300_000 });

const shots = process.env.E2E_SHOTS;

async function secondPhone(browser: Browser, info: TestInfo): Promise<Page> {
  const use = info.project.use;
  const context = await browser.newContext({ baseURL: use.baseURL, viewport: use.viewport, hasTouch: use.hasTouch, isMobile: use.isMobile, deviceScaleFactor: use.deviceScaleFactor, userAgent: use.userAgent });
  return context.newPage();
}

test('a shared event picked on the Add form keeps its layout; None goes back; Paid by Budi records what the shared card did', async ({ page: rina, browser }, info) => {
  const andi = await secondPhone(browser, info);
  for (const phone of [rina, andi]) phone.on('dialog', (dialog) => void dialog.accept());
  await openAccount(rina, { subtype: 'bank', name: 'Rina Bank', balance: '10000000' });

  // A private event, and a trip shared with Andi (who joins with the app) and Budi (a name only).
  await newEvent(rina, 'Wedding gift');
  await newEvent(rina, 'Bali trip');
  await corner(rina, 'Share this event');
  const share = rina.getByRole('form', { name: 'Share this event' });
  await share.getByLabel('Name', { exact: true }).fill('Rina');
  await share.getByLabel('Without the app').fill('Budi');
  await share.getByRole('button', { name: 'Share', exact: true }).click();
  const link = (await rina.getByTestId('invite-link').textContent({ timeout: 60_000 }))!.trim();
  await andi.goto(`/join#${link.replace('cicis://join/', '')}`);
  const join = andi.getByTestId('join-event');
  await expect(join).toContainText('Join Bali trip', { timeout: 30_000 });
  await join.getByRole('button', { name: 'Someone new' }).click();
  await join.getByLabel('Name', { exact: true }).fill('Andi');
  await join.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(andi.getByTestId('shared-event')).toBeVisible({ timeout: 60_000 });
  await eventually(rina, async () => {
    await openTrip(rina, 'Bali trip');
    await expect(rina.getByTestId('shared-event')).toContainText('Andi', { timeout: 1_000 });
  });

  // The plain Add form: the amount, the remarks, the account.
  await rina.goto('/transactions/new');
  const form = rina.getByRole('form', { name: 'Add a transaction' });
  await form.getByRole('button', { name: /^Payment method/ }).click();
  await choosePayment(rina, 'Rina Bank', 'Payment method');
  await openAmount(form);
  await fillAmount(rina, form, '450000');
  await form.getByLabel('Remarks', { exact: true }).fill('Dinner Jimbaran');
  await form.getByRole('button', { name: 'Add more details' }).click();
  const more = form.getByRole('region', { name: 'More details' });
  await expect(more.getByRole('button', { name: 'With', exact: true })).toBeVisible();

  // The Event row's list: None on top, then the shared events, then the private ones.
  await more.getByRole('button', { name: 'Event', exact: true }).click();
  const events = rina.getByRole('dialog', { name: 'Event' });
  await expect(events.getByRole('button', { name: 'None', exact: true })).toBeVisible();
  await expect(events.getByRole('region', { name: 'Shared' }).getByRole('button', { name: 'Bali trip' })).toBeVisible();
  await expect(events.getByRole('region', { name: 'Private' }).getByRole('button', { name: 'Wedding gift' })).toBeVisible();
  await expect(events.getByRole('region', { name: 'Shared' }).getByRole('button', { name: 'Wedding gift' })).toHaveCount(0);
  await events.getByRole('button', { name: 'Bali trip' }).click();

  // The same form: the tabs stay, every row in its place; Workspace names the event, Category is the event's, With is Split.
  const card = sharedCard(rina);
  await expect(card).toBeVisible();
  await expect(rina).toHaveURL(/\/transactions\/new$/);
  await expect(card.getByRole('radiogroup', { name: 'What this is' })).toBeVisible();
  await expect(card.getByRole('radio', { name: 'Expense' })).toBeChecked();
  await expect(card.getByRole('button', { name: 'Shared event', exact: true })).toContainText('Bali trip');
  await expect(card.getByRole('button', { name: 'Workspace for this transaction' })).toHaveCount(0);
  await expect(card.getByRole('button', { name: /^Payment method/ })).toContainText('Rina Bank');
  await expect(card.getByLabel('Amount', { exact: true })).toContainText('450.000');
  await expect(card.getByLabel('Remarks', { exact: true })).toHaveValue('Dinner Jimbaran');
  await expect(more.getByRole('button', { name: 'Event', exact: true })).toBeEnabled();
  await expect(more.getByRole('button', { name: 'Event', exact: true })).toContainText('Bali trip');
  await expect(more.getByRole('button', { name: 'Split', exact: true })).toContainText('Equally · 3');
  await expect(more.getByRole('button', { name: 'With', exact: true })).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Category', exact: true })).toContainText('Category');
  // Another currency: the event's rate shows in the amount's own box, under the figure, and goes with the event's currency.
  await card.getByRole('button', { name: 'Currency' }).click();
  await rina.getByRole('dialog', { name: 'Currency' }).getByRole('button', { name: /^USD\b/ }).first().click();
  await expect(card.getByLabel('Rate to IDR', { exact: true })).toBeVisible();
  await expect(card).toContainText('IDR per 1 USD');
  if (shots) await rina.screenshot({ path: `${shots}/2026-11-26-shared-same-form-built-rate.png` });
  await card.getByRole('button', { name: 'Currency' }).click();
  await rina.getByRole('dialog', { name: 'Currency' }).getByRole('button', { name: /^IDR\b/ }).first().click();
  await expect(card.getByLabel('Rate to IDR', { exact: true })).toHaveCount(0);
  if (shots) await rina.screenshot({ path: `${shots}/2026-11-26-shared-same-form-built-picked.png` });

  // Payment method: Rina's own accounts, then Budi under Paid by someone else. Andi has the app, so never Andi.
  await card.getByRole('button', { name: /^Payment method/ }).click();
  const method = rina.getByRole('dialog', { name: 'Payment method' });
  const someoneElse = method.getByRole('region', { name: 'Paid by someone else' });
  await expect(someoneElse).toContainText('Paid by someone else');
  await expect(someoneElse.getByRole('button', { name: 'Budi', exact: true })).toBeVisible();
  await expect(someoneElse.getByRole('button', { name: 'Andi', exact: true })).toHaveCount(0);
  await expect(someoneElse.getByRole('button', { name: 'Rina', exact: true })).toHaveCount(0);
  await expect(method.getByRole('button', { name: 'Andi', exact: true })).toHaveCount(0);
  if (shots) await rina.screenshot({ path: `${shots}/2026-11-26-shared-same-form-built-payment.png` });
  await someoneElse.getByRole('button', { name: 'Budi', exact: true }).click();
  await expect(card.getByRole('button', { name: /^Payment method/ })).toContainText('Budi');
  await expect(card.getByRole('button', { name: /^Payment method/ })).toContainText('Paid by');

  // Event → None: the plain form again, the amount and the remarks kept, the account back as it was.
  await card.getByRole('button', { name: 'Shared event', exact: true }).click();
  if (shots) await rina.screenshot({ path: `${shots}/2026-11-26-shared-same-form-built-events.png` });
  await rina.getByRole('dialog', { name: 'Event' }).getByRole('button', { name: 'None', exact: true }).click();
  await expect(sharedCard(rina)).toHaveCount(0);
  await expect(form.getByRole('button', { name: 'Workspace for this transaction' })).toBeVisible();
  await expect(form.getByRole('button', { name: 'Shared event', exact: true })).toHaveCount(0);
  await expect(form.getByLabel('Amount', { exact: true })).toContainText('450.000');
  await expect(form.getByLabel('Remarks', { exact: true })).toHaveValue('Dinner Jimbaran');
  await expect(form.getByRole('button', { name: /^Payment method/ })).toContainText('Rina Bank');
  await expect(more.getByRole('button', { name: 'With', exact: true })).toBeVisible();
  await expect(more.getByRole('button', { name: 'Event', exact: true })).not.toContainText('Bali trip');

  // A private event changes the Event row only.
  await more.getByRole('button', { name: 'Event', exact: true }).click();
  await rina.getByRole('dialog', { name: 'Event' }).getByRole('button', { name: 'Wedding gift' }).click();
  await expect(sharedCard(rina)).toHaveCount(0);
  await expect(more.getByRole('button', { name: 'Event', exact: true })).toContainText('Wedding gift');
  await expect(form.getByRole('button', { name: 'Workspace for this transaction' })).toBeVisible();

  // Back to the trip, Budi still the payer; saved, it is Budi's dinner for three.
  await more.getByRole('button', { name: 'Event', exact: true }).click();
  await rina.getByRole('dialog', { name: 'Event' }).getByRole('button', { name: 'Bali trip' }).click();
  await expect(card.getByRole('button', { name: /^Payment method/ })).toContainText('Budi');
  await saveButton(card).click();
  await expect(card).toHaveCount(0, { timeout: 30_000 });

  await openTrip(rina, 'Bali trip');
  await expect(spendingRow(rina, 'Dinner Jimbaran')).toContainText('Budi paid');
  await expect(spendingRow(rina, 'Dinner Jimbaran')).toContainText(/share .*150\.000/);
  await expect(rina.getByTestId('shared-event-total')).toContainText(/450\.000/);
  await showBalances(rina);
  const payments = rina.getByTestId('shared-payment-row');
  await expect(payments).toHaveCount(2);
  await expect(payments.filter({ hasText: 'Rina pays Budi' })).toContainText(/150\.000/);
  await expect(payments.filter({ hasText: 'Andi pays Budi' })).toContainText(/150\.000/);
  // Nothing of Rina's paid: her bank is as it was.
  await rina.goto('/wallet');
  await expectWalletFigure(rina, 'Rina Bank', '10.000.000');
});
