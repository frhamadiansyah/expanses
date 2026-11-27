import { describe, expect, it } from 'vitest';
import { ITEM_SHARE_COPY } from './ShareWithHousehold';

describe('the Shared switch’s words', () => {
  it('says partner, not the name, when there is one other member; the hint keeps the name', () => {
    expect(ITEM_SHARE_COPY.shared(['Budi'])).toBe('Shared with partner');
    expect(ITEM_SHARE_COPY.sharedHint(['Budi'])).toBe('Budi sees its balance in Net worth.');
  });

  it('says the household when there are more than one', () => {
    expect(ITEM_SHARE_COPY.shared(['Budi', 'Sari'])).toBe('Shared with the household');
    expect(ITEM_SHARE_COPY.shared([])).toBe('Shared with the household');
  });
});
