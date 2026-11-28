import { eventColours, type PaletteLook } from '@expanses/core';
import { useCategoryLook } from '../categories/palette-choice';
import { OTHER_COLOUR } from '../transactions/category-colours';

/**
 * A shared event's own categories in the events rule's colours (owner, 28 Nov 2026, Ac2 with 1b and 2b): each by its
 * place in the event's category list — archived ones keep their place, so a category's colour never moves when another
 * is put away — so the ring, its rows, the pick list and the form agree. No category, or one not on the list, is grey.
 */
export function eventColourOf(categories: readonly { categoryId: string }[], look: PaletteLook): (categoryId: string | null | undefined) => string {
  const colours = eventColours(look, categories.length);
  const at = new Map(categories.map((c, i) => [c.categoryId, colours[i]!]));
  return (categoryId) => (categoryId ? (at.get(categoryId) ?? OTHER_COLOUR) : OTHER_COLOUR);
}

/** `eventColourOf` in the palette this device draws in, drawn again when it changes. */
export function useEventColourOf(categories: readonly { categoryId: string }[]): (categoryId: string | null | undefined) => string {
  return eventColourOf(categories, useCategoryLook());
}
