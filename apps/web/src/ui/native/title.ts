/**
 * What a large title's corner does with more actions than it has corners.
 *
 * Two circular buttons is the iOS limit on the right of a title, and the app today answers that pressure by
 * turning actions into underlined text links until the header is a sentence. The rule instead: the corner holds
 * two buttons, and when there are more than two to hold, the second of them becomes a `…`.
 */

import type { LinkProps } from '@tanstack/react-router';
import type { ReactNode } from 'react';

export interface CornerAction {
  key: string;
  /** The accessible name. Corner buttons carry a glyph, never a word, so this is all a screen reader gets. */
  label: string;
  /** What a screen reader says for a ⋯ menu line when the words shown are shorter than the whole name. */
  name?: string;
  destructive?: boolean;
  /** The glyph inside the circle. A corner button never carries a word — that is what the `…` menu is for. */
  glyph?: ReactNode;
  run?: () => void;
  /** True while the action cannot be taken: the corner dims and refuses, instead of failing when it is tapped. */
  disabled?: boolean;
  /** A quiet second line under a ⋯ menu line — why a greyed line cannot be taken. Menu lines only. */
  detail?: string;
  /**
   * The action is a switch rather than a journey: search and filters, which stay on until they are turned off. Drawn
   * filled, and carried as `aria-pressed`, so the corner says what state it is in and not only what it does.
   */
  pressed?: boolean;
  /** Drawn in the grey fill rather than the corner white (the Budget page's 1 | 12 switch, owner 3 Dec 2026). */
  grey?: boolean;
  /** The action opens something: carried as `aria-expanded`, for the corner that is a menu in disguise. */
  expanded?: boolean;
  /**
   * The action is one of a set a menu chooses between — a view, a sort — rather than something done: drawn as a
   * `menuitemradio`, ticked while it is the one in force. Menu lines only; set on every line of such a menu.
   */
  checked?: boolean;
  /**
   * Where the action goes, when it goes somewhere.
   *
   * An action that is a journey is drawn as a link, so a desktop keeps the middle-click and the new tab it has
   * today. `run` is for the actions that do something instead; an action gives one or the other, never both.
   */
  to?: LinkProps['to'];
  params?: LinkProps['params'];
  search?: LinkProps['search'];
  /**
   * The action is a choice between several: the corner opens this list, drawn exactly as the `…` menu is, and
   * neither `run` nor `to` is used. For a + that cannot know which of two things is meant — where the phone, showing
   * one of the two, gives a plain action instead.
   */
  menu?: CornerAction[];
  /**
   * The action is a capsule of buttons rather than one: drawn as a single rounded pill, the corner's height and fill,
   * with a hairline between its halves — as iOS 26 joins two related buttons in a bar. Each one in it is its own
   * button (or menu, or link), with its own name and focus; the capsule takes one corner slot. Its own `label` names
   * the group for a screen reader.
   */
  group?: CornerAction[];
  /**
   * A menu line that is a choice between several: drawn as a heading line with its name and the one in force, and its
   * choices under it, each a `menuitemradio` ticked while it is in force (`checked`). Menu lines only; the line itself
   * is not a button.
   */
  choices?: CornerAction[];
  /** A hook for tests, on the corner's button. */
  testId?: string;
}

/** Two buttons on the right, counting the `…` itself. */
export const CORNER_MAX = 2;

export interface CornerPlan {
  /** Drawn as circular buttons, in order. */
  inline: CornerAction[];
  /** Behind the `…`. Empty when everything fitted, in which case no `…` is drawn at all. */
  overflow: CornerAction[];
}

/**
 * Split actions into the ones with a corner of their own and the ones behind the `…`.
 *
 * The `…` occupies one of the `max` slots, so three actions become one button and a menu of two — not two
 * buttons and a menu, which would be three buttons on a phone's right corner.
 */
export function planCornerActions(actions: readonly CornerAction[], max = CORNER_MAX): CornerPlan {
  if (actions.length <= max) return { inline: [...actions], overflow: [] };
  return { inline: actions.slice(0, max - 1), overflow: actions.slice(max - 1) };
}

/** How many lines a corner menu draws: a choice line is its heading and each of its choices. */
export function menuLineCount(actions: readonly CornerAction[]): number {
  return actions.reduce((count, action) => count + 1 + (action.choices?.length ?? 0), 0);
}

/**
 * How many characters a 34 px bold large title holds on one line of a 390 pt phone, gutters taken off.
 *
 * Scaled from the measure taken at 30 px semibold, where the 358 px column held about twenty of the app's own letters:
 * at Apple's 34 px bold (owner, 28 Nov 2026, 5b) it holds about seventeen.
 */
export const LARGE_TITLE_FITS = 17;

/**
 * Whether a one-line large title steps down a size to keep its name whole.
 *
 * A name a person typed — "BCA KrisFlyer Visa Signature" — is the one thing on the screen that must be read whole,
 * and at 34 px it breaks across two lines on a phone. iOS keeps a large title to one line, so a long one steps
 * down to 24 px (the old 30-to-22 step, scaled), which holds it; anything longer still is cut with an ellipsis rather than wrapped, and the whole
 * name stays the heading's accessible name and its tooltip.
 */
export function titleSteps(title: string): boolean {
  return title.length > LARGE_TITLE_FITS;
}
