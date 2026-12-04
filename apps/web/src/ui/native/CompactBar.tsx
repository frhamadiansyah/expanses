import { Link, type LinkProps } from '@tanstack/react-router';
import { Check, ChevronLeft } from 'lucide-react';
import { type ReactNode, type RefObject, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useBackStep } from '../../lib/back-trail';
import { cx } from '../index';
import type { CornerAction } from './title';

/** The compact bar's own height under the status bar: iOS's 44 pt navigation bar. */
const BAR = 44;

/**
 * The same question the observer answers, asked of a measured rectangle: is the title past the bar? Pinned, from
 * the moment it starts to move under the status bar; folded, once its last line is behind the compact bar.
 * Used when scrolling stops, because WebKit sometimes misses an observer callback during momentum or bounce.
 */
export function isPastBar(rect: { top: number; bottom: number }, inset: number, pinned: boolean): boolean {
  if (pinned) return rect.top < inset;
  const line = inset + BAR;
  return rect.bottom <= line && rect.top < line;
}

/**
 * Whether a title has scrolled under the status bar and the compact bar that stands in for it: the moment its
 * last line is behind the glass. Watched with an IntersectionObserver, never a scroll listener.
 *
 * Off inside a sheet — a sheet scrolls in a box of its own, and a bar over the whole screen would sit on top of
 * it — and off on a wide screen, where the title is a header rather than the header.
 */
export function useScrolledPast(ref: RefObject<HTMLElement | null>, enabled = true, pinned = false): boolean {
  const [past, setPast] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!enabled || !el || typeof IntersectionObserver === 'undefined') return;
    if (el.closest('[role="dialog"]')) return;
    if (window.matchMedia?.('(min-width: 768px)').matches) return;
    // The status bar's height is only known to CSS, so a probe as tall as it says what it is.
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;top:0;height:env(safe-area-inset-top);visibility:hidden;pointer-events:none';
    document.body.appendChild(probe);
    const inset = probe.offsetHeight;
    probe.remove();
    // Pinned, the bar is the title itself held in place, so it takes over the moment the title starts to move;
    // folded, it waits until the big title is gone under the bar.
    const observer = pinned
      ? new IntersectionObserver(([entry]) => setPast(entry ? entry.intersectionRatio < 1 && entry.boundingClientRect.top < inset : false), {
          rootMargin: `-${inset}px 0px 0px 0px`,
          threshold: [0, 1],
        })
      : new IntersectionObserver(([entry]) => setPast(entry ? !entry.isIntersecting && entry.boundingClientRect.top < inset + BAR : false), {
          rootMargin: `-${inset + BAR}px 0px 0px 0px`,
        });
    observer.observe(el);
    // The observer can miss a callback when the page bounces back to the top, leaving the bar up beside the big
    // title. So when scrolling stops, the title is measured again and `past` set from what is really on screen.
    let timer: number | undefined;
    const recheck = () => setPast(isPastBar(el.getBoundingClientRect(), inset, pinned));
    const settle = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(recheck, 120);
    };
    const hasScrollEnd = 'onscrollend' in window;
    window.addEventListener('scrollend', recheck);
    if (!hasScrollEnd) window.addEventListener('scroll', settle, { passive: true });
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
      window.removeEventListener('scrollend', recheck);
      window.removeEventListener('scroll', settle);
      setPast(false);
    };
  }, [ref, enabled, pinned]);
  // While the bar is up it carries the status bar's glass itself, so the shell's strip stands down.
  useEffect(() => {
    if (!past) return;
    document.documentElement.dataset.compactBar = '';
    return () => {
      delete document.documentElement.dataset.compactBar;
    };
  }, [past]);
  return past;
}

/**
 * The bar a page's big title folds into once it scrolls under the clock: glass over the status bar and 44 pt
 * under it, the page's name small and centred, and its corner actions as plain glyphs — option C of the
 * large-title mockup. A pushed page keeps its way back at the left.
 *
 * Hidden from assistive tech: every control on it is a second copy of one in the title, which is still on the
 * page, so a screen reader meets each action once.
 */
