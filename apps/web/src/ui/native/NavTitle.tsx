import { Link, type LinkProps, useNavigate } from '@tanstack/react-router';
import { Check, ChevronLeft, MoreHorizontal, X } from 'lucide-react';
import { Fragment, type MouseEvent, type ReactNode, useContext, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useEscape } from '../../app/use-escape';
import { useBackStep } from '../../lib/back-trail';
import { usePhone, useSideways } from '../../app/use-phone';
import { cx } from '../index';
import { type CornerAction, menuLineCount, planCornerActions, titleSteps } from './title';
import { TAP } from './metrics';
import { type FormPanel, FormPanelContext } from './form-panel-context';
import { PANEL_ROUND, PANEL_SUBTITLE, PANEL_TITLE } from './panel-frame';
import { CompactBar, PinnedTitleBar, useScrolledPast } from './CompactBar';

/**
 * Primitive 3: the large title, and the corner buttons beside it.
 *
 * 30 px / 600, the way back as a round ‹ in the corner row above it, and actions as circular 44 pt buttons — never a dark
 * rectangle, never an underlined text link. The two things the app does today in place of this are exactly the
 * two things this refuses to draw.
 *
 * The weight is the one Cashflow's header has carried since before the kit: one title face across the app, and
 * the screen most looked at is not the exception to it.
 */

/**
 * A circular 44 pt corner button: white, glyph in the ink, standing on the page's own ground with no edge of its own
 * beyond the fill — the same one step a list box takes. The one shape every screen's actions take.
 *
 * An action that goes somewhere is drawn as a real link rather than a button that navigates, so a desktop keeps
 * its middle-click and its "open in a new tab" — the shape is the same either way, and the reach is not taken
 * away to get it.
 */
export function CornerButton({
  label,
  onClick,
  to,
  params,
  search,
  replace,
  onLinkClick,
  children,
  destructive = false,
  disabled = false,
  pressed,
  expanded,
  className,
  testId,
  size = 44,
  grey = false,
  bare = false,
}: {
  /** The round's width, 44 by default; a row inside a box takes a 30 one. */
  size?: number;
  /** Drawn in the grey fill rather than the corner white, for a button standing on a white box. */
  grey?: boolean;
  /** No fill of its own: one half of a capsule (`CornerCapsule`), which is the fill. */
  bare?: boolean;
  label: string;
  onClick?: () => void;
  to?: LinkProps['to'];
  params?: LinkProps['params'];
  search?: LinkProps['search'];
  /** The link takes this page's place in the history rather than adding a step after it. */
  replace?: boolean;
  /** Heard before the link goes: a way back that steps back through the history prevents the link (`useBackStep`). */
  onLinkClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
  children: ReactNode;
  destructive?: boolean;
  /** An action that cannot work yet says so by being dimmed and refusing the tap, rather than by explaining after. */
  disabled?: boolean;
  /** A switch that is on: filled with the ink, as the segmented control's chosen segment is its track's opposite. */
  pressed?: boolean;
  /** The action opens something, and says whether it is open. */
  expanded?: boolean;
  className?: string;
  testId?: string;
}) {
  const shell = cx(
    'ph-focus flex shrink-0 items-center justify-center rounded-full',
    pressed ? 'bg-[var(--ph-ink)] text-[var(--ph-surface)]' : bare ? (destructive ? 'text-[var(--ph-alarm)]' : 'text-[var(--ph-ink)]') : destructive ? 'bg-[var(--ph-corner)] text-[var(--ph-alarm)]' : grey ? 'bg-[var(--ph-fill)] text-[var(--ph-ink)]' : 'bg-[var(--ph-corner)] text-[var(--ph-ink)]',
    disabled && 'opacity-40',
    className,
  );
  if (to && !disabled) {
    return (
      <Link to={to} params={params} search={search} replace={replace} onClick={onLinkClick} aria-label={label} data-testid={testId} className={shell} style={{ width: size, height: size }}>
        {children}
      </Link>
    );
  }
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-pressed={pressed} aria-expanded={expanded} aria-label={label} data-testid={testId} className={shell} style={{ width: size, height: size }}>
      {children}
    </button>
  );
}

