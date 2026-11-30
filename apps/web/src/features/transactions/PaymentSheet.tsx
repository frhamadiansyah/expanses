import { ArrowLeftRight, CircleDashed, CreditCard, Plus, User } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { cx } from '../../ui';
import { OWNED_TOGETHER, SearchPill, type Segment, SegmentedControl, TreeLines, TreeStem, TwoPersonMark } from '../../ui/native';
import { currencyInfo, formatMinor, type MoneyAccountSubtype, type PaymentOption } from '@expanses/core';
import type { AccountRow, CardRow, PaidWithItem } from '@expanses/db';
import { Sheet, SheetSearchButton } from '../../app/Sheet';
import { usePhone } from '../../app/use-phone';
import { type FormStep, NewCardForm } from '../ownables/AddDebtPage';
import { CashAccountForm } from '../ownables/CashAccountForm';
import { paymentKey, placeholderLabel } from './quick-row';
import type { FormDraft } from './tx-form';
import { useAccountNumberLast4, useWalletLast4 } from '../cards/card-queries';
import { assetKindTile } from '../ownables/catalogue-view';
import { useBalances } from '../../lib/queries';
import { accountTreeSections, isCardOption, openingParent, paymentLabel, TREE_SECTIONS, type TreeRow, type TreeSection, type TreeSectionKey, treeKindOf } from './account-tree';
import { splitLast4 } from '../wallet/wallet-joint';
import { partnerItemDigits } from '../sharing/sharing-copy';
import { reimbursementLabel } from './reimbursement-form';

export { isCardOption, paymentLabel };

/**
 * Whether a Paid with row answers what was typed: its name (with a card's last digits), whose it is, or its
 * currency — "bca", "7788", "andi", "usd". Nothing typed keeps every row.
 */
export function matchesPayment(option: PaymentOption, currency: string | null | undefined, typed: string): boolean {
  const wanted = typed.trim().toLowerCase();
  if (!wanted) return true;
  return [paymentLabel(option), option.last4 ?? '', option.holderName ?? '', currency ?? ''].some((text) => text.toLowerCase().includes(wanted));
}

/** What the Paid with row shows once something is chosen, or nothing when it is still empty. */
export function chosenPayment(options: readonly PaymentOption[], draft: FormDraft, placeholders: ReadonlySet<string> = new Set()): string {
  // A placeholder the row names reads as who paid (§4.4, final review minor 2).
  if (placeholders.has(draft.moneyId)) return placeholderLabel(options.find((option) => option.accountId === draft.moneyId)?.accountName ?? '');
  const found = options.find((option) => option.accountId === draft.moneyId && (option.cardId ?? '') === draft.cardId);
  return found ? paymentLabel(found) : (options.find((option) => option.accountId === draft.moneyId)?.accountName ?? '');
}

/**
 * The row a purchase's own account and card stand on: the row naming that card, else the account's own row when it names
 * no card — an account with one card in use is one row, and a purchase saved naming that card is on it. A purchase on a
 * card since removed (`removed`) stands on none: neither another card on the account nor the one still in use paid.
 */
export function pickedPayment(options: readonly PaymentOption[], accountId: string, cardId: string, removed = false): PaymentOption | undefined {
  if (removed) return undefined;
  return (
    options.find((option) => option.accountId === accountId && (option.cardId ?? '') === cardId) ??
    options.find((option) => option.accountId === accountId && !option.cardId)
  );
}

/**
 * What Paid with reads on an older purchase made on a card since removed: the account, and the card's digits with
 * "removed card". It is the purchase's value, shown as it is, and never offered for another purchase.
 */
export function removedCardPayment(cards: readonly CardRow[], accounts: readonly AccountRow[], accountId: string, cardId: string): { value: string; caption: string } | null {
  const card = cardId ? cards.find((row) => row.id === cardId && row.accountId === accountId && row.archived) : undefined;
  if (!card) return null;
  return { value: accounts.find((account) => account.id === accountId)?.name ?? '', caption: `···· ${card.last4 ?? '????'} · removed card` };
}

/**
 * The digits a Paid with choice is known by: a card's own, else a bank account's number (0080), else a wallet's phone;
 * a pocket its account's when it has none of its own. The sheet's rows and the form's chosen row both read them.
 */
export function paymentDigits(
  option: Pick<PaymentOption, 'accountId' | 'last4'>,
  accounts: readonly AccountRow[],
  numbers: Readonly<Record<string, string>> | undefined,
  phones: Readonly<Record<string, string>> | undefined,
): string | null {
  const digitsOf = (accountId: string) => numbers?.[accountId] ?? phones?.[accountId];
  const parentId = accounts.find((a) => a.id === option.accountId)?.parentId ?? '';
  return option.last4 ?? digitsOf(option.accountId) ?? digitsOf(parentId) ?? null;
}

