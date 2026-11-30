/**
 * A picker sheet's search, kept at the sheet's foot on a phone. The sheet draws the pill; the caller keeps what is typed
 * and whether the search is in use (`active`: tapped and not ended), so it can hide its tabs and narrow its rows.
 */
export interface SheetSearch {
  value: string;
  onChange: (value: string) => void;
  /** Tapped into and not yet ended with its ✕: the sheet's title row goes, and the caller hides its tabs. */
  active: boolean;
  onActive: (active: boolean) => void;
  /** What the pill says while empty; "Search" unless the list has a better word. */
  placeholder?: string;
  /** What a screen reader hears on the field. */
  label: string;
  onEnter?: () => void;
  enterKeyHint?: 'done' | 'go' | 'search' | 'enter';
}

/** The pill's own height, and the air above and below it in its strip: the room the list leaves at its foot. */
export const SHEET_SEARCH_ROOM = 44 + 8 + 8;