/**
 * The `…` and what hides behind it.
 *
 * Escape goes through the app's own `useEscape` stack, which answers the innermost thing open and nothing
 * else — so a menu opened over a sheet closes the menu and leaves the sheet, and no second `document`
 * listener is added to argue about it.
 */
export function OverflowMenu({ actions }: { actions: CornerAction[] }) {
  return <CornerMenu label="More" glyph={<MoreHorizontal size={20} aria-hidden />} actions={actions} />;
}

/**
 * A line in a corner menu, drawn as Cashflow's ⋯ menu draws Lend & borrow: its glyph first, small and quiet (in alarm
 * when the action is destructive), then its words.
 */
function MenuLine({ action }: { action: CornerAction }) {
  return (
    <>
      {action.glyph ? (
        <span className={cx('flex shrink-0 items-center', action.destructive ? 'text-[var(--ph-alarm)]' : 'text-[var(--ph-ink-3)]')} aria-hidden>
          {action.glyph}
        </span>
      ) : null}
      <span className="flex-1">
        <span className="block">{action.label}</span>
        {action.detail && <span className="block max-w-[240px] text-footnote leading-[16px] whitespace-normal text-[var(--ph-ink-3)]">{action.detail}</span>}
      </span>
      {/* The tick of a choice in force, trailing, as a native menu ticks the one of several that is on. */}
      {action.checked !== undefined && <Check size={16} aria-hidden className={cx('shrink-0', action.checked ? 'text-[var(--ph-ink)]' : 'invisible')} />}
    </>
  );
}

/**
 * A corner button that opens a list of actions. The `…` is one; a + that offers two things to add is another.
 * One drawing for both, so a menu in the corner never looks two ways.
 */
