import { formatMinor, formatUnits } from '@expanses/core';
import type { TradeRow } from '@expanses/db';
import { Plus, Tag, X } from 'lucide-react';
import { useState } from 'react';
import { useApp } from '../../app/context';
import { Sheet } from '../../app/Sheet';
import { usePhone } from '../../app/use-phone';
import { useAccounts } from '../../lib/queries';
import { type GroupChild, InsetGroup, InsetRow, SearchPill, SegmentedControl, SelectCircle } from '../../ui/native';
import { useAssetProfiles, useTrades } from '../networth/queries';
import { longDay } from './goal-cards';
import { useGoals } from './queries';
import { AccountGlyph, FormReserveSheet, type SetAsideState } from './SetAside';
import { allTicked, askAboutMoves, freeFirst, toggleAll, toggleOne } from './tag-selection';

/** What the Funding sheet keeps while the goal form is open: the buys tagged to the goal, changed only when ✓ saves the goal. */
export interface TagState {
  /** Every buy tagged to this goal now, in the order the sheet shows them. */
  ids: readonly string[];
  add: (tradeId: string) => void;
  remove: (tradeId: string) => void;
}

/** The buys a goal can be tagged with: bought, not given back, and not one side of a switch. */
export const taggable = (trades: readonly TradeRow[]) => trades.filter((trade) => trade.kind === 'buy' && trade.status === 'active' && !trade.switchedWith);

/** The kinds Tag a purchase files holdings under, in the order its tabs and groups run. */
type HoldingKind = 'stock' | 'fund' | 'bond' | 'gold' | 'other';
const KIND_ORDER: readonly HoldingKind[] = ['stock', 'fund', 'bond', 'gold', 'other'];
const KIND_TITLES: Record<HoldingKind, string> = { stock: 'Stocks', fund: 'Funds', bond: 'Bonds', gold: 'Gold', other: 'Other' };

/** What the sheet says about a holding's names and sizes, read once for its rows. */
function useHoldingWords() {
  const { ws } = useApp();
  const accounts = useAccounts().data ?? [];
  const profiles = useAssetProfiles().data ?? [];
  const nameOf = (accountId: string) => accounts.find((row) => row.id === accountId)?.name ?? 'Holding';
  /** The size of one or several buys of the same holding: their units added up, or — with no units — what was paid. */
  const sizeOfAll = (buys: readonly TradeRow[]) => {
    const accountId = buys[0]!.accountId;
    const units = buys.reduce((total, trade) => total + trade.unitsMicro, 0);
    if (units > 0) {
      const kind = profiles.find((row) => row.accountId === accountId)?.unitKind;
      return `${formatUnits(units)} ${kind === 'grams' ? 'g' : kind === 'shares' ? 'shares' : 'units'}`;
    }
    const currency = accounts.find((row) => row.id === accountId)?.currency ?? ws.baseCurrency;
    return formatMinor(buys.reduce((total, trade) => total + trade.grossMinor + trade.feeMinor + trade.taxMinor, 0), currency);
  };
  const sizeOf = (trade: TradeRow) => sizeOfAll([trade]);
  /** What a buy cost, in its holding's money. */
  const paidOf = (trade: TradeRow) => {
    const currency = accounts.find((row) => row.id === trade.accountId)?.currency ?? ws.baseCurrency;
    return formatMinor(trade.grossMinor + trade.feeMinor + trade.taxMinor, currency);
  };
  /** The kind a holding is filed under, from its profile; a holding with none is "other". */
  const kindOf = (accountId: string): HoldingKind => {
    const kind = profiles.find((row) => row.accountId === accountId)?.assetKind;
    return kind === 'stock' || kind === 'fund' || kind === 'bond' || kind === 'gold' ? kind : 'other';
  };
  return { nameOf, sizeOf, sizeOfAll, paidOf, kindOf };
}

/** One tagged buy: its holding and size, and a ✕ that lets it go. */
function TaggedRow({ trade, onRemove, position }: GroupChild & { trade: TradeRow; onRemove: () => void }) {
  const { nameOf, sizeOf } = useHoldingWords();
  return (
    <div className="relative pr-[30px]" data-testid="tagged-row">
      <InsetRow position={position} title={nameOf(trade.accountId)} subtitle={`Bought ${longDay(trade.occurredOn)}`} value={sizeOf(trade)} chevron={false} plain />
      <button
        type="button"
        aria-label={`Remove ${nameOf(trade.accountId)}`}
        onClick={onRemove}
        className="ph-focus-inset absolute top-[10px] right-[4px] flex h-[34px] w-[30px] items-center justify-center text-[var(--ph-ink-3)]"
      >
        <X size={16} aria-hidden />
      </button>
    </div>
  );
}

