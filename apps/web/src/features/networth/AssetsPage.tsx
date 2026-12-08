import { CASH_ITEMS, formatMinor, isoDate } from '@expanses/core';
import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowLeftRight, Percent, Plus, RotateCw } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useApp } from '../../app/context';
import { useRemembered, useScrollMemory } from '../../lib/page-memory';
import { useAccounts } from '../../lib/queries';
import { cx, Empty, ErrorBox, Money } from '../../ui';
import { usePhone } from '../../app/use-phone';
import { CHILD_ROW, type CornerAction, Drawer, Figure, groupedFigure, GroupedRow, Hero, InsetGroup, InsetRow, OnePersonGlyph, Panel, PushedTitle, SCREEN, useDrawers, type TreePlace, TwoPersonGlyph } from '../../ui/native';
import { assetKindTile, assetSectionTile } from '../ownables/catalogue-view';
import { pocketCount } from '../accounts/pockets';
import { useHeldRates } from '../accounts/queries';
import { useHoldingLinks, useSecurities } from '../investments/queries';
import { ShareBoxes } from './ShareBoxes';
import { assetSegments, heldShares, kindSegments } from './share-segments';
import { type AssetDrawer, type AssetGroup, type AssetRow, groupAssets, liveGroups, rowSubtitle, soldRows, staleRows, totalOf } from './asset-rows';
import { useAssetProfiles, useAssetValues, useDueDeposits, useGoneAssets, useJointSheet, useOwnedTogether, useOwnerRings, useOwnSentIds, useSharedNetWorth, useTrades } from './queries';
import { householdAssetPage, householdFrom, type OwnerMark, ownerMark } from './household-lists';
import { sharedAssetGroups } from './shared-assets';
import { gainLossFrom } from './gain-loss';
import { percentLabel } from './asset-page';
import { type ByStockInputs, linesByStock, type StockLine } from './stock-rows';

/** The kinds of account whose whole story lives on their own page: money, not things. */
const CASH_SUBTYPES = new Set<string>(CASH_ITEMS.map((item) => item.id));

/** The sentence naming what is out of date. The same words it has always been, in the group's own footer. */
function staleNote(stale: AssetRow[]): string {
  return `${stale.length === 1 ? '1 asset needs' : `${stale.length} assets need`} a fresh price or estimate: ${stale.map((row) => row.name).join(', ')}.`;
}

/** A kind's drawing, at the size a row draws one: the same mark the add-asset picker gave it. */
function KindIcon({ section, kind }: { section: string; kind: string }) {
  const Glyph = assetKindTile(section, kind);
  return <Glyph size={16} aria-hidden />;
}

/** Whose a row under its kind is, in its circle: one person, or two for owned together (the app's own drawing). */
function PeopleGlyph({ together }: { together: boolean }) {
  return together ? <TwoPersonGlyph size={16} /> : <OnePersonGlyph size={16} />;
}

/**
 * `nested`: drawn inside its kind's open drawer, one step in and with no circle — the drawer above already wears it, and
 * the name then sits level with the kind's.
 */
