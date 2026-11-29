import { formatMinor } from '@expanses/core';
import { type LucideIcon, X } from 'lucide-react';
import { Fragment } from 'react';
import { cx } from '../../ui';
import type { ShareSegment } from './ShareBar';
import { squarify, type TreemapBox } from './treemap';

/** The space the boxes are laid out in: a little wider than tall, so the largest share reads as a slab, not a strip. */
const WIDE = 100;
const TALL = 82;

/**
 * The segment colours too pale to carry white words: on these the box writes in the ink instead. Literal colours, like
 * the white, because both sit on a colour that is the same in either theme.
 */
const PALE = new Set(['bg-rose-300', 'bg-amber-500', 'bg-slate-400']);

/** A share as it is written in a box: whole per cent, and "<1%" for one too small to round to anything. */
function percent(minor: number, totalMinor: number): string {
  const share = (minor / totalMinor) * 100;
  return share < 1 ? '<1%' : `${Math.round(share)}%`;
}

/** One box: its drawing and share at the top, its name and amount at the bottom, as much of that as its size has room for. */
function BoxFace({
  segment,
  currency,
  share,
  Glyph,
  w,
  h,
  faded,
  within,
  room = false,
}: {
  segment: ShareSegment;
  currency: string;
  share: string;
  Glyph: LucideIcon;
  w: number;
  h: number;
  faded: boolean;
  /**
   * A part drawn inside its section's own box: no colour or corners of its own — the section's colour shows through,
   * lightened by `shade` (0 the section's own colour, more is paler) — so it reads as a part of that section, not a
   * section beside it. `parent` decides the words' colour, as the section's colour is what they sit on.
   */
  within?: { shade: number; parent: ShareSegment };
  /** The box's top right corner holds the picked box's ✕: its share steps left of it. */
  room?: boolean;
}) {
  // Measured against the space, not the screen: a box under a quarter of the width has no room for a name.
  const words = w >= 24 && h >= 22;
  const marks = w >= 11 && h >= 14;
  const pale = PALE.has((within?.parent ?? segment).className ?? '');
  return (
    <span
      className={cx(
        // White as a literal: the kit's `white` is the surface, which turns near-black at night, and these words sit on
        // a colour in both themes. The sheen over the colour is the same light either way.
        'flex h-full w-full flex-col justify-between overflow-hidden p-2 text-left transition-opacity',
        within ? '' : cx('rounded-[10px] bg-linear-to-b from-[#ffffff33] to-[#ffffff00]', segment.className),
        pale ? 'text-[#1c1c1e]' : 'text-[#ffffff]',
        faded && 'opacity-35',
      )}
      style={within ? { backgroundColor: `rgb(255 255 255 / ${within.shade})`, boxShadow: 'inset 0 0 0 0.5px rgb(255 255 255 / 0.6)' } : undefined}
    >
      {marks && (
        <span className="flex items-start justify-between gap-1 text-footnote leading-[14px] font-semibold">
          <Glyph size={16} strokeWidth={2.2} aria-hidden className="shrink-0" />
          {words && <span className={cx('tabular', room && 'mr-[18px]')}>{share}</span>}
        </span>
      )}
      {words && (
        <span className="block min-w-0">
          <span className="block truncate text-footnote leading-[15px] font-semibold opacity-95">{segment.label}</span>
          <span className="tabular block truncate text-footnote leading-[17px] font-bold">{formatMinor(segment.minor, currency)}</span>
        </span>
      )}
    </span>
  );
}

/**
 * What one picked box is made of, drawn inside that box: Investments as listed shares, mutual funds and government
 * bonds, in the space Investments already had, so the chart keeps its shape and only that box gains detail.
 */
export interface InnerBoxes {
  /** The box they are drawn in. */
  key: string;
  segments: readonly ShareSegment[];
  iconOf: (key: string) => LucideIcon;
  picked: string | null;
  onPick: (key: string | null) => void;
}

/**
 * What a total is made of, drawn as boxes: one per segment, sized by its share and kept as square as the shares allow.
 *
 * Each box names itself — its drawing and share at the top, its name and amount at the bottom — so the colour key a
 * thin bar needed has nothing left to explain. A box too small for words keeps its colour and drawing, and a box too
 * small for those still answers a tap. A tap picks the segment, for the list below to narrow to; the boxes not picked
 * step back, and the picked one — tapped again, or its ✕ in the corner — lets go (owner, 27 Nov: no "Show all" above
 * the list). A picked box with parts of its own (`inner`) is divided into
 * them where it stands, each part a box to pick in turn, its share still a share of the whole — so every box on the
 * chart adds up to a hundred, divided or not.
 */
