import { expect, type Page } from '@playwright/test';
import { addForm, chooseTo, fillAmount, openAmount, saveButton } from './add-transaction';

/**
 * Money a Business or Work workspace paid back, recorded as a person does (owner, 30 Nov 2026): Add › Income › Select
 * category › Reimbursement, which turns the form into the transfer. With one workspace that pays back From is filled by
 * itself; with several the From sheet opens at its Reimbursement group and `workspace` is picked there. `amount` is
 * digits (the phone's keypad).
 */
export async function addReimbursement(page: Page, r: { workspace: string; into: string; amount: string; date?: string }) {
  await page.getByRole('button', { name: /^Add (a )?transaction$/ }).first().click();
  const form = addForm(page);
  await form.getByRole('radio', { name: 'Income' }).click();
  await form.getByRole('button', { name: /^Category/ }).click();
  await page.getByRole('dialog', { name: 'Select category' }).getByTestId('category-reimbursement').click();
  const from = page.getByRole('dialog', { name: 'From', exact: true });
  const source = `Reimbursement · ${r.workspace}`;
  // Either the From sheet opened at the group (several workspaces), or From already names the only one.
  await expect(from.or(form.getByRole('button', { name: 'From' }).filter({ hasText: source }))).toBeVisible();
  if (await from.isVisible()) await from.getByRole('region', { name: 'Reimbursement' }).getByRole('button', { name: source, exact: true }).click();
  await expect(form.getByRole('button', { name: 'From' })).toContainText(source);
  await chooseTo(form, r.into);
  await openAmount(form);
  await fillAmount(page, form, r.amount);
  if (r.date) await form.getByLabel('Date').fill(r.date);
  await saveButton(form).click();
  await expect(form).toHaveCount(0);
}
