import { expect, type Page } from '@playwright/test';
import { markPaymentPaid, openWorking } from './goals';
import { addEducationGoal, stageLines, todayLines, typeInto } from './education-walk';

/**
 * The calculator combinations (spec §15, Part 2 rows). Every figure is typed a key at a time and every assertion is a
 * figure. Rows 1, 5 and 8 run again at phone width.
 */

/** "Rp 1.234.567" as 1234567. */
export const figure = (text: string) => Number(text.replace(/\D/g, ''));

/** Every stage line's figure in today's money, in page order. */
export async function todayFigures(page: Page): Promise<number[]> {
  const texts = await stageLines(page).allTextContents();
  return texts.map((text) => figure(/Rp\s?([\d.]+)\s*today/.exec(text)?.[1] ?? 'NaN'));
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

/** The goal card's big figure: the plan's total, each stage inflated to its own date. */
export async function planTotal(page: Page): Promise<number> {
  const text = await page.getByTestId('goal-target').first().textContent();
  return figure(/Rp\s?([\d.]+)/.exec(text ?? '')![1]!);
}

/** What the goal needs a month, read where the goal page keeps it since 28 Nov 2026: its Monthly sheet. */
export async function neededAMonth(page: Page): Promise<number> {
  await page.getByTestId('goal-monthly-row').first().click();
  const sheet = page.getByRole('dialog', { name: 'Monthly' });
  const text = await sheet.textContent();
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toHaveCount(0);
  return figure(/Needed a month\s*Rp\s?([\d.]+)/.exec(text ?? '')![1]!);
}

/** One level, 2032 to 2038, 45 jt once at entry and 20 jt every year. */
export async function firstLevel(page: Page) {
  await openWorking(page);
  await page.getByRole('button', { name: 'Add a level' }).click();
  await typeInto(page, 'Years from', '2032');
  await typeInto(page, 'Years to', '2038');
  await typeInto(page, 'Enrollment today', '45000000');
  await typeInto(page, 'Academic today', '20000000');
}

/** Row 1: no birthday — calendar years, each due on 1 January, 65 jt then 20 jt five times. */
export async function row1(page: Page) {
  await addEducationGoal(page);
  await firstLevel(page);
  await page.getByRole('button', { name: 'Use this amount' }).click();
  await expect(stageLines(page)).toHaveCount(6);
  expect(await todayFigures(page)).toEqual([65_000_000, 20_000_000, 20_000_000, 20_000_000, 20_000_000, 20_000_000]);
  await expect(stageLines(page).first()).toContainText('Jan 2032');
}

/** Row 5: a stage marked paid keeps its mark when a level is added, and the target rises by exactly the new level. */
export async function row5(page: Page) {
  await row1(page);
  await markPaymentPaid(page, 0, '2026-10-01');
  await expect(stageLines(page).first()).toContainText('Paid');
  const before = sum(await todayFigures(page));
  expect(before).toBe(165_000_000);

  await openWorking(page);
  await page.getByRole('button', { name: 'Add a level' }).click();
  await typeInto(page, 'Years from', '2038');
  await typeInto(page, 'Years to', '2041');
  await typeInto(page, 'Academic today', '30000000');
  await page.getByRole('button', { name: 'Use this amount' }).click();

  await expect(stageLines(page)).toHaveCount(9);
  await expect(stageLines(page).first()).toContainText('Paid');
  // Three years of 30 jt: exactly 90 jt more in today's money.
  expect(sum(await todayFigures(page)) - before).toBe(90_000_000);
  await expect(todayLines(page, '30.000.000')).toHaveCount(3);
}

async function typeLife(page: Page, label: string, text: string) {
  const box = page.getByLabel(label, { exact: true });
  await box.click();
  await box.press('ControlOrMeta+a');
  await box.pressSequentially(text, { delay: 30 });
}

/** Row 8: life cover with resources above needs says so, with the surplus, and never a negative cover. */
export async function row8(page: Page) {
  await page.goto('/calculators/life-cover');
  await typeLife(page, 'Yearly amount the family needs', '120000000');
  await typeLife(page, 'Debts to clear', '300000000');
  await typeLife(page, 'Education still to fund', '150000000');
  await typeLife(page, 'Final expenses', '25000000');
  await typeLife(page, 'Liquid assets', '2000000000');
  await typeLife(page, 'Cover already in force', '500000000');
  const answer = page.getByTestId('answer-life-cover');
  await expect(answer).toContainText('No further cover needed');
  await expect(answer).toContainText('915.358.073');
  await expect(answer).not.toContainText('Cover to hold');
  await expect(answer).not.toContainText('-');
}

/** The "Added to Goals" pop-up a calculator's Set a goal opens: it names the goal, and Done closes it. */
export async function closeAdded(page: Page, goal: string): Promise<void> {
  const added = page.getByRole('alertdialog', { name: 'Added to Goals' });
  await expect(added).toContainText(goal);
  await added.getByRole('button', { name: 'Done' }).click();
  await expect(added).toHaveCount(0);
}