export function ShareBoxes({
  segments,
  totalMinor,
  currency: code,
  iconOf,
  picked,
  onPick,
  inner,
}: {
  segments: readonly ShareSegment[];
  totalMinor: number;
  currency: string;
  iconOf: (key: string) => LucideIcon;
  picked: string | null;
  onPick: (key: string | null) => void;
  inner?: InnerBoxes | null;
}) {
  const shown = segments.filter((segment) => segment.minor > 0);
  const boxes = squarify(
    shown.map((segment) => segment.minor),
    WIDE,
    TALL,
  );
  if (totalMinor <= 0 || boxes.length === 0) return null;
  // A pick whose box is gone (paid off, moved below nought) picks nothing, rather than fading every box there is.
  const active = shown.some((segment) => segment.key === picked) ? picked : null;
  const place = (box: TreemapBox, w: number, h: number) => ({ left: `${(box.x / w) * 100}%`, top: `${(box.y / h) * 100}%`, width: `${(box.w / w) * 100}%`, height: `${(box.h / h) * 100}%` });
  /*
   * The picked box's way out: an 18 px grey ✕ in its top right corner, a button of its own beside the box (a button in a
   * button is not one), over the box's own corner. It lets go of the whole pick, a part picked inside it too.
   */
  const clear = (box: TreemapBox, segment: ShareSegment) => (
    <button
      type="button"
      aria-label="Show all"
      title={`Show all, not only ${segment.label}`}
      onClick={() => onPick(null)}
      data-testid="share-box-clear"
      className="ph-focus absolute z-[1] flex h-[18px] w-[18px] items-center justify-center rounded-full bg-[#e4e4e9] text-[#3c3c43]"
      style={{ top: `calc(${(box.y / TALL) * 100}% + 8px)`, right: `calc(${100 - ((box.x + box.w) / WIDE) * 100}% + 8px)` }}
    >
      <X size={11} strokeWidth={2.75} aria-hidden />
    </button>
  );
  return (
    <div role="group" aria-label="What the total is made of. Tap a part to show only it below." className="relative w-full" style={{ aspectRatio: `${WIDE} / ${TALL}` }} data-testid="share-boxes">
      {shown.map((segment, index) => {
        const box = boxes[index]!;
        const share = percent(segment.minor, totalMinor);
        const on = active === segment.key;
        const parts = on && inner && inner.key === segment.key ? inner.segments.filter((part) => part.minor > 0) : [];
        const partBoxes = parts.length > 1 ? squarify(parts.map((part) => part.minor), box.w, box.h) : [];
        if (partBoxes.length > 1) {
          const partActive = parts.some((part) => part.key === inner!.picked) ? inner!.picked : null;
          // The largest part in the section's own colour, each smaller one a step paler: shades of one colour.
          const rank = new Map([...parts].sort((a, b) => b.minor - a.minor).map((part, at) => [part.key, at]));
          const SHADES = [0, 0.18, 0.32, 0.44, 0.54, 0.62, 0.68, 0.74];
          // The part in the section's top right corner is the one the ✕ sits over.
          const corner = partBoxes.findIndex((part) => part.y < 1e-6 && Math.abs(part.x + part.w - box.w) < 1e-6);
          return (
            <Fragment key={segment.key}>
              <div
                role="group"
                aria-label={`${segment.label}, ${formatMinor(segment.minor, code)}, ${share}, by kind`}
                data-testid={`share-box-${segment.key}`}
                data-open="true"
                className="absolute p-[1.5px]"
                style={place(box, WIDE, TALL)}
              >
                {/* The section's own box, whole: its colour and corners, the parts divided inside it. */}
                <div className={cx('relative h-full w-full overflow-hidden rounded-[10px] bg-linear-to-b from-[#ffffff33] to-[#ffffff00]', segment.className)}>
                {parts.map((part, at) => {
                  const partBox = partBoxes[at]!;
                  const partOn = partActive === part.key;
                  const partShare = percent(part.minor, totalMinor);
                  return (
                    <button
                      key={part.key}
                      type="button"
                      aria-pressed={partOn}
                      aria-label={`${part.label}, ${formatMinor(part.minor, code)}, ${partShare}`}
                      title={`${part.label}: ${formatMinor(part.minor, code)}`}
                      onClick={() => inner!.onPick(partOn ? null : part.key)}
                      data-testid={`share-box-${part.key}`}
                      className="ph-focus-inset absolute"
                      style={place(partBox, box.w, box.h)}
                    >
                      <BoxFace
                        segment={part}
                        currency={code}
                        share={partShare}
                        Glyph={inner!.iconOf(part.key)}
                        w={partBox.w}
                        h={partBox.h}
                        faded={partActive !== null && !partOn}
                        within={{ shade: SHADES[Math.min(rank.get(part.key) ?? 0, SHADES.length - 1)]!, parent: segment }}
                        room={at === corner}
                      />
                    </button>
                  );
                })}
                </div>
              </div>
              {clear(box, segment)}
            </Fragment>
          );
        }
        return (
          <Fragment key={segment.key}>
            <button
              type="button"
              aria-pressed={on}
              aria-label={`${segment.label}, ${formatMinor(segment.minor, code)}, ${share}`}
              title={`${segment.label}: ${formatMinor(segment.minor, code)}`}
              onClick={() => onPick(on ? null : segment.key)}
              data-testid={`share-box-${segment.key}`}
              className="ph-focus absolute p-[1.5px]"
              style={place(box, WIDE, TALL)}
            >
              <BoxFace segment={segment} currency={code} share={share} Glyph={iconOf(segment.key)} w={box.w} h={box.h} faded={active !== null && !on} room={on} />
            </button>
            {on && clear(box, segment)}
          </Fragment>
        );
      })}
    </div>
  );
}
