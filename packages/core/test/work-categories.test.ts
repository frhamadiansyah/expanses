import { describe, expect, it } from 'vitest';
import { WORK_GROUPS } from '../src/index';

describe('WORK_GROUPS', () => {
  it('has five expense groups of at least two children, unique keys, no Counts as', () => {
    expect(WORK_GROUPS).toHaveLength(5);
    const keys: string[] = [];
    for (const g of WORK_GROUPS) {
      expect(g.kind).toBe('expense');
      expect(g.countsAs).toBeNull();
      expect(g.children.length).toBeGreaterThanOrEqual(2);
      keys.push(g.key, ...g.children.map((c) => c.key));
      for (const c of [g, ...g.children]) expect(c.name).toMatch(/^\S+( & \S+)?( \S+)?$/);
    }
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.every((k) => k.startsWith('work.'))).toBe(true);
  });
});