/** A holding's buys, each with a tick (all ticked when it opens), a "Select all" row, and "Tag N" for the ticked ones. */
function BuysSheet({
  name,
  buys,
  sizeOf,
  paidOf,
  serves,
  onTag,
  onClose,
  busy = false,
}: {
  name: string;
  buys: readonly TradeRow[];
  sizeOf: (trade: TradeRow) => string;
  paidOf: (trade: TradeRow) => string;
  serves: (trade: TradeRow) => string;
  onTag: (tradeIds: string[]) => void;
  onClose: () => void;
  /** True while the tags are being written: Tag N waits. */
  busy?: boolean;
}) {
  const all = buys.map((trade) => trade.id);
  const [ticked, setTicked] = useState<string[]>(all);
  const every = allTicked(all, ticked);
  const count = ticked.length;
  return (
    <Sheet title={name} onClose={onClose} grouped confirm={{ label: `Tag ${count}`, disabled: count === 0 || busy, run: () => onTag(all.filter((id) => ticked.includes(id))) }}>
      <div className="overflow-hidden rounded-[11px] bg-[var(--ph-surface)] [&>*+*]:border-t-[0.5px] [&>*+*]:border-[var(--ph-hair)]">
        <button
          type="button"
          role="checkbox"
          aria-checked={every}
          aria-label="Select all"
          data-testid="taggable-all"
          onClick={() => setTicked(toggleAll(all, ticked))}
          className="ph-focus-inset flex min-h-[46px] w-full items-center gap-[10px] px-[13px] text-left active:bg-[var(--ph-fill)]"
        >
          <SelectCircle picked={every} className="h-[22px] w-[22px]" />
          <span className="text-subheadline text-[var(--ph-ink)]">Select all</span>
        </button>
        {buys.map((trade) => {
          const on = ticked.includes(trade.id);
          return (
            <button
              key={trade.id}
              type="button"
              role="checkbox"
              aria-checked={on}
              aria-label={`Bought ${longDay(trade.occurredOn)}, ${sizeOf(trade)}`}
              data-testid="taggable-row"
              onClick={() => setTicked(toggleOne(ticked, trade.id))}
              className="ph-focus-inset flex min-h-[46px] w-full items-center gap-[10px] px-[13px] text-left active:bg-[var(--ph-fill)]"
            >
              <SelectCircle picked={on} className="h-[22px] w-[22px]" />
              <span className="min-w-0 flex-1 py-[6px]">
                <span className="block truncate text-subheadline text-[var(--ph-ink)]">{`Bought ${longDay(trade.occurredOn)} · ${sizeOf(trade)}`}</span>
                {trade.unitsMicro > 0 && <span className="block truncate text-footnote leading-[16px] text-[var(--ph-ink-3)]">{`Paid ${paidOf(trade)}`}</span>}
              </span>
              <span className="shrink-0 whitespace-nowrap text-footnote text-[var(--ph-ink-3)]">{serves(trade)}</span>
            </button>
          );
        })}
      </div>
    </Sheet>
  );
}

/**
 * Tag a purchase: a search and tabs by kind on top, then the holdings that have earlier buys left to tag. A holding
 * opens its own sheet of buys, each with when and how much it was and which goal it already serves, all ticked. Unticking
 * leaves a buy out; "Tag N" tags the ticked ones together, and asks once, naming the goals, when some serve another goal.
 */