function Row({ row, baseCurrency, money, nested = false, tree, mark }: { row: AssetRow; baseCurrency: string; money: Set<string>; nested?: boolean; tree?: TreePlace; mark?: OwnerMark }) {
  const phone = usePhone();
  // Under its open kind a row is a child: a line above it, the first one's under the kind, from where its name starts.
  const position = nested ? CHILD_ROW : undefined;
  // Owned together (2026-11-13): the two-person mark on the icon, wherever the row draws one.
  const together = useOwnedTogether()(row.accountId);
  // While the household files jointly every row keeps its circle, to say whose it is. Under its open kind the circle
  // draws people in its owner's colour, not the kind's icon again (owner, 8 Dec 2026, B): one person for one member's
  // own, two for owned together — in the colour of the one who added it, the only phone that can delete it.
  const people = nested && mark;
  const icon = people ? <PeopleGlyph together={together} /> : nested ? undefined : <KindIcon section={row.section} kind={row.kind.key} />;
  const iconRing = people ? undefined : (mark?.ring ?? undefined);
  const iconColour = people ? (mark.ring ?? undefined) : undefined;
  const iconMark = people ? false : together;
  // A row's own name says whose it is in words; the ring is drawn, not read.
  const title = mark ? (
    <>
      {row.name}
      <span className="sr-only">, {mark.name}'s</span>
    </>
  ) : (
    row.name
  );
  const depth = nested ? 1 : 0;
  // The other's account with pockets: one row at their total, as on its owner's phone, opening to the pockets read-only.
  if (row.received && row.pockets !== null)
    return (
      <GroupedRow tight={phone}
        to="/net-worth/shared/$itemId"
        params={{ itemId: row.accountId }}
        testId={`assets-shared-${row.accountId}`}
        icon={icon}
        iconRing={iconRing}
        iconMark={iconMark}
        iconColour={iconColour}
        depth={depth}
        position={position}
        tree={tree}
        title={title}
        figure={groupedFigure({ totalMinor: row.missing.length ? null : row.valueMinor, missing: row.missing }, baseCurrency, row.converted)}
      />
    );
  // The other's shared item opens what they shared, read-only: never a page of this phone's.
  if (row.received)
    return (
      <InsetRow tight={phone}
        to="/net-worth/shared/$itemId"
        params={{ itemId: row.accountId }}
        testId={`assets-shared-${row.accountId}`}
        icon={icon}
        iconRing={iconRing}
        iconMark={iconMark}
        iconColour={iconColour}
        depth={depth}
        position={position}
        tree={tree}
        title={title}
        value={<Money minor={row.valueMinor} currency={row.currency} />}
        valueTone="ink"
      />
    );
  // An account with pockets: one row at their total (or the missing rate named), opening to the pockets — with the
  // ≈ on its figure only when a pocket is held in another currency.
  if (row.pockets !== null)
    return (
      <GroupedRow tight={phone}
        to="/accounts/$accountId"
        params={{ accountId: row.accountId }}
        icon={icon}
        iconRing={iconRing}
        iconMark={iconMark}
        iconColour={iconColour}
        depth={depth}
        position={position}
        tree={tree}
        title={title}
        figure={groupedFigure({ totalMinor: row.missing.length ? null : row.valueMinor, missing: row.missing }, baseCurrency, row.converted)}
      />
    );
  /*
   * Money owed to you opens the ledger that keeps it, with the person in front: it is a debt between two people rather
   * than a holding, and the Lend & borrow card is where its reason, its due date and the code that says what kind of
   * receivable it is are administered. It used to open the asset page, which asks a receivable for a cost it never had.
   */
  if (row.person !== null)
    return (
      <InsetRow tight={phone}
        to="/net-worth/lend-borrow"
        search={{ person: row.person }}
        icon={icon}
        iconRing={iconRing}
        iconMark={iconMark}
        iconColour={iconColour}
        depth={depth}
        position={position}
        tree={tree}
        title={title}
        subtitle={phone ? undefined : rowSubtitle(row)}
        value={<Money minor={row.valueMinor} currency={row.currency} />}
        valueTone="ink"
      />
    );
  /*
   * A money account opens on its own page, which tells the whole story: what is in it, what is set aside and free,
   * what is promised to it, and the rows behind the balance. Only what you *own* — a holding, gold, a house —
   * opens on the asset page, because only those have a cost, a price and a chart of what they are worth.
   */
  const to = money.has(row.accountId) ? ('/accounts/$accountId' as const) : ('/net-worth/assets/$accountId' as const);
  return (
    <InsetRow tight={phone}
      to={to}
      params={{ accountId: row.accountId }}
      icon={icon}
      iconRing={iconRing}
      iconMark={iconMark}
        iconColour={iconColour}
      depth={depth}
      position={position}
      tree={tree}
      title={title}
      subtitle={phone ? undefined : rowSubtitle(row)}
      value={<StaleMark stale={row.stale && !row.sold}><Money minor={row.valueMinor} currency={row.currency} /></StaleMark>}
      valueTone="ink"
    />
  );
}

