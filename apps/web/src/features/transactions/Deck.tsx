import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { PageDots } from '../../ui/native';

/**
 * Charts as pages of one card, moved between by swiping sideways or by tapping a dot.
 *
 * A swipe is what the two charts already look like they want — a wallet card turned over — and the dots
 * are the only new furniture, so the card gains a second question without gaining a second switch.
 */
export function Deck({
  page,
  onPage,
  labels,
  frame = (pages) => pages,
  handle,
  bleed,
  children,
}: {
  page: number;
  onPage?: (page: number) => void;
  labels: string[];
  /** Wraps the pages but not the dots, so a tap on the chart never lands on a dot's own button. */
  frame?: (pages: ReactNode) => ReactNode;
  /**
   * The list under the card, opened and closed from the strip rather than from the chart. Given, the dots are drawn as
   * short bars and the current page's bar is the handle; the chart itself is left to its own taps.
   */
  handle?: DeckHandle;
  /**
   * How far the pages reach past the card's padding on each side, in px, when it is not the 12 px a `Card` has: Wallet's
   * box is a `Panel`, whose rows run edge to edge of it (`ROW_PAD_X`).
   */
  bleed?: number;
  children: ReactNode[];
}) {
  const deck = useRef<HTMLDivElement>(null);

  /*
   * Where a tapped dot is sliding the deck to. On the way there the scroll passes over the pages in between, and read as
   * a swipe it would turn the card back to each of them in turn: the page in view, and the long bar marking it, would
   * flicker back and forth under the finger that just chose. Arriving lets go of it, and so does the time running out.
   */
  const heading = useRef<{ to: number; until: number } | null>(null);

  // The scroll is the truth: a swipe and a tapped dot both end up here.
  const onScroll = () => {
    const box = deck.current;
    if (!box || box.clientWidth === 0) return;
    const at = Math.round(box.scrollLeft / box.clientWidth);
    if (heading.current) {
      if (at !== heading.current.to && Date.now() < heading.current.until) return;
      heading.current = null;
    }
    if (at !== page) onPage?.(at);
  };

  // A page can go away under the reader — the budget page is not there for money coming in — and the deck is moved to
  // wherever the page it was on now sits, without the slide a tap gets. Only when the pages change: during a swipe the
  // page moves under the finger, and jumping there would fight it.
  // A deck that opens on a later page (Cashflow coming back to a list filtered from Income page 2) starts there.
  useLayoutEffect(() => {
    const box = deck.current;
    if (page > 0 && box && box.clientWidth > 0) box.scrollTo({ left: page * box.clientWidth });
    // Only on arrival: afterwards the page follows the reader's swipe, and the effect below follows the pages.
  }, []);
  const pages = useRef(children.length);
  useLayoutEffect(() => {
    if (pages.current === children.length) return;
    pages.current = children.length;
    const box = deck.current;
    if (box && box.clientWidth > 0) box.scrollTo({ left: page * box.clientWidth });
  }, [page, children.length]);

  const go = (to: number) => {
    const box = deck.current;
    const until = Date.now() + 800;
    heading.current = { to, until };
    if (box) box.scrollTo({ left: to * box.clientWidth, behavior: 'smooth' });
    onPage?.(to);
    // Where the deck came to rest decides, once the slide is surely over: a swipe that ended while it was held is read.
    window.setTimeout(() => {
      if (heading.current?.until !== until) return;
      heading.current = null;
      const rest = deck.current;
      if (rest && rest.clientWidth > 0) onPage?.(Math.round(rest.scrollLeft / rest.clientWidth));
    }, 800);
  };

  return (
    <div>
      {frame(
        /*
         * `relative`: the deck is what anything absolutely placed on a page is placed against, so it scrolls and clips
         * with its page. Unpositioned, the bars' screen-reader line was placed against the page instead, and iOS WebKit
         * counted the third page's left edge as the page's width — Cashflow scrolled sideways onto blank ground.
         */
        <div
          ref={deck}
          onScroll={onScroll}
          className={`relative ${bleed === undefined ? '-mx-3' : ''} flex snap-x snap-mandatory overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden`}
          style={bleed === undefined ? undefined : { margin: `0 -${bleed}px` }}
          data-testid="chart-deck"
        >
          {children.map((child, index) => (
            // The charts are fixed in order, so their position is the only name they have.
            // biome-ignore lint/suspicious/noArrayIndexKey: the pages are positional
            <div key={index} className={`w-full shrink-0 snap-center ${bleed === undefined ? 'px-3' : ''}`} style={bleed === undefined ? undefined : { padding: `0 ${bleed}px` }}>
              {child}
            </div>
          ))}
        </div>,
      )}
      {/*
       * The dots' own strip, kept whether the deck has one page or two.
       *
       * The card's height must not depend on which question it is showing: a reader who turns from what the money going
       * out is made of to what the money coming in is made of would otherwise watch the list below jump up by the
       * height of a control that had quietly gone. So the strip is furniture — the dots are drawn in it when there are
       * two pages to choose between, and it is left empty when there is only one.
       */}
      <div className="mt-2 mb-2 h-[14px]">
        {handle ? (
          (labels.length > 1 || handle.what(page) !== undefined) && <PageHandle names={labels} index={page} onSelect={go} handle={handle} />
        ) : (
          labels.length > 1 && <PageDots names={labels} index={page} onSelect={go} label="Page" />
        )}
      </div>
    </div>
  );
}

