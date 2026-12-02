import { expect, type Locator, type Page } from '@playwright/test';
import { openAccount } from './accounts';
import { openAmount, addForm, saveButton, chooseTo, choosePayment } from './add-transaction';
import { openAssets } from './drawers';
import { openGoalForm } from './goals';
import { pickBillCategory, pickBillPaidFrom } from './bill-form';

/** From a goal's own page, opens its History page: one row on the goal leads to every entry. A goal with no history has no row, and stays put. */
export async function openGoalHistory(page: Page) {
  const row = page.getByRole('button', { name: /^History/ });
  if ((await row.count()) > 0) {
    await row.click();
    await expect(page.getByRole('heading', { name: 'History' })).toBeVisible();
  }
}

/**
 * A goal's row on /goals, where each goal is one line of the list. The goal itself — its figure, stages, what
 * funds it, Edit — is on its own page, which `goalCard` opens.
 */
export const goalRow = (page: Page, name: string) => page.getByTestId('goal-row').filter({ hasText: name }).first();

/**
 * The goal's own page, opened from its row on the list: everything that used to be a card on /goals is read
 * there now. Returns the page's own root, so a caller scopes its reads the way it used to scope them to a card.
 *
 * A caller fresh from the goal form is already on the list, and is not sent back to it: a reload while the save
 * is still being written would throw the goal away. The row is waited for where the page already stands.
 */
export async function goalCard(page: Page, name: string) {
  // A form page saving: leaving before the ✓ has landed would drop the save, so wait for the page to close.
  if (/\/goals\/(new|[^/]+\/edit)$/.test(page.url())) await expect(page).not.toHaveURL(/\/(new|edit)$/);
  if (!/\/goals$/.test(page.url())) await page.goto('/goals');
  // On a wide screen (Mac Goals) a click opens the goal's side peek and a double-click its page; a phone's tap opens it.
  const row = goalRow(page, name);
  const desk = page.locator('[data-testid="goals-page"][data-desk="true"]');
  await row.or(desk).first().waitFor();
  if ((await desk.count()) > 0) {
    // The wide screen lists a finished goal under Done, not Active.
    await row.or(page.getByTestId('goals-table')).or(page.getByText('Every goal is done.')).first().waitFor();
    if ((await row.count()) === 0) await page.getByRole('radio', { name: 'Done' }).click();
    await row.dblclick();
  } else await row.click();
  await expect(page).toHaveURL(/\/goals\/[^/]+$/);
  // Scoped by the goal's own name in the title: a locator kept while another goal is opened must not quietly
  // read that goal's page instead.
  return page.getByTestId('goal-page').filter({ has: page.getByRole('heading', { name, exact: true }) });
}

/**
 * Types an amount one keystroke at a time: the keypad digit by digit on a phone, the input key by key on a desktop.
 * The amount row is opened first with `openAmount` from `./add-transaction` (export it there — today it is a private
 * helper): on a phone the figure is a button that opens the keypad, and without pressing it `keypad.isVisible()` is
 * false and `pressSequentially` types into a button. Do not call `fillAmount` — it uses `fill()` on a desktop.
 */
export async function typeAmount(page: Page, form: Locator, amount: string) {
  await openAmount(form);
  const keypad = page.getByTestId('keypad');
  if (await keypad.isVisible()) {
    for (const digit of amount) await keypad.getByRole('button', { name: digit, exact: true }).click();
    await keypad.getByRole('button', { name: '=', exact: true }).click();
    return;
  }
  const input = form.getByLabel('Amount', { exact: true });
  await input.click();
  await input.pressSequentially(amount);
  await input.press('Tab');
}

/**
 * A second figure on the Amount row — a transfer's received amount, its fee — typed as a person types it: on the dock on
 * a phone, where the figure is a button, and straight into the field on a desktop. "." is typed as the dock's ",".
 */
export async function typeSecondFigure(page: Page, form: Locator, label: RegExp, amount: string) {
  const field = form.getByLabel(label);
  if ((await field.evaluate((node) => node.tagName)) === 'BUTTON') {
    await field.click();
    const keypad = page.getByTestId('keypad');
    for (const key of amount.replace('.', ',')) await keypad.getByRole('button', { name: key, exact: true }).click();
    await keypad.getByRole('button', { name: '=', exact: true }).click();
    return;
  }
  await field.pressSequentially(amount);
}