export function CornerMenu({
  label,
  glyph,
  actions,
  size,
  grey,
  bare,
  float = false,
}: {
  label: string;
  glyph: ReactNode;
  actions: CornerAction[];
  size?: number;
  grey?: boolean;
  /** One half of a capsule: no fill of its own. */
  bare?: boolean;
  /** Drawn on the body under the button, for a button inside a box that clips what hangs from it. */
  float?: boolean;
}) {
  const [open, setOpen] = useState(false);
  // Where the menu hangs: under the button's own corner, read as the menu opens.
  // Set only for a button in the pinned bar (see below); everywhere else the menu hangs from the button itself.
  const [at, setAt] = useState<{ top?: number; bottom?: number; right: number } | null>(null);
  const anchor = useRef<HTMLSpanElement>(null);
  useEscape(() => setOpen(false), open);
  const toggle = () => {
    if (!open) {
      const node = anchor.current;
      const rect = node && (float || node.closest('.ph-edge-glass')) ? node.getBoundingClientRect() : null;
      // Hung above the button instead when the lines would run off the bottom of the screen.
      const high = rect && rect.bottom + 6 + menuLineCount(actions) * 48 + 8 > window.innerHeight;
      setAt(rect ? { ...(high ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }), right: Math.max(16, window.innerWidth - rect.right) } : null);
    }
    setOpen((was) => !was);
  };
  /** One line of the menu; a choice's line is indented to the words of the lines that carry a glyph. */
  const menuItem = (action: CornerAction, indent: boolean) => {
    const item = cx(
      'ph-focus-inset flex min-h-12 w-full items-center gap-3 py-2 pr-4 text-left text-subheadline whitespace-nowrap',
      indent ? 'pl-[46px]' : 'pl-4',
      action.disabled ? 'text-[var(--ph-ink-3)]' : action.destructive ? 'text-[var(--ph-alarm)]' : 'text-[var(--ph-ink)]',
    );
    // An action that is a journey stays a link behind the `…` too, for the same reason it does in the corner.
    return action.to ? (
      <Link
        key={action.key}
        role="menuitem"
        aria-label={action.name}
        to={action.to}
        params={action.params}
        search={action.search}
        onClick={() => setOpen(false)}
        className={item}
      >
        <MenuLine action={action} />
      </Link>
    ) : (
      <button
        key={action.key}
        type="button"
        // A choice between several is a radio line, and says which one is in force.
        role={action.checked === undefined ? 'menuitem' : 'menuitemradio'}
        aria-checked={action.checked}
        aria-label={action.name}
        disabled={action.disabled}
        aria-disabled={action.disabled}
        onClick={() => {
          setOpen(false);
          action.run?.();
        }}
        className={item}
      >
        <MenuLine action={action} />
      </button>
    );
  };
  return (
    <span className="relative" ref={anchor}>
      <CornerButton label={label} onClick={toggle} expanded={open} size={size} grey={grey} bare={bare}>
        {glyph}
      </CornerButton>
      {/*
       * Scrolled past the title, the corner lives in the pinned bar's copy of the row, whose glass fades to nothing a
       * few pixels under it — a menu hanging there was masked away with it. From there the menu is drawn on the body,
       * fixed under the button; anywhere else it hangs from the button, inside the page it belongs to.
       */}
      {open && (at ? (body: ReactNode) => createPortal(body, document.body) : (body: ReactNode) => body)(
        <>
          {/* A tap anywhere else puts the menu away, the way a tap outside a sheet does. */}
          <span className={cx('fixed inset-0', at ? 'z-[40]' : 'z-10')} onClick={() => setOpen(false)} role="presentation" />
          <span
            role="menu"
            aria-label={label}
            style={at ? { top: at.top, bottom: at.bottom, right: at.right } : undefined}
            className={cx(
              'block w-max max-w-[calc(100vw-32px)] overflow-hidden rounded-2xl bg-[var(--ph-surface)] shadow-xl ring-1 ring-[var(--ph-hair)]',
              at ? 'fixed z-[41]' : 'absolute right-0 z-20 mt-[6px]',
            )}
          >
            {actions.map((action) =>
              action.choices ? (
                /*
                 * A choice between several, as a native menu draws an inline section: a heading line with its name and
                 * the one in force, its choices under it, indented to the other lines' words, the one in force ticked,
                 * and a band of the page's ground closing the section off from the lines after it.
                 */
                <span key={action.key} role="group" aria-label={action.label} className="block">
                  <span aria-hidden className="flex min-h-12 items-center justify-between gap-6 px-4 py-2 text-subheadline whitespace-nowrap text-[var(--ph-ink)]">
                    <span>{action.label}</span>
                    <span className="text-[var(--ph-ink-3)]">{action.choices.find((choice) => choice.checked)?.label}</span>
                  </span>
                  {action.choices.map((choice) => menuItem(choice, true))}
                  <span aria-hidden className="block h-[7px] bg-[var(--ph-ground)]" />
                </span>
              ) : (
                menuItem(action, false)
              ),
            )}
          </span>
        </>,
      )}
    </span>
  );
}

/**
 * One corner action as the title draws it: a round button, a round button opening a menu, or a capsule of them.
 * `bare` draws it without a fill of its own, as one half of a capsule.
 */
function Corner({ action, bare = false }: { action: CornerAction; bare?: boolean }) {
  if (action.group) return <CornerCapsule label={action.label} actions={action.group} testId={action.testId} />;
  if (action.menu) return <CornerMenu label={action.label} glyph={action.glyph} actions={action.menu} bare={bare} />;
  return (
    <CornerButton
      label={action.label}
      to={action.to}
      params={action.params}
      search={action.search}
      onClick={action.to ? undefined : () => action.run?.()}
      destructive={action.destructive}
      disabled={action.disabled}
      pressed={action.pressed}
      expanded={action.expanded}
      grey={action.grey}
      testId={action.testId}
      bare={bare}
    >
      {action.glyph}
    </CornerButton>
  );
}

/**
 * Two (or more) corner actions joined in one capsule, as iOS 26 draws related buttons in a bar: a single rounded pill
 * the height and fill of a round corner button, a hairline between its halves, and each half its own button with its
 * own name and focus ring. A switch that is on keeps its own filled round inside the pill.
 */
