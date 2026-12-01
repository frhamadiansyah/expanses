import { CATEGORY_PALETTES } from '@expanses/core';
import { Check } from 'lucide-react';
import { InsetGroup, InsetRow, PushedTitle, SCREEN } from '../../ui/native';
import { setCategoryPalette, useCategoryLook } from './palette-choice';

/** How many of a palette's colours its row shows: the ones a month's ring mostly draws. */
const STRIP = 11;

/**
 * Settings › Categories › Colours (owner, 28 Nov 2026): which palette the categories are drawn in, on this device. Each
 * row is a palette — its name and its first colours — with ✓ on the one in use; a tap draws every category in it at once.
 */
export function ColoursPage() {
  const look = useCategoryLook();
  return (
    <div className={SCREEN}>
      <PushedTitle title="Colours" back="Categories" backTo="/categories" />
      <InsetGroup>
        {CATEGORY_PALETTES.map((palette) => {
          const chosen = palette.id === look.palette;
          const colours = look.dark ? palette.dark : palette.light;
          return (
            <InsetRow
              key={palette.id}
              testId={`palette-${palette.id}`}
              label={palette.name}
              title={palette.name}
              plain
              chevron={false}
              value={chosen ? <Check size={18} aria-label="Chosen" data-testid="palette-ticked" className="text-[var(--ph-ink)]" /> : undefined}
              below={
                <span aria-hidden className="flex gap-[3px]">
                  {colours.slice(0, STRIP).map((colour) => (
                    <i key={colour} className="block h-[13px] flex-1 rounded-[3px]" style={{ background: colour }} />
                  ))}
                </span>
              }
              onClick={() => setCategoryPalette(palette.id)}
            />
          );
        })}
      </InsetGroup>
    </div>
  );
}
