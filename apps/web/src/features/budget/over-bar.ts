/*
 * Past a limit (owner, 1 Dec 2026, O1): never orange — the bar's own colour up to the limit, then the same colour darker
 * and striped. Pure, so a view module can read it without the bar's component.
 */

/** The part over a limit: the same colour, darker. */
export const overDark = (colour: string): string => `color-mix(in srgb, ${colour} 62%, #000)`;
/** …and striped, so it never reads as another part's colour in any palette. */
export const overStripes = (colour: string): string => `repeating-linear-gradient(135deg, ${overDark(colour)} 0 2.5px, ${colour} 2.5px 5px)`;

/**
 * How full a bar is against its limit: used ÷ limit; nothing used is nought; something used against a limit of nought is
 * wholly over (infinite), drawn as all part-over with no tick (owner review, 1 Dec 2026).
 */
export const overShareOf = (usedMinor: number, limitMinor: number): number => {
  if (!Number.isFinite(usedMinor) || Number.isNaN(limitMinor) || usedMinor <= 0) return 0;
  // A limit of nought or below (caps above the take-home) is a limit of nought (owner re-review, 1 Dec 2026).
  return limitMinor > 0 ? usedMinor / limitMinor : Number.POSITIVE_INFINITY;
};
