import { expect, type Page, test } from '@playwright/test';
import { openRowPeek } from './receipt-peek';
import { openAccount, openCard, walletCard, openFace } from './accounts';
import { addItem, chooseCategory, moneyIn, planFor, showPlanCard } from './event-plan';
import { addTransaction, addTransfer, saveButton } from './add-transaction';
import { cardPage, saveCardTerms } from './card-section';
import { openCategory } from './categories';
import { openWorkspacePage, workspaceLine } from './workspace-page';

/**
 * An account's history, reached the way a reader reaches it: its card on Wallet, which opens the account's own
 * page, then See all over the last few rows it lists.
 */
async function openHistory(page: Page, name: string) {
  await openFace(walletCard(page, name));
  await page.getByRole('link', { name: 'See all' }).click();
}

/**
 * An account is yours, not a workspace's, so its history holds every workspace and each row says which one it
 * belongs to — unless there is only one workspace, when the badge would say the same word on every row.
 */
test('an account’s history opens from Accounts, and badges nothing while there is one workspace', async ({ page }) => {
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '20000000' });

  await page.goto('/transactions');
  await addTransaction(page, { description: 'Supplier dinner', paidWith: 'BCA Tahapan', category: 'Restaurants', amount: '640000' });
  await expect(page.getByText('Supplier dinner')).toBeVisible();

  await page.goto('/wallet');
  await openHistory(page, 'BCA Tahapan');
  await expect(page.locator('li', { hasText: 'Supplier dinner' }).first()).toContainText('640.000');
  // One workspace, so no row names it: a badge every row carried would say nothing at all.
  await expect(page.getByTestId('workspace-badge')).toHaveCount(0);
});

/**
 * A wide screen keeps the switcher in the sidebar, where it is on every screen — the phone reaches it only from
 * Cashflow's ⋯, so the desktop is the stronger of the two, which is the rule.
 */
test('the sidebar names the open workspace and opens the switcher', async ({ page }) => {
  await page.goto('/');
  const switcher = page.getByRole('button', { name: 'Workspace', exact: true });
  await expect(switcher).toContainText('Personal');
  await expect(switcher).toContainText('IDR');
  await switcher.click();
  const sheet = page.getByRole('dialog', { name: 'Workspaces' });
  await expect(sheet).toBeVisible();
  // One workspace, and it is the open one: a tick beside it, and nothing else to choose.
  const rows = sheet.getByTestId('workspace-choice');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Personal');
  await expect(rows.first()).toHaveAttribute('aria-current', 'true');
  await expect(rows.first().getByLabel('Open')).toBeVisible();
  // It is reachable from a screen that is not Cashflow, which is the point of it living in the sidebar.
  await page.getByRole('button', { name: 'Close' }).click();
  await page.goto('/wallet');
  await expect(page.getByRole('button', { name: 'Workspace', exact: true })).toBeVisible();
});

/** A bank account to pay from, since every flow below needs somewhere for the money to come out of. */
async function addBank(page: Page) {
  await openAccount(page, { subtype: 'bank', name: 'BCA Tahapan', balance: '20000000' });
}

async function spend(page: Page, description: string, amount: string) {
  await page.goto('/transactions');
  await addTransaction(page, { description: description, paidWith: 'BCA Tahapan', category: 'Restaurants', amount: amount });
  await expect(page.getByText(description)).toBeVisible();
}

/** Makes a workspace through the sidebar switcher and lands in it, as the sheet does on its own. */
async function newWorkspace(page: Page, name: string, startsWith: string) {
  await page.getByRole('link', { name: 'App settings', exact: true }).click();
  await page.getByTestId('add-workspace').click();
  await page.getByTestId('new-workspace').click();
  const sheet = page.getByRole('dialog', { name: 'New workspace' });
  await sheet.getByLabel('Name', { exact: true }).fill(name);
  await sheet.getByLabel('Starts with').selectOption({ label: startsWith });
  await sheet.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByRole('button', { name: 'Workspace', exact: true })).toContainText(name);
}

/**
 * A workspace made from another's categories starts with the tree and none of the spending: the two share a shape,
 * never a figure. Switching back finds the spending exactly where it was left.
 */
test('a new workspace copies the categories, opens empty, and leaves the other alone', async ({ page }) => {
  await addBank(page);
  await spend(page, 'Supplier dinner', '640000');

  await newWorkspace(page, 'Business', 'Copy from Personal');

  await page.goto('/transactions');
  await expect(page.getByText('Supplier dinner')).toHaveCount(0);
  // The tree came with it, so there is somewhere to file a business dinner from the first day.
  await page.getByRole('button', { name: 'Add transaction' }).click();
  const card = page.getByRole('dialog', { name: 'Add a transaction' });
  await card.getByRole('button', { name: 'Category' }).click();
  await expect(page.getByRole('dialog', { name: 'Select category' }).getByRole('button', { name: 'Restaurants', exact: true })).toHaveCount(1);
  await page.getByRole('dialog', { name: 'Select category' }).getByRole('button', { name: 'Close' }).click();
  await card.getByRole('button', { name: 'Cancel' }).click();

  // Back in Personal, the dinner is where it was: a new workspace took nothing away.
  await page.getByRole('button', { name: 'Workspace', exact: true }).click();
  await page.getByRole('dialog', { name: 'Workspaces' }).getByTestId('workspace-choice').filter({ hasText: 'Personal' }).click();
  await expect(page.getByRole('button', { name: 'Workspace', exact: true })).toContainText('Personal');
  await expect(page.getByText('Supplier dinner')).toBeVisible();
});