/** A money account, opened through the picker — the same walk the Accounts page's `+` takes. */
export async function addMoneyAccount(page: Page, name: string, subtype: string, balance: string, currency = 'IDR', rate?: string) {
  await openAccount(page, { subtype, name, balance, currency, rate });
}

export async function addGoal(page: Page, name: string, amount: string, dueOn = '2027-12-31') {
  await page.goto('/goals');
  await openGoalForm(page, 'Holiday');
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel(/Cost today/).first().pressSequentially(amount);
  await page.getByLabel('Due by').first().fill(dueOn);
  await page.getByRole('button', { name: 'Save goal' }).last().click();
  await expect(goalRow(page, name)).toBeVisible();
}

/**
 * Puts the caret in an account's line of the Funding sheet's cash list, where every account that can hold the goal's
 * money is listed already: the ones in the goal, then the ones that can add with what each has free.
 */
export async function addSetAsideRow(page: Page, account: string) {
  const funding = page.getByRole('dialog', { name: 'Funding' });
  const sheet = page.getByRole('dialog', { name: 'Reserve', exact: true });
  if ((await sheet.count()) === 0) {
    if ((await funding.count()) === 0) await page.getByRole('button', { name: /^Funding/ }).click();
    // The Funding sheet lists what is reserved; the figures are typed in the Reserve sheet its last cash row opens.
    await funding.getByTestId('funding-reserve-row').click();
  }
  const input = sheet.getByLabel(account, { exact: true });
  await input.click();
  await expect(input).toBeFocused();
}

/** The bar of figures offered for the line being typed in: over the keyboard on a phone, under the line on a desktop. */
export const setAsideBar = (page: Page) => page.getByRole('listbox', { name: 'Reserve figures' }).locator('visible=true');

/** Puts the Funding sheet away (its figures stay on the form until Save goal). */
export async function closeSetAsideRows(page: Page) {
  const reserve = page.getByRole('dialog', { name: 'Reserve', exact: true });
  if ((await reserve.count()) > 0) {
    await reserve.getByRole('button', { name: 'Done' }).click();
    await expect(reserve).toHaveCount(0);
  }
  await page.getByRole('dialog', { name: 'Funding' }).getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('dialog', { name: 'Funding' })).toHaveCount(0);
}

/** The account's name without its currency, which the old boxes carried in brackets and a row does not. */
export const accountOf = (box: string) => box.replace(/ \(.*\)$/, '');

