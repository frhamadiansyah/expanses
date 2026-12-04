import { test } from '@playwright/test';
import { statementPayReimbursed } from './statement-pay-reimburse';

test('statement Select › Pay › From › Reimbursement: the ticked purchases paid, the payment filed in the workspace that paid back', async ({ page }) => {
  test.setTimeout(180_000);
  await statementPayReimbursed(page);
});
