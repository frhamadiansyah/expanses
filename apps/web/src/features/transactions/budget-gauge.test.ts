import { describe, expect, it } from 'vitest';
import { daysLeft } from '../budget/budget-view';
import { leftInMonth } from './BudgetGauge';

describe("the gauge's Left in month", () => {
  it('counts today, as the Budget page does', () => {
    expect(leftInMonth('2026-11', '2026-11-27')).toBe('4 days');
    expect(daysLeft('2026-11', '2026-11-27')).toBe(4);
  });

  it('reads 1 day on the last day of the month and all of them on the first', () => {
    expect(leftInMonth('2026-11', '2026-11-30')).toBe('1 day');
    expect(leftInMonth('2026-11', '2026-11-01')).toBe('30 days');
    expect(leftInMonth('2026-10', '2026-10-01')).toBe('31 days');
  });

  it("follows the workspace's month start", () => {
    // From the 25th, November runs 25 Oct – 24 Nov.
    expect(leftInMonth('2026-11', '2026-11-24', 25)).toBe('1 day');
    expect(leftInMonth('2026-11', '2026-10-25', 25)).toBe('31 days');
    expect(leftInMonth('2026-11', '2026-11-16', 25)).toBe(`${daysLeft('2026-11', '2026-11-16', 25)} days`);
  });

  it('has none for a month already past, and every day for one still to come', () => {
    expect(leftInMonth('2026-10', '2026-11-27')).toBe('0 days');
    expect(leftInMonth('2026-12', '2026-11-27')).toBe('31 days');
  });
});
