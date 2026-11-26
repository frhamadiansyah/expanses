import { expect, type Page, test } from '@playwright/test';

/*
 * A row greys only once a finger has rested on it, never on the touch that starts a scroll (owner, 26 Nov 2026): a
 * finger that moves puts it out before it lights, a still finger lights it, a quick tap flashes it, and a mouse
 * lights it at once.
 */
const touch = (page: Page, type: string, x: number, y: number, target: string) =>
  page.evaluate(
    ({ type, x, y, target }) => {
      const el = document.querySelector(target)!;
      el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'touch', clientX: x, clientY: y, isPrimary: true }));
    },
    { type, x, y, target },
  );

test('by thumb: scrolling a list never greys the row under the finger; resting or tapping does', async ({ page }) => {
  await page.goto('/categories');
  const row = page.getByRole('link', { name: /^Housing/ }).first();
  await expect(row).toBeVisible();
  await row.evaluate((el) => el.setAttribute('data-probe', ''));
  const sel = '[data-probe]';
  const grey = () => row.evaluate((el) => getComputedStyle(el).backgroundColor);
  const plain = await grey();

  // A finger that moves at once: a scroll. Never lit.
  await touch(page, 'pointerdown', 50, 300, sel);
  await touch(page, 'pointermove', 50, 270, sel);
  await page.waitForTimeout(200);
  await expect(row).not.toHaveAttribute('data-pressed');
  expect(await grey()).toBe(plain);
  await touch(page, 'pointercancel', 50, 270, sel);

  // A finger at rest lights it; lifting puts it out.
  await touch(page, 'pointerdown', 50, 300, sel);
  await expect(row).not.toHaveAttribute('data-pressed');
  await expect(row).toHaveAttribute('data-pressed', '');
  expect(await grey()).not.toBe(plain);
  await touch(page, 'pointerup', 50, 300, sel);
  await expect(row).not.toHaveAttribute('data-pressed');

  // A quick tap flashes it.
  await touch(page, 'pointerdown', 50, 300, sel);
  await touch(page, 'pointerup', 50, 300, sel);
  await expect(row).toHaveAttribute('data-pressed', '');
  await expect(row).not.toHaveAttribute('data-pressed');
});