/**
 * A Business workspace made with the Business categories starts with the business list and none of Personal's;
 * Personal itself is not touched.
 */
test('a Business workspace starts with the business categories, and Personal keeps its own', async ({ page }) => {
  await addBank(page);
  await page.getByRole('link', { name: 'App settings', exact: true }).click();
  await page.getByTestId('add-workspace').click();
  await page.getByTestId('new-workspace').click();
  const sheet = page.getByRole('dialog', { name: 'New workspace' });
  await sheet.getByLabel('Name', { exact: true }).fill('Shop');
  await expect(sheet.getByLabel('Categories')).toHaveValue('business');
  await sheet.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByRole('button', { name: 'Workspace', exact: true })).toContainText('Shop');

  await page.goto('/transactions');
  await page.getByRole('button', { name: 'Add transaction' }).click();
  const card = page.getByRole('dialog', { name: 'Add a transaction' });
  await card.getByRole('button', { name: 'Category' }).click();
  const picker = page.getByRole('dialog', { name: 'Select category' });
  await expect(picker.getByRole('button', { name: 'Product cost', exact: true })).toHaveCount(1);
  await expect(picker.getByRole('button', { name: 'Groceries', exact: true })).toHaveCount(0);
  await picker.getByRole('button', { name: 'Close' }).click();
  await card.getByRole('radio', { name: 'Income' }).click();
  await card.getByRole('button', { name: /^Category/ }).click();
  await expect(picker.getByRole('button', { name: 'Sales', exact: true })).toHaveCount(1);
  await picker.getByRole('button', { name: 'Close' }).click();
  await card.getByRole('button', { name: 'Cancel' }).click();

  // Personal is as it was: its groceries are still there and the business list is not.
  await page.getByRole('button', { name: 'Workspace', exact: true }).click();
  await page.getByRole('dialog', { name: 'Workspaces' }).getByTestId('workspace-choice').filter({ hasText: 'Personal' }).click();
  await expect(page.getByRole('button', { name: 'Workspace', exact: true })).toContainText('Personal');
  await page.getByRole('button', { name: 'Add transaction' }).click();
  await card.getByRole('button', { name: 'Category' }).click();
  await expect(picker.getByRole('button', { name: 'Groceries', exact: true })).toHaveCount(1);
  await expect(picker.getByRole('button', { name: 'Product cost', exact: true })).toHaveCount(0);
});

/** A Business workspace made with Empty categories can take the business list later, from its page, after agreeing to it. */
test('a Business workspace’s page offers the Business list, and Not now changes nothing', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'App settings', exact: true }).click();
  await page.getByTestId('add-workspace').click();
  await page.getByTestId('new-workspace').click();
  const sheet = page.getByRole('dialog', { name: 'New workspace' });
  await sheet.getByLabel('Name', { exact: true }).fill('Shop');
  await sheet.getByLabel('Categories').selectOption({ label: 'Empty' });
  await sheet.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByRole('button', { name: 'Workspace', exact: true })).toContainText('Shop');

  await openWorkspacePage(page, 'Shop');
  const alert = page.getByRole('alertdialog', { name: 'Use the Business list' });
  await page.getByTestId('use-business-list').click();
  await expect(alert).toContainText('Categories with transactions stay.');
  await alert.getByRole('button', { name: 'Not now' }).click();
  await expect(alert).toHaveCount(0);

  await page.getByTestId('use-business-list').click();
  await alert.getByRole('button', { name: 'Use the Business list' }).click();
  await expect(page.getByText('Business list added')).toBeVisible();

  await page.goto('/transactions');
  await page.getByRole('button', { name: 'Add transaction' }).click();
  await page.getByRole('dialog', { name: 'Add a transaction' }).getByRole('button', { name: 'Category' }).click();
  await expect(page.getByRole('dialog', { name: 'Select category' }).getByRole('button', { name: 'Product cost', exact: true })).toHaveCount(1);
});

const SHOTS = process.env.E2E_SHOTS;

/** Opens New workspace from App settings (the Mac sidebar's; the phone's Account page), names it, and picks its kind. */
async function openNewWorkspace(page: Page, name: string, kind: string) {
  await page.getByRole('link', { name: 'App settings', exact: true }).click();
  await page.getByTestId('add-workspace').click();
  await page.getByTestId('new-workspace').click();
  const sheet = page.getByRole('dialog', { name: 'New workspace' });
  await sheet.getByLabel('Name', { exact: true }).fill(name);
  await sheet.getByRole('group', { name: 'Kind' }).getByRole('button', { name: kind, exact: true }).click();
  return sheet;
}

/**
 * A Business that sells services gets Service cost and not Product cost; each category says what it counts as in
 * profit (Income tax: Tax), and a change is kept. No Spending row: that is a household's question. A Work workspace
 * starts with the five Work groups.
 */
