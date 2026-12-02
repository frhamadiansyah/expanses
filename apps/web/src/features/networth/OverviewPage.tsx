import { balanceSheet, formatMinor, isoDate, lastNMonths, monthOf, type SheetAsset, type SheetGroup, type SheetLiability, type SheetRow, type SheetSectionKey, sheetSectionOf } from '@expanses/core';
import type { AccountSubtype, LiabilityKind } from '@expanses/db';
import { Link } from '@tanstack/react-router';
import { ChartCandlestick, ChartColumn, ChartLine, ChevronRight, Gauge, type LucideIcon } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { useApp } from '../../app/context';
import { usePhone, useSideways } from '../../app/use-phone';
import { DesktopNetWorth } from './DesktopNetWorth';
import { Empty, ErrorBox, Money, cx } from '../../ui';
import { CHILD_ROW, type CornerAction, Drawer, Hero, InsetGroup, InsetRow, LargeTitle, Panel, PanelHeader, PHONE_WIDTH, SCREEN, SegmentedControl, useDrawers, iconCentre, type TreePlace } from '../../ui/native';
import { assetKindTile, assetSectionTile, debtKindTile } from '../ownables/catalogue-view';
import type { BarMonth } from './bar-chart';
import { NetWorthBars } from './NetWorthBars';
import { NetWorthChart } from './NetWorthChart';
import { debtKind, rowKindOf, type RowKind, sheetDrawers } from './sheet-drawers';
import { ASSET_STACK_KEYS, DEBT_STACK_KEYS, STACK_KEYS } from './stack-keys';
import { RANGES, rangeChange, SPAN_MONTHS, type Span, spanSlice } from './span';
import { memberName, useAssetProfiles, useAssetValues, useJointSheet, useNetWorthSeries, useOwnedTogether, useOwnerRings, useSheet } from './queries';
import { buyChoices } from '../transactions/buy-in-form';
import { figureOf, jointSeries, ownerRing, receivedPocketAccounts, sheetOwnerOf } from './joint-rows';
import { withCustodianNames } from '../../lib/account-name';
import { useScrollMemory } from '../../lib/page-memory';
import { isMoneyAccount, useAccounts } from '../../lib/queries';
import { useActiveNetWorthGroup } from '../sharing/net-worth-queries';
import { keepLastFigures, lastFigures } from './last-figures';
import { accountDestination, type AccountDestination } from '../accounts/destination';
import { foldPockets, shownSections, type ShownSheetRow } from './overview-rows';