export function CornerCapsule({ label, actions, testId }: { label: string; actions: CornerAction[]; testId?: string }) {
  return (
    <div role="group" aria-label={label} data-testid={testId} className="flex shrink-0 items-center rounded-full bg-[var(--ph-corner)]" style={{ height: TAP }}>
      {actions.map((action, index) => (
        <Fragment key={action.key}>
          {index > 0 && <span aria-hidden data-testid="capsule-hairline" className="h-[18px] w-px shrink-0 bg-[var(--ph-chevron)]" />}
          <Corner action={action} bare />
        </Fragment>
      ))}
    </div>
  );
}

/**
 * A screen's title block: where back goes, the title, and at most two corner buttons.
 *
 * A screen with a way back is a subpage, and every subpage reads one way: the round ‹, its name in the middle of the
 * same row and its corners at the right — `PushedTitle`, as Points and a bill already draw it — with any subtitle
 * under that row. Only a section's own top level keeps the large title.
 */
export function LargeTitle(props: Parameters<typeof SectionTitle>[0]) {
  const { title, back, onBack, backTo, backParams, backSearch, actions, max, field, subtitle } = props;
  // A wide screen (the Mac) draws the screen in the Mac look v1: its own title bar and a large title (`DeskColumnTitle`).
  // Both asked every render (not `&&`): a window crossing the phone's width must not change how many hooks run.
  const phone = usePhone();
  const sideways = useSideways();
  const wide = !phone && !sideways;
  if (wide && !field) return <DeskColumnTitle {...props} />;
  // An open search spans the whole row, as Cashflow's does: no way back beside it, ✕ closes it.
  if (!back || field) return <SectionTitle {...props} />;
  return (
    <>
      <PushedTitle title={title} back={back} onBack={onBack} backTo={backTo} backParams={backParams} backSearch={backSearch} actions={actions} max={max} />
      {subtitle && <p className="-mt-[6px] mb-[14px] px-[4px] text-footnote leading-[17px] text-[var(--ph-ink-3)]">{subtitle}</p>}
    </>
  );
}

/**
 * A section's title block: the title large in the page's own ink, and at most two corner buttons.
 *
 * On a wide screen the title steps down — 30 px is a phone's answer to having no room for chrome, and a 1440 px
 * window has room, so the desktop gets a title that sits in a header rather than one that is the header.
 */
