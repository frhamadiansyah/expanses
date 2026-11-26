import { expect, type Page, test } from '@playwright/test';

/*
 * The "Choose a period" sheet (owner, 2026-11-26, mockup docs/mockups/2026-11-26-period-sheet.html): five tabs —
 * Week, Month, Quarter, Year, Range — each filling the Month tab's block, so the sheet stands at one height on every
 * tab; Week lists only the weeks that start in its month; Range holds two dates in equal pills that stay inside a
 * 390 px sheet, and ready-made stretches with All time among them. Pinned to Thursday 26 Nov 2026.
 */

const SHOTS = process.env.PERIOD_SHOTS;
const shotPath = (tab: string) => new URL(`../../../docs/mockups/2026-11-26-period-built-${tab}.png`, import.meta.url).pathname;

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
  await page.clock.setSystemTime(new Date('2026-11-26T12:00:00+07:00'));
});

const sheet = (page: Page) => page.getByRole('dialog', { name: 'Choose a period' });
const picker = (page: Page) => page.getByTestId('period-picker');
const tab = (page: Page, name: string) => picker(page).getByRole('tab', { name, exact: true });

async function openPicker(page: Page) {
  await page.goto('/transactions');
  // For the pictures the install note is put away, so the sheet is what is looked at.
  if (SHOTS) await page.getByRole('status').getByRole('button', { name: 'Dismiss' }).click({ timeout: 3000 }).catch(() => undefined);
  await page.getByTestId('chart-month').click();
  await expect(sheet(page)).toBeVisible();
}

/** The sheet's height once it has finished rising. */
async function sheetHeight(page: Page): Promise<number> {
  let last = -1;
  for (let i = 0; i < 20; i += 1) {
    const height = Math.round((await sheet(page).boundingBox())!.height);
    if (height === last) return height;
    last = height;
    await page.waitForTimeout(100);
  }
  return last;
}

async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  await page.waitForTimeout(300);
  await page.screenshot({ path: shotPath(name) });
}

test('the sheet stands at one height on all five tabs', async ({ page }) => {
  await openPicker(page);
  await expect(picker(page).getByRole('tab')).toHaveText(['Week', 'Month', 'Quarter', 'Year', 'Range']);
  await expect(tab(page, 'Month')).toHaveAttribute('aria-selected', 'true');
  const month = await sheetHeight(page);
  await shoot(page, 'month');
  for (const name of ['Week', 'Quarter', 'Year', 'Range']) {
    await tab(page, name).click();
    expect(await sheetHeight(page), `${name} tab`).toBe(month);
    await shoot(page, name.toLowerCase());
  }
});

test('Week lists only the weeks that start in its month', async ({ page }) => {
  await openPicker(page);
  await tab(page, 'Week').click();
  const stepper = picker(page).getByTestId('period-stepper');
  const weeks = picker(page).getByTestId('period-week');
  await expect(stepper).toHaveText('November 2026');
  // 1 Nov 2026 is a Sunday: the week of 26–1 Nov started in October, so it is October's, not listed here.
  await expect(weeks).toHaveCount(5);
  await expect(weeks.first()).toHaveText('2 – 8 NovWeek 45');
  await expect(weeks.last()).toHaveText('30 Nov – 6 DecWeek 49');
  // Next week is still to come, so it is faded and cannot be chosen.
  await expect(weeks.last()).toBeDisabled();
  await expect(picker(page).getByRole('button', { name: 'Later' })).toBeDisabled();

  await picker(page).getByRole('button', { name: 'Earlier' }).click();
  await expect(stepper).toHaveText('October 2026');
  // 1 Oct 2026 is a Thursday: its week is September's.
  await expect(weeks).toHaveCount(4);
  await expect(weeks.first()).toHaveText('5 – 11 OctWeek 41');
  await expect(weeks.last()).toHaveText('26 Oct – 1 NovWeek 44');

  await weeks.first().click();
  await expect(page.getByTestId('chart-month')).toHaveText(/5 – 11 Oct 2026/);
  await expect(sheet(page)).toHaveCount(0);
});

test('Quarter shows four years, and Year twelve ending on this one', async ({ page }) => {
  await openPicker(page);
  await tab(page, 'Quarter').click();
  const stepper = picker(page).getByTestId('period-stepper');
  await expect(stepper).toHaveText('2023 – 2026');
  await expect(picker(page).getByRole('button', { name: /^Q\d \d{4}$/ })).toHaveCount(16);
  await expect(picker(page).getByRole('button', { name: 'Q4 2026' })).toBeEnabled();
  await picker(page).getByRole('button', { name: 'Earlier' }).click();
  await expect(stepper).toHaveText('2019 – 2022');

  await tab(page, 'Year').click();
  await expect(stepper).toHaveText('2015 – 2026');
  await expect(picker(page).getByRole('button', { name: /^\d{4}$/ })).toHaveCount(12);
  await expect(picker(page).getByRole('button', { name: 'Later' })).toBeDisabled();
  await picker(page).getByRole('button', { name: '2025', exact: true }).click();
  await expect(page.getByTestId('chart-month')).toHaveText(/2025/);
});

test('Range: From and To are equal pills inside the sheet, a quick choice and All time apply at once', async ({ page }) => {
  await openPicker(page);
  await tab(page, 'Range').click();
  const box = (await sheet(page).boundingBox())!;
  const from = (await picker(page).getByLabel('From').boundingBox())!;
  const to = (await picker(page).getByLabel('To').boundingBox())!;
  expect(Math.round(from.width)).toBe(Math.round(to.width));
  expect(Math.round(from.x)).toBe(Math.round(to.x));
  for (const end of [from, to]) {
    expect(end.x).toBeGreaterThanOrEqual(box.x);
    expect(end.x + end.width).toBeLessThanOrEqual(box.x + box.width);
  }
  await expect(picker(page).getByTestId('range-from')).toHaveText('1 Nov 2026');
  await expect(picker(page).getByTestId('range-to')).toHaveText('26 Nov 2026');

  // Two dates, then the button.
  await picker(page).getByLabel('From').fill('2026-11-10');
  await expect(picker(page).getByTestId('range-from')).toHaveText('10 Nov 2026');
  await picker(page).getByRole('button', { name: 'Show this period' }).click();
  await expect(page.getByTestId('chart-month')).toHaveText(/10 – 26 Nov 2026/);

  // A quick choice is shown at once and closes the sheet.
  await page.getByTestId('chart-month').click();
  await expect(tab(page, 'Range')).toHaveAttribute('aria-selected', 'true');
  await expect(picker(page).getByTestId('range-from')).toHaveText('10 Nov 2026');
  await picker(page).getByRole('button', { name: 'Last 7 days' }).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.getByTestId('chart-month')).toHaveText(/20 – 26 Nov 2026/);

  // Reopened, the choice is marked; All time is the old all-time period, with no arrows either side.
  await page.getByTestId('chart-month').click();
  await expect(picker(page).getByRole('button', { name: 'Last 7 days' })).toHaveAttribute('aria-pressed', 'true');
  await picker(page).getByRole('button', { name: 'All time' }).click();
  await expect(page.getByTestId('chart-month')).toHaveText(/All time/);
  await expect(page.getByRole('button', { name: 'Earlier period' })).toHaveCount(0);
  await page.getByTestId('chart-month').click();
  await expect(tab(page, 'Range')).toHaveAttribute('aria-selected', 'true');
  await expect(picker(page).getByRole('button', { name: 'All time' })).toHaveAttribute('aria-pressed', 'true');
});