const MONTH_LABEL = (month: string) => new Date(`${month}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'short' });

/**
 * A month as the chart's reading names it: the month and the year, because the reading is asked for one month at a time
 * and "Apr" on its own could be any of five.
 */
const monthLabel = (month: string) => `${MONTH_LABEL(month)} ${month.slice(0, 4)}`;

/**
 * The months a range covers, told once: "Apr – Sept 2026", and the year at both ends when they are not the same year,
 * because "Aug – Sept 2026" is a sentence about two months that does not say which August.
 */
const rangeLabel = (from: string, to: string) => {
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  return `${MONTH_LABEL(from)}${sameYear ? '' : ` ${from.slice(0, 4)}`} – ${MONTH_LABEL(to)} ${to.slice(0, 4)}`;
};

/**
 * The two ways the year is drawn: the figure as a line, or as the stacks it is made of.
 *
 * The line is what the page opens on, because it is the answer to the question the page asks — where the figure is
 * going — and the stacks answer the next one, what it is made of. Both are remembered, so a reader who reads the parts
 * every time opens on the parts.
 */
type ChartView = 'line' | 'bars';
const CHART_VIEWS = [
  { key: 'line', label: 'Line', Icon: ChartLine },
  { key: 'bars', label: 'Bars', Icon: ChartColumn },
] as const satisfies readonly { key: ChartView; label: string; Icon: typeof ChartLine }[];
const CHART_VIEW_KEY = 'expanses.networth.chart';

/**
 * How tall the chart's box is, whichever drawing is in it.
 *
 * One height for both, because the box is a place on the page: a switch that made the balance sheet jump up and down
 * would be a switch that moved everything below it to save a drawing some room. The key under the stacks is drawn
 * inside the drawing, so the bars are shorter by exactly what it took and the two views come out as tall as each
 * other at every width.
 */
const CHART_HEIGHT = 230;

/** Which drawing was chosen last, on this browser. A convenience only: losing it opens the line. */
function rememberedChartView(): ChartView {
  try {
    return localStorage.getItem(CHART_VIEW_KEY) === 'bars' ? 'bars' : 'line';
  } catch {
    return 'line';
  }
}

/**
 * One side of the balance sheet: a heading naming the side, then the sections of the statement inside one box.
 *
 * The heading carries no figure. The side's total is stated twice already — once in the pair above the sheet, where the
 * two sides are read together, and once in each section's own drawer — and a third telling of it in the heading was the
 * one line on the page that said nothing the two others did not.
 *
 * The sections are drawers of their own — Cash & equivalents, Receivables, Investments and the rest — and the kinds a
 * section holds are drawers inside it, so the sheet folds twice: a side reads as its sections, a section reads as its
 * kinds, and only the names themselves are a tap away. Six boxes stacked down the page said what is owned six times
 * over; one box says it once, and the sections are read as what they are, parts of one figure.
 *
 * A side with one section — what is owed is one group of debts — would gain a level that says nothing, so it keeps its
 * kind drawers alone and reads exactly as it always did.
 *
 * Every section folds its rows into a drawer a kind — current accounts with current accounts, listed shares with listed
 * shares — because a list of everything you own is as long as the accounts you have opened, and the answer to what you
 * have is a handful of kinds. A section of one kind folds all the same: "Intangible and other" holding nothing but gold
 * must still say that what is inside it is gold, or the one section that cannot name its kind is the one whose rows are
 * hardest to read at a glance.
 *
 * No share bar: what a side is *made of* is the sub page's subject, where the list it divides is — the bars sit at the
 * top of Assets and Liabilities, and the side here is read for its own figure and its sections.
 *
 * The two columns stay two columns on a desktop.
 */
/** One side's total: its label, its figure, and a › to that side's own page. */
function TotalCard({ label, to, testId, figure }: { label: string; to: '/net-worth/assets' | '/net-worth/loans'; testId: string; figure: string }) {
  return (
    // The › sits on the label's line, so the figure keeps the card's whole width: beside it, a rupiah total ran into it.
    <Link to={to} aria-label={label} className="block rounded-[14px] bg-[var(--ph-surface)] px-3 py-[11px] active:opacity-60">
      <p className="flex items-center justify-between text-caption leading-[13px] font-semibold tracking-[0.06em] text-[var(--ph-ink-3)] uppercase">
        {label}
        <ChevronRight size={14} aria-hidden className="-mr-1 shrink-0" />
      </p>
      <p data-testid={testId} className="tabular mt-[4px] text-body leading-[22px] font-bold tracking-[-0.02em] text-[var(--ph-ink)]">{figure}</p>
    </Link>
  );
}

function SheetColumn({
  title,
  groups,
  currency,
  kindOf,
  tileOf,
  oneGroupOnly = false,
  nested = false,
  open,
  onToggle,
  ownerOf,
  linkOf,
  unrated = NONE,
}: {
  title: string;
  groups: SheetGroup[];
  currency: string;
  /** What kind each row is, which is what the drawers fold by. Read off the row, so a debt is read as a mortgage. */
  kindOf: (groupKey: string, row: SheetRow) => RowKind;
  /** The drawing a section (kind `null`) or a kind within it wears: the one the add picker gives the same thing. */
  tileOf: Tile;
  /**
   * Whether a group's own header is left out. True on the liabilities side, which holds one group: the column is
   * already headed by that side's name and total, and a second line saying the same thing swallowed a row of the page.
   */
  oneGroupOnly?: boolean;
  /**
   * Whether the sections are drawers of their own. True for what is owned, which is read in the statement's six
   * sections: the box holds a drawer a section, and a section holds a drawer a kind. False for what is owed, which is
   * one group of debts — a section drawer over a single section would be a tap that says nothing.
   */
  nested?: boolean;
  /** The drawers that are open, by `group:kind`. Shut to begin with. */
  open: ReadonlySet<string>;
  onToggle: (key: string) => void;
  /** Whose each row is, when the household files jointly (§8.2); absent on a personal sheet. */
  ownerOf?: OwnerOf;
  /** Where each of this person's own rows opens: the same page it opens from Accounts or Assets. */
  linkOf?: (accountId: string) => AccountDestination | undefined;
  /** Rows with no base figure (a received item with no rate): drawn in their own currency, their totals blank. */
  unrated?: ReadonlySet<string>;
}) {
  const phone = usePhone();
  const together = useOwnedTogether();
  return (
    // `min-w-0`: a column in a grid is as wide as its widest row unless it is told it may be narrower, and a row whose
    // title truncates is still as wide as the whole title — which is what pushed this page sideways.
    <div className="min-w-0">
      <PanelHeader title={title} />
      {nested && groups.length > 0 ? (
        /* The side's sections, each a drawer, all of them in one box — and each section's kinds folded inside it. */
        <InsetGroup wide>
          {groups.flatMap((group, index) => {
            const key = `section:${group.key}`;
            const shown = open.has(key);
            return [
              <Drawer
                key={key}
                icon={<TileIcon tile={tileOf(group.key, null)} />}
                label={group.label}
                figure={<SheetFigure minor={figureOf(group.totalMinor, group.rows.map((row) => row.accountId), unrated)} currency={currency} />}
                open={shown}
                stem={shown && group.rows.length > 0}
                /* A hairline above every section but the box's first: with the section headers inside the box, the
                   line is what tells one section from the next. */
                separator={index > 0}
                testId={`type-drawer-section-${group.key}`}
                tight={phone}
                onToggle={() => onToggle(key)}
              />,
              /* Marked by its own key, so a spec can say which section a row was drawn in. */
              ...(shown ? [<div key={`${key}:rows`} data-testid={`sheet-section-${group.key}`}>{fold(group, kindOf, tileOf, open, onToggle, currency, ownerOf, unrated, linkOf, 1, together, phone)}</div>] : []),
            ];
          })}
        </InsetGroup>
      ) : (
        groups.map((group) =>
          group.rows.length === 0 ? (
            !oneGroupOnly && <PanelHeader key={group.key} title={group.label} trailing={<SheetFigure minor={figureOf(group.totalMinor, group.rows.map((row) => row.accountId), unrated)} currency={currency} />} />
          ) : (
            /* Marked by its own key, so a spec can say which section a row was drawn in. */
            <div key={group.key} data-testid={`sheet-section-${group.key}`}>
              <InsetGroup wide header={oneGroupOnly ? undefined : group.label} trailing={oneGroupOnly ? undefined : <SheetFigure minor={figureOf(group.totalMinor, group.rows.map((row) => row.accountId), unrated)} currency={currency} />}>
                {fold(group, kindOf, tileOf, open, onToggle, currency, ownerOf, unrated, linkOf, 0, together, phone)}
              </InsetGroup>
            </div>
          ),
        )
      )}
    </div>
  );
}

/** Which drawing a section or kind wears, by the group it is in and the kind's key — `null` for the section itself. */
type Tile = (groupKey: string, kindKey: string | null) => LucideIcon;

/** A drawing at the size a row draws one, for the kit's circle to hold. */
function TileIcon({ tile: Glyph, small = false }: { tile: LucideIcon; small?: boolean }) {
  return <Glyph size={small ? 14 : 16} aria-hidden />;
}

/** Whose a row is on the household's sheet: the ring its circle wears, the name a screen reader hears, and whether it is the other's. */
interface RowOwner {
  ring: string | null;
  name: string;
  received: boolean;
  /** Set when the row has no base figure: its own balance, in its own currency (review round 1, finding 2). */
  native: { minor: number; currency: string } | null;
}

const NONE: ReadonlySet<string> = new Set();

/** A total on the sheet, or a dash when a row under it has no rate: never a sum that counted that row as 0. */
function SheetFigure({ minor, currency }: { minor: number | null; currency: string }) {
  return minor === null ? <span className="text-[var(--ph-ink-3)]">—</span> : <Money minor={minor} currency={currency} />;
}
type OwnerOf = (accountId: string) => RowOwner | null;

/**
 * One account's line in the sheet: the drawing its kind wears, its name, and what it is worth or what it owes.
 *
 * On the household's sheet (D12, D13) the owner is the ring round the circle and nothing else — the row stays one line,
 * with no name and no date under it — and a screen reader hears whose it is. One's own rows are ringed in one's own
 * colour too, so every row says whose it is. The other's item opens its own page.
 */
function sheetLine(row: SheetRow, currency: string, icon: ReactNode, owner: RowOwner | null, link?: AccountDestination, depth = 0, tree?: TreePlace, together = false, phone = false) {
  const shared = owner?.received === true;
  const shownMinor = owner?.native?.minor ?? row.amountMinor;
  const shownCurrency = owner?.native?.currency ?? currency;
  // On a tree the circle is left off: the kind above already wears it, and a circle on every line crowded the row.
  // Its name then sits level with the kind's. A household's row keeps it, because the ring round it says whose it is.
  const drawn = !tree || owner ? icon : undefined;
  return (
    <InsetRow
      tight={phone}
      key={row.accountId}
      icon={drawn}
      iconRing={owner?.ring ?? undefined}
      iconMark={together}
      title={
        owner && !shared ? (
          /* A row that is not a link has no accessible name of its own, so whose it is is read out with its title. */
          <>
            {row.name}
            <span className="sr-only">, {owner.name}'s</span>
          </>
        ) : (
          row.name
        )
      }
      subtitle={phone ? undefined : row.note ?? undefined}
      depth={depth}
      tree={tree}
      // An account under its open kind: a line above it, the first one's under the kind, from where its name starts.
      position={CHILD_ROW}
      value={
        (row as ShownSheetRow).approx ? (
          <>
            ≈ <Money minor={shownMinor} currency={shownCurrency} />
          </>
        ) : (
          <Money minor={shownMinor} currency={shownCurrency} />
        )
      }
      valueTone="ink"
      chevron={shared || link ? undefined : false}
      label={shared ? `${owner.name}'s ${row.name}, ${formatMinor(shownMinor, shownCurrency)}` : undefined}
      testId={owner ? `sheet-row-${row.accountId}` : undefined}
      // A partner's shared item opens what they shared; one of this person's own opens its own page.
      {...(shared ? { to: '/net-worth/shared/$itemId' as const, params: { itemId: row.accountId } } : link ?? {})}
    />
  );
}

