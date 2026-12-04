import { test } from '@playwright/test';
import { cardPayToCaption, transferToCaption } from './to-caption';

/* From and To read alike on the desktop and the Mac (owner, 3 Dec 2026): digits when the account has them, else the word. */

test('Add › Transfer: To shows the account’s digits as From does, and the word To when it has none', ({ page }) => transferToCaption(page));

test('card › Pay: the card being paid shows its last four digits on To, as From shows the bank’s', ({ page }) => cardPayToCaption(page));
