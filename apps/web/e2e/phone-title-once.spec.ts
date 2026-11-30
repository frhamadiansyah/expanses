import { expect, test } from '@playwright/test';
import { addEvent } from './event-plan';

const TITLE = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const TOP = '/private/tmp/claude-501/-Users-frhamadiansyah-Documents-Projects-Expanses/17ecd7cc-b713-4f21-b1a9-9a90ded56208/scratchpad/task12-top.png';
const SCROLLED = '/private/tmp/claude-501/-Users-frhamadiansyah-Documents-Projects-Expanses/17ecd7cc-b713-4f21-b1a9-9a90ded56208/scratchpad/task12-scrolled.png';

/** How many copies of the page's name and of its Settings corner the person can see right now (hidden or see-through ones do not count). */
async function seen(page: import('@playwright/test').Page, name: string) {
  return page.evaluate((title) => {
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      let node: Element | null = el;
      for (; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.visibility === 'hidden' || style.opacity === '0') return false;
      }
      return r.width > 0 && r.height > 0;
    };
    const names = [...document.querySelectorAll('h1, span')].filter((h) => h.children.length === 0 && h.textContent === title && visible(h)).length;
    const gears = [...document.querySelectorAll('a[href$="/settings"]')].filter(visible).length;
    return { names, gears };
  }, name);
}

test('an event page shows its title once: scrolled and bounced back, the bar and the big row never both stand', async ({ page }) => {
  await addEvent(page, 'Bali trip');
  const dismiss = page.getByRole('button', { name: 'Dismiss' });
  if ((await dismiss.count()) > 0) await dismiss.click();
  // Enough page to scroll.
  await page.evaluate(() => {
    const filler = document.createElement('div');
    filler.style.height = '2400px';
    const main = document.querySelector('main') ?? document.body;
    main.appendChild(filler);
  });
  await page.screenshot({ path: TOP });
  expect(await seen(page, TITLE)).toEqual({ names: 1, gears: 1 });

  await page.evaluate(() => window.scrollTo(0, 600));
  await page.screenshot({ path: SCROLLED });
  await expect.poll(() => seen(page, TITLE)).toEqual({ names: 1, gears: 1 });

  // The bounce: the page is back at the top without the observer having said so; scrolling stops.
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    window.dispatchEvent(new Event('scrollend'));
  });
  await expect.poll(() => seen(page, TITLE)).toEqual({ names: 1, gears: 1 });
});