/**
 * A Business workspace's own accounts, assets and debts (0145), apart from the owner's: one list under a Business
 * heading, each row what it is worth (a debt below nought), added to the net worth figure above. Several Business
 * workspaces each have a box of their own, under its name. Shown only while that Business's Net worth switch is on.
 */
function BusinessColumn({
  assets,
  debts,
  currency,
  linkOf,
  phone,
}: {
  assets: readonly SheetAsset[];
  debts: readonly SheetLiability[];
  currency: string;
  linkOf: (accountId: string) => AccountDestination | undefined;
  phone: boolean;
}) {
  const byBusiness = new Map<string, { name: string; rows: { row: SheetRow; icon: ReactNode }[] }>();
  const add = (bookId: string, name: string, row: SheetRow, icon: ReactNode) => {
    const box = byBusiness.get(bookId) ?? { name, rows: [] };
    box.rows.push({ row, icon });
    byBusiness.set(bookId, box);
  };
  for (const asset of assets) {
    if (!asset.business) continue;
    const section = sheetSectionOf(asset);
    add(asset.business.bookId, asset.business.name, { accountId: asset.accountId, name: asset.name, amountMinor: asset.valueMinor, note: null, code: asset.code ?? null }, <TileIcon tile={assetSectionTile(section)} />);
  }
  for (const debt of debts) {
    if (!debt.business) continue;
    add(debt.business.bookId, debt.business.name, { accountId: debt.accountId, name: debt.name, amountMinor: -debt.balanceMinor, note: null }, <TileIcon tile={debtKindTile(debt.item ?? (debt.subtype === 'credit_card' ? 'credit_card' : debt.subtype === 'payable' ? 'payable' : 'other_loans'))} />);
  }
  if (byBusiness.size === 0) return null;
  const several = byBusiness.size > 1;
  return (
    <div className="min-w-0" data-testid="sheet-business">
      <PanelHeader title="Business" />
      {[...byBusiness].map(([bookId, box]) => (
        <InsetGroup key={bookId} wide header={several ? box.name : undefined}>
          {box.rows.map(({ row, icon }) => sheetLine(row, currency, icon, null, linkOf(row.accountId), 0, undefined, false, phone))}
        </InsetGroup>
      ))}
    </div>
  );
}