function SectionTitle({
  title,
  back,
  onBack,
  backTo,
  backParams,
  backSearch,
  actions = [],
  max,
  subtitle,
  field,
  oneLine = false,
}: {
  title: string;
  /**
   * What back goes to, named — `All cards` — for a screen reader: the way back is drawn as the round ‹ at the left of
   * the corner row, with the big title on the line under it. A screen reached from two places cannot just say "Back".
   */
  back?: string;
  onBack?: () => void;
  /** Where back goes. Given a route it is drawn as a link, so the way out can be opened in a tab of its own. */
  backTo?: LinkProps['to'];
  backParams?: LinkProps['params'];
  backSearch?: LinkProps['search'];
  actions?: CornerAction[];
  /** How many corners this screen has. A wide screen has more; the phone has two. */
  max?: number;
  subtitle?: ReactNode;
  /**
   * A field drawn in the title's place — a search bar, where searching belongs in the header itself. The row is a
   * corner's 44 px either way, so opening it moves nothing below it, and the corners are not drawn beside it: a
   * field spans the row.
   */
  field?: ReactNode;
  /**
   * A title that is a name someone typed, kept to one line: a long one steps down a size (`titleSteps`), and one
   * longer still ends in an ellipsis with the whole name as its tooltip, rather than breaking over two lines.
   */
  oneLine?: boolean;
}) {
  const plan = planCornerActions(actions, max);
  const stepBack = useBackStep(backTo, backParams, backSearch);
  const steps = oneLine && titleSteps(title);
  const head = useRef<HTMLElement>(null);
  const phone = usePhone();
  // A section's own title (no way back) is pinned as it is; one with a way back folds into the small bar.
  const pinned = !back;
  /*
   * A pinned title stays pinned while a field is open in it, so searching from far down the page searches there. On a
   * phone the field also stays where it opened: moved from the title row to the bar at the first pixel of scrolling,
   * it was unmounted and mounted again, the keyboard dropped, the page jumped back under the title, and the list could
   * not be scrolled while searching. So the fold is read once, as the field opens, and held until it closes — opened
   * at the top, the title row sticks to the top with the field in it (below); opened far down, it stays in the bar.
   */
  const observed = useScrolledPast(head, pinned || !field, pinned);
  const heldFold = useRef<boolean | null>(null);
  if (!field || !phone || !pinned) heldFold.current = null;
  else if (heldFold.current === null) heldFold.current = observed;
  const folded = heldFold.current ?? observed;
  // The field is drawn once: in the pinned bar while the page is scrolled past the title, in the title row otherwise.
  // Drawn in the title row while that row is off the screen, focusing it scrolled the whole page back to the top.
  const fieldIn = (copy: boolean) => (field && (copy ? folded : !folded) ? field : null);
  const heading = (copy: boolean) => (
    <>
      <h1
        title={oneLine ? title : undefined}
        className={cx(
          // Apple's large title, 34 bold (owner, 28 Nov 2026, 5b); a long name a size down, on the same line height so
          // the page below it does not move. The wide screen keeps its 24 semibold.
          'tracking-tight text-[var(--ph-ink)] md:text-[24px] md:leading-[30px] md:font-semibold',
          steps ? 'text-[24px] leading-[41px] font-bold' : 'text-large-title',
          oneLine && 'truncate',
        )}
      >
        {title}
      </h1>
      {!copy && subtitle && <p className="mt-[2px] text-footnote leading-[17px] text-[var(--ph-ink-3)]">{subtitle}</p>}
    </>
  );
  const corners = (plan.inline.length > 0 || plan.overflow.length > 0) && (
    <div className="flex shrink-0 items-center gap-[8px]">
      {plan.inline.map((action) => (
        <Corner key={action.key} action={action} />
      ))}
      {plan.overflow.length > 0 && <OverflowMenu actions={plan.overflow} />}
    </div>
  );
  /*
   * A corner's 44 px of height whether or not the screen has corners, so the row is the same height on every
   * screen. Without it a title alone is 36, a title with one corner button 44 — and the 8 px difference walks
   * everything below the bar up and down as you move between screens or between one screen's own tabs.
   * `items-start` keeps the title itself where it was: the row grows downwards, under the name.
   */
  const titleRow = (copy: boolean) => (
    <div className="flex items-start justify-between gap-3" style={{ paddingTop: 8, minHeight: 8 + TAP }}>
      <div className="min-w-0 flex-1">{fieldIn(copy) ?? heading(copy)}</div>
      {!fieldIn(copy) && corners}
    </div>
  );
  /*
   * A screen with a way back draws it as the round ‹ — the corner's own circle, in the page's ink, at the left of the
   * corner row, its actions at the right — and the big title on the line under that row. The destination is named for
   * a screen reader only: a word beside the chevron read as a second title over the first. A field opened here takes
   * the whole row, the ‹ and the title with it, and its own ✕ is the way out of it.
   */
  const backRow = field ? (
    <div className="flex items-center" style={{ paddingTop: 8, minHeight: 8 + TAP }}>
      <div className="min-w-0 flex-1">{field}</div>
    </div>
  ) : (
    <>
      <div className="flex items-center justify-between gap-3" style={{ paddingTop: 8 }}>
        <CornerButton label={back ?? ''} to={backTo} params={backParams} search={backSearch} onLinkClick={stepBack} onClick={backTo ? undefined : onBack}>
          <ChevronLeft size={22} aria-hidden />
        </CornerButton>
        {corners}
      </div>
      <div className="mt-[6px] min-w-0">{heading(false)}</div>
    </>
  );
  /*
   * A field opened at the top of a phone's page stays on top while the page scrolls under it: the title row itself
   * sticks, on the pinned bar's glass, so the field is never moved and keeps the keyboard and what was typed. The
   * glass is a layer behind it and the safe area is given back with a negative margin, so nothing moves at rest.
   * A screen with a way back never folds while its field is open, so its field sticks the same way.
   */
  const sticky = !!field && phone && !folded;
  return (
    <header
      ref={head}
      className={cx('mb-[14px] md:max-w-4xl', sticky && 'sticky top-0 z-[29] -mx-4 px-4')}
      style={sticky ? { marginTop: 'calc(-1 * env(safe-area-inset-top))', paddingTop: 'env(safe-area-inset-top)' } : undefined}
    >
      {/* The glass is a layer behind the row, reaching a little below it to fade, so the header keeps its own height. */}
      {sticky && <div aria-hidden className="ph-edge-glass pointer-events-none absolute inset-x-0 top-0 -bottom-5 -z-10" />}
      {folded &&
        (pinned ? (
          <PinnedTitleBar live={!!field}>{titleRow(true)}</PinnedTitleBar>
        ) : (
          <CompactBar
            title={title}
            back={back}
            onBack={onBack}
            backTo={backTo}
            backParams={backParams}
            backSearch={backSearch}
            actions={plan.inline}
            overflow={plan.overflow}
          />
        ))}
      {/*
       * Never both: while the bar is up the big row keeps its space but is not seen. Opacity, not visibility: the
       * bar's copy is hidden from a screen reader, so this row stays the one a screen reader (and a test) reaches.
       * It sits behind the bar while folded, so a tap lands on the bar.
       */}
      <div style={folded && !field ? { opacity: 0 } : undefined}>{back ? backRow : titleRow(false)}</div>
    </header>
  );
}