test('a Business of services starts with Service cost, Counts as is kept, and Work starts with the Work list', async ({ page }) => {
  await page.goto('/');
  const sheet = await openNewWorkspace(page, 'Studio', 'Business');
  await expect(sheet.getByLabel('Categories')).toHaveValue('business');
  await expect(sheet.getByLabel('Kind of business')).toHaveValue('both');
  await sheet.getByLabel('Kind of business').selectOption({ label: 'Services' });
  if (SHOTS) await sheet.screenshot({ path: `${SHOTS}/task7-new-workspace-business.png` });
  // Empty or Same as Personal brings no Business list, so there is nothing to sell to ask about.
  await sheet.getByLabel('Categories').selectOption({ label: 'Empty' });
  await expect(sheet.getByLabel('Kind of business')).toHaveCount(0);
  await sheet.getByLabel('Categories').selectOption({ label: 'Business' });
  await expect(sheet.getByLabel('Kind of business')).toHaveValue('services');
  await sheet.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByRole('button', { name: 'Workspace', exact: true })).toContainText('Studio');

  await page.goto('/transactions');
  await page.getByRole('button', { name: 'Add transaction' }).click();
  const card = page.getByRole('dialog', { name: 'Add a transaction' });
  await card.getByRole('button', { name: 'Category' }).click();
  const picker = page.getByRole('dialog', { name: 'Select category' });
  await expect(picker.getByRole('button', { name: 'Service cost', exact: true })).toHaveCount(1);
  await expect(picker.getByRole('button', { name: 'Product cost', exact: true })).toHaveCount(0);
  await picker.getByRole('button', { name: 'Close' }).click();
  await card.getByRole('button', { name: 'Cancel' }).click();

  // Income tax counts as Tax, from the list; changed to OPEX, it stays OPEX after a reload.
  await openCategory(page, 'Income tax');
  const counts = page.getByRole('combobox', { name: 'Counts as for Income tax' });
  await expect(counts).toHaveValue('tax');
  await expect(page.getByTestId('counts-as-value')).toHaveText('Tax');
  await expect(page.getByRole('combobox', { name: 'Spending for Income tax' })).toHaveCount(0);
  await page.getByRole('button', { name: 'About Counts as' }).click();
  await expect(page.getByText("COGS: cost of what was sold. OPEX: running costs. Tax: taken from profit. Pass-through: client money, not the business's.")).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/task7-category-counts-as.png` });
  await counts.selectOption('opex');
  await expect(page.getByTestId('counts-as-value')).toHaveText('OPEX');
  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Counts as for Income tax' })).toHaveValue('opex');

  // An income is nothing or Pass-through.
  await openCategory(page, 'Service fees', 'income');
  const income = page.getByRole('combobox', { name: 'Counts as for Service fees' });
  await expect(income).toHaveValue('none');
  await expect(income.locator('option')).toHaveText(['None', 'Pass-through']);

  // Work: no copying, and the five Work groups.
  const work = await openNewWorkspace(page, 'Office', 'Work');
  await expect(work.getByLabel('Starts with')).toHaveCount(0);
  await expect(work.getByLabel('Categories')).toHaveCount(0);
  await work.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByRole('button', { name: 'Workspace', exact: true })).toContainText('Office');
  await page.goto('/categories');
  const tree = page.getByTestId('category-tree');
  for (const group of ['Transport', 'Stay & meals', 'Work tools', 'Client costs', 'Fees & other']) await expect(tree.getByRole('link', { name: group, exact: true })).toHaveCount(1);
  await expect(tree.getByRole('link', { name: 'Service cost', exact: true })).toHaveCount(0);
  // A Work category asks neither Spending nor Counts as.
  await openCategory(page, 'Transport');
  await expect(page.getByTestId('counts-as')).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Spending for Transport' })).toHaveCount(0);
});

/**
 * A category made in the picker is filed in the workspace the picker was offering, and in no other.
 *
 * The contradiction this guards against, found in the plan before it was built: `createAccount` files a new
 * category into the book of the context it is handed, and the picker shows only the categories `useInOpenBook`
 * keeps. Hand the two different workspaces and the category lands in a book the picker's own filter then hides
 * — the row chosen a second ago vanishing from the list it was chosen in. One `ws`, read by both, is what makes
 * that impossible.
 *
 * Boba is made in **Business**, not Personal. Personal is the workspace `createAccount` falls back to when it is
 * handed no book at all, so a category made there would land in the right place by accident and prove nothing.
 */
test('a category made in the picker belongs to that workspace and to no other', async ({ page }) => {
  await addBank(page);
  await newWorkspace(page, 'Business', 'Copy from Personal');

  await page.goto('/transactions');
  await page.getByRole('button', { name: 'Add transaction' }).click();
  const form = page.getByRole('dialog', { name: 'Add a transaction' });
  await form.getByRole('button', { name: /^Category/ }).click();
  const picker = page.getByRole('dialog', { name: 'Select category' });
  await picker.getByRole('button', { name: 'New category' }).click();
  // The same sheet moves to New category — no second sheet on top of it.
  const made = page.getByRole('dialog', { name: 'New expense category' });
  await expect(page.getByRole('dialog')).toHaveCount(2); // the form underneath, and this one sheet
  await made.getByLabel('Name', { exact: true }).fill('Boba');
  await made.getByLabel('Parent', { exact: true }).selectOption({ label: 'Food & beverage' });
  await made.getByRole('button', { name: 'Save' }).click();
  await expect(picker).toHaveCount(0);
  await expect(form.getByRole('button', { name: /^Category/ })).toContainText('Boba');

  // The picker that made it can show it: filed anywhere else, its own filter would hide it.
  await form.getByRole('button', { name: /^Category/ }).click();
  await expect(picker.getByRole('button', { name: 'Boba', exact: true })).toHaveCount(1);
  await picker.getByRole('button', { name: 'Close' }).click();
  await form.getByRole('button', { name: 'Cancel' }).click();
  await page.goto('/categories');
  await expect(page.getByText('Boba')).toBeVisible();

  // Personal does not have it — not on its Categories page, and not in its picker either.
  await page.getByRole('button', { name: 'Workspace', exact: true }).click();
  await page.getByRole('dialog', { name: 'Workspaces' }).getByTestId('workspace-choice').filter({ hasText: 'Personal' }).click();
  await expect(page.getByRole('button', { name: 'Workspace', exact: true })).toContainText('Personal');
  await page.goto('/categories');
  await expect(page.getByText('Food & beverage').first()).toBeVisible();
  await expect(page.getByText('Boba')).toHaveCount(0);

  await page.goto('/transactions');
  await page.getByRole('button', { name: 'Add transaction' }).click();
  await form.getByRole('button', { name: /^Category/ }).click();
  await expect(picker.getByRole('button', { name: 'Food & beverage', exact: true })).toHaveCount(1);
  await expect(picker.getByRole('button', { name: 'Boba', exact: true })).toHaveCount(0);
});

/**
 * Two workspaces can hold copies of one category: the same name, the same path, different ids. So the sheet the
 * category circle opens must offer the open workspace's copy and no other — unnarrowed it shows two buttons
 * nothing on screen tells apart, and picking the wrong one re-files this spending outside the workspace it
 * belongs to. `replaceTransaction` refuses that write, but a refusal met after the choice is a choice that
 * should never have been offered.
 */
test('the category gesture offers the open workspace’s categories and no others', async ({ page }) => {
  await addBank(page);
  await spend(page, 'Supplier dinner', '640000');
  await newWorkspace(page, 'Business', 'Copy from Personal');
  await spend(page, 'Client lunch', '640000');

  await page.goto('/transactions');
  await page.getByRole('button', { name: 'Category for Client lunch' }).click();
  const sheet = page.getByRole('dialog', { name: 'Category for Client lunch' });
  // Exactly one. Two workspaces' copies are named alike and their title paths read alike, so a second button
  // here is both a strict-mode violation and a cross-workspace write one tap away.
  await expect(sheet.getByRole('button', { name: 'Restaurants', exact: true })).toHaveCount(1);
  await expect(sheet.getByRole('button', { name: 'Groceries', exact: true })).toHaveCount(1);

  await sheet.getByRole('button', { name: 'Groceries', exact: true }).click();
  await expect(page.getByRole('status').filter({ has: page.getByRole('button', { name: 'Undo' }) })).toContainText('Moved to Groceries');
  // And the purchase is still Business's: re-filing corrects the category, it never moves the workspace.
  await page.reload();
  const row = page.getByTestId('transaction-row').filter({ hasText: 'Client lunch' });
  await expect(row).toContainText('Groceries');
  // Cashflow lists the open workspace alone, so its rows carry no workspace letter: every one would be the same.
  await expect(row.getByTestId('workspace-badge')).toHaveCount(0);

  // The account's history holds both workspaces, and Personal's row is not offered the gesture at all: the
  // sheet speaks for the open workspace, so re-filing a row from another one could only move it.
  await page.goto('/wallet');
  await openHistory(page, 'BCA Tahapan');
  await expect(page.getByTestId('workspace-badge').filter({ hasText: 'Personal' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Category for Supplier dinner' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Category for Client lunch' })).toHaveCount(1);
});

/**
 * An account is yours, so its history holds every workspace — badged, and read-only for the rows that are not the
 * open workspace's, since saving one here would re-file it into the workspace being looked from.
 */
test('an account’s history holds every workspace, each row saying which', async ({ page }) => {
  await addBank(page);
  await spend(page, 'Supplier dinner', '640000');
  await newWorkspace(page, 'Business', 'Copy from Personal');
  await spend(page, 'Client lunch', '320000');

  await page.goto('/wallet');
  await openHistory(page, 'BCA Tahapan');
  await expect(page.getByTestId('workspace-badge').filter({ hasText: 'Business' })).toBeVisible();
  await expect(page.getByTestId('workspace-badge').filter({ hasText: 'Personal' })).toBeVisible();

  // Personal's row cannot be edited from Business: pressing it says so, and offers the way there.
  await page.locator('li', { hasText: 'Supplier dinner' }).first().click();
  await expect(page.getByTestId('other-workspace-note')).toContainText('Filed in Personal — open that workspace to edit it.');
  await page.getByRole('button', { name: 'Open Personal' }).click();
  await expect(page.getByRole('button', { name: 'Workspace', exact: true })).toContainText('Personal');
});

/** A credit card with a statement day, so there is a statement to read the purchases off. */
async function addCard(page: Page) {
  await openCard(page, { name: 'BCA Visa' });

  await page.goto('/wallet');
  await openFace(walletCard(page, 'BCA Visa'));
  await cardPage(page, 'Settings');
  // The 31st is clamped to each month's last day, so today is always inside the current statement.
  await page.getByLabel('Billing date').fill('31');
  await page.getByLabel('Due date').fill('15');
  await saveCardTerms(page);
}

/** Spends on the card from whatever workspace is open. */
async function buyOnCard(page: Page, description: string, amount: string) {
  await page.goto('/transactions');
  await addTransaction(page, { description: description, paidWith: 'BCA Visa', category: 'Restaurants', amount: amount });
  await expect(page.getByText(description).first()).toBeVisible();
}

/**
 * A card is the owner's, like the account it is paid from: the bank bills one statement for everything bought on
 * it, from whichever workspace. So the statement holds both, adds both up, and each row says where it was filed —
 * the badge is a label, not a filter, which is what the total is here to prove.
 */
test('a card’s statement holds every workspace, and each row says which', async ({ page }) => {
  await addBank(page);
  await addCard(page);
  await buyOnCard(page, 'Superindo', '450000');

  await newWorkspace(page, 'Business', 'Copy from Personal');
  await buyOnCard(page, 'Client lunch', '320000');

  await page.goto('/wallet');
  await openFace(walletCard(page, 'BCA Visa'));
  await cardPage(page, 'Statement');
  const lines = page.getByTestId('statement-line');
  await expect(lines).toHaveCount(2);
  await expect(lines.filter({ hasText: 'Superindo' }).getByTestId('workspace-badge')).toHaveText('Personal');
  await expect(lines.filter({ hasText: 'Client lunch' }).getByTestId('workspace-badge')).toHaveText('Business');
  // The bank bills the whole card, so the bill is both workspaces added together.
  await expect(page.getByTestId('statement-total')).toContainText('770.000');
});

/** The switcher only switches; the Account page is where one is made or changed. */
test('the switcher only lists workspaces, and the Account page holds New', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Workspace', exact: true }).click();
  const switcher = page.getByRole('dialog', { name: 'Workspaces' });
  await expect(switcher.getByTestId('workspace-choice')).toHaveCount(1);
  await expect(switcher.getByText(/New workspace|Join a workspace|Manage workspaces/)).toHaveCount(0);
  await switcher.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('link', { name: 'App settings', exact: true }).click();
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByRole('dialog', { name: 'Workspaces' })).toHaveCount(0);
  // Mac Settings names itself in its bar (the grey crumb); its sections are the page.
  await expect(page.getByTestId('desk-crumb')).toHaveText('Settings');
  await expect(page.getByTestId('account-workspace')).toHaveCount(1);
  await expect(page.getByTestId('add-workspace')).toBeVisible();
  // The old address still arrives.
  await page.goto('/settings');
  await expect(page).toHaveURL(/\/account$/);
});

/**
 * A workspace's own page holds what it is, rather than which one is open: its name, and whether it is still in use.
 * Personal is neither — it is where categories and expected income fall back to — so it refuses to go away.
 */
test('a workspace’s page renames it, archives it, keeps Personal, and restores the archived one', async ({ page }) => {
  await addBank(page);
  await newWorkspace(page, 'Business', 'Copy from Personal');

  await page.goto('/account');
  // Personal first, then the one just made: the order the switcher shows them in.
  await expect(page.getByTestId('account-workspace')).toHaveCount(2);
  await workspaceLine(page, 'Business').getByTestId('workspace-open').click();
  // The Name row opens a small sheet; Save stays dim until there is a new name to save.
  await page.getByTestId('ws-name-row').click();
  const sheet = page.getByRole('dialog', { name: 'Name' });
  const save = sheet.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeDisabled();
  await sheet.getByLabel('Name', { exact: true }).fill('');
  await expect(save).toBeDisabled();
  await sheet.getByLabel('Name', { exact: true }).fill('Consulting');
  await save.click();
  await expect(page.getByRole('heading', { name: 'Consulting' })).toBeVisible();
  // The switcher follows: it is the same workspace, under the name it is now called.
  await expect(page.getByRole('button', { name: 'Workspace', exact: true })).toContainText('Consulting');

  // Archiving asks twice, and the app cannot stay in a workspace that has just been put away.
  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await page.getByRole('button', { name: 'Click again to archive' }).click();
  await expect(page).toHaveURL(/\/account\?section=workspaces$/);
  await expect(page.getByTestId('account-workspace')).toHaveCount(1);
  await expect(page.getByTestId('archived-workspace')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Workspace', exact: true })).toContainText('Personal');
  await page.getByRole('button', { name: 'Workspace', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Workspaces' }).getByTestId('workspace-choice')).toHaveCount(1);
  await page.getByRole('dialog', { name: 'Workspaces' }).getByRole('button', { name: 'Close' }).click();

  // Personal stays, and says why in the place it was asked to go.
  await workspaceLine(page, 'Personal').getByTestId('workspace-open').click();
  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await page.getByRole('button', { name: 'Click again to archive' }).click();
  await expect(page.getByRole('alert')).toContainText('Personal is where categories and expected income fall back to, so it stays');

  // Pressing Enter in the Name sheet saves it too.
  await page.getByTestId('ws-name-row').click();
  await page.getByRole('dialog', { name: 'Name' }).getByLabel('Name', { exact: true }).fill('Home');
  await page.getByRole('dialog', { name: 'Name' }).getByLabel('Name', { exact: true }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Workspace', exact: true })).toContainText('Home');

  // The archived workspace is listed in the same group, and comes back from its own page.
  await page.goto('/account');
  await page.getByTestId('archived-workspace').click();
  await expect(page.getByRole('heading', { name: 'Consulting' })).toBeVisible();
  await page.getByTestId('restore-workspace').click();
  await expect(page).toHaveURL(/\/account\?section=workspaces$/);
  await expect(page.getByTestId('archived-workspace')).toHaveCount(0);
  await expect(page.getByTestId('account-workspace')).toHaveCount(2);
  await page.getByRole('button', { name: 'Workspace', exact: true }).click();
  const switcher = page.getByRole('dialog', { name: 'Workspaces' });
  await expect(switcher.getByTestId('workspace-choice')).toHaveCount(2);
  await expect(switcher.getByTestId('workspace-choice').filter({ hasText: 'Consulting' })).toHaveCount(1);
});

// Local time, like every date field in the app: toISOString() is UTC, so between midnight and 07:00 in Jakarta
// it names yesterday and an event window built from it excludes what was just recorded.
const NOW = new Date();
const TODAY = `${NOW.getFullYear()}-${String(NOW.getMonth() + 1).padStart(2, '0')}-${String(NOW.getDate()).padStart(2, '0')}`;

/** Records spending in whatever workspace is open, against a category of that workspace. */
async function spendOn(page: Page, description: string, category: string, amount: string) {
  await page.goto('/transactions');
  await addTransaction(page, { description: description, paidWith: 'BCA Tahapan', category: category, amount: amount });
  await expect(page.getByText(description).first()).toBeVisible();
}

/**
 * Draws the event on a category, then says yes to the payment it then suggests.
 *
 * `option` is what the picker calls that category: once there is more than one workspace it says which workspace
 * each option belongs to, since two workspaces can hold copies of one category and the name alone is a coin toss.
 */
/** The event's total, as the Mac event page's ring box says it. */
const eventTotal = (page: Page) => page.getByTestId('event-ring').getByTestId('period-total');

async function planAndTag(page: Page, category: string, description: string, option = category) {
  // What it is expected to cost: a plan is a list of things to pay, and an item without a price is not one.
  await planFor(page, category, '1000000', option);
  await page.getByTestId('event-suggestions').getByRole('button', { name: `Tag ${description}` }).click();
}

/**
 * A trip is the owner's, not a workspace's: it is spent on from both, and no single workspace's Cashflow ever
 * holds the whole of it. So the event reads whole by default, and one tab at a time reads that workspace's
 * share — its figure, and only the categories filed in it.
 */
test('an event reads whole, then one workspace at a time', async ({ page }) => {
  // The Categories screen asks for a name with a prompt; this is the answer to it.
  page.on('dialog', (dialog) => void dialog.accept(dialog.type() === 'prompt' ? 'Client lunches' : ''));

  await addBank(page);
  await spendOn(page, 'Hotel dinner', 'Restaurants', '4200000');

  await page.goto('/events');
  await page.getByRole('button', { name: /^(New event|Add an event)$/ }).click();
  await page.getByTestId('new-event').click();
  await page.getByLabel('Name', { exact: true }).fill('Singapore holiday');
  await page.getByLabel('Starts on').fill(TODAY);
  await page.getByLabel('Ends on').fill(TODAY);
  await page.getByRole('button', { name: 'Save event' }).click();
  await expect(page.getByRole('heading', { name: 'Singapore holiday', exact: true })).toBeVisible();
  const url = page.url();
  await planAndTag(page, 'Restaurants', 'Hotel dinner');
  // One workspace has spent in it, so there is nothing to choose between yet.
  await expect(page.getByTestId('event-workspaces')).toHaveCount(0);

  // A second workspace, with a category of its own so each side of the trip is told apart by name.
  await newWorkspace(page, 'Business', 'Start empty');
  await page.goto('/categories');
  await page.getByRole('button', { name: 'Add category' }).click();
  await expect(page.getByText('Client lunches')).toBeVisible();
  await spendOn(page, 'Supplier lunch', 'Client lunches', '640000');

  await page.goto(url);
  await planAndTag(page, 'Client lunches', 'Supplier lunch', 'Client lunches · Business');
  // The item form says which workspace each category belongs to: two workspaces can hold a category of the same
  // name, and the name alone would make the choice a coin toss. The tile is found by that name, so a missing label fails the click.
  await showPlanCard(page);
  await page.getByTestId('open-plan').click();
  await page.getByRole('link', { name: 'Add a cost' }).first().click();
  await chooseCategory(page, 'Restaurants · Personal');
  // The cost form floats in the Mac's panel: its way out is the panel's (✕ and Cancel both name it).
  await page.getByTestId('form-panel').getByRole('button', { name: 'Cancel', exact: true }).first().click();
  await page.getByRole('link', { name: 'Back to the event' }).click();

  // All: the whole trip, both workspaces added up.
  const tabs = page.getByTestId('event-workspaces');
  // A segmented control: the tabs are one radio group now, so the three of them are radios and not buttons.
  await expect(tabs.getByRole('radio')).toHaveText(['All', 'Personal', 'Business']);
  // The Mac event page: the ring box says the total and lists its categories beside the ring.
  await expect(eventTotal(page)).toContainText('4.840.000');
  await expect(page.getByTestId('event-ring')).toContainText('Restaurants');
  // The history is owner-wide on purpose — one trip is paid for out of several workspaces — but the category
  // gesture is not: the sheet it opens offers the *open* workspace's categories, so Personal's dinner is not
  // offered the circle while Business is open. A refusal met after the choice is a choice not to offer.
  await expect(page.getByTestId('event-history').filter({ hasText: 'Hotel dinner' })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Category for Hotel dinner' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Category for Supplier lunch' })).toHaveCount(1);

  // Business: its own share, and only the categories filed in it.
  await tabs.getByRole('radio', { name: 'Business' }).click();
  await expect(eventTotal(page)).toContainText('640.000');
  await expect(page.getByTestId('event-ring')).toContainText('Client lunches');
  await expect(page.getByTestId('event-ring')).not.toContainText('Restaurants');
  // And its own history: the dinner is Personal's, so it is not under this tab.
  await expect(page.getByText('Hotel dinner')).toHaveCount(0);

  /*
   * The tab travels into the plan and back out of it.
   *
   * It was carried in and lost coming home: the plan read in Business, and "Back to the event" landed on All,
   * because the event held its tab in a screen's memory rather than in the URL the plan hands back.
   */
  await showPlanCard(page);
  await page.getByTestId('open-plan').click();
  await expect(page.getByRole('heading', { name: 'Plan · Singapore holiday' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to the event' }).click();
  await expect(tabs.getByRole('radio', { name: 'Business' })).toHaveAttribute('aria-checked', 'true');
  await expect(eventTotal(page)).toContainText('640.000');

  // Back to All, and the whole trip is there again.
  await tabs.getByRole('radio', { name: 'All' }).click();
  await expect(eventTotal(page)).toContainText('4.840.000');
});

/**
 * What is left of a receipt is a fact about the receipt, so the screens that settle it read the whole plan.
 *
 * A plan belongs to the owner and an event is spent on from every workspace, but `eventPlanFor` under a tab drops
 * the items filed in *another* workspace's categories. Reading the pick-a-purchase list and "Link to costs"
 * through the open tab therefore showed a receipt one of those items already answers as free — offered at its full
 * amount on one screen, and on the other seeded into "Given to costs" with no row anywhere on the page to show it
 * or hand it back. The write does not narrow, and `usePurchaseCover` does not narrow, so these two must not either.
 *
 * Nothing in the suite failed when the narrowing was put back, which is why this test exists: it is read under the
 * Business tab, and every figure it asserts is a Personal item's doing.
 */
test('the screens that settle a receipt read the whole plan, not the open tab', async ({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept(dialog.type() === 'prompt' ? 'Client lunches' : ''));

  await addBank(page);
  await spendOn(page, 'Hotel dinner', 'Restaurants', '4200000');

  await page.goto('/events');
  await page.getByRole('button', { name: /^(New event|Add an event)$/ }).click();
  await page.getByTestId('new-event').click();
  await page.getByLabel('Name', { exact: true }).fill('Singapore holiday');
  await page.getByLabel('Starts on').fill(TODAY);
  await page.getByLabel('Ends on').fill(TODAY);
  await page.getByRole('button', { name: 'Save event' }).click();
  // Saving opens the event; the address is only the event's once it has, so the heading is waited for first.
  await expect(page.getByRole('heading', { name: 'Singapore holiday', exact: true })).toBeVisible();
  const url = page.url();

  // Personal's side of the trip: one thing still to pay, and a dinner tagged so the workspace has a tab at all.
  await showPlanCard(page);
  await page.getByTestId('open-plan').click();
  await addItem(page, { name: 'Welcome dinner', price: '1000000', category: 'Restaurants' });
  await page.getByRole('link', { name: 'Back to the event' }).click();
  await page.getByTestId('event-suggestions').getByRole('button', { name: 'Tag Hotel dinner' }).click();

  // Business's side: a category and a receipt of its own.
  await newWorkspace(page, 'Business', 'Start empty');
  await page.goto('/categories');
  await page.getByRole('button', { name: 'Add category' }).click();
  await expect(page.getByText('Client lunches')).toBeVisible();
  await spendOn(page, 'Supplier lunch', 'Client lunches', '640000');

  await page.goto(url);
  await showPlanCard(page);
  await page.getByTestId('open-plan').click();
  await addItem(page, { name: 'Client entertaining', price: '1000000', category: 'Client lunches · Business' });
  await page.getByRole('link', { name: 'Back to the event' }).click();
  await page.getByTestId('event-suggestions').getByRole('button', { name: 'Tag Supplier lunch' }).click();

  // Read whole, the Personal item takes Rp400.000 of the Business receipt. Odd of a person, and perfectly legal:
  // an event is one trip and the workspaces are only how its money is filed.
  await showPlanCard(page);
  await page.getByTestId('open-plan').click();
  await page.getByTestId('plan-item').filter({ hasText: 'Welcome dinner' }).getByRole('link').click();
  await page.getByRole('link', { name: 'Link a payment' }).click();
  await page.getByRole('link', { name: /Supplier lunch/ }).click();
  await page.getByLabel('Share for Welcome dinner').fill('400000');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: /^Plan · / })).toBeVisible();

  // Now read under the Business tab, where the Personal item is not part of the plan being shown.
  await page.goto(url);
  await page.getByTestId('event-workspaces').getByRole('radio', { name: 'Business' }).click();
  await showPlanCard(page);
  await page.getByTestId('open-plan').click();
  await page.getByTestId('plan-item').filter({ hasText: 'Client entertaining' }).getByRole('link').click();
  await page.getByRole('link', { name: 'Link a payment' }).click();

  // Rp640.000 of receipt, Rp240.000 of it still free: the Personal item's share counts in every tab.
  const lunch = page.getByRole('link', { name: /Supplier lunch/ });
  await expect.poll(() => moneyIn(lunch)).toEqual([640_000, 240_000]);

  // And on "Link to costs" the item holding that share has a row, ticked, with the figure that was typed for it —
  // so it can be handed back. Counted in the totals and absent from the list is money nobody could reach.
  await lunch.click();
  await expect(page.getByRole('heading', { name: 'Link to costs' })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Welcome dinner' })).toBeChecked();
  await expect(page.getByLabel('Share for Welcome dinner')).toHaveValue('400.000');
});

/**
 * A correction stays in the workspace it was filed in — and the two "Workspace" buttons are told apart.
 *
 * `replaceTransaction` refuses a write that crosses books, so nothing is ever corrupted. But by this file's own
 * rule a refusal met after the choice is a choice that should never have been offered, and this one costs more
 * than the save: switching clears the category on the way out, so what the refusal throws away is the whole
 * correction, and the receipt behind the sheet has turned read-only by the time it lands.
 *
 * The card's row and the sidebar's switcher used to carry the identical accessible name, which `exact: true`
 * cannot separate: every `name: 'Workspace', exact: true` above drives the switcher, and one open card would
 * have made all of them ambiguous.
 */
test('the card names its workspace; only the sidebar offers to change it', async ({ page }) => {
  await addBank(page);
  await spend(page, 'Supplier dinner', '640000');

  // Recording something new: the row is a choice, and "Workspace" still names the switcher and nothing else.
  await page.goto('/transactions');
  await page.getByRole('button', { name: 'Add transaction' }).click();
  const card = page.getByRole('dialog', { name: 'Add a transaction' });
  await expect(page.getByRole('button', { name: 'Workspace', exact: true })).toHaveCount(1);
  const adding = card.getByRole('button', { name: 'Workspace for this transaction' });
  await expect(adding).toContainText('Personal');
  await expect(adding).toBeEnabled();
  await card.getByRole('button', { name: 'Cancel' }).click();

  // Correcting one: the same row still says where this is filed, and no longer offers to re-file it.
  // From the row's peek (the Mac receipt), Edit is the full edit screen.
  const peek = await openRowPeek(page, 'Supplier dinner');
  await peek.getByRole('button', { name: 'Edit', exact: true }).click();
  const editing = page.getByRole('form', { name: 'Edit a transaction' });
  const row = editing.getByRole('button', { name: 'Workspace for this transaction' });
  await expect(row).toContainText('Personal');
  await expect(row).toBeDisabled();
  // Nothing opens, so the category is still the one that was chosen rather than cleared by a switch.
  await expect(page.getByRole('dialog', { name: 'Workspaces' })).toHaveCount(0);
  await expect(editing.getByRole('button', { name: 'Category' })).toContainText('Restaurants');
});

/**
 * A transfer belongs to the workspace it was recorded in, like any other transaction: the account's history says which.
 * Moving it, from its Edit screen, files it in the other one.
 */
test('a transfer is filed in the workspace it was recorded in, and moves to another from its Edit screen', async ({ page }) => {
  await addBank(page);
  await openAccount(page, { subtype: 'ewallet', name: 'GoPay', balance: '0' });
  await page.goto('/transactions');
  await newWorkspace(page, 'Business', 'Copy from Personal');
  await page.goto('/transactions');
  await addTransfer(page, { from: 'BCA Tahapan', to: 'GoPay', amount: '300000', note: 'Holiday top up' });
  // Cashflow lists only money in and out (owner 2026-11-16): the bank's history lists the transfer.
  await expect(page.getByText('Holiday top up')).toHaveCount(0);
  const row = page.locator('li', { hasText: 'Holiday top up' }).first();
  await page.goto('/wallet');
  await openHistory(page, 'BCA Tahapan');
  await expect(row).toBeVisible();

  // Move it to Personal from its Edit screen.
  const peek = await openRowPeek(page, 'Holiday top up', { history: true });
  await peek.getByRole('button', { name: 'Edit', exact: true }).click();
  const edit = page.getByRole('form', { name: 'Edit a transaction' });
  await edit.getByRole('button', { name: 'Workspace for this transaction' }).click();
  await page.getByRole('dialog', { name: 'Move to workspace' }).getByRole('button', { name: 'Personal' }).click();
  await saveButton(edit).click();
  await expect(edit).toHaveCount(0);

  // Filed in Personal now: the history badges it so, and from Business it cannot be edited.
  await page.goto('/wallet');
  await openHistory(page, 'BCA Tahapan');
  await expect(row.getByTestId('workspace-badge')).toHaveText('Personal');
  await row.click();
  await expect(page.getByTestId('other-workspace-note')).toContainText('Filed in Personal');
});