/**
 * A figure whose price is out of date: a small ↻ in the warning colour just before it, the figure itself in the ink
 * (owner, 27 Nov). It used to be "Update price" on a second line and the figure in orange; the row stays one line now,
 * and "Needs a fresh figure" under the list still says which ones.
 */
function StaleMark({ stale, children }: { stale: boolean; children: ReactNode }) {
  if (!stale) return <>{children}</>;
  return (
    <span className="inline-flex items-center gap-[4px]">
      <span role="img" aria-label="Price out of date" data-testid="stale-mark" className="inline-flex text-[var(--ph-warn)]">
        <RotateCw size={13} strokeWidth={2.25} aria-hidden />
      </span>
      {children}
    </span>
  );
}

/**
 * A listed share held at two or more brokers: one row for the stock, at what its holdings come to together, opening
 * the stock across them — where each broker's holding is a row of its own. Drawn as a holding's row is, inside the
 * drawer, so the list reads one row per stock rather than one per stock per broker. A fund named exactly alike at two
 * or more places is drawn the same way, one row for the fund, opening it across its places.
 */
function StockRowAcross({ stock, tree, mark, section, kind }: { stock: StockLine; tree?: TreePlace; mark?: OwnerMark; section: string; kind: string }) {
  const phone = usePhone();
  return (
    <InsetRow tight={phone}
      {...(stock.kind === 'fund'
        ? { to: '/net-worth/investments/fund/$accountId' as const, params: { accountId: stock.opensId } }
        : { to: '/net-worth/investments/security/$securityId' as const, params: { securityId: stock.opensId } })}
      testId={`assets-${stock.kind}-row`}
      depth={1}
      tree={tree}
      position={CHILD_ROW}
      icon={mark ? <PeopleGlyph together={false} /> : undefined}
      iconColour={mark?.ring ?? undefined}
      title={stock.title}
      subtitle={phone ? undefined : stock.subtitle}
      value={<StaleMark stale={stock.stale}><Money minor={stock.valueMinor} currency={stock.currency} /></StaleMark>}
      valueTone="ink"
    />
  );
}

/** What a drawer's rows come to, or — when one of them is waiting on a rate — the rate named instead. */
function DrawerFigure({ drawer, baseCurrency }: { drawer: AssetDrawer; baseCurrency: string }) {
  return (
    <span data-testid={`assets-kind-total-${drawer.key}`}>
      {drawer.totalMinor === null ? <Figure tone="warn">{`No ${drawer.missing.join(', ')} rate`}</Figure> : <Money minor={drawer.totalMinor} currency={baseCurrency} />}
    </span>
  );
}

/**
 * A group of assets: a header with the group's own total, and a drawer per kind of thing inside it.
 *
 * A list of everything you own is as long as the accounts you have opened, so the group folds itself by what each
 * row *is* — current accounts with current accounts, listed shares with listed shares — in the same words the
 * balance sheet on the page above folds the same money by. A kind of one still folds: "Intangible and other" holding
 * nothing but gold must still say that what is in it is gold.
 */
