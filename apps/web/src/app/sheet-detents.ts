export type Detent = 'medium' | 'large';

/**
 * Where a sheet lands when its drag lets go, the way iOS decides it: a flick goes the way it was flicked; a slow drag
 * goes to whichever detent the top edge is nearer; and pulled well below the medium detent, the sheet closes.
 *
 * Heights in px. `height` is where the drag left the sheet; `velocity` is px/ms, positive downwards.
 */
export function landing({ height, velocity, medium, large }: { height: number; velocity: number; medium: number; large: number }): Detent | 'close' {
  const FLICK = 0.5;
  if (velocity > FLICK) return height < medium - 40 ? 'close' : 'medium';
  if (velocity < -FLICK) return 'large';
  if (height < medium * 0.6) return 'close';
  return height > (medium + large) / 2 ? 'large' : 'medium';
}

/**
 * Whether a vertical drag on a searchable picker's list moves the sheet rather than the list, as an iOS sheet does:
 * at half height every drag moves the sheet (up to full height, or down to close); at full height only a pull down
 * from the list's top does, back towards half height. `dy` is how far the finger has moved, positive downwards.
 */
export function listDragMovesSheet({ detent, scrollTop, dy }: { detent: Detent; scrollTop: number; dy: number }): boolean {
  if (detent === 'medium') return true;
  return dy > 0 && scrollTop <= 0;
}

/**
 * Where a list drag that moves the sheet leaves it: the sheet's height follows the finger, never past full height;
 * whatever the finger moves past that the list scrolls by, so one push up grows the sheet and then scrolls on.
 * `start` is the height the drag began at; `up` how far the finger has moved up (negative for down).
 */
export function listDragHeight({ start, up, large }: { start: number; up: number; large: number }): { height: number; scroll: number } {
  const height = Math.max(80, start + up);
  if (height <= large) return { height, scroll: 0 };
  return { height: large, scroll: height - large };
}

/** A wheel or trackpad turned on a half-height picker's list, scrolling it down: the sheet grows to full height first. */
export function wheelGrows({ detent, deltaY }: { detent: Detent; deltaY: number }): boolean {
  return detent === 'medium' && deltaY > 0;
}