/** `paymentDigits`, with the numbers and phones on record. */
export function usePaymentDigits(accounts: readonly AccountRow[]): (option: Pick<PaymentOption, 'accountId' | 'last4'>) => string | null {
  const numbers = useAccountNumberLast4().data;
  const phones = useWalletLast4().data;
  return (option) => paymentDigits(option, accounts, numbers, phones);
}

export type PaymentTab = 'accounts' | 'cards';

/**
 * The tab Paid with opens on: the kind of what is chosen now — so someone who pays by card opens on their cards —
 * or Accounts when nothing is chosen yet.
 */
export function openingPaymentTab(options: readonly PaymentOption[], accounts: readonly AccountRow[], chosenAccountId: string, chosenCardId: string): PaymentTab {
  const chosen = options.find((option) => option.accountId === chosenAccountId && (option.cardId ?? '') === chosenCardId)
    ?? options.find((option) => option.accountId === chosenAccountId);
  if (!chosen) return 'accounts';
  return isCardOption(chosen, accounts.find((a) => a.id === chosen.accountId)) ? 'cards' : 'accounts';
}

/** A partner's shared items, under their name: "Rina's, shared with Home" on a transfer's From and To (§7.2). */
export interface SharedPaymentSection {
  key: string;
  title: string;
  items: PaidWithItem[];
}

/** The group heading a partner's shared items sit under; an owner this device has no name for reads as the household's. */
export const sharedTitle = (ownerName: string | null): string => (ownerName ? `${ownerName}’s, shared` : 'Shared in the household');

/**
 * How a partner's shared item reads on a row, as one's own does: its name, and the digits it is known by apart from it
 * — the four its owner's phone sends (`face.last4`), else a card's, which an older build still sends inside the name
 * ("Rina Card ···· 5678"). A pocket is named by its account, its currency at the row's end, as one's own pocket is.
 */
export function sharedItemLook(item: PaidWithItem): { name: string; last4: string | null } {
  return { name: item.pocketOf?.name ?? splitLast4(item.name).name, last4: partnerItemDigits(item) };
}

/** The group a partner's item is drawn under, by the rule one's own are (`treeKindOf`): a credit card under Credit cards. */
export const sharedKindOf = (item: Pick<PaidWithItem, 'subtype'>): TreeSectionKey => (item.subtype === 'credit_card' ? 'cards' : treeKindOf(item.subtype));

/** Whether a partner's item answers what was typed, as one's own row does (`accountTreeSections`): its name, digits or currency. */
function sharedMatches(item: PaidWithItem, typed: string): boolean {
  const wanted = typed.trim().toLowerCase();
  if (!wanted) return true;
  const look = sharedItemLook(item);
  return [look.name, item.name, look.last4 ?? '', item.currency].some((text) => text.toLowerCase().includes(wanted));
}

/** Whether the form can offer the partner's items at all: only in the net-worth group's workspace (§7.1, D14). */
const sharedHere = (where: { formBookId: string; groupWorkspaceBookId: string | null | undefined }) =>
  Boolean(where.groupWorkspaceBookId) && where.formBookId === where.groupWorkspaceBookId;

/** A tab narrows to its kind — a credit card on Credit cards, the rest on Accounts; a search looks across both. */
const sharedOnTab = (item: PaidWithItem, tab: PaymentTab | null, typed: string) =>
  typed.trim() !== '' || tab === null || (item.subtype === 'credit_card' ? 'cards' : 'accounts') === tab;

/**
 * Transfer's From and To (§7.2): the partner's shared items, one section per owner after this person's own accounts,
 * only in the net-worth group's workspace. A tab narrows to its own kind and a search looks across both, as the own
 * rows do.
 */
export function sharedPaymentSections(
  items: readonly PaidWithItem[],
  where: { formBookId: string; groupWorkspaceBookId: string | null | undefined; title?: (ownerName: string | null) => string },
  tab: PaymentTab | null,
  typed: string,
): SharedPaymentSection[] {
  const titleOf = where.title ?? sharedTitle;
  if (!sharedHere(where)) return [];
  const sections: SharedPaymentSection[] = [];
  for (const item of items) {
    if (!sharedOnTab(item, tab, typed) || !sharedMatches(item, typed)) continue;
    let section = sections.find((s) => s.key === item.owner);
    if (!section) sections.push((section = { key: item.owner, title: titleOf(item.ownerName), items: [] }));
    section.items.push(item);
  }
  return sections;
}

/** A partner's item as a row among one's own (`mixedPaymentSections`). */
export interface SharedRow {
  type: 'shared';
  item: PaidWithItem;
}

/** A group of Paid with's rows: one's own (`TreeRow`), then the partner's (`SharedRow`). */
export interface MixedSection {
  key: TreeSectionKey;
  title: string;
  rows: (TreeRow | SharedRow)[];
}

/**
 * The partner's items in the order their owner's own sheet lists them: those placed by Reorder cards first, by place
 * (`sortOrder`), then the rest by name; a pocket at its account's place. Several owners keep the order they came in.
 */