export function TagPurchaseSheet({
  goalId,
  tagged,
  onPickMany,
  savedLater = false,
  onClose,
}: {
  goalId: string | undefined;
  tagged: readonly string[];
  /** Takes the ticked buys; a promise (the goal page, which tags them at once) keeps the sheet open until it settles. */
  onPickMany: (tradeIds: string[]) => void | Promise<void>;
  /** True on the goal form, where the tags are written when the goal is saved. */ savedLater?: boolean;
  onClose: () => void;
}) {
  const trades = taggable(useTrades().data ?? []).filter((trade) => !tagged.includes(trade.id));
  const goals = useGoals().data ?? [];
  const { nameOf, sizeOf, sizeOfAll, paidOf, kindOf } = useHoldingWords();
  const [asking, setAsking] = useState<{ ids: string[]; count: number; goals: string[] } | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [tab, setTab] = useState<HoldingKind | 'all'>('all');
  /*
   * A phone's search is the pill at the sheet's foot: while it is in use the kind tabs go, and it looks through every
   * kind, so no hidden tab narrows what it finds.
   */
  const phone = usePhone();
  const [finding, setFinding] = useState(false);
  const kindShown: HoldingKind | 'all' = phone && finding ? 'all' : tab;
  const [picking, setPicking] = useState(false);
  /*
   * The sheet goes only once the pick is taken: on the goal page that is once the tags are written, so nothing that
   * follows (leaving the page, a Use saved straight after) runs while they are still on their way, and the page under
   * the sheet already shows them.
   */
  const pick = async (ids: string[]) => {
    if (picking) return;
    setPicking(true);
    try {
      await onPickMany(ids);
    } finally {
      setPicking(false);
    }
    onClose();
  };
  const serves = (trade: TradeRow) => (trade.goalParts?.length ? 'Several goals' : (goals.find((goal) => goal.id === trade.goalId)?.name ?? 'No goal'));

  // One entry per holding, with its buys left to tag, oldest first as the ledger has them.
  const byAccount = new Map<string, TradeRow[]>();
  for (const trade of trades) byAccount.set(trade.accountId, [...(byAccount.get(trade.accountId) ?? []), trade]);
  // Holdings with a buy on no goal first; the ones whose buys all serve goals after, still open to a move (owner, 28 Nov).
  const holdings = freeFirst([...byAccount].map(([accountId, buys]) => ({ accountId, buys, kind: kindOf(accountId), name: nameOf(accountId) })));
  const kinds = KIND_ORDER.filter((kind) => holdings.some((holding) => holding.kind === kind));
  const wanted = typed.trim().toLowerCase();
  const shown = holdings.filter((holding) => holding.name.toLowerCase().includes(wanted) && (kindShown === 'all' || holding.kind === kindShown));
  const groups = (kindShown === 'all' ? kinds : [kindShown]).map((kind) => ({ kind, items: shown.filter((holding) => holding.kind === kind) })).filter((group) => group.items.length > 0);
  const holding = holdings.find((row) => row.accountId === opened);

  const holdingRow = (item: (typeof holdings)[number]) => (
    <InsetRow
      key={item.accountId}
      testId="taggable-holding"
      title={item.free > 0 ? item.name : <span className="text-[var(--ph-ink-3)]">{item.name}</span>}
      // How many of its buys serve no goal yet, in the gain's ink; a holding with none left says so, greyed.
      subtitle={
        item.free > 0 ? (
          <span className="text-[var(--ph-up-ink)]">{`${item.free} of ${item.buys.length} free · ${sizeOfAll(item.buys)}`}</span>
        ) : (
          `All on goals · ${sizeOfAll(item.buys)}`
        )
      }
      plain
      onClick={() => setOpened(item.accountId)}
    />
  );

  return (
    <>
      <Sheet
        title="Tag a purchase"
        onClose={onClose}
        grouped
        tall
        // Half height on a phone, as every picker opens, with the search at its foot.
        search={trades.length > 0 ? { value: typed, onChange: setTyped, active: finding, onActive: setFinding, placeholder: 'Search holdings', label: 'Find a holding' } : undefined}
      >
        {trades.length === 0 ? (
          <InsetGroup>
            <InsetRow title="No purchases to tag" subtitle="Bonds, shares, funds and gold bought are listed here." chevron={false} />
          </InsetGroup>
        ) : (
          <>
            {!phone && (
              <div className="mb-3">
                <SearchPill value={typed} onChange={setTyped} onClose={() => setTyped('')} placeholder="Search holdings" label="Find a holding" />
              </div>
            )}
            {!(phone && finding) && (
            <SegmentedControl
              segments={[{ key: 'all', label: 'All' }, ...kinds.map((key) => ({ key, label: KIND_TITLES[key] }))]}
              value={tab}
              onChange={(key) => setTab(key as HoldingKind | 'all')}
              max={kinds.length + 1}
              label="Kind"
              className="mb-3 w-full"
            />
            )}
            {groups.map((group) => (
              <InsetGroup key={group.kind} header={kindShown === 'all' ? KIND_TITLES[group.kind] : undefined}>
                {group.items.map(holdingRow)}
              </InsetGroup>
            ))}
            {groups.length === 0 && <p className="px-4 py-3 text-subheadline text-[var(--ph-ink-3)]">Nothing matches.</p>}
          </>
        )}
      </Sheet>
      {holding && (
        <BuysSheet
          key={holding.accountId}
          name={holding.name}
          buys={holding.buys}
          sizeOf={sizeOf}
          paidOf={paidOf}
          serves={serves}
          onClose={() => setOpened(null)}
          busy={picking}
          onTag={(ids) => {
            const moves = askAboutMoves(holding.buys, ids, goalId, (id) => goals.find((goal) => goal.id === id)?.name ?? 'No goal');
            if (moves.count === 0) void pick(ids);
            else setAsking({ ids, ...moves });
          }}
        />
      )}
      {asking && (
        <Sheet title={asking.count === 1 ? 'Move this purchase?' : 'Move these purchases?'} onClose={() => setAsking(null)} grouped>
          <p className="px-[4px] pb-[10px] text-subheadline leading-[20px] text-[var(--ph-ink-2)]">
            {asking.count === 1 ? '1 of the ticked purchases serves' : `${asking.count} of the ticked purchases serve`} {asking.goals.join(', ')}. {asking.count === 1 ? 'It moves' : 'They move'} to this goal{savedLater ? ' when the goal is saved' : ''}.
          </p>
          <InsetGroup>
            <InsetRow
              title="Move to this goal"
              label="Move to this goal"
              action
              disabled={picking}
              onClick={() => void pick(asking.ids)}
            />
          </InsetGroup>
          <InsetGroup>
            <InsetRow title="Keep where they are" label="Keep where they are" action onClick={() => setAsking(null)} />
          </InsetGroup>
        </Sheet>
      )}
    </>
  );
}