function Group({ group, baseCurrency, money, stocks, opened = false, kindKey, after, markOf }: { group: AssetGroup; baseCurrency: string; money: Set<string>; stocks: ByStockInputs; opened?: boolean; kindKey?: string | null; after?: ReactNode; markOf?: (owner: string | undefined) => OwnerMark | undefined }) {
  const phone = usePhone();
  // A group picked on the chart above is shown with everything in it, not as drawers still to open.
  const drawers = useDrawers(opened ? group.drawers.map((drawer) => `${group.group}:${drawer.key}`) : [], `assets:${group.group}:${opened}:${kindKey ?? ''}`);
  const trailing = group.totalMinor === null ? <Figure tone="warn">{`No ${group.missing.join(', ')} rate yet`}</Figure> : <Money minor={group.totalMinor} currency={baseCurrency} />;
  return (
    <InsetGroup header={group.label} trailing={trailing}>
      {group.drawers.flatMap((drawer, index) => {
        const key = `${group.group}:${drawer.key}`;
        const shown = drawers.open.has(key);
        // Listed shares read one row per stock: a stock at two brokers is one row, opening it across them; a fund by its name too.
        const lines = shown ? linesByStock(drawer.key, drawer.rows, stocks) : [];
        return [
          <Drawer
            tight={phone}
            key={key}
            icon={<KindIcon section={group.group} kind={drawer.key} />}
            label={drawer.label}
            figure={<DrawerFigure drawer={drawer} baseCurrency={baseCurrency} />}
            open={shown}
            stem={shown && drawer.rows.length > 0}
            separator={index > 0}
            testId={`type-drawer-${key}`}
            onToggle={() => drawers.toggle(key)}
          />,
          ...lines.map((line, at) => {
            const tree = { first: at === 0, last: at === lines.length - 1 };
            return line.stock ? (
              // A stock across brokers is this phone's own: a received item is never tied to a holding here.
              <StockRowAcross key={`${line.stock.kind}:${line.stock.opensId}`} stock={line.stock} tree={tree} mark={markOf?.(group.rows.find((row) => !row.received)?.owner)} section={group.group} kind={drawer.key} />
            ) : (
              <Row key={line.row.accountId} row={line.row} baseCurrency={baseCurrency} money={money} nested tree={tree} mark={markOf?.(line.row.owner)} />
            );
          }),
        ];
      })}
      {after}
    </InsetGroup>
  );
}