export function CompactBar({
  title,
  back,
  onBack,
  backTo,
  backParams,
  backSearch,
  backReplace,
  actions,
  overflow,
}: {
  title: string;
  back?: string;
  onBack?: () => void;
  backTo?: LinkProps['to'];
  backParams?: LinkProps['params'];
  backSearch?: LinkProps['search'];
  backReplace?: boolean;
  actions: CornerAction[];
  overflow: CornerAction[];
}) {
  const [menu, setMenu] = useState<CornerAction[] | null>(null);
  const stepBack = useBackStep(backTo, backParams, backSearch);
  const plain = 'flex h-[44px] min-w-[36px] items-center justify-center text-[var(--ph-ink)] disabled:opacity-40';
  const glyph = (action: CornerAction): ReactNode => action.glyph;
  const tap = (action: CornerAction) => {
    if (action.menu) setMenu((was) => (was === action.menu ? null : (action.menu ?? null)));
    else action.run?.();
  };
  const button = (action: CornerAction) =>
    action.to && !action.menu ? (
      <Link key={action.key} to={action.to} params={action.params} search={action.search} tabIndex={-1} className={plain}>
        {glyph(action)}
      </Link>
    ) : (
      <button key={action.key} type="button" tabIndex={-1} disabled={action.disabled} onClick={() => tap(action)} className={plain}>
        {glyph(action)}
      </button>
    );
  return createPortal(
    <div
      aria-hidden
      className="ph-edge-glass pointer-events-none fixed inset-x-0 top-0 z-[29] md:hidden"
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingLeft: 'env(safe-area-inset-left)',
        paddingRight: 'env(safe-area-inset-right)',
      }}
    >
      <div className="pointer-events-auto relative flex items-center gap-2 px-3" style={{ height: BAR }}>
        <div className="flex flex-1 items-center">
          {back &&
            (backTo ? (
              <Link to={backTo} params={backParams} search={backSearch} replace={backReplace} onClick={stepBack} tabIndex={-1} className={plain}>
                <ChevronLeft size={24} aria-hidden />
              </Link>
            ) : (
              <button type="button" tabIndex={-1} onClick={onBack} className={plain}>
                <ChevronLeft size={24} aria-hidden />
              </button>
            ))}
        </div>
        <span className="min-w-0 max-w-[55%] truncate text-center text-body font-semibold text-[var(--ph-ink)]">{title}</span>
        <div className="flex flex-1 items-center justify-end gap-1">
          {/* A capsule's halves are plain glyphs here like every other corner: the bar draws no fills. */}
          {actions.flatMap((action) => action.group ?? [action]).map(button)}
          {overflow.length > 0 &&
            button({
              key: 'more',
              label: 'More',
              glyph: <span className="text-body leading-none">⋯</span>,
              menu: overflow,
            })}
        </div>
        {menu && (
          <>
            <span className="fixed inset-0" onClick={() => setMenu(null)} role="presentation" />
            <span className="absolute top-full right-3 mt-[4px] block w-max max-w-[calc(100vw-32px)] overflow-hidden rounded-2xl bg-[var(--ph-surface)] shadow-xl ring-1 ring-[var(--ph-hair)]">
              {/* A choice's heading is the title's copy's to draw; here its choices stand as plain lines. */}
              {menu.flatMap((item) => item.choices ?? [item]).map((item) => {
                const line = (
                  <>
                    {item.glyph ? (
                      <span className={cx('flex shrink-0 items-center', item.destructive ? 'text-[var(--ph-alarm)]' : 'text-[var(--ph-ink-3)]')}>
                        {item.glyph}
                      </span>
                    ) : null}
                    <span className="flex-1">
                      <span className="block">{item.label}</span>
                      {item.detail && <span className="block max-w-[240px] text-footnote leading-[16px] whitespace-normal text-[var(--ph-ink-3)]">{item.detail}</span>}
                    </span>
                    {item.checked !== undefined && <Check size={16} aria-hidden className={cx('shrink-0', item.checked ? 'text-[var(--ph-ink)]' : 'invisible')} />}
                  </>
                );
                const cls = cx(
                  'flex min-h-12 w-full items-center gap-3 px-4 text-left text-subheadline whitespace-nowrap',
                  item.destructive ? 'text-[var(--ph-alarm)]' : 'text-[var(--ph-ink)]',
                );
                return item.to ? (
                  <Link
                    key={item.key}
                    to={item.to}
                    params={item.params}
                    search={item.search}
                    tabIndex={-1}
                    onClick={() => setMenu(null)}
                    className={cls}
                  >
                    {line}
                  </Link>
                ) : (
                  <button
                    key={item.key}
                    type="button"
                    tabIndex={-1}
                    onClick={() => {
                      setMenu(null);
                      item.run?.();
                    }}
                    className={cls}
                  >
                    {line}
                  </button>
                );
              })}
            </span>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

/**
 * A section's title held where it stands: once the page moves, a copy of the title row — the same 30 px name at
 * the left and the same round corner buttons at the right, in the same places — is pinned over the page on glass,
 * so nothing in the header shrinks or shifts as the page scrolls under it. The corner buttons it draws are the
 * caller's, so they open what they always open.
 */
export function PinnedTitleBar({ children, live = false }: { children: ReactNode; live?: boolean }) {
  return createPortal(
    <div
      // A copy of the title row, hidden from a screen reader — unless it is the one live row, holding a field being typed in.
      aria-hidden={live ? undefined : true}
      className="ph-edge-glass pointer-events-none fixed inset-x-0 top-0 z-[29] md:hidden"
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingLeft: 'env(safe-area-inset-left)',
        paddingRight: 'env(safe-area-inset-right)',
      }}
    >
      <div className="pointer-events-auto mx-auto max-w-4xl px-4 pb-[8px]">{children}</div>
    </div>,
    document.body,
  );
}
