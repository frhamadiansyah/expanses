import { describe, expect, it } from 'vitest';
import { landing, listDragHeight, listDragMovesSheet, wheelGrows } from './sheet-detents';

const at = (height: number, velocity = 0) => landing({ height, velocity, medium: 420, large: 760 });

describe('landing', () => {
  it('goes to the nearer detent after a slow drag', () => {
    expect(at(700)).toBe('large');
    expect(at(500)).toBe('medium');
    expect(at(591)).toBe('large');
  });
  it('follows a flick, up to large or down to medium', () => {
    expect(at(450, -0.8)).toBe('large');
    expect(at(740, 0.8)).toBe('medium');
  });
  it('closes when pulled well below medium, slowly or with a flick', () => {
    expect(at(200)).toBe('close');
    expect(at(360, 0.8)).toBe('close');
    expect(at(400)).toBe('medium');
  });
});

describe('listDragMovesSheet', () => {
  it('moves the sheet at half height, whichever way the list is dragged', () => {
    expect(listDragMovesSheet({ detent: 'medium', scrollTop: 0, dy: -20 })).toBe(true);
    expect(listDragMovesSheet({ detent: 'medium', scrollTop: 0, dy: 20 })).toBe(true);
  });
  it('at full height, moves the sheet only for a pull down from the top of the list', () => {
    expect(listDragMovesSheet({ detent: 'large', scrollTop: 0, dy: 20 })).toBe(true);
    expect(listDragMovesSheet({ detent: 'large', scrollTop: 0, dy: -20 })).toBe(false);
    expect(listDragMovesSheet({ detent: 'large', scrollTop: 120, dy: 20 })).toBe(false);
  });
});

describe('listDragHeight', () => {
  it('follows the finger up to full height, then scrolls the list by the rest', () => {
    expect(listDragHeight({ start: 420, up: 100, large: 760 })).toEqual({ height: 520, scroll: 0 });
    expect(listDragHeight({ start: 420, up: 400, large: 760 })).toEqual({ height: 760, scroll: 60 });
  });
  it('follows a pull down, never below a sliver', () => {
    expect(listDragHeight({ start: 760, up: -200, large: 760 })).toEqual({ height: 560, scroll: 0 });
    expect(listDragHeight({ start: 420, up: -600, large: 760 })).toEqual({ height: 80, scroll: 0 });
  });
});

describe('wheelGrows', () => {
  it('grows a half-height sheet on a wheel turned down, and nothing else', () => {
    expect(wheelGrows({ detent: 'medium', deltaY: 40 })).toBe(true);
    expect(wheelGrows({ detent: 'medium', deltaY: -40 })).toBe(false);
    expect(wheelGrows({ detent: 'large', deltaY: 40 })).toBe(false);
  });
});
