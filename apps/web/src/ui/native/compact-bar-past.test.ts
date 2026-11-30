import { describe, expect, it } from 'vitest';
import { isPastBar } from './CompactBar';

const rect = (top: number, bottom: number) => ({ top, bottom });

describe('isPastBar', () => {
  // inset 47, bar 44: the line is 91.
  it('folded: past once the whole title is above the line', () => {
    expect(isPastBar(rect(20, 90), 47, false)).toBe(true);
    expect(isPastBar(rect(-300, -200), 47, false)).toBe(true);
  });
  it('folded: not past while any of the title is below the line', () => {
    expect(isPastBar(rect(60, 120), 47, false)).toBe(false);
    expect(isPastBar(rect(0, 400), 47, false)).toBe(false);
    expect(isPastBar(rect(100, 150), 47, false)).toBe(false);
  });
  it('folded: a title far below the screen is not past', () => {
    expect(isPastBar(rect(900, 960), 47, false)).toBe(false);
  });
  it('pinned: past as soon as the title moves up under the status bar', () => {
    expect(isPastBar(rect(46, 120), 47, true)).toBe(true);
    expect(isPastBar(rect(47, 120), 47, true)).toBe(false);
    expect(isPastBar(rect(120, 200), 47, true)).toBe(false);
  });
  it('bounced down (pulled below the top) is never past', () => {
    expect(isPastBar(rect(140, 200), 47, false)).toBe(false);
    expect(isPastBar(rect(140, 200), 47, true)).toBe(false);
  });
});