/**
 * A pushed screen's title: the way back in the corner's own circle, and the name centred between.
 *
 * A screen reached from a section draws the bar iOS draws for a pushed screen — a chevron in a circle at the top
 * left, the page's name in the middle — rather than `LargeTitle`'s name large in the page's own ink with the
 * destination named in a line above it. Which of the two a screen gets is not a matter of taste: a section of the
 * app is a top level, and a subpage is something you came into from one.
 *
 * The name is centred in the *screen*, not in whatever the buttons leave: the two outer columns are equal, so two
 * corner buttons move it no more than none does.
 */
export function PushedTitle(props: Parameters<typeof PhonePushedTitle>[0]) {
  // A wide screen (the Mac) draws a pushed screen in the Mac look v1 (`DeskColumnTitle`); the phone keeps its own.
  // Both asked every render (not `&&`): a window crossing the phone's width must not change how many hooks run.
  const phone = usePhone();
  const sideways = useSideways();
  const wide = !phone && !sideways;
  if (wide && !props.field) return <DeskColumnTitle {...props} />;
  return <PhonePushedTitle {...props} />;
}

function PhonePushedTitle({
  title,
  back,
  onBack,
  backTo,
  backParams,
  backSearch,
  backReplace,
  actions = [],
  max,
  field,
}: {
  title: string;
  /** Where the way back goes, and what a screen reader hears — `Cashflow`, never "Back". */
  back: string;
  /** What back does, when it is not a journey: a sheet closing, a step going back. */
  onBack?: () => void;
  /** Where back goes. Given a route it is a link, so the circle keeps its middle-click and its new tab. */
  backTo?: LinkProps['to'];
  backParams?: LinkProps['params'];
  backSearch?: LinkProps['search'];
  /** `backTo` takes this page's place in the history, so the page it goes back to is not a second step after this one. */
  backReplace?: boolean;
  actions?: CornerAction[];
  /** How many corners this screen has. A wide screen has more; the phone has two. */
  max?: number;
  /**
   * A field drawn where the name goes, keeping the way back where it is — a search bar, on a phone, in a bar that
   * already carries a circle. The outer columns are equal, so the field stops short of the circle on its own.
   */
  field?: ReactNode;
}) {
  const plan = planCornerActions(actions, max);
  const stepBack = useBackStep(backTo, backParams, backSearch);
  const head = useRef<HTMLElement>(null);
  const folded = useScrolledPast(head, !field);
  const phone = usePhone();
  // A field opened here takes the whole bar, the ‹ with it, and stays on top while the page scrolls under it, on the
  // pinned bar's glass — as Cashflow's search does. Its own ✕ is the way out; the way back is under it again after.
  const sticky = !!field && phone;
  return (
    <header
      ref={head}
      className={cx('mb-[14px] md:max-w-4xl', sticky && 'sticky top-0 z-[29] -mx-4 px-4')}
      style={sticky ? { marginTop: 'calc(-1 * env(safe-area-inset-top))', paddingTop: 'env(safe-area-inset-top)' } : undefined}
    >
      {sticky && <div aria-hidden className="ph-edge-glass pointer-events-none absolute inset-x-0 top-0 -bottom-5 -z-10" />}
      {folded && !field && (
        <CompactBar
          title={title}
          back={back}
          onBack={onBack}
          backTo={backTo}
          backParams={backParams}
          backSearch={backSearch}
          backReplace={backReplace}
          actions={plan.inline}
          overflow={plan.overflow}
        />
      )}
      {/* The same 8 px of air the large title's row has, so a corner sits at the same height on both bars. */}
      <div className="flex items-center gap-[8px]" style={{ paddingTop: 8, opacity: folded && !field ? 0 : undefined }}>
        {field ? (
          <div className="min-w-0 flex-1">{field}</div>
        ) : (
          <>
            <div className="flex flex-1 items-center">
              <CornerButton label={back} to={backTo} params={backParams} search={backSearch} replace={backReplace} onLinkClick={stepBack} onClick={backTo ? undefined : onBack}>
                <ChevronLeft size={22} aria-hidden />
              </CornerButton>
            </div>
            {/* Apple's bar title, 17 semibold (5b). A name that does not fit ends in an ellipsis rather than wrapping: the bar is one line tall. */}
            <h1 className="min-w-0 truncate text-center text-title text-[var(--ph-ink)]">{title}</h1>
            <div className="flex flex-1 items-center justify-end gap-[8px]">
              {plan.inline.map((action) => (
                <Corner key={action.key} action={action} />
              ))}
              {plan.overflow.length > 0 && <OverflowMenu actions={plan.overflow} />}
            </div>
          </>
        )}
      </div>
    </header>
  );
}