export function AssetsPage() {
  const phone = usePhone();
  const { ws } = useApp();
  const values = useAssetValues();
  const profiles = useAssetProfiles();
  const accounts = useAccounts();
  const held = useHeldRates((values.data ?? []).map((row) => row.currency), undefined, { behind: true });
  // What each holding is a share of, so a stock kept at two brokers is listed once.
  const links = useHoldingLinks();
  const securities = useSecurities();
  // Any buy or sell recorded: the All trades line closes the section only once there is one to read.
  const trades = useTrades();
  const hasTrades = Boolean(trades.data && trades.data.length > 0);
  const navigate = useNavigate();
  const traded = new Set((trades.data ?? []).map((trade) => trade.accountId));
  const [showSold, setShowSold] = useState(false);
  // Sold and archived assets (0092): folded away until asked for, and counted in nothing on this page.
  const gone = useGoneAssets();
  const [showGone, setShowGone] = useState(false);
  // The section picked on the chart, if one is: the list below narrows to it.
  const [picked, setPicked] = useRemembered<string | null>('assets:picked', () => null);
  // Inside a picked section with more than one kind, the kind picked on its own boxes: the list narrows to that drawer.
  const [kind, setKind] = useRemembered<string | null>('assets:kind', () => null);
  const pick = (key: string | null) => {
    setPicked(key);
    setKind(null);
  };

  // What the other members share (read-only): a phone with no assets of its own still lists them here.
  const sharedNw = useSharedNetWorth();
  /*
   * With one tax ID this is the household's page (owner, 12 Nov, "one square per kind"): the total, the squares and the
   * list count what the group holds — this phone's own accounts that were sent and what the other shares — one list per
   * kind, each row ringed in its owner's colour, the same on both phones given the same rates. Until all of that is in (or
   * when it cannot be, offline) the page is this phone's own, as it always was: it never waits on the household.
   */
  const joint = useJointSheet();
  const sentIds = useOwnSentIds(sharedNw.data?.group.groupBookId ?? null);
  const inHousehold = householdFrom(joint, sentIds.data);
  const household = inHousehold?.household ?? null;
  /*
   * Whose each row is, while the household files jointly: the ring of its owner's colour. Read from this phone's own
   * copy of the group alone, so one's own rows are ringed straight away, before the household's figures are in.
   */
  const owners = useOwnerRings();
  const ringed = owners?.mode === 'joint' ? owners : null;
  const markOf = ringed ? (owner: string | undefined) => ownerMark(ringed, owner ?? ringed.me) : undefined;
  // Separately (or with no group), what the others share is listed apart under their names, counted in nothing.
  const sharedGroups = household ? [] : sharedAssetGroups(sharedNw.data);
  const due = useDueDeposits();
  const dueIds = new Set((due.data ?? []).map((proposal) => proposal.accountId));
  const baseCurrency = ws.baseCurrency;
  const ready = values.data && profiles.data && accounts.data && held.data && links.data && securities.data;
  // Back from a fund's own page puts the list where it was left.
  useScrollMemory('assets', Boolean(ready));
  const grouping = ready ? { accounts: accounts.data!, baseCurrency, ratesToBase: held.data!.rates, due: dueIds } : null;
  const groups = grouping ? groupAssets(values.data!, profiles.data!, grouping) : [];
  // The household's: only what the group holds is counted; an own account never sent is listed apart, "Only on this phone".
  const page = grouping && inHousehold ? householdAssetPage(values.data!, profiles.data!, grouping, inHousehold.household, inHousehold.sent) : null;
  const live = page ? page.live : liveGroups(groups);
  const total = page ? page.total : totalOf(groups);
  const onlyHere = page?.onlyHere ?? [];
  // The section All trades closes: Investments, or — with none, gold alone say — the first that holds a traded holding.
  const tradesHome = (live.find((group) => group.group === 'invest') ?? live.find((group) => group.rows.some((row) => traded.has(row.accountId))))?.group ?? null;
  const sold = soldRows(groups);
  const stale = staleRows(groups);
  // The chart divides what is held: a section taken below nought by an overdraft is named under it instead.
  const shares = heldShares(assetSegments(live));
  // The pick holds only while its box is drawn: a section gone or taken below nought lets go of it.
  const active = shares.shown.some((segment) => segment.key === picked) ? picked : null;
  /*
   * A picked section opens into its own kinds — Investments into listed shares, mutual funds, government bonds — when it
   * has more than one: its box divides where it stands, so the chart keeps its shape and only that box gains detail.
   */
  const activeGroup = active === null ? null : (live.find((group) => group.group === active) ?? null);
  const kindShares = activeGroup ? heldShares(kindSegments(activeGroup.drawers)) : null;
  const deeper = activeGroup !== null && kindShares !== null && kindShares.shown.length > 1;
  const activeKind = deeper && kindShares!.shown.some((segment) => segment.key === kind) ? kind : null;
  // Which of the rows drawn below are money: those open their own page, not the asset page.
  const money = new Set((accounts.data ?? []).filter((account) => CASH_SUBTYPES.has(account.subtype)).map((account) => account.id));
  const stocks: ByStockInputs = {
    links: links.data ?? [],
    securities: securities.data ?? [],
    units: new Map((values.data ?? []).map((row) => [row.accountId, row.unitsMicro ?? 0])),
    places: new Map((profiles.data ?? []).filter((row) => row.coretaxFields.inst?.trim()).map((row) => [row.accountId, row.coretaxFields.inst!.trim()])),
  };

  /*
   * The title row used to carry the running total, a text link and a dark rectangle at once, which at 390 px was
   * four things fighting for one line. Adding is one corner glyph, and it opens the add-asset page — the picker that
   * asks what you own and then draws the form that choice needs — rather than unfolding every field of every kind
   * over the list you came to read.
   */
  const estimatesStale = stale.filter((row) => row.method !== 'Units × price');
  /*
   * The corner beside + opens Passive income: what the shares and bonds held pay in dividends and coupons, a year at a glance and
   * month by month (owner, 23 Oct). It used to hold the price tag; Update prices is now in each priced holding's
   * Settings, under Prices. The glyph is a yield's sign, chosen over coins, a hand of them and a sprout (owner, 23 Oct).
   */
  /*
   * What the investments held now have gained or lost against what they cost, under the total (owner, 8 Dec 2026, A of
   * the unrealised mockup): one line, opening the Gain and loss page. Investments only — a laptop or a car loses value
   * by use, not by a market — so the share is of what they cost, never of the total above it. Said only when there is a
   * gain or a loss to say and every rate is in.
   */
  const gains = values.data && held.data ? gainLossFrom(values.data, baseCurrency, held.data.rates).total : null;
  const gainLine =
    gains && gains.gainMinor !== null && gains.gainMinor !== 0 && gains.costMinor ? (
      <Link
        to="/net-worth/investments/gain-loss"
        data-testid="assets-gain-line"
        className={cx('ph-focus tabular font-medium', gains.gainMinor > 0 ? 'text-[var(--ph-up-tone)]' : 'text-[var(--ph-alarm-tone)]')}
      >
        <span aria-hidden>{gains.gainMinor > 0 ? '▲' : '▼'}</span> {formatMinor(Math.abs(gains.gainMinor), baseCurrency)} ({percentLabel(Math.abs(gains.gainMinor), gains.costMinor).slice(1)})
        <span className="text-[var(--ph-ink-3)]"> {gains.gainMinor > 0 ? 'gain' : 'loss'} ›</span>
      </Link>
    ) : undefined;
  const income: CornerAction = { key: 'income', label: 'Passive income', glyph: <Percent size={19} aria-hidden />, to: '/net-worth/investments/dividends' };
  const actions: CornerAction[] = [income, { key: 'add', label: 'Add asset', glyph: <Plus size={22} aria-hidden />, to: '/net-worth/assets/new' }];

  return (
    <div className={SCREEN}>
      <PushedTitle title="Assets" back="Net worth" backTo="/net-worth" actions={actions} />
      {/* A rate that is missing is named where the figure would be, because there is no box to put a figure in. */}
      {total.totalMinor === null && <Empty>No {total.missing.join(', ')} rate yet, so these assets cannot be added up. Each figure below is exact.</Empty>}
      <ErrorBox error={values.error ?? profiles.error ?? accounts.error ?? held.error ?? links.error ?? securities.error ?? joint.error} />

      {/*
       * The page's figure, inside the box it is made of: the boxes under it are that total divided, so the number and
       * the drawing of it read as one thing rather than a figure with a chart somewhere below it. The caption went
       * with the move — the page is called Assets, and the box sits under that title.
       *
       * What the total is made of is drawn where the list it divides is. It used to sit on the Overview's own column,
       * beside a total it was read as part of; here the page is about what is owned, and the chart is that page's
       * subject: one segment per section of the statement, in the catalogue's own words.
       */}
      {total.totalMinor !== null && live.length > 0 && (
        <Panel wide className="mb-[18px] space-y-2">
          <div data-testid="assets-total">
            {/* What the list below comes to, in the page's ink: a red total warned about rows that warn about nothing. */}
            <Hero minor={total.totalMinor} currency={baseCurrency} plain align="center" caption={gainLine} />
          </div>
          {shares.shown.length > 0 && (
            <ShareBoxes
              segments={shares.shown}
              totalMinor={shares.heldMinor}
              currency={baseCurrency}
              iconOf={assetSectionTile}
              picked={active}
              onPick={pick}
              inner={deeper ? { key: active!, segments: kindShares!.shown, iconOf: (key) => assetKindTile(active!, key), picked: activeKind, onPick: setKind } : null}
            />
          )}
          {shares.below.length > 0 && (
            <p data-testid="assets-below-zero" className="text-footnote leading-[16px] text-[var(--ph-ink-3)]">
              {shares.below.map((segment, index) => (
                <span key={segment.key}>
                  {index > 0 && ' · '}
                  {segment.label} is below zero at <Money minor={segment.minor} currency={baseCurrency} />
                </span>
              ))}
              , so the chart divides the rest.
            </p>
          )}
        </Panel>
      )}

      {/* An estimate gone stale (a house, a car) has no price to fetch: it is named here, and its own page updates it. */}
      {estimatesStale.length > 0 && (
        <Panel header="Needs a fresh figure">
          <p className="text-footnote leading-[17px] text-[var(--ph-warn)]">{staleNote(estimatesStale)}</p>
        </Panel>
      )}

      {/* Nothing of its own and nothing shared: said once every read has settled (done or failed), never left blank. */}
      {live.length === 0 && onlyHere.length === 0 && sharedGroups.length === 0 && !values.isPending && !profiles.isPending && !accounts.isPending && !sharedNw.isPending && (
        <Empty action={{ label: 'Add asset', to: '/net-worth/assets/new' }}>No assets yet. Add a bank account, fund, gold or property to see it here.</Empty>
      )}
      {live
        .filter((group) => active === null || group.group === active)
        .map((group) => (
          // Keyed by the pick too, so a group picked opens afresh and goes back to its drawers when let go.
          <Group
            key={`${group.group}:${active === group.group}:${activeKind ?? ''}`}
            group={activeKind && active === group.group ? { ...group, drawers: group.drawers.filter((drawer) => drawer.key === activeKind) } : group}
            baseCurrency={baseCurrency}
            money={money}
            stocks={stocks}
            opened={active === group.group}
            kindKey={activeKind}
            markOf={markOf}
            // Every buy and sell, read on a page of its own: a row closing the section the trades are in.
            after={
              hasTrades && group.group === tradesHome ? (
                // Drawn as the kinds above it are drawn — the same glyph circle, 15 px medium name and ›, no second line — so it
                // reads as one more line of the section rather than a row of another size.
                <Drawer
                  tight={phone}
                  icon={<ArrowLeftRight size={16} aria-hidden />}
                  label="All trades"
                  open={false}
                  separator
                  testId="all-trades"
                  onToggle={() => void navigate({ to: '/net-worth/investments/trades' })}
                />
              ) : undefined
            }
          />
        ))}

      {/* The own accounts the household never received: on this phone only, ringed as one's own, counted in nothing above. */}
      {onlyHere.length > 0 && (
        <InsetGroup header="Only on this phone" footer="Not shared, so not in the household total.">
          {onlyHere.map((row) => (
            <Row key={row.accountId} row={row} baseCurrency={baseCurrency} money={money} mark={markOf?.(row.owner)} />
          ))}
        </InsetGroup>
      )}

      {sharedGroups.map((shared) => (
        <InsetGroup key={shared.owner} header={shared.header}>
          {shared.items.map((each) => (
            <InsetRow
              key={each.itemId}
              to="/net-worth/shared/$itemId"
              params={{ itemId: each.itemId }}
              testId={`assets-shared-${each.itemId}`}
              title={each.name}
              value={<Money minor={each.balanceMinor} currency={each.currency} />}
              valueTone="ink"
            />
          ))}
        </InsetGroup>
      ))}

      {sold.length > 0 && (
        <>
          <InsetGroup>
            <InsetRow title={`${showSold ? 'Hide' : 'Show'} sold holdings (${sold.length})`} onClick={() => setShowSold((open) => !open)} action />
          </InsetGroup>
          {showSold && (
            <InsetGroup header="Sold">
              {sold.map((row) => (
                <Row key={row.accountId} row={row} baseCurrency={baseCurrency} money={money} />
              ))}
            </InsetGroup>
          )}
        </>
      )}

      {/* A car or a house sold, or an asset archived: each opens its own read-only page. In grey, because none of it is held. */}
      {(gone.data ?? []).length > 0 && (
        <InsetGroup>
          <InsetRow
            title="Sold and archived"
            testId="gone-toggle"
            value={String(gone.data!.length)}
            chevron={false}
            onClick={() => setShowGone((open) => !open)}
          />
          {showGone &&
            gone.data!.map((item) => (
              <InsetRow
                key={item.accountId}
                to="/net-worth/assets/$accountId"
                params={{ accountId: item.accountId }}
                testId={`gone-row-${item.accountId}`}
                title={<span className="text-[var(--ph-ink-3)]">{item.name}</span>}
                subtitle={item.status === 'sold' ? 'Sold' : 'Archived'}
                value={item.figureMinor === null ? undefined : <Money minor={item.figureMinor} currency={item.currency} />}
                valueTone="ink-3"
              />
            ))}
        </InsetGroup>
      )}
    </div>
  );
}
