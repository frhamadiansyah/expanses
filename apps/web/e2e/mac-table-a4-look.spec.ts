import { expect, test } from '@playwright/test';
import { condition, fourRows, head, openFilter, openMenu, title } from './mac-table-a4';

/*
 * Screenshots of the Mac Cashflow table A4 as built (owner 2026-12-02), light and dark, for the look check against
 * docs/mockups/2026-12-02-mac-table-a4-live.html. Written to docs/mockups/2026-12-02-mac-table-a4-built/ only when
 * A4_SHOTS names that folder; otherwise the journey still runs, and checks each state opens.
 */

const OUT = process.env.A4_SHOTS;

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
  await page.clock.setSystemTime(new Date('2026-10-20T12:00:00'));
  await page.setViewportSize({ width: 1440, height: 900 });
});

for (const scheme of ['light', 'dark'] as const) {
  test(`the A4 table's states, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await fourRows(page);
    // The Recorded toast leaves by itself: the shots are of the table alone.
    await page.clock.runFor(12_000);
    await expect(page.getByTestId('recorded-toast')).toBeHidden({ timeout: 15_000 });
    const shot = async (name: string) => {
      if (OUT) await page.screenshot({ path: `${OUT}/${name}-${scheme}.png` });
    };
    await page.mouse.move(5, 5);
    await shot('01-table-default');

    await openMenu(page, 'category', 'Category');
    await shot('02-header-menu');
    await page.getByRole('menu', { name: 'Category menu' }).getByRole('menuitem', { name: /Show column/ }).hover();
    await expect(page.getByRole('menu', { name: 'Show column' })).toBeVisible();
    await shot('03-show-column');
    await page.keyboard.press('Escape');

    const text = await openFilter(page, 'Note');
    await text.getByLabel('Note value').fill('grab');
    await shot('04-filter-text');
    await page.keyboard.press('Escape');

    const number = await openFilter(page, 'Amount');
    await condition(number, 'between');
    await number.getByLabel('From').fill('30000');
    await shot('05-filter-number');
    await page.keyboard.press('Escape');

    const date = await openFilter(page, 'Date');
    await date.getByRole('button', { name: 'Date', exact: true }).click();
    await shot('06-filter-date');
    await date.getByRole('button', { name: '1 Oct 2026', exact: true }).click();
    await condition(date, 'on or after');
    await page.keyboard.press('Escape');

    const list = await openFilter(page, 'Payment method');
    await list.getByRole('menuitemcheckbox').first().click();
    await shot('07-filter-list');
    await page.keyboard.press('Escape');

    await expect(page.getByRole('group', { name: 'Filters on' }).locator('[data-testid^="pill-"]')).toHaveCount(4);
    await page.getByRole('button', { name: 'Clear the Note filter' }).click();
    await page.mouse.move(5, 5);
    await shot('08-pills-three');

    // Export… from the table's ⋯ (E5).
    await page.getByRole('button', { name: 'More for the table' }).click();
    await page.getByRole('button', { name: 'Export…' }).click();
    await expect(page.getByRole('dialog', { name: 'Export' })).toBeVisible();
    await shot('10-export-sheet');
    await page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: 'Cancel' }).click();

    // A paste checked in a sheet first (E1).
    await page.getByTestId('typing-row').getByLabel('Row description').evaluate((input, plain) => {
      const data = new DataTransfer();
      data.setData('text/plain', plain);
      input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }, ['28/09\tRoti Contoh\t\tBank Contoh\t45.000', '29/09\tToko Contoh\tGroceries\tBank Contoh\t250.000', '30/09\tKado Contoh\t\tBank Contoh\t2O.OOO', '30/09\tKopi Contoh\t\tKartu Lama\t18.000'].join('\n'));
    await expect(page.getByRole('dialog', { name: 'Check pasted rows' })).toBeVisible();
    await shot('09-paste-check');
    await page.getByRole('dialog', { name: 'Check pasted rows' }).getByRole('button', { name: 'Cancel' }).click();
    await expect(head(page)).toBeVisible();
    void title;
  });
}
