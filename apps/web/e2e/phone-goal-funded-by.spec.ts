import { test } from '@playwright/test';
import { fundedByOneTap } from './funded-by-taps';

test.beforeEach(({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

test('phone: every Funded-by row is one tap that opens its page, and ‹ comes back to the goal', async ({ page }) => {
  await fundedByOneTap(page);
});