function inOwnersOrder(items: readonly PaidWithItem[]): PaidWithItem[] {
  const owners = [...new Set(items.map((item) => item.owner))];
  const placed = (item: PaidWithItem) => ((item.sortOrder ?? 0) > 0 ? 0 : 1);
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return [...items].sort(
    (a, b) =>
      owners.indexOf(a.owner) - owners.indexOf(b.owner) ||
      placed(a) - placed(b) ||
      (a.sortOrder ?? 0) - (b.sortOrder ?? 0) ||
      cmp(sharedItemLook(a).name, sharedItemLook(b).name) ||
      cmp(a.currency, b.currency) ||
      cmp(a.itemId, b.itemId),
  );
}

/**
 * Paid with's groups with the partner's shared items among one's own (owner, 1 Dec 2026, 1b-iv): each under the group
 * of its kind, by the rule one's own are (`sharedKindOf`), after one's own rows, in its owner's order
 * (`inOwnersOrder`). No heading or mark says whose a row is; the names do. Only in the net-worth group's workspace
 * (`where`); a tab narrows to its kind and a search finds a partner's row as it finds one's own.
 */
export function mixedPaymentSections(
  own: readonly TreeSection[],
  shared: { items: readonly PaidWithItem[]; formBookId: string; groupWorkspaceBookId: string | null | undefined } | undefined,
  tab: PaymentTab | null,
  typed: string,
): MixedSection[] {
  const theirs = shared && sharedHere(shared) ? inOwnersOrder(shared.items.filter((item) => sharedOnTab(item, tab, typed) && sharedMatches(item, typed))) : [];
  return TREE_SECTIONS.map(({ key, title }): MixedSection => ({
    key,
    title,
    rows: [
      ...(own.find((section) => section.key === key)?.rows ?? []),
      ...theirs.filter((item) => sharedKindOf(item) === key).map((item): SharedRow => ({ type: 'shared', item })),
    ],
  })).filter((section) => section.rows.length > 0);
}

/** The label with the typed words marked, as search in Mail marks them. */
export function Marked({ text, typed }: { text: string; typed: string }) {
  const wanted = typed.trim().toLowerCase();
  const at = wanted ? text.toLowerCase().indexOf(wanted) : -1;
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark className="rounded-[3px] bg-[color-mix(in_srgb,var(--ph-tint)_22%,transparent)] text-inherit">{text.slice(at, at + wanted.length)}</mark>
      {text.slice(at + wanted.length)}
    </>
  );
}

const TABS: readonly Segment[] = [
  { key: 'accounts', label: 'Accounts' },
  { key: 'cards', label: 'Credit cards' },
];

/** One box of rows in the sheet's look, a hairline between rows; shared with the Investment sheet. */
export const LIST = 'overflow-hidden rounded-[11px] bg-[var(--ph-surface)] [&>li+li>button>.ph-row-body]:border-t-[0.5px] [&>li+li>button>.ph-row-body]:border-[var(--ph-hair)]';