/** A group's rows, folded by kind: every section says which kinds it holds, even where it holds only one. */
function fold(
  group: SheetGroup,
  kindOf: (groupKey: string, row: SheetRow) => RowKind,
  tileOf: Tile,
  open: ReadonlySet<string>,
  onToggle: (key: string) => void,
  currency: string,
  ownerOf?: OwnerOf,
  unrated: ReadonlySet<string> = NONE,
  linkOf?: (accountId: string) => AccountDestination | undefined,
  /**
   * How far down the tree the kinds sit: 1 inside a section's drawer, so a section's kinds sit under its name and the
   * next section, level again, reads as the next one. Each kind's accounts go one further in.
   */
  depth = 0,
  /** Owned together: the two-person mark on the row's icon (2026-11-13). */
  together: (accountId: string) => boolean = () => false,
  phone = false,
) {
  const drawers = sheetDrawers(group.rows, (row) => kindOf(group.key, row));
  return drawers.flatMap((drawer, index) => {
    const key = `${group.key}:${drawer.key}`;
    const shown = open.has(key);
    const icon = <TileIcon tile={tileOf(group.key, drawer.key)} small={depth > 0} />;
    return [
      <Drawer
        key={key}
        icon={icon}
        /* One line: the name and its total. A count of accounts under it was one more line to read past on a
           summary; opening the drawer shows them. */
        label={drawer.label}
        figure={<SheetFigure minor={figureOf(drawer.totalMinor, drawer.rows.map((row) => row.accountId), unrated)} currency={currency} />}
        open={shown}
        // A kind under an open section is its child: a line above each, the first too, from where its name starts.
        // A kind at the top (what is owed) is a parent itself, its line between it and the one before it as wide as ever.
        separator={depth > 0 ? 'name' : index > 0}
        depth={depth}
        testId={`type-drawer-${key}`}
        onToggle={() => onToggle(key)}
        // Inside a section's drawer, the kinds hang from the section on the tree line, and their accounts from them. A
        // kind with no section above it (what is owed) starts the line itself.
        {...(depth > 0 ? { tree: { first: index === 0, last: index === drawers.length - 1 } } : {})}
        stem={shown && drawer.rows.length > 0}
        tight={phone}
      />,
      ...(shown
        ? drawer.rows.map((row, at) =>
            sheetLine(
              row,
              currency,
              icon,
              ownerOf?.(row.accountId) ?? null,
              linkOf?.(row.accountId),
              depth + 1,
              // The section's own line carries on past these to its next kind, unless this kind is its last; a kind
              // with no section above it has no line to carry on (the liabilities' cards hang from Credit cards alone,
              // drawn and sized as the assets' accounts are — owner, 23 Oct).
              { first: at === 0, last: at === drawer.rows.length - 1, rails: depth > 0 && index !== drawers.length - 1 ? [iconCentre(depth - 1)] : [] },
              together(row.accountId),
              phone,
            ),
          )
        : []),
    ];
  });
}

/**
 * Net worth: on a wide screen (not a phone, not a phone held sideways) the Mac page (`DesktopNetWorth`), else the phone's.
 * Both hooks are called on every render, whichever page is drawn.
 */
export function OverviewPage() {
  const phone = usePhone();
  const sideways = useSideways();
  return !phone && !sideways ? <DesktopNetWorth /> : <PhoneNetWorth />;
}