/**
 * A screen of the column on a wide screen, in the Mac look v1 (owner, 2026-11-23): a 58px title bar the white of the
 * page — ‹ and the page it came from in blue, the screen's name in grey, its actions as round grey buttons on the
 * right — then the large title and its grey line. The same title, way back and actions as the phone's, drawn for the
 * Mac; the phone never draws this.
 */
function DeskColumnTitle(props: Parameters<typeof SectionTitle>[0]) {
  const panel = useContext(FormPanelContext);
  if (panel) return <PanelTitle {...props} panel={panel} />;
  return <DeskPageTitle {...props} />;
}

/** The words of a form's one primary action: what the panel's blue button says. */
const PRIMARY = /^(add|save|done|record|create|next|pay|link|move|set|update|use|confirm|start|finish)\b/i;

/**
 * A form's title in the Mac's floating panel (option C): its name large with ✕ beside it, the grey line under, and its
 * primary action (Add, Save…) as the blue button at the panel's foot beside Cancel — pale until it can be pressed.
 * Its other actions stay round buttons beside ✕. ✕ and Cancel take the form's own way back.
 */
function PanelTitle({ title, back, onBack, backTo, backParams, backSearch, actions = [], subtitle, panel }: Parameters<typeof SectionTitle>[0] & { panel: FormPanel }) {
  const navigate = useNavigate();
  const primaryIndex = actions.findLastIndex((action) => !action.menu && !action.destructive && PRIMARY.test(action.label));
  const primary = primaryIndex >= 0 ? actions[primaryIndex]! : null;
  const rest = actions.filter((_, index) => index !== primaryIndex);
  const plan = planCornerActions(rest, 3);
  const close = () => {
    if (backTo) void navigate({ to: backTo, params: backParams as never, search: backSearch as never });
    else if (onBack) onBack();
    else panel.close();
  };
  const runPrimary = () => {
    if (!primary || primary.disabled) return;
    if (primary.to) void navigate({ to: primary.to, params: primary.params as never, search: primary.search as never });
    else primary.run?.();
  };
  const foot = (
    <>
      <button type="button" data-panel-cancel onClick={close} className="inline-flex h-[34px] items-center rounded-full bg-[var(--mk-pill)] px-[16px] text-[13.5px] font-semibold text-[var(--mk-ink)] hover:bg-[var(--mk-pill-hover)]">
        Cancel
      </button>
      {primary && (
        <button
          type="button"
          data-panel-primary
          data-testid={primary.testId}
          aria-label={primary.label}
          disabled={primary.disabled}
          onClick={runPrimary}
          className="inline-flex h-[34px] items-center rounded-full bg-[var(--mk-blue)] px-[18px] text-[13.5px] font-semibold text-white hover:bg-[var(--mk-blue-hover)] disabled:opacity-35"
        >
          {primary.label}
        </button>
      )}
    </>
  );
  return (
    <header className="mb-[14px]" data-testid="panel-title">
      <div className="flex items-start gap-[10px]">
        <h1 className={PANEL_TITLE}>{title}</h1>
        {plan.inline.map((action) =>
          action.menu ? (
            <CornerMenu key={action.key} label={action.label} glyph={action.glyph} actions={action.menu} />
          ) : (
            <CornerButton
              key={action.key}
              label={action.label}
              to={action.to}
              params={action.params}
              search={action.search}
              onClick={action.to ? undefined : () => action.run?.()}
              destructive={action.destructive}
              disabled={action.disabled}
              pressed={action.pressed}
              expanded={action.expanded}
              testId={action.testId}
              size={30}
            >
              {action.glyph}
            </CornerButton>
          ),
        )}
        {plan.overflow.length > 0 && <OverflowMenu actions={plan.overflow} />}
        <button type="button" data-panel-close aria-label={back ?? 'Close'} onClick={close} className={PANEL_ROUND}>
          <X size={15} aria-hidden />
        </button>
      </div>
      {subtitle && <p className={PANEL_SUBTITLE}>{subtitle}</p>}
      {/* A form whose own button saves (an Add row at its foot) keeps it; the panel's foot is then not drawn. */}
      {panel.foot && primary && createPortal(foot, panel.foot)}
    </header>
  );
}

