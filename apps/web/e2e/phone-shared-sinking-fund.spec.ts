import { type Browser, expect, type Page, test, type TestInfo } from '@playwright/test';
import { openAccount } from './accounts';
import { pickSinkingFund } from './bill-form';
import { openCapFromAdd, openCapOf } from './budget';
import { openSharePage, openWorkspacePage, putOffShareList, renameWorkspace, shareWorkspace } from './workspace-page';

/*
 * A shared budget's sinking fund kept in the owner's own account (Q2 option a, 1 Dec 2026): the account never leaves her
 * phone, so on her partner's phone the fund reads "Private account", and its row cannot be changed there. Two people,
 * each in their own browser context, sharing one workspace through the local relay. Invented banks and figures.
 */

test.describe.configure({ timeout: 300_000 });

const CLUB = 'After school club';
const TAGIHAN = 'Tabungan Tagihan';

/** A second device: a context of its own, the same shape as the project's. */
async function secondDevice(browser: Browser, info: TestInfo): Promise<Page> {
  const use = info.project.use;
  const context = await browser.newContext({
    baseURL: use.baseURL,
    viewport: use.viewport,
    hasTouch: use.hasTouch,
    isMobile: use.isMobile,
    deviceScaleFactor: use.deviceScaleFactor,
    userAgent: use.userAgent,
  });
  const page = await context.newPage();
  page.on('dialog', (dialog) => void dialog.accept());
  return page;
}

/** Waits until `check` passes, bringing the app to the foreground between tries so it pulls. */
async function eventually(page: Page, check: () => Promise<void>) {
  await expect(async () => {
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await check();
  }).toPass({ timeout: 60_000, intervals: [500, 1_000, 2_000] });
}

/** The month after today's, as Starts in offers it. */
function nextMonth(): string {
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
}

test("a shared budget's fund in the owner's own account reads Private account on the partner's phone, and stays put there", async ({ page, browser }, info) => {
  page.on('dialog', (dialog) => void dialog.accept());
  const dewi = await secondDevice(browser, info);
  await page.goto('/transactions');

  // Fandri shares Personal as Home; Dewi joins it.
  await openWorkspacePage(page, 'Personal');
  await renameWorkspace(page, 'Home');
  await openSharePage(page);
  const code = await shareWorkspace(page, 'Fandri');
  await dewi.goto(`/join#${code}`);
  const join = dewi.getByTestId('join-workspace');
  await expect(join.getByText('Home', { exact: true })).toBeVisible({ timeout: 30_000 });
  await join.getByLabel('Name').fill('Dewi');
  await join.getByRole('button', { name: 'Join', exact: true }).click();
  await expect(join).toHaveCount(0, { timeout: 60_000 });
  await putOffShareList(page);

  // Fandri: the club every 6 months, its Sinking fund kept in his own savings account.
  await openAccount(page, { subtype: 'savings', name: TAGIHAN, balance: '6400000' });
  await page.goto('/budget');
  const sheet = await openCapFromAdd(page, CLUB);
  await sheet.getByLabel('Amount', { exact: true }).fill('1500000');
  await sheet.getByLabel('Every', { exact: true }).selectOption('months-6');
  await sheet.getByLabel('Starts in').selectOption(nextMonth());
  await pickSinkingFund(page, TAGIHAN, sheet);
  const mine = page.getByRole('dialog', { name: CLUB });
  await expect(mine.getByTestId('sinking-fund-row')).toContainText(TAGIHAN);
  await mine.getByRole('button', { name: 'Save budget' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Dewi: the same budget, its fund named as private, and its row only reads.
  await dewi.goto('/budget');
  let theirs = dewi.getByRole('dialog', { name: CLUB });
  await eventually(dewi, async () => {
    await dewi.keyboard.press('Escape');
    theirs = await openCapOf(dewi, CLUB);
    await expect(theirs.getByTestId('sinking-fund-row')).toContainText('Private account', { timeout: 1_000 });
  });
  const row = theirs.getByTestId('sinking-fund-row');
  await expect(row).not.toContainText(TAGIHAN);
  await expect(row.getByRole('button').first()).toBeDisabled();
  await expect(theirs.getByTestId('fund-line')).toBeVisible();
  const dir = process.env.SHARING_SHOTS;
  if (dir) {
    await dewi.locator('input:focus').evaluate((node) => (node as HTMLInputElement).blur()).catch(() => undefined);
    await dewi.waitForTimeout(500);
    await dewi.screenshot({ path: `${dir}/q2a-partner.png` });
  }
});