export function PaymentSheet({
  title,
  options: allOptions,
  accounts,
  chosenAccountId = '',
  chosenCardId = '',
  chosenCardRemoved = false,
  cards = false,
  onPick,
  onClose,
  adding: addable,
  placeholders = new Set<string>(),
  footer,
  shared,
  people,
  leadCurrency,
  notRecorded,
  reimbursement,
}: {
  /** "Paid with", "Deposit method", "From" or "To", as the mode names it. */
  title: string;
  options: readonly PaymentOption[];
  accounts: readonly AccountRow[];
  /** What is chosen now, which decides the tab the sheet opens on. */
  chosenAccountId?: string;
  chosenCardId?: string;
  /** The chosen card was removed since: the purchase's value, which no row in the list stands for. */
  chosenCardRemoved?: boolean;
  /** Whether a card can answer this question — Paid with, not Deposit method — which is when the tabs are drawn. */
  cards?: boolean;
  onPick: (option: PaymentOption) => void;
  onClose: () => void;
  /**
   * Add account (or, on the Credit cards tab, Add credit card) at the foot of the list, for the one that is not on it
   * yet. It is a step inside this sheet — ‹ back, ✓ save — and what it makes is handed to `onAdded`, already picked.
   * `kinds` are the kinds of account this question can take, the first of them the one the form starts on.
   */
  adding?: { kinds: readonly MoneyAccountSubtype[]; onAdded: (accountId: string) => void };
  /**
   * Placeholder accounts (§4.4): who paid, never a way to pay. One stays on the list only as the current value of a
   * purchase another member paid for, and reads "Paid by <name>"; any other is dropped here, whatever the caller passed.
   */
  placeholders?: ReadonlySet<string>;
  /** A line under the list, such as where to go instead for what is not on it. */
  footer?: string;
  /** To: the From's currency, whose pocket is listed first within an account, so a same-currency move is one tap. */
  leadCurrency?: string | null;
  /**
   * Joint net worth §7.1: the partner's shared items that can pay, offered when the form's workspace is the group's —
   * among one's own rows, each in its kind's group (1b-iv), or, with a `title`, in a section of their own (a transfer's
   * From and To). `chosenItemId` is the one Paid with names now, which no own row then does.
   */
  shared?: {
    items: readonly PaidWithItem[];
    formBookId: string;
    groupWorkspaceBookId: string | null | undefined;
    chosenItemId: string | null;
    onPick: (item: PaidWithItem) => void;
    /** A transfer's (§7.2): the heading over an owner's items, which keeps them in a section of their own. */
    title?: (ownerName: string | null) => string;
  };
  /**
   * A shared event's people without the app (owner, 26 Nov 2026), under "Paid by someone else" after one's own
   * accounts: picking one says that person paid, and no account of this person's did. Members with the app record
   * what they paid on their own phone, so they are never offered here. Left out, or with nobody in it, no group.
   */
  people?: {
    people: readonly { personId: string; name: string }[];
    chosenId: string | null;
    onPick: (personId: string) => void;
  };
  /**
   * Add asset's "Not recorded" (owner, 27 Nov 2026), in a group of its own at the foot: no account paid — something
   * owned long ago, a gift, an inheritance — so no balance moves. `chosen` while it is what Paid with says.
   */
  notRecorded?: { chosen: boolean; onPick: () => void };
  /**
   * A transfer's From (owner, 30 Nov 2026): the Business and Work workspaces that pay money back, one row each
   * ("Reimbursement · Business") under a "Reimbursement" group after the accounts. `chosenBookId` is the one From names
   * now; `scrollTo` opens the sheet with the group in view — the Income list's Reimbursement, with several to choose from.
   */
  reimbursement?: {
    sources: readonly { bookId: string; bookName: string }[];
    chosenBookId: string | null;
    onPick: (bookId: string) => void;
    scrollTo?: boolean;
  };
}) {
  /*
   * Every row carries the digits it is known by, shown beside its name and found by search: a card's own, else a bank
   * account's number (0080), else a wallet's phone. An account with one card used to show none, since its name alone
   * was enough to choose by — but the digits are how a statement or an alert names it. A pocket is known by its
   * account's digits when it has none of its own.
   */
  const digitsOf = usePaymentDigits(accounts);
  const balances = useBalances().data;
  const options = allOptions
    .filter((option) => !placeholders.has(option.accountId) || option.accountId === chosenAccountId)
    .map((option) => ({ ...option, last4: digitsOf(option) }));
  const [search, setSearch] = useState('');
  // D of the search mockup: no field on screen until ⌕ in the header asks for one; it then takes the tabs' row. A phone
  // has the pill at the sheet's foot instead (the sheet's `search`), and the tabs go while it is in use.
  const [finding, setFinding] = useState(false);
  const phone = usePhone();
  const [tab, setTab] = useState<PaymentTab>(() => openingPaymentTab(options, accounts, chosenAccountId, chosenCardId));
  const searching = search.trim() !== '';
  // Tabs wherever a card can pay, even with no card yet: the Credit cards tab is where one is added.
  const tabbed = cards;
  // Paid with: the partner's shared items among one's own, each in its kind's group (1b-iv). A transfer's From and To
  // keep them in a section of their own (`shared.title`): moving money to a partner is not paying with one's own.
  const sections = mixedPaymentSections(
    accountTreeSections(options, accounts, { tab: tabbed ? tab : null, typed: search, leadCurrency }),
    shared && !shared.title ? shared : undefined,
    tabbed ? tab : null,
    search,
  );
  const sharedSections = shared?.title ? sharedPaymentSections(shared.items, shared, tabbed ? tab : null, search) : [];
  // Money is always under its kind's heading; Credit cards only where another kind shares the screen with it.
  const headed = (key: string) => key !== 'cards' || sections.length > 1 || sharedSections.length > 0;
  // One account open at a time: the one holding the chosen pocket opens by itself.
  const [open, setOpen] = useState<string | null>(() => openingParent(accountTreeSections(options, accounts, { tab: null, typed: '' }), chosenAccountId));
  const adding: PaymentTab = tabbed ? tab : 'accounts';
  // New account / New credit card: a step this sheet moves to, not a sheet stacked on it, and not a page away.
  const [making, setMaking] = useState<PaymentTab | null>(null);
  // The card form's own step — its search for the card — is one more step of this sheet, never a sheet on top of it.
  const [inner, setInner] = useState<FormStep | null>(null);
  const [kind, setKind] = useState<MoneyAccountSubtype>(() => addable?.kinds[0] ?? 'bank');
  const [canSave, setCanSave] = useState(false);
  const formId = useId();
  // The row already in Paid with: its icon sits in a filled circle, so the currencies stay where they are.
  const picked = shared?.chosenItemId || people?.chosenId || notRecorded?.chosen
    ? undefined
    : pickedPayment(options, chosenAccountId, chosenCardId, chosenCardRemoved);

  const choose = (option: PaymentOption) => {
    onPick(option);
    onClose();
  };

  /** Where an account row's name starts: its 10 px padding, the 34 px lead and the 10 px gap. */
  const PARENT_NAME_EDGE = 10 + 34 + 10;

  /** The row's lead: the kind of account it is, or a card; in a filled circle when it is the one chosen now. */
  const lead = (Glyph: typeof CreditCard, isPicked: boolean, stem = false) => (
    <span aria-hidden className="flex w-[34px] shrink-0 items-center justify-center text-[var(--ph-ink-2)]">
      {isPicked ? (
        <span className="flex size-[30px] items-center justify-center rounded-full bg-[var(--ph-ink)] text-[var(--ph-surface)]">
          <Glyph size={15} />
        </span>
      ) : (
        <Glyph size={16} />
      )}
      {/* An open account's tree line starts under its icon and runs to the foot of the row, where a pocket picks it up. */}
      {stem ? <TreeStem depth={0} iconSize={16} /> : null}
    </span>
  );

  const glyphOf = (option: PaymentOption, account: AccountRow | undefined, parent: AccountRow | null) =>
    isCardOption(option, account) ? CreditCard : assetKindTile('liquid', (parent ?? account)?.subtype ?? '');

  /** A row that picks on tap: an account of one currency, a pocket offered alone or found by a search, a card. */
  const single = (option: PaymentOption, parent: AccountRow | null) => {
    const account = accounts.find((a) => a.id === option.accountId);
    const isPicked = option === picked;
    const label = placeholders.has(option.accountId) ? placeholderLabel(option.accountName) : paymentLabel(option);
    // A pocket reads as its account, its currency beside the digits — "Bank One Harian", "···· 2204 · USD".
    const name = placeholders.has(option.accountId) ? label : (parent?.name ?? option.accountName);
    return (
      <li key={paymentKey(option.accountId, option.cardId)}>
        <button
          type="button"
          aria-label={label}
          aria-current={isPicked ? 'true' : undefined}
          onClick={() => choose(option)}
          className="ph-focus-inset flex w-full items-center gap-[10px] pl-[10px] text-left active:bg-[var(--ph-fill)]"
        >
          {lead(glyphOf(option, account, parent), isPicked)}
          <span className="ph-row-body flex min-h-12 min-w-0 flex-1 items-center gap-2 pr-[13px]">
            {/* The name may be cut short; the digits never are, so they stand apart from it, at the row's end. */}
            <span className="min-w-0 flex-1 truncate text-subheadline text-[var(--ph-ink)]">
              <Marked text={name} typed={search} />
            </span>
            <span aria-hidden className="tabular shrink-0 text-footnote text-[var(--ph-ink-3)]">
              {/* Two brokers' cash at one custodian bank read alike: each says its broker here (`tellApart`). */}
              {[option.last4 ? `···· ${option.last4}` : null, option.holderName, account?.tellApart, account?.currency].filter(Boolean).join(' · ')}
            </span>
          </span>
        </button>
      </li>
    );
  };

  /**
   * An account holding several currencies: its name, its digits and a chevron, and no currency of its own — tapping
   * it opens its pockets under it on the tree line, one per currency, each with what it holds. Tapping one picks it.
   */
  const parentRows = (row: Extract<TreeRow, { type: 'parent' }>) => {
    const isOpen = open === row.parent.id;
    const head = (
      <li key={`parent:${row.parent.id}`}>
        <button
          type="button"
          aria-label={row.parent.name}
          aria-expanded={isOpen}
          onClick={() => setOpen(isOpen ? null : row.parent.id)}
          className="ph-focus-inset relative flex w-full items-center gap-[10px] pl-[10px] text-left active:bg-[var(--ph-fill)]"
        >
          {lead(assetKindTile('liquid', row.parent.subtype), false, isOpen)}
          <span className="ph-row-body flex min-h-12 min-w-0 flex-1 items-center gap-2 pr-[13px]">
            <span className="min-w-0 flex-1 truncate text-subheadline text-[var(--ph-ink)]">{row.parent.name}</span>
            {row.last4 || row.parent.tellApart ? (
              <span aria-hidden className="tabular shrink-0 text-footnote text-[var(--ph-ink-3)]">{[row.last4 ? `···· ${row.last4}` : null, row.parent.tellApart].filter(Boolean).join(' · ')}</span>
            ) : null}
            <span aria-hidden className={cx('w-[12px] shrink-0 text-center text-body leading-none text-[var(--ph-chevron)] transition-transform', isOpen && 'rotate-90')}>
              {'›'}
            </span>
          </span>
        </button>
      </li>
    );
    if (!isOpen) return [head];
    return [
      head,
      ...row.pockets.map((option, index) => {
        const currency = accounts.find((a) => a.id === option.accountId)?.currency ?? '';
        const isPicked = option === picked;
        const held = balances?.[option.accountId];
        return (
          <li key={paymentKey(option.accountId, option.cardId)}>
            <button
              type="button"
              aria-label={option.accountName}
              aria-current={isPicked ? 'true' : undefined}
              onClick={() => choose(option)}
              className="ph-focus-inset relative flex w-full items-center gap-[10px] pl-[44px] text-left active:bg-[var(--ph-fill)]"
            >
              <TreeLines depth={1} tree={{ first: index === 0, last: index === row.pockets.length - 1 }} />
              {/* The line under the open account starts at its name, not the pocket's (owner, 28 Nov 2026). */}
              {index === 0 && <span aria-hidden className="pointer-events-none absolute top-0 right-0 bg-[var(--ph-hair)]" style={{ height: 0.5, left: PARENT_NAME_EDGE }} />}
              <span aria-hidden className="flex w-[24px] shrink-0 items-center justify-center text-subheadline leading-none">
                {isPicked ? (
                  <span className="flex size-[24px] items-center justify-center rounded-full bg-[var(--ph-ink)]">{currency ? currencyInfo(currency).flag : null}</span>
                ) : currency ? (
                  currencyInfo(currency).flag
                ) : null}
              </span>
              <span className="ph-row-body flex min-h-11 min-w-0 flex-1 items-center gap-2 pr-[13px]" style={index === 0 ? { borderTopWidth: 0 } : undefined}>
                <span className="min-w-0 flex-1 truncate text-subheadline text-[var(--ph-ink)]">{currency}</span>
                {held !== undefined && currency ? (
                  <span aria-hidden className="tabular shrink-0 text-footnote text-[var(--ph-ink-3)]">
                    {formatMinor(held, currency)}
                  </span>
                ) : null}
              </span>
            </button>
          </li>
        );
      }),
    ];
  };

  const rowsOf = (row: TreeRow | SharedRow) =>
    row.type === 'shared' ? [sharedRow(row.item)] : row.type === 'parent' ? parentRows(row) : [single(row.option, row.parent)];

  /**
   * A partner's shared item, drawn as one's own row of its kind: its kind's icon, its name, and its digits and currency
   * at the row's end. Only an account owned together carries a mark, the two-person one. On a transfer's From and To
   * the row is read out with whose it is, which there is its section's heading.
   */
  function sharedRow(item: PaidWithItem) {
    const Glyph = item.subtype === 'credit_card' ? CreditCard : assetKindTile('liquid', item.subtype);
    const isPicked = shared?.chosenItemId === item.itemId;
    const look = sharedItemLook(item);
    return (
      <li key={`shared:${item.itemId}`}>
        <button
          type="button"
          aria-label={shared?.title ? `${look.name}, ${shared.title(item.ownerName)}` : look.name}
          aria-current={isPicked ? 'true' : undefined}
          onClick={() => {
            shared?.onPick(item);
            onClose();
          }}
          className="ph-focus-inset flex w-full items-center gap-[10px] pl-[10px] text-left active:bg-[var(--ph-fill)]"
        >
          <span aria-hidden className="flex w-[34px] shrink-0 items-center justify-center text-[var(--ph-ink-2)]">
            {/* Owned together (2026-11-13): the two-person mark on the glyph, in place of a "Joint" pill. */}
            <span className={cx('relative flex size-[30px] items-center justify-center rounded-full', isPicked && 'bg-[var(--ph-ink)] text-[var(--ph-surface)]')}>
              <Glyph size={isPicked ? 15 : 16} />
              {item.joint ? <TwoPersonMark /> : null}
            </span>
          </span>
          <span className="ph-row-body flex min-h-12 min-w-0 flex-1 items-center gap-2 pr-[13px]">
            <span className="min-w-0 flex-1 truncate text-subheadline text-[var(--ph-ink)]">
              <Marked text={look.name} typed={search} />
            </span>
            {item.joint ? <span className="sr-only">{OWNED_TOGETHER}</span> : null}
            <span aria-hidden className="tabular shrink-0 text-footnote text-[var(--ph-ink-3)]">
              {[look.last4 ? `···· ${look.last4}` : null, item.currency].filter(Boolean).join(' · ')}
            </span>
          </span>
        </button>
      </li>
    );
  }

  const wantedSource = search.trim().toLowerCase();
  const sources = (reimbursement?.sources ?? []).filter((source) => !wantedSource || reimbursementLabel(source.bookName).toLowerCase().includes(wantedSource));
  const reimbursementGroup = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (reimbursement?.scrollTo) reimbursementGroup.current?.scrollIntoView({ block: 'center' });
    // Once, as the sheet opens: a search or a tab afterwards leaves the list where the thumb put it.
  }, []);
  const sourceRow = (source: { bookId: string; bookName: string }) => {
    const isPicked = reimbursement?.chosenBookId === source.bookId;
    const label = reimbursementLabel(source.bookName);
    return (
      <li key={`reimbursement:${source.bookId}`}>
        <button
          type="button"
          aria-label={label}
          aria-current={isPicked ? 'true' : undefined}
          onClick={() => {
            reimbursement?.onPick(source.bookId);
            onClose();
          }}
          className="ph-focus-inset flex w-full items-center gap-[10px] pl-[10px] text-left active:bg-[var(--ph-fill)]"
        >
          {lead(ArrowLeftRight, isPicked)}
          <span className="ph-row-body flex min-h-12 min-w-0 flex-1 items-center pr-[13px]">
            <span className="min-w-0 flex-1 truncate text-subheadline text-[var(--ph-ink)]">
              <Marked text={label} typed={search} />
            </span>
          </span>
        </button>
      </li>
    );
  };

  const others = (people?.people ?? []).filter((person) => !searching || person.name.toLowerCase().includes(search.trim().toLowerCase()));
  const personRow = (person: { personId: string; name: string }) => {
    const isPicked = people?.chosenId === person.personId;
    return (
      <li key={`person:${person.personId}`}>
        <button
          type="button"
          aria-label={person.name}
          aria-current={isPicked ? 'true' : undefined}
          onClick={() => {
            people?.onPick(person.personId);
            onClose();
          }}
          className="ph-focus-inset flex w-full items-center gap-[10px] pl-[10px] text-left active:bg-[var(--ph-fill)]"
        >
          <span aria-hidden className="flex w-[34px] shrink-0 items-center justify-center">
            <span
              className={cx(
                'flex size-[30px] items-center justify-center rounded-full',
                isPicked ? 'bg-[var(--ph-trip)] text-[var(--ph-surface)]' : 'bg-[var(--ph-trip-panel)] text-[var(--ph-trip)]',
              )}
            >
              <User size={15} />
            </span>
          </span>
          <span className="ph-row-body flex min-h-12 min-w-0 flex-1 items-center gap-2 pr-[13px]">
            <span className="min-w-0 flex-1 truncate text-subheadline text-[var(--ph-ink)]">
              <Marked text={person.name} typed={search} />
            </span>
          </span>
        </button>
      </li>
    );
  };

  const addRow = addable ? (
    <li key="add">
      <button
        type="button"
        onClick={() => {
          setCanSave(false);
          setMaking(adding);
        }}
        className="ph-focus-inset flex w-full items-center gap-[10px] pl-[10px] text-left active:bg-[var(--ph-fill)]"
      >
        <span aria-hidden className="flex w-[34px] shrink-0 items-center justify-center text-[var(--ph-ink-2)]">
          <Plus size={16} />
        </span>
        <span className="ph-row-body flex min-h-12 min-w-0 flex-1 items-center pr-[13px]">
          <span className="min-w-0 flex-1 truncate text-subheadline text-[var(--ph-ink)]">{adding === 'cards' ? 'Add credit card' : 'Add account'}</span>
        </span>
      </button>
    </li>
  ) : null;

  const searchLabel = `Search ${title.charAt(0).toLowerCase()}${title.slice(1)}`;
  const searchField = (
    <SearchPill
      value={search}
      onChange={setSearch}
      onClose={() => {
        setSearch('');
        setFinding(false);
      }}
      compact
      placeholder="Search"
      label={searchLabel}
    />
  );

  const stepBack = () => {
    setInner(null);
    setMaking(null);
  };
  const added = (accountId: string) => {
    addable?.onAdded(accountId);
    onClose();
  };
  // The form is the sheet's step; the header's ✓ submits it by id, so the browser still checks what it requires.
  const embedded = { formId, onCanSave: setCanSave, onStep: setInner };

  // One sheet for the list and for the step, so moving between them keeps whatever detent it was left at.
  return (
    <Sheet
      grouped
      tall
      title={inner ? inner.title : making === 'cards' ? 'New credit card' : making ? 'New account' : title}
      onClose={inner ? inner.back : making ? stepBack : onClose}
      // A search brings the keyboard, so its step stands at the large detent.
      expanded={inner !== null}
      {...(inner
        ? { back: { label: 'New credit card', run: inner.back } }
        : making
          ? {
              back: { label: title, run: stepBack },
              confirm: { label: 'Save', disabled: !canSave, run: () => (document.getElementById(formId) as HTMLFormElement | null)?.requestSubmit() },
            }
          : {
              closeHidden: finding,
              heading: !tabbed && finding ? searchField : undefined,
              search: { value: search, onChange: setSearch, active: finding, onActive: setFinding, label: searchLabel },
              action: (
                <SheetSearchButton
                  open={finding}
                  onClick={() => {
                    if (finding) setSearch('');
                    setFinding((was) => !was);
                  }}
                />
              ),
            })}
    >
      {making === 'cards' ? (
        <NewCardForm embedded={embedded} onCreated={added} />
      ) : making && addable ? (
        <CashAccountForm item={kind} kinds={{ items: addable.kinds, onChange: setKind }} embedded={embedded} onCreated={added} />
      ) : (
      <>
      {/* One row of a fixed 32 px for the tabs or the search that replaces them, so opening the search moves no row
          below it. A sheet with no tabs takes the search in its header instead, in the title's place. */}
      {tabbed && !(phone && finding) ? (
        <div className="mb-3 flex h-8 items-center">
          {finding ? <div className="w-full">{searchField}</div> : <SegmentedControl segments={TABS} value={tab} onChange={(key) => setTab(key as PaymentTab)} label={`${title}: which kind`} className="w-full" />}
        </div>
      ) : null}
      {/* Scrolling the list puts the keyboard away, as a native list does, so the rows it covered can be reached. */}
      <div onTouchMove={() => (document.activeElement as HTMLElement | null)?.blur()} data-testid="payment-sections">
        {sections.map((section, index) => (
          <section key={section.key} aria-label={section.title}>
            {headed(section.key) ? (
              <h3 className="px-[14px] pt-[10px] pb-[6px] text-caption tracking-[0.04em] text-[var(--ph-ink-3)] uppercase">{section.title}</h3>
            ) : null}
            <ul className={LIST}>
              {section.rows.flatMap(rowsOf)}
              {/* The way to add a card is the list's own last row, drawn like the rows above it. */}
              {index === sections.length - 1 && section.key === 'cards' ? addRow : null}
            </ul>
          </section>
        ))}
        {/* Under kinds of account, Add account is a group of its own at the foot: inside the last kind it would read
            as adding one of that kind. */}
        {sections.at(-1)?.key !== 'cards' && addRow ? <ul className={cx(LIST, 'mt-3')}>{addRow}</ul> : null}
        {/* The workspaces that pay money back, under the accounts (owner, 30 Nov 2026): a Reimbursement is a transfer. */}
        {sources.length > 0 && (tabbed ? tab === 'accounts' || searching : true) ? (
          <section aria-label="Reimbursement" ref={reimbursementGroup}>
            <h3 className="px-[14px] pt-[10px] pb-[6px] text-caption tracking-[0.04em] text-[var(--ph-ink-3)] uppercase">Reimbursement</h3>
            <ul className={LIST}>{sources.map(sourceRow)}</ul>
          </section>
        ) : null}
        {/* A transfer's From and To: the partner's shared items after one's own and the way to add one (§7.2), whose
            they are the heading. */}
        {sharedSections.map((section) => (
          <section key={`shared:${section.key}`} aria-label={section.title}>
            <h3 className="px-[14px] pt-[10px] pb-[6px] text-caption tracking-[0.04em] text-[var(--ph-ink-3)] uppercase">{section.title}</h3>
            <ul className={LIST}>{section.items.map(sharedRow)}</ul>
          </section>
        ))}
        {/* Someone else paid (a shared event): the people without the app, after everything of one's own. */}
        {others.length > 0 ? (
          <section aria-label="Paid by someone else">
            <h3 className="px-[14px] pt-[10px] pb-[6px] text-caption tracking-[0.04em] text-[var(--ph-ink-3)] uppercase">Paid by someone else</h3>
            <ul className={LIST}>{others.map(personRow)}</ul>
          </section>
        ) : null}
        {notRecorded && !searching ? (
          <ul className={cx(LIST, 'mt-3')}>
            <li>
              <button
                type="button"
                aria-current={notRecorded.chosen ? 'true' : undefined}
                onClick={() => {
                  notRecorded.onPick();
                  onClose();
                }}
                className="ph-focus-inset flex w-full items-center gap-[10px] pl-[10px] text-left active:bg-[var(--ph-fill)]"
              >
                {lead(CircleDashed, notRecorded.chosen)}
                <span className="ph-row-body flex min-h-12 min-w-0 flex-1 items-center pr-[13px]">
                  <span className="min-w-0 flex-1 truncate text-subheadline text-[var(--ph-ink)]">Not recorded</span>
                </span>
              </button>
            </li>
          </ul>
        ) : null}
        {searching && sections.length === 0 && sharedSections.length === 0 && others.length === 0 && sources.length === 0 ? (
          <p className="px-4 pt-3 text-center text-footnote leading-[17px] text-[var(--ph-ink-3)]">Nothing here matches “{search.trim()}”.</p>
        ) : null}
        {!searching && sections.length === 0 && sharedSections.length === 0 && sources.length === 0 ? (
          <p className="px-4 pt-3 text-center text-footnote leading-[17px] text-[var(--ph-ink-3)]">{tab === 'cards' ? 'No credit cards yet.' : 'No accounts yet.'}</p>
        ) : null}
        {footer ? <p className="px-4 pt-[6px] text-footnote leading-[16px] text-[var(--ph-ink-3)]">{footer}</p> : null}
      </div>
      </>
      )}
    </Sheet>
  );
}