function DeskPageTitle({ title, back, onBack, backTo, backParams, backSearch, actions = [], max, subtitle }: Parameters<typeof SectionTitle>[0]) {
  const plan = planCornerActions(actions, max);
  const backClass = '-ml-[6px] flex shrink-0 items-center gap-[1px] rounded-full px-[6px] py-[3px] text-[14px] font-semibold text-[var(--mk-blue)] hover:bg-[var(--mk-pill)]';
  const backWords = (
    <>
      <ChevronLeft size={16} aria-hidden />
      <span className="max-w-[200px] truncate">{back}</span>
    </>
  );
  return (
    <header className="mb-[16px]" data-testid="desk-column-title">
      <div className="desk-titlebar sticky top-0 z-10 -mx-[32px] flex h-[58px] items-center gap-[10px] bg-[var(--mk-page)] pr-[18px] pl-[24px]">
        {back &&
          (backTo ? (
            <Link to={backTo} params={backParams} search={backSearch} aria-label={back} className={backClass}>
              {backWords}
            </Link>
          ) : (
            <button type="button" onClick={onBack} aria-label={back} className={backClass}>
              {backWords}
            </button>
          ))}
        <span className="min-w-0 shrink truncate text-[17px] font-semibold text-[var(--mk-ink-2)]">{title}</span>
        <span className="flex-1" />
        {plan.inline.map((action) =>
          action.menu ? (
            <CornerMenu key={action.key} label={action.label} glyph={action.glyph} actions={action.menu} />
          ) : (
            <CornerButton
              key={action.key}
              label={action.label}
              to={action.to}
              params={action.params}
              search={action.search}
              onClick={action.to ? undefined : () => action.run?.()}
              destructive={action.destructive}
              disabled={action.disabled}
              pressed={action.pressed}
              expanded={action.expanded}
              testId={action.testId}
              size={34}
            >
              {action.glyph}
            </CornerButton>
          ),
        )}
        {plan.overflow.length > 0 && <OverflowMenu actions={plan.overflow} />}
      </div>
      <h1 className="pt-[8px] text-[34px] leading-[41px] font-extrabold tracking-[-0.4px] break-words text-[var(--mk-ink)]">{title}</h1>
      {subtitle && <p className="mt-[3px] text-[14px] leading-[19px] text-[var(--mk-ink-2)]">{subtitle}</p>}
    </header>
  );
}