export type DeckHandle = {
  /** Whether the page's list is showing. */
  open: boolean;
  onToggle: () => void;
  /** What a page's bar shows and hides, in a word or three ("categories"), or undefined where it has nothing to open. */
  what: (page: number) => string | undefined;
  /** Test ids for the handle, closed and open. */
  testIds?: { closed: string; open: string };
};

/**
 * The page dots and the list's handle as one control.
 *
 * Each page is a short bar; the page in view has the long dark one, the way a sheet's grabber reads as the thing to
 * take hold of. Tapping it opens or closes that page's list; tapping another bar turns to that page. A page with
 * nothing to open still draws its long bar, but it is only a marker. The strip is the dots' own 14px; each bar's
 * 44px-tall target spills above and below it.
 */
function PageHandle({ names, index, onSelect, handle }: { names: readonly string[]; index: number; onSelect: (index: number) => void; handle: DeckHandle }) {
  const count = names.length;
  return (
    <div role="group" aria-label="Page" data-testid="page-handle" className="flex h-[14px] items-center justify-center">
      {names.map((name, i) => {
        const active = i === index;
        const bar = (
          <span
            aria-hidden
            data-testid="page-bar"
            className="block h-[5px] rounded-full transition-[width,background-color] duration-200"
            style={{ width: active ? 30 : 10, background: active ? 'var(--ph-ink-3)' : 'var(--ph-chevron)' }}
          />
        );
        const place = `Page ${i + 1} of ${count}: ${name}`;
        const box = 'flex h-11 shrink-0 items-center justify-center px-[2.5px]';
        if (!active) {
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: names may repeat; position is the identity
            <button key={`${i}-${name}`} type="button" aria-label={place} onClick={() => onSelect(i)} className={`ph-focus ${box}`}>
              {bar}
            </button>
          );
        }
        const what = handle.what(i);
        if (what === undefined) {
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: names may repeat; position is the identity
            <span key={`${i}-${name}`} role="img" aria-label={place} aria-current="true" className={box}>
              {bar}
            </span>
          );
        }
        return (
          <button
            // biome-ignore lint/suspicious/noArrayIndexKey: names may repeat; position is the identity
            key={`${i}-${name}`}
            type="button"
            aria-current="true"
            aria-expanded={handle.open}
            aria-label={`${handle.open ? 'Hide' : 'Show'} ${what}`}
            data-testid={handle.testIds ? (handle.open ? handle.testIds.open : handle.testIds.closed) : undefined}
            onClick={handle.onToggle}
            className={`ph-focus cursor-pointer ${box}`}
          >
            {bar}
          </button>
        );
      })}
    </div>
  );
}