/**
 * Funding: everything that counts toward the goal, in two boxes (owner, 28 Nov, 18). Cash and cash equivalents lists
 * the accounts money is reserved in, each opening the Reserve sheet on its figure, then "Reserve" for the whole sheet;
 * Bonds, shares and funds lists the purchases tagged to the goal, then "Tag a purchase". Nothing is written until the
 * goal itself is saved with ✓, so the sheet's own ✓ only puts the sheet away.
 */
export function FundingSheet({ goalId, goalName, setAside, tags, onClose }: { goalId: string | undefined; goalName: string; setAside: SetAsideState; tags: TagState; onClose: () => void }) {
  const trades = useTrades().data ?? [];
  const accounts = useAccounts().data ?? [];
  const [tagging, setTagging] = useState(false);
  // The Reserve sheet, open on one account's figure or on none ('all').
  const [reserving, setReserving] = useState<string | 'all' | null>(null);
  const rows = tags.ids.map((id) => trades.find((trade) => trade.id === id)).filter((trade): trade is TradeRow => !!trade);
  const nameOf = (account: { name: string; parentId: string | null; currency: string | null }) => {
    const parent = account.parentId ? accounts.find((row) => row.id === account.parentId) : undefined;
    return parent ? `${parent.name} · ${setAside.currencyOf(account)}` : account.name;
  };
  const reserved = setAside.eligible.filter((account) => setAside.amountOf(account) > 0);
  return (
    <>
      <Sheet title="Funding" onClose={onClose} grouped confirm={{ label: 'Done', disabled: setAside.over, run: onClose }}>
        <InsetGroup header="Cash and cash equivalents">
          {[
            ...reserved.map((account) => (
              <InsetRow
                key={account.id}
                testId="funding-reserved-row"
                icon={<AccountGlyph subtype={account.subtype} />}
                title={nameOf(account)}
                value={formatMinor(setAside.amountOf(account), setAside.currencyOf(account))}
                valueTone={setAside.overOf(account) ? 'warn' : 'ink'}
                onClick={() => setReserving(account.id)}
              />
            )),
            <InsetRow
              key="reserve"
              testId="funding-reserve-row"
              label="Reserve"
              icon={<Plus size={16} aria-hidden className="text-[var(--ph-tint)]" />}
              title={<span className="text-[var(--ph-tint)]">Reserve</span>}
              chevron={false}
              onClick={() => setReserving('all')}
            />,
          ]}
        </InsetGroup>
        <InsetGroup header="Bonds, shares and funds">
          {[
            ...rows.map((trade) => <TaggedRow key={trade.id} trade={trade} onRemove={() => tags.remove(trade.id)} />),
            <InsetRow
              key="tag"
              testId="funding-tag-row"
              label="Tag a purchase"
              icon={<Tag size={16} aria-hidden className="text-[var(--ph-tint)]" />}
              title={<span className="text-[var(--ph-tint)]">Tag a purchase</span>}
              chevron={false}
              onClick={() => setTagging(true)}
            />,
          ]}
        </InsetGroup>
      </Sheet>
      {reserving !== null && <FormReserveSheet state={setAside} goalName={goalName} focusId={reserving === 'all' ? null : reserving} onClose={() => setReserving(null)} />}
      {tagging && <TagPurchaseSheet goalId={goalId} tagged={tags.ids} onPickMany={(ids) => ids.forEach(tags.add)} savedLater onClose={() => setTagging(false)} />}
    </>
  );
}