/** Net worth as the phone draws it: the figure and its line, the two totals, the sheet folded by kind. */
function PhoneNetWorth() {
  const { ws } = useApp();
  const phone = usePhone();
  const today = isoDate();
  /*
   * The range is chosen first because it decides how much is read: a snapshot a month, so six months are six of them
   * and five years are sixty. The page opens on the shortest and cheapest, and each range that has been read once is
   * kept, so going back to it is instant.
   */
  const [span, setSpan] = useState<Span>('6m');
  /*
   * Which drawing the year is read in. Kept on the device rather than in the workspace, exactly as the transactions
   * list's own view is: it is a way of looking at the money and not a fact about it.
   */
  const [view, setView] = useState<ChartView>(rememberedChartView);
  const chooseView = (next: ChartView) => {
    setView(next);
    try {
      localStorage.setItem(CHART_VIEW_KEY, next);
    } catch {
      // Private windows can refuse storage; the view still switches for this visit.
    }
  };
  const months = lastNMonths(monthOf(today), SPAN_MONTHS[span]);
  const sheetInputs = useSheet();
  const accountsForNames = useAccounts();
  /*
   * With one tax ID the page is the household's (§8.2, D12): the other's shared items join this phone's own rows in the
   * same drawers, the figure and its line are the household's, and each row's ring says whose it is. Separate, or no
   * group: null, and the page is personal exactly as it was.
   */
  const household = useJointSheet();
  // Each member's ring colour, from this phone's copy of the group (each one's own pick, else their place in it).
  const ringsOf = useOwnerRings();
  const joint = household.data;
  /*
   * Until the page knows whether the household files jointly — or while the household's inputs load, or when they fail
   * — the figure, the line and the sheet are held: a personal total must never stand where the household's belongs
   * (review round 1, finding 1). And a personal page holds them until its own sheet is read: a sheet not read yet is
   * not a sheet of nothing, and it drew Rp 0 for as long as the read took.
   */
  const holding = household.status === 'pending' || household.status === 'error' || (!joint && !sheetInputs.data);
  /*
   * The figure and the sheet first, then the line and what the corner needs. Every read waits its turn on the one
   * database, so a line read beside the sheet kept the figure and the sheet waiting for most of the line; asked for
   * once they are drawn, the line fills in under a page that already says what the money is.
   */
  const series = useNetWorthSeries(months, { enabled: !holding });
  /*
   * While held, the figures this page last showed, once the group says the page is the same kind it was then (owner,
   * 21 Nov: 7–8 s of a dash on her iPhone). Only the total and the two cards: the rows and the line wait for the read.
   */
  const group = useActiveNetWorthGroup();
  const householdNow = group.isSuccess ? group.data?.mode === 'joint' : null;
  const kept = holding && householdNow !== null && household.status !== 'error' && !sheetInputs.error ? lastFigures(ws.workspaceId, { household: householdNow, currency: ws.baseCurrency }) : null;
  // What there is to buy or sell, for the corner's Trade: the same list the Add form's trade rows offer.
  const assetValues = useAssetValues(undefined, { enabled: !holding });
  const assetProfiles = useAssetProfiles();

  const points = holding ? [] : joint ? jointSeries(series.data ?? [], joint.received, joint.ratesToBase, ws.baseCurrency) : (series.data ?? []);
  // The range the line is drawn over, out of the same snapshots the figure is: what is drawn is what is summed.
  const shown = spanSlice(points, span);
  const from = shown[0];
  const to = shown[shown.length - 1];
  const covered = from && to ? rangeLabel(from.month, to.month) : undefined;
  // The hero is today's figure, so only today's missing rates hide it; an earlier month's hides that month's point.
  const sheetMissing = joint ? joint.missing : (sheetInputs.data?.missing ?? []);
  const unchartable = [...new Set(points.flatMap((point) => point.missing))].sort();
  const readSheet = joint ? balanceSheet(joint.assets, joint.liabilities) : balanceSheet(sheetInputs.data?.assets ?? [], sheetInputs.data?.liabilities ?? []);
  /*
   * A Business workspace's own rows (0145) count in the figure and the two totals, but are listed apart, in a Business
   * group under the owner's: the columns are read from the rest.
   */
  const ownAssets = (sheetInputs.data?.assets ?? []).filter((row) => !row.business);
  const ownDebts = (sheetInputs.data?.liabilities ?? []).filter((row) => !row.business);
  const hasBusiness = !joint && (ownAssets.length !== (sheetInputs.data?.assets ?? []).length || ownDebts.length !== (sheetInputs.data?.liabilities ?? []).length);
  const columnSheet = hasBusiness ? balanceSheet(ownAssets, ownDebts) : readSheet;
  // A broker's cash is named by its custodian bank here too, as on Assets and in every list of money (owner, 25 Nov).
  const shownAccountRows = accountsForNames.data ?? [];
  const sheet = { ...readSheet, assetGroups: columnSheet.assetGroups.map((group) => ({ ...group, rows: withCustodianNames(group.rows, shownAccountRows) })), debts: columnSheet.debts };
  // The partner's accounts with pockets fold to one row each, as this phone's own do: the row is the account's.
  const theirPockets = joint ? receivedPocketAccounts(joint.received, joint.rows, ws.baseCurrency) : { pockets: new Map(), parents: new Map() };
  const owners = new Map([...(joint?.rows ?? []), ...theirPockets.parents.values()].map((row) => [row.accountId, row]));
  const unrated = new Set((joint?.rows ?? []).filter((row) => row.amountMinor === null).map((row) => row.accountId));
  const ownerOf: OwnerOf | undefined = joint
    ? (accountId) => {
        // An account with pockets is one row here though only its pockets are joint rows: it wears their owner's ring.
        const { owner, received, row } = sheetOwnerOf(accountId, owners, accounts.data ?? [], joint.me);
        const native = row && row.amountMinor === null ? { minor: row.nativeMinor, currency: row.currency } : null;
        return { ring: ringsOf ? ownerRing(ringsOf.rings, owner) : null, name: memberName(joint.names, owner), received, native };
      }
    : undefined;
  /*
   * An own row with no rate reads 0 (it carries no figure of its own), so the sheet is not drawn then, as always. A
   * received row carries its own balance, so with only those missing a rate the household's sheet is still drawn,
   * each such row in its own currency and every total over it blank.
   */
  const sheetBlocked = joint ? joint.ownMissing.length > 0 : sheetMissing.length > 0;
  // What is drawn, kept for the next open (`last-figures.ts`): only a whole figure, never one a rate is missing from.
  const drawn = !holding && sheetMissing.length === 0 && sheet.netWorthMinor !== null ? sheet : null;
  useEffect(() => {
    if (!drawn) return;
    keepLastFigures(ws.workspaceId, {
      household: joint !== null,
      currency: ws.baseCurrency,
      netWorthMinor: drawn.netWorthMinor,
      assetsMinor: drawn.assetsTotalMinor,
      liabilitiesMinor: drawn.liabilitiesTotalMinor,
    });
  }, [ws.workspaceId, ws.baseCurrency, joint !== null, drawn?.netWorthMinor, drawn?.assetsTotalMinor, drawn?.liabilitiesTotalMinor]); // eslint-disable-line react-hooks/exhaustive-deps

  /*
   * The corner: how the figure is doing. Needs attention is no longer one of them: what it gathered is said where it
   * belongs — an old price on a holding's Settings, a due monthly buy on Recurring, under the bills. Buy & sell was the second until
   * it was folded away (owner, 23 Oct): a trade is recorded on its holding's page, and read with the year's figures on
   * Income, behind Assets' corner. Recording one came back here (owner, 24 Oct) as a corner of its own, taken off the
   * Add form's tabs: Trade opens the Add screen on the very form that tab drew, once there is a holding to trade.
   */
  const canTrade = buyChoices(assetValues.data ?? [], assetProfiles.data ?? []).buys.length > 0;
  const actions: CornerAction[] = [
    ...(canTrade
      ? [{ key: 'trade', label: 'Trade', glyph: <ChartCandlestick size={18} aria-hidden />, to: '/transactions/new' as const, search: { mode: 'trade' as const } }]
      : []),
    // The Debt-free plan opens from Liabilities' corner and Account → Money, not here (owner, 13 Nov 2026).
    /*
     * The ratios are a screen of their own too: a question of how you are doing rather than what you have, and the
     * period they are read over belongs to that screen with them.
     */
    { key: 'health', label: 'Financial health', glyph: <Gauge size={18} aria-hidden />, to: '/net-worth/health' },
    // The sections this page used to tab between are sub-pages now: Assets and Liabilities open from their total cards.
  ];

  const nothingYet = !holding && series.isSuccess && sheetInputs.isSuccess && sheetMissing.length === 0 && sheet.assetsTotalMinor === 0 && sheet.liabilitiesTotalMinor === 0;

  // The two things the empty state reads: whether there is any money account to add up at all.
  const accounts = useAccounts();
  // Every row of the sheet opens its account's own page; a row this device has no account for (a partner's) stays put.
  const byAccount = new Map((accounts.data ?? []).map((account) => [account.id, account]));
  const linkOf = (accountId: string) => {
    const account = byAccount.get(accountId);
    return account ? accountDestination(account) : undefined;
  };
  const money = (accounts.data ?? []).filter(isMoneyAccount);
  /*
   * What kind of account each row of the balance sheet is. The sheet does not carry it — a row is a name and a figure,
   * which is all the total needs — and the account list is already read on this page, so the drawers cost no second
   * read of anything.
   */
  const subtypes = new Map<string, AccountSubtype>((accounts.data ?? []).map((account) => [account.id, account.subtype]));
  // The other's items are known by their itemId and say their own kind (§5.2), so they fold with the same kinds.
  for (const row of [...(joint?.rows ?? []), ...theirPockets.parents.values()]) if (row.received) subtypes.set(row.accountId, row.subtype as AccountSubtype);
  /*
   * Which drawers are open, by `group:kind`, and shut to begin with: the point of folding a page of account names away
   * is that what you have reads as a handful of types, and a drawer that opens itself is that answer hidden again.
   */
  const drawers = useDrawers([], 'networth:drawers');
  // Back from a row's own page puts the sheet where it was left: the drawers above, and the place on the page.
  useScrollMemory('networth', !holding && Boolean(accounts.data));
  const openDrawers = drawers.open;
  const toggleDrawer = drawers.toggle;
  /*
   * What you owe, as one group: a debt is read by what it *is* — a card, a loan, money owed to a person — and not by
   * when it falls due. "Due within a year" and "long-term" are a schedule, and beside a column of asset types the two
   * of them read as the answer to a different question.
   *
   * `sheet.debts` and not the two schedule groups side by side: the sheet names a debt with a schedule in *both* of
   * them, each holding its own part of the money, so listing the two together named a mortgage twice.
   */
  const owed = sheet.debts;
  /*
   * What kind of debt each row is, which the sheet now carries: the item the picker opened it as, and — where nobody
   * said — what the money went on. A mortgage folds with the mortgages on this page and on the Debts list, not as a
   * plain "Loan" here and a home mortgage there.
   */
  const debts = new Map<string, { item?: string | null; icon?: SheetLiability['icon'] }>((joint?.liabilities ?? sheetInputs.data?.liabilities ?? []).map((row) => [row.accountId, row]));
  /*
   * What kind of thing a row is, which is what its drawer is called. An asset is read off the catalogue code it was
   * opened under and the kind of account it sits in; a debt off its own facts, which is where its kind is kept — so a
   * mortgage folds with the mortgages here and on the Debts list, rather than as a plain "Loan" on one page and a
   * home mortgage on the other.
   */
  const assetKind = (groupKey: string, row: SheetRow): RowKind => rowKindOf(groupKey, row, (accountId) => subtypes.get(accountId));
  const debtRowKind = (row: SheetRow): RowKind => {
    const facts = debts.get(row.accountId);
    return facts?.icon ? debtKind(facts.item ?? null, facts.icon) : assetKind('debts', row);
  };
  /*
   * The same months the line is drawn from, handed to the bars as what each one is made of: the families the assets are
   * held in, out from nothing, and the kinds of debt under them. A month the series could not add up — a rate missing —
   * has no stack, and is handed over empty so nothing is drawn where there is nothing to say.
   */
  const barMonths: BarMonth[] = shown.map((point) => ({
    label: monthLabel(point.month),
    netWorthMinor: point.netWorthMinor,
    assets: point.stack === null ? [] : ASSET_STACK_KEYS.map((key) => ({ key: key.key, minor: point.stack?.assets[key.key as SheetSectionKey] ?? 0 })),
    liabilities: point.stack === null ? [] : DEBT_STACK_KEYS.map((key) => ({ key: key.key, minor: point.stack?.liabilities[key.key as LiabilityKind] ?? 0 })),
  }));

  /*
   * With no money accounts and nothing on the sheet there is nothing to add up, so the screen asks for the two things
   * it reads rather than drawing a page of zeroes. Assets on their own still get the page below.
   */
  if (accounts.isSuccess && money.length === 0 && nothingYet) {
    return (
      <div className={SCREEN}>
        <LargeTitle title="Net worth" actions={actions} max={3} />
        {/* The two cards are the way into Assets and Liabilities, so they are here even with nothing to add up. */}
        <section data-testid="sheet-totals" className="mb-[18px] grid grid-cols-2 gap-2.5">
          <TotalCard label="Assets" to="/net-worth/assets" testId="sheet-total-assets" figure={formatMinor(0, ws.baseCurrency)} />
          <TotalCard label="Liabilities" to="/net-worth/loans" testId="sheet-total-liabilities" figure={formatMinor(0, ws.baseCurrency)} />
        </section>
        <Panel wide>
          <Empty>
            Start by adding bank accounts and credit cards on{' '}
            <Link to="/wallet" className="font-medium underline">
              Wallet
            </Link>
            , or open Assets above to add savings, a house, a car or gold.
          </Empty>
        </Panel>
      </div>
    );
  }

  return (
    <div className={SCREEN}>
      <LargeTitle title="Net worth" actions={actions} max={3} />
      <ErrorBox error={series.error ?? sheetInputs.error ?? household.error} />

      {nothingYet && (
        <Empty>
          Nothing to show yet. Add accounts and cards on{' '}
          <Link to="/wallet" className="font-medium underline">
            Wallet
          </Link>{' '}
          or an asset from the Assets card below.
        </Empty>
      )}

      {/*
       * Apple Health's metric: the figure, the months drawn across the whole screen, and the range they are read over
       * beneath them. A full-bleed white band rather than a card the drawing sits inside — the screen's own gutter is
       * not a box, and the line runs to both edges so the months read as a shape.
       *
       * And one column now, with nothing beside it: what waited on the right is a screen of its own behind the corner,
       * and the two-column grid that held it was the reason the band stopped short of the right-hand gutter — a line
       * that runs under a second column is not full-bleed, it is in the way.
       */}
      {/* The box the chart lives in: its own height, marked so a spec can say the two views leave it the same. */}
      <section data-testid="chart-box" className="relative -mx-4 mb-[18px] bg-[var(--ph-surface)] pt-[14px] pb-[14px] md:mx-0">
        {/*
         * The switch sits in the box's own top corner, on the figure's line but out of its way — it is a preference
         * about the drawing below, so it lives beside the drawing rather than in a row of its own under the figure.
         * Glyphs rather than words: "Line" and "Bars" at a corner of a phone would be half the width of the figure.
         */}
        <div role="group" aria-label="Chart view" className="absolute right-4 top-[14px] flex gap-0.5 rounded-lg bg-[var(--ph-track)] p-0.5 md:right-0">
          {CHART_VIEWS.map(({ key, label, Icon }) => (
            <button
              key={key}
              type="button"
              aria-pressed={view === key}
              aria-label={label}
              onClick={() => chooseView(key)}
              className={cx(
                'ph-focus-inset ph-tap flex h-7 w-7 items-center justify-center rounded-md',
                view === key ? 'bg-[var(--ph-selected)] text-[var(--ph-ink)] shadow-[0_1px_3px_rgb(0_0_0/0.14)]' : 'text-[var(--ph-ink-2)]',
              )}
            >
              <Icon size={15} aria-hidden />
            </button>
          ))}
        </div>
        <div className="px-4 md:px-0">
          <div data-testid="net-worth">
            {holding ? (
              /* Held, not blank-and-personal: the figure last shown for this same page, else the kit's figure with no amount yet. */
              <Hero minor={kept?.netWorthMinor ?? null} currency={ws.baseCurrency} />
            ) : sheetMissing.length > 0 ? (
              <p className="py-6 text-center text-subheadline leading-[20px] text-[var(--ph-warn)]">No {sheetMissing.join(', ')} rate yet, so net worth cannot be added up.</p>
            ) : (
              /* The change line keeps its room when a range has none, so the box and the chart in it are one height for every range. */
              <Hero minor={sheet.netWorthMinor} currency={ws.baseCurrency} change={rangeChange(shown)} keepChangeRoom caption={covered} />
            )}
          </div>
        </div>
        {/*
         * One height for both drawings, so the box never changes size: the line is given the whole of it, and the
         * bars are given it less the room the key under them needs.
         */}
        {view === 'line' ? (
          <NetWorthChart
            values={shown.map((point) => point.netWorthMinor)}
            labels={shown.map((point) => monthLabel(point.month))}
            currency={ws.baseCurrency}
            height={CHART_HEIGHT}
          />
        ) : (
          <NetWorthBars months={barMonths} keys={STACK_KEYS} currency={ws.baseCurrency} height={CHART_HEIGHT} />
        )}
        {sheetMissing.length === 0 && unchartable.length > 0 && (
          <p data-testid="chart-missing" className="px-4 pt-[8px] text-footnote leading-[17px] text-[var(--ph-warn)] md:px-0">
            No {unchartable.join(', ')} rate for an earlier month, so the line breaks there.
          </p>
        )}
        {/*
         * The range sits under the drawing it governs, as it does in Health: the figure and its line are read first,
         * and the control under them says how far back they were read.
         */}
        <div className="px-4 pt-[14px] md:px-0">
          <SegmentedControl
            width={PHONE_WIDTH - 32}
            label="Range"
            segments={RANGES}
            value={span}
            onChange={(key) => setSpan(key as Span)}
            max={RANGES.length}
          />
        </div>
      </section>

      {/*
       * What you own and what you owe, side by side, before the detail: the two figures the page is read for, so the
       * answer arrives before the page of accounts does. A card a side, as the kit draws a panel, and both figures in
       * the page's own ink: what is owed is a figure like the other one, not a warning.
       *
       * The figure is 17 px rather than the hero's 32: half of 390 px is 174, and a rupiah total at 21 px ran out of the
       * box it was in. Nothing else is in the card — no sentence under the figure saying which side it is — because the
       * label above it already says it, and the room the sentence took is room the figure needed.
       *
       * Always drawn, because each card is the way into its side's page. While a rate is missing the figure is a dash —
       * a total built from rows that read 0 would be wrong — and the sheet below says which rate it is waiting on.
       */}
      {holding && kept && (
        <section data-testid="sheet-totals" className="mb-[18px] grid grid-cols-2 gap-2.5">
          <TotalCard label="Assets" to="/net-worth/assets" testId="sheet-total-assets" figure={formatMinor(kept.assetsMinor, ws.baseCurrency)} />
          <TotalCard label="Liabilities" to="/net-worth/loans" testId="sheet-total-liabilities" figure={formatMinor(kept.liabilitiesMinor, ws.baseCurrency)} />
        </section>
      )}
      {!holding && (
        <section data-testid="sheet-totals" className="mb-[18px] grid grid-cols-2 gap-2.5">
          {/* Each card opens its side's own page. */}
          <TotalCard label="Assets" to="/net-worth/assets" testId="sheet-total-assets" figure={sheetMissing.length > 0 ? '—' : formatMinor(sheet.assetsTotalMinor, ws.baseCurrency)} />
          <TotalCard label="Liabilities" to="/net-worth/loans" testId="sheet-total-liabilities" figure={sheetMissing.length > 0 ? '—' : formatMinor(sheet.liabilitiesTotalMinor, ws.baseCurrency)} />
        </section>
      )}

      {/*
       * No heading over the sheet and no line under it saying how it was valued: each side is already headed by its own
       * name, and "Assets at today's value · debts at what you still owe" sat above two columns whose captions said the
       * same thing in the language of the thing itself.
       *
       * The two sides are 18 px apart — the same distance the pair above them sits from the sheet, and the distance
       * every other box on this page sits from the next. The grid's own 24 px was the one gutter on the page that
       * answered to nothing else, and between two boxes of the same kind it read as a space rather than a seam.
       */}
      <section className="mb-[18px]">
        {/* A row with no rate reads 0 here, so its totals would be short: the missing rate is named instead. */}
        {holding ? null : sheetBlocked ? (
          <Panel wide>
            <p data-testid="balance-sheet-missing" className="text-subheadline leading-[20px] text-[var(--ph-warn)]">No {sheetMissing.join(', ')} rate yet, so the balance sheet cannot be added up.</p>
          </Panel>
        ) : (
        <>
        {sheetMissing.length > 0 && (
          <Panel wide className="mb-[18px]">
            <p data-testid="balance-sheet-missing" className="text-subheadline leading-[20px] text-[var(--ph-warn)]">
              No {sheetMissing.join(', ')} rate yet, so the household's totals cannot be added up. Those items show in their own currency.
            </p>
          </Panel>
        )}
        {/*
         * A column gap and no row gap: stacked on a phone, the two sides are told apart by the group's own 18 px
         * margin — the same breathing room every other seam on this page has — and a grid row gap on top of it made
         * the line between what is owned and what is owed 36 px, twice everything else. Side by side, that same 18 px
         * is the two columns' separation.
         */}
        <div className="grid gap-x-[18px] md:grid-cols-2">
          <SheetColumn
            title="Assets"
            groups={shownSections(foldPockets(sheet.assetGroups, accounts.data ?? [], ws.baseCurrency, theirPockets.pockets), unrated)}
            currency={ws.baseCurrency}
            kindOf={assetKind}
            tileOf={(section, kind) => (kind === null ? assetSectionTile(section) : assetKindTile(section, kind))}
            nested
            open={openDrawers}
            onToggle={toggleDrawer}
            ownerOf={ownerOf}
            linkOf={linkOf}
            unrated={unrated}
          />
          <SheetColumn
            title="Liabilities"
            groups={owed.rows.length > 0 ? [owed] : []}
            currency={ws.baseCurrency}
            kindOf={(_groupKey, row) => debtRowKind(row)}
            tileOf={(_groupKey, kind) => debtKindTile(kind ?? '')}
            oneGroupOnly
            open={openDrawers}
            onToggle={toggleDrawer}
            ownerOf={ownerOf}
            linkOf={linkOf}
            unrated={unrated}
          />
          {hasBusiness && <BusinessColumn assets={sheetInputs.data?.assets ?? []} debts={sheetInputs.data?.liabilities ?? []} currency={ws.baseCurrency} linkOf={linkOf} phone={phone} />}
        </div>
        </>
        )}
      </section>
    </div>
  );
}