/** Through the goal page's round Reserve, whose sheet lists every account that can hold the goal's money, typed in place. */
export async function setAside(page: Page, goal: string, box: string, amount: string) {
  const card = await goalCard(page, goal);
  // The round button; a shared goal's Me group has a Reserve row of the same name under its accounts too.
  await card.getByRole('button', { name: 'Reserve', exact: true }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Reserve', exact: true });
  const account = accountOf(box);
  const input = sheet.getByLabel(account, { exact: true });
  await input.clear();
  await input.pressSequentially(amount);
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  // Saved, not merely pressed: the sheet closes once the save lands. Navigating away before that loses it.
  await expect(sheet).toHaveCount(0);
  // A pocket's line folds into its account's row once a second currency of that account funds the goal: then the
  // account is opened and the pocket's own currency row is the one looked for.
  const [parent, code] = account.split(' · ');
  const single = card.getByTestId('goal-link').filter({ hasText: account });
  const folded = code ? card.getByTestId('goal-link-account').filter({ hasText: parent! }) : single;
  await expect(single.or(folded).first()).toBeVisible();
  if (!code || (await single.count()) > 0) return;
  if ((await folded.getAttribute('data-open')) !== 'true') await folded.click();
  await expect(card.getByTestId('goal-link-currency').filter({ has: page.getByText(code, { exact: true }) })).toBeVisible();
}

/** The record's account: Jenius Rp 42.500.000, Emergency fund Rp 30.000.000 (first), Umrah Rp 7.500.000 — Rp 5.000.000 free. */
export async function jeniusWithTwoGoals(page: Page) {
  await addMoneyAccount(page, 'Jenius', 'savings', '42500000');
  await addGoal(page, 'Emergency fund', '30000000');
  await addGoal(page, 'Umrah 2027', '7500000');
  await setAside(page, 'Emergency fund', 'Jenius (IDR)', '30000000');
  await setAside(page, 'Umrah 2027', 'Jenius (IDR)', '7500000');
}

/** A fixed monthly bill paid from Jenius, out on the 1st. */
export async function addBill(page: Page, name: string, amount: string) {
  await page.goto('/bills/new');
  await page.getByLabel('Name', { exact: true }).pressSequentially(name);
  await page.getByLabel('Amount', { exact: true }).pressSequentially(amount);
  await pickBillCategory(page);
  await pickBillPaidFrom(page, 'Jenius');
  await page.getByLabel('Bill date').selectOption('1');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveURL(/\/bills$/);
  await expect(page.getByTestId('bill-row').filter({ hasText: name })).toBeVisible();
}

export async function openExpense(page: Page, paidWith: string) {
  // The add button lives on the transactions page; the setup helpers leave the browser on /goals.
  await page.goto('/transactions');
  await page.getByRole('button', { name: /^Add (a )?transaction$/ }).first().click();
  const form = addForm(page);
  await form.getByRole('button', { name: /^Payment method/ }).click();
  await choosePayment(page, paidWith);
  return form;
}

export async function openAccountPage(page: Page, name: string) {
  await openAssets(page);
  await page.getByRole('link', { name: new RegExp(`^${name}`) }).first().click();
}

/**
 * Jenius goes short: Rp 21.500.000 moved out to a new, empty BCA, answered as borrowing from Umrah. 16.500.000 of it
 * was more than was free; Umrah can carry no more than its 7.500.000, so the other 9.000.000 falls on the Emergency fund.
 */
export async function transferOutBorrowingFromUmrah(page: Page) {
  await addMoneyAccount(page, 'BCA', 'savings', '0');
  await page.goto('/transactions');
  await page.getByRole('button', { name: /^Add (a )?transaction$/ }).first().click();
  const form = addForm(page);
  await form.getByRole('radio', { name: 'Transfer', exact: true }).click();
  await form.getByRole('button', { name: 'From' }).click();
  await page.getByRole('dialog', { name: 'From' }).getByRole('button', { name: 'Jenius', exact: true }).click();
  await chooseTo(form, 'BCA (IDR)');
  await typeAmount(page, form, '21500000');
  await expect(form.getByText(/16\.500\.000 more than is free/)).toBeVisible();
  await form.getByRole('button', { name: 'Take from Umrah 2027' }).click();
  await form.getByRole('button', { name: 'No — borrowing from it' }).click();
  await form.getByLabel('Remarks').pressSequentially('To BCA');
  await saveButton(form).click();
  await expect(form).toHaveCount(0);
}

/**
 * The text on the page whose nearest painted surface is a literal white — what a light-only colour leaves behind in
 * the dark. Reads what the browser painted, so a token that resolves dark passes and a hard-coded white does not.
 */
export async function textOnWhite(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = [];
    // A filled control (the kit's primary button inverts in the dark, a light fill with dark ink) is its own ground,
    // chosen on purpose; what this looks for is a surface — a panel, a group, a bar — left light.
    const ground = (start: Element | null): string => {
      for (let node = start; node; node = node.parentElement) {
        const colour = getComputedStyle(node).backgroundColor;
        if (colour === 'rgba(0, 0, 0, 0)' || colour === 'transparent') continue;
        // A round disc (a notice's ⓘ, a badge) is a mark filled on purpose, as a control is, not a surface left light.
        const box = node.getBoundingClientRect();
        const disc = box.width > 0 && Number.parseFloat(getComputedStyle(node).borderTopLeftRadius) >= box.width / 2;
        return disc || node.closest('button,a,[role=button]') === node ? 'control' : colour;
      }
      return getComputedStyle(document.body).backgroundColor;
    };
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      const words = text.textContent?.trim();
      const parent = text.parentElement;
      if (!words || !parent || parent.closest('script,style')) continue;
      const box = parent.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      if (ground(parent) === 'rgb(255, 255, 255)') found.push(words);
    }
    return found;
  });
}
