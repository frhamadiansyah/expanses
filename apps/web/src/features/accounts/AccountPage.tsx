import { isFxLotAccount, isoDate, takesPockets } from '@expanses/core';
import { type AccountRow, pocketParentIds } from '@expanses/db';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import {
  ArrowDownLeft,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  ArrowUpRight,
  Building2,
  ChevronRight,
  PenLine,
  Plus,
  ReceiptText,
  Repeat,
  Settings,
  SlidersHorizontal,
} from 'lucide-react';
import { type ReactElement, useState } from 'react';
import { useBack } from '../../app/BackHeader';
import { useApp } from '../../app/context';
import { Sheet } from '../../app/Sheet';
import { SPENDABLE_SUBTYPES, STATEMENT_CHECKABLE_SUBTYPES, SUBTYPE_LABELS } from '../../lib/account-types';
import { useAccounts, useBalances } from '../../lib/queries';
import { Empty, ErrorBox, Money } from '../../ui';
import {
  ActionButtons,
  ApproxFigure,
  approxLine,
  type CornerAction,
  InsetGroup,
  InsetRow,
  LargeTitle,
  Panel,
  PushedTitle,
  rateLine,
  type RoundAction,
  SCREEN,
  useWalletSlot,
} from '../../ui/native';
import { DepositMoneyOut } from '../networth/DepositMoneyOut';
import { DepositProposalCard } from '../networth/DepositProposalCard';
import { DepositMaturityBlock, DepositTermRow } from '../networth/DepositTerms';
import { dayLabel, quantityLabel } from '../networth/asset-page';
import { MaturitySettings } from '../networth/MaturitySettings';
import { RecordedByHand } from '../networth/RecordedByHand';
import { SetAsidePanel } from '../networth/SetAsidePanel';
import { useAssetProfiles, useAssetValues, useDepositAutomation, usePositions } from '../networth/queries';
import { useHoldingLinks, useSecurities } from '../investments/queries';
import { buildRows } from '../transactions/list-model';
import { TransactionRow } from '../transactions/TransactionRow';
import { currencyFlag } from '../transactions/tx-form';
import { AddCurrencyForm } from './AddPocketPage';
import { WithdrawalsLeft } from './WithdrawalsLeft';
import { AdjustBalanceForm } from './AdjustBalanceForm';
import { adjustTitle } from './adjust-model';
import { MONEY_IN, MoneyInForm, type MoneyInMode } from './MoneyInForm';
import { BalanceCard } from './BalanceCard';
import { brokerNameOf } from '../../lib/account-name';
import { BalanceHero } from './BalanceHero';
import { balanceSeries, type DayBalance, pocketsSeries } from './balance-series';
import { currencyName, parentActionKeys, parentTotal, pocketsOf } from './pockets';
import { LINE_DAYS, RECENT_LIMIT, useAccountFlows, useHeldRates, useOpenings, useRecentTransactions } from './queries';
import { ownerRing } from '../networth/joint-rows';
import { useOwnerRings } from '../networth/queries';

/**
 * `/accounts/$accountId` — one page for every money account.
 *
 * Cash, a wallet, a current or saving account, an RDN, a deposit, an account with pockets and each of its pockets
 * all draw the same page, top to bottom: the name and its ⋯, the balance, what can be done with it, what is set
 * aside, what only this kind has, the last few rows behind the balance, and the plain facts. Only the actions and
 * the one slot in the middle change with the kind. Pockets used to open the older asset page, which said the same
 * things in another order; a pocket is an account, so it has an account's page, with its parent as the way back.
 *
 * Opened from Wallet, money kept for spending is a card in the stack, and this page is drawn under it the way a credit
 * card's page is: the raised card is the header (Wallet's bar carries ✕ and ⚙), and the page leaves the card a slot
 * of its size, then everything below exactly as it is on its own — the balance, the round actions, what is set aside
 * and free, Recent and the facts. Money switched off "For spending" is raised the same way, alone, wherever it is
 * opened from. A deposit, a broker's cash or a pocket stands alone with its own bar.
 */
export function AccountPage() {
  const { accountId = '' } = useParams({ strict: false }) as { accountId?: string };
  const accounts = useAccounts();
  const all = accounts.data ?? [];
  const account = all.find((a) => a.id === accountId);
  if (accounts.isSuccess && !account) {
    return (
      <div className={SCREEN}>
        <PushedTitle title="Account" back="Wallet" backTo="/wallet" />
        <Empty>That account is not in this workspace.</Empty>
      </div>
    );
  }
  if (!account) return <div className={SCREEN}>Loading…</div>;
  const parent = account.parentId ? all.find((a) => a.id === account.parentId) : undefined;
  // Keyed, so moving from a pocket to its parent starts the page's own state (an error, an open sheet) afresh.
  return <AccountBody key={account.id} account={account} parent={parent} pockets={pocketParentIds(all).has(account.id) ? pocketsOf(account.id, all) : null} />;
}

function AccountBody({ account, parent, pockets }: { account: AccountRow; parent: AccountRow | undefined; pockets: AccountRow[] | null }) {
  const { ws } = useApp();
  const navigate = useNavigate();
  const balances = useBalances();
  const profiles = useAssetProfiles();
  const goBack = useBack(parent ? `/accounts/${parent.id}` : '/wallet');
  // Opened from Wallet's stack: the raised card is the page's header, so the page leaves it a slot.
  const slot = useWalletSlot();
  const [actionError, setActionError] = useState<unknown>(null);
  const [addingCurrency, setAddingCurrency] = useState(false);
  const [currencyReady, setCurrencyReady] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const [movingIn, setMovingIn] = useState<MoneyInMode | null>(null);
  // An account with pockets adjusts, withdraws into and tops up one of them: the pocket the sheet is for.
  const [pickingPocket, setPickingPocket] = useState(false);
  const [sheetPocket, setSheetPocket] = useState<AccountRow | null>(null);
  const basePocket = pockets ? (pockets.find((p) => p.currency === ws.baseCurrency) ?? pockets[0] ?? null) : null;
  const [sheetReady, setSheetReady] = useState(false);
  const pocketIds = pockets?.map((p) => p.id) ?? [];
  const currencies = pockets ? pockets.map((p) => p.currency!) : [account.currency!];
  const rates = useHeldRates(currencies);
  const openings = useOpenings(pockets ? [] : [account.id]);
  const flows = useAccountFlows(pockets || account.subtype === 'time_deposit' ? [] : [account.id]);
  const held = rates.data?.rates ?? {};
  const minor = balances.data?.[account.id] ?? 0;

  const profileOf = (id: string | undefined) => (profiles.data ?? []).find((row) => row.accountId === id);
  // The bank is kept as the tax report's "institution"; an account with pockets keeps it on each pocket.
  const inst = (profileOf(account.id) ?? profileOf(pockets?.[0]?.id))?.coretaxFields.inst?.trim() || null;
  const typeLabel = SUBTYPE_LABELS[account.subtype];
  const foreign = !pockets && account.currency !== ws.baseCurrency;
  const opened = openings.data?.[account.id];
  const deposit = account.subtype === 'time_deposit' && !pockets;
  const automation = useDepositAutomation(deposit ? account.id : '');
  // When the money went in: the current term's start, or the balance's own first day.
  const placedOn = automation.data?.termStartedOn ?? opened?.occurredOn ?? null;
  // The month behind the balance, ending on it: walked back from today through what moved.
  const series = flows.data && balances.isSuccess ? balanceSeries({ todayMinor: minor, today: isoDate(), days: LINE_DAYS, flows: flows.data }) : null;

  const title = parent ? `${parent.name} · ${account.currency}` : account.name;
  // A plain current, saving or cash account takes another currency from its ⋯; one with pockets from the foot of its list.
  const takesCurrency = !parent && !pockets && takesPockets(account.subtype);
  const menu = pageCorner(account);
  const ownRing = useOwnRing();
  const closedTo = () => void navigate({ to: '/net-worth/assets' });

  return (
    <div className={slot ? undefined : SCREEN}>
      {/*
       * A pushed screen's bar, as Add transaction draws its own: the way back in a circle, the name centred, and the
       * ⚙ on the right. An account is something come into from a list, not a section of the app. Under Wallet's
       * raised card there is no bar of its own — the card is the header — only the slot the card sits in.
       */}
      {slot ? (
        <div data-testid="wallet-slot" aria-hidden className="mb-5" style={{ width: slot.width, height: slot.height, maxWidth: '100%' }} />
      ) : (
        <PushedTitle
          title={title}
          back={parent?.name ?? 'Back'}
          // Back goes where the page was opened from — Net worth, Assets, Wallet, a search — and only a page opened
          // with nothing behind it (a fresh launch, a link) falls back to its account or Wallet.
          onBack={goBack}
          actions={menu}
        />
      )}
      <ErrorBox error={actionError ?? balances.error ?? profiles.error ?? rates.error} />

      {deposit ? (
        <>
          {/* A deposit's card has no month's line — its balance only moves on the day it pays — but its maturity. */}
          <BalanceCard
            label="Balance"
            minor={minor}
            currency={account.currency!}
            series={null}
            testId="deposit-card"
            corner={<CurrencyFlag currency={account.currency!} ring={ownRing} />}
            caption={
              <>
                <span className="block">{[inst, typeLabel].filter(Boolean).join(' · ')}</span>
                {foreign && <ForeignLine currency={account.currency!} minor={minor} rates={rates.data} />}
              </>
            }
          >
            <DepositMaturityBlock accountId={account.id} balanceMinor={minor} currency={account.currency!} />
          </BalanceCard>
          {/* A due event of an automated deposit, directly under what it is about. */}
          <DepositProposalCard accountId={account.id} onClosed={(archived) => archived && closedTo()} />
        </>
      ) : pockets ? (
        <ParentCard pockets={pockets} typeLabel={typeLabel} inst={inst} held={held} />
      ) : (
        <BalanceHero
          label="Balance"
          minor={minor}
          currency={account.currency!}
          series={series}
          testId="balance-card"
          corner={<CurrencyFlag currency={account.currency!} ring={ownRing} />}
          /* A broker's cash is titled by the bank it sits at, as every list of money names it, so the line says whose
             cash it is: its broker (owner, 25 Nov). The currency is the flag in the corner, so any other account's
             line names only where the money is and what kind of account. */
          caption={account.subtype === 'fund' ? `Broker · ${brokerNameOf(parent ?? account)}` : [inst, typeLabel].filter(Boolean).join(' · ')}
          foreign={foreign ? <ForeignLine currency={account.currency!} minor={minor} rates={rates.data} /> : undefined}
        />
      )}

      {deposit ? (
        <DepositMoneyOut look="action" accountId={account.id} currency={account.currency!} balanceMinor={minor} onClosed={(archived) => archived && closedTo()} />
      ) : (
        <ActionButtons actions={actionsFor(account, pockets, ws.baseCurrency, { // Spend, Receive and Transfer open the Add screen itself with this account filled in, as ＋ opens it: one place to add.
    newTx: (draft) => void navigate({ to: '/transactions/new', search: { mode: draft.mode, ...(draft.account ? { account: draft.account } : {}), ...(draft.to ? { to: draft.to } : {}) } }), moneyIn: (mode) => { setSheetPocket(basePocket); setMovingIn(mode); }, adjust: () => { if (pockets && pockets.length > 1) setPickingPocket(true); else { setSheetPocket(basePocket); setAdjusting(true); } } })} />
      )}

      {/* What is promised out of this account, what is free, and which goals claim it (B3). */}
      <SetAsidePanel accountId={account.id} />
      {/* Withdrawal rate §7: what the foreign money held cost, and the withdrawals still in it. */}
      {!pockets && isFxLotAccount(account, ws.baseCurrency) && <WithdrawalsLeft account={account} balanceMinor={minor} rates={rates.data} />}

      {pockets ? (
        <PocketList pockets={pockets} held={held} onAdd={() => setAddingCurrency(true)} />
      ) : deposit ? (
        <MaturitySettings accountId={account.id} currency={account.currency!} />
      ) : account.subtype === 'fund' ? (
        // The page is titled by the custodian bank, so what the broker keeps is headed by the broker's own name.
        <HeldAtBroker brokerAccountId={account.id} header={`Held at ${brokerNameOf(account)}`} brokerPage={account.parentId ?? account.id} />
      ) : null}

      <Recent accountId={account.id} accountIds={pockets ? pocketIds : [account.id]} />

      {/* Only what the card does not already say: the broker is the title, the bank and the currency are on the card. */}
      <Details
        rows={[
          deposit ? <DepositTermRow key="term" accountId={account.id} /> : null,
          deposit && placedOn ? <InsetRow key="placed" title="Placed on" value={dayLabel(placedOn)} chevron={false} /> : null,
          foreign && opened ? <InsetRow key="opened" title="Opened at" value={rateLine(opened.fxRateToBase, account.currency!, ws.baseCurrency)} chevron={false} /> : null,
          // Its debit card's rewards are a row of its Settings (`DebitRewardsGroup`), set up or earning alike.
          // Once it has pockets this is the last row of their list; before then, the last of the facts.
          takesCurrency ? <InsetRow key="currency" testId="add-currency" icon={<Plus size={16} aria-hidden />} title="Add a currency" onClick={() => setAddingCurrency(true)} /> : null,
        ]}
      />
      {/* An interest payment recorded by hand can be put back as a proposal: rare, so after everything else. */}
      {deposit && <RecordedByHand accountId={account.id} currency={account.currency!} />}
      {addingCurrency && (
        <Sheet
          grouped
          tall
          title="Add a currency"
          onClose={() => setAddingCurrency(false)}
          confirm={{ label: 'Add', disabled: !currencyReady, run: () => (document.getElementById(ADD_CURRENCY_FORM) as HTMLFormElement | null)?.requestSubmit() }}
        >
          <AddCurrencyForm
            accountId={account.id}
            formId={ADD_CURRENCY_FORM}
            onCanSave={setCurrencyReady}
            onAdded={(landing) => {
              setAddingCurrency(false);
              // A plain account becomes one with pockets under a new parent: land on it, where the new pocket shows.
              if (landing !== account.id) void navigate({ to: '/accounts/$accountId', params: { accountId: landing } });
            }}
          />
        </Sheet>
      )}
      {pickingPocket && pockets && (
        <Sheet grouped title="Adjust which pocket" onClose={() => setPickingPocket(false)}>
          <InsetGroup>
            {pockets.map((pocket) => (
              <InsetRow
                key={pocket.id}
                testId={`adjust-pocket-${pocket.currency}`}
                icon={<span className="text-body leading-none">{currencyFlag(pocket.currency!)}</span>}
                title={currencyName(pocket.currency!)}
                value={<Money minor={balances.data?.[pocket.id] ?? 0} currency={pocket.currency!} />}
                valueTone="ink"
                onClick={() => {
                  setPickingPocket(false);
                  setSheetPocket(pocket);
                  setAdjusting(true);
                }}
              />
            ))}
          </InsetGroup>
        </Sheet>
      )}
      {adjusting && (
        <Sheet
          grouped
          tall
          title={adjustTitle}
          onClose={() => setAdjusting(false)}
          confirm={{ label: 'Save', disabled: !sheetReady, run: () => (document.getElementById(ADJUST_FORM) as HTMLFormElement | null)?.requestSubmit() }}
        >
          <AdjustBalanceForm account={sheetPocket ?? account} formId={ADJUST_FORM} onCanSave={setSheetReady} onDone={() => setAdjusting(false)} />
        </Sheet>
      )}
      {movingIn && (
        <Sheet
          grouped
          tall
          title={MONEY_IN[movingIn].title}
          onClose={() => setMovingIn(null)}
          confirm={{ label: 'Save', disabled: !sheetReady, run: () => (document.getElementById(MONEY_IN_FORM) as HTMLFormElement | null)?.requestSubmit() }}
        >
          <MoneyInForm into={sheetPocket ?? account} mode={movingIn} formId={MONEY_IN_FORM} onCanSave={setSheetReady} onDone={() => setMovingIn(null)} />
        </Sheet>
      )}
    </div>
  );
}

/**
 * The page's corner: its ⚙, and nothing else. Settings hold the name, the code it files under and the way out
 * (Archive, Delete), as a holding's do (owner, 23 Oct): they are looked up now and then, never on the way to spending.
 * The ⋯ that held them, with a rename by prompt, is gone; adding a currency is a row on the page.
 */
function pageCorner(account: AccountRow): CornerAction[] {
  return [{ key: 'settings', label: 'Settings', glyph: <Settings size={18} aria-hidden />, to: '/net-worth/assets/$accountId/settings', params: { accountId: account.id } }];
}

/**
 * What the account does, by kind. Spend comes first on everything that can be spent from; what follows is what that
 * kind of money is for. Cash is filled from a bank and counted: Withdraw, Adjust. A wallet is topped up — from a
 * bank or a card — and paid into by others, so Top up comes before Receive. A bank or a saving account moves money
 * on. Anything but cash can be adjusted to what its bank or app says, which cash does too.
 *
 * An RDN is only topped up from a current account and withdrawn to one, so both open a transfer with the RDN on the
 * side the words say — the pairing rule keeps the other side to current accounts. A deposit's one action is its own
 * (`DepositMoneyOut`).
 *
 * An account with pockets is not itself somewhere money is paid from — each pocket is — so its Record (the Add screen,
 * with Expense, Income and Transfer as tabs; a bank's Spend and Receive in its place), Withdraw and Top up open with one of its pockets chosen, Adjust asks
 * which, and it adds what only the parent can do: move between its pockets.
 * Adding another currency is the last row of its Pockets list. A pocket is an account, and has an account's actions.
 */
export function actionsFor(
  account: AccountRow,
  pockets: AccountRow[] | null,
  baseCurrency: string,
  open: { newTx: (draft: NewTxDraft) => void; moneyIn: (mode: MoneyInMode) => void; adjust: () => void },
): RoundAction[] {
  const id = account.id;
  // The form opens as a sheet over the account, not a screen of its own: the account stays underneath, and saving or
  // closing lands back on it with its balance and Recent already showing the new row.
  const newTx = (key: string, label: string, glyph: RoundAction['glyph'], draft: NewTxDraft): RoundAction => ({ key, label, glyph, run: () => open.newTx(draft) });
  if (pockets) {
    // Recorded, withdrawn into and topped up from a pocket: the one in the workspace's own currency, or the first —
    // the form's Paid with, Deposit method and From still switch to any other.
    const pocket = (pockets.find((p) => p.currency === baseCurrency) ?? pockets[0])?.id;
    const fund = account.subtype === 'fund';
    const byKey: Record<string, RoundAction> = {
      record: newTx('record', 'Record', <PenLine size={20} aria-hidden />, { mode: 'expense', ...(pocket ? { account: pocket } : {}) }),
      spend: newTx('spend', 'Spend', <ArrowUpRight size={20} aria-hidden />, { mode: 'expense', ...(pocket ? { account: pocket } : {}) }),
      receive: newTx('receive', 'Receive', <ArrowDownLeft size={20} aria-hidden />, { mode: 'income', ...(pocket ? { account: pocket } : {}) }),
      move: { key: 'move', label: 'Move', glyph: <Repeat size={20} aria-hidden />, to: '/accounts/$accountId/move' as const, params: { accountId: id } },
      // A broker's cash moves in and out by transfer with a current account, as without pockets: into or out of the pocket.
      withdraw: fund
        ? newTx('withdraw', 'Withdraw', <ArrowUpFromLine size={20} aria-hidden />, { mode: 'transfer', ...(pocket ? { account: pocket } : {}) })
        : { key: 'withdraw', label: 'Withdraw', glyph: <ArrowDownToLine size={20} aria-hidden />, run: () => open.moneyIn('withdraw') },
      'top-up': fund
        ? newTx('top-up', 'Top up', <ArrowDownToLine size={20} aria-hidden />, { mode: 'transfer', ...(pocket ? { to: pocket } : {}) })
        : { key: 'top-up', label: 'Top up', glyph: <Plus size={20} aria-hidden />, run: () => open.moneyIn('top-up') },
      adjust: { key: 'adjust', label: 'Adjust', glyph: <SlidersHorizontal size={20} aria-hidden />, run: open.adjust },
      broker: brokerAction(id),
    };
    return parentActionKeys(account.subtype, pockets.length).map((key) => byKey[key]!);
  }
  if (account.subtype === 'fund') {
    return [
      newTx('top-up', 'Top up', <ArrowDownToLine size={20} aria-hidden />, { mode: 'transfer', to: id }),
      newTx('withdraw', 'Withdraw', <ArrowUpFromLine size={20} aria-hidden />, { mode: 'transfer', account: id }),
      // A broker's cash that disagrees with the broker's app is set to it, as any bank's is (owner, 8 Dec 2026).
      { key: 'adjust', label: 'Adjust', glyph: <SlidersHorizontal size={20} aria-hidden />, run: open.adjust },
      // A pocket's broker is its parent, the account its holdings name.
      brokerAction(account.parentId ?? id),
    ];
  }
  if (!SPENDABLE_SUBTYPES.includes(account.subtype)) return [];
  const spend = newTx('spend', 'Spend', <ArrowUpRight size={20} aria-hidden />, { mode: 'expense', account: id });
  const receive = newTx('receive', 'Receive', <ArrowDownLeft size={20} aria-hidden />, { mode: 'income', account: id });
  const adjust = (label: string): RoundAction => ({ key: 'adjust', label, glyph: <SlidersHorizontal size={20} aria-hidden />, run: open.adjust });
  /*
   * An account whose transactions can be checked from screenshots keeps four buttons all the same: Spend and Receive
   * become one Record (the Add screen, with Expense, Income and Transfer as tabs), and the check is the last of them.
   */
  if (account.kind === 'asset' && STATEMENT_CHECKABLE_SUBTYPES.includes(account.subtype)) {
    const add = newTx('add', 'Record', <PenLine size={20} aria-hidden />, { mode: 'expense', account: id });
    const statement: RoundAction = { key: 'statement', label: 'Statement', glyph: <ReceiptText size={20} aria-hidden />, to: '/statement/list', search: { account: id }, testId: 'check-statement' };
    const own: RoundAction =
      account.subtype === 'ewallet' || account.subtype === 'emoney'
        ? { key: 'top-up', label: 'Top up', glyph: <Plus size={20} aria-hidden />, run: () => open.moneyIn('top-up') }
        : newTx('transfer', 'Transfer', <ArrowLeftRight size={20} aria-hidden />, { mode: 'transfer', account: id });
    return [add, own, adjust('Adjust'), statement];
  }
  if (account.subtype === 'cash') {
    return [spend, receive, { key: 'withdraw', label: 'Withdraw', glyph: <ArrowDownToLine size={20} aria-hidden />, run: () => open.moneyIn('withdraw') }, adjust('Adjust')];
  }
  if (account.subtype === 'ewallet' || account.subtype === 'emoney') {
    return [spend, { key: 'top-up', label: 'Top up', glyph: <Plus size={20} aria-hidden />, run: () => open.moneyIn('top-up') }, receive, adjust('Adjust')];
  }
  return [spend, receive, newTx('transfer', 'Transfer', <ArrowLeftRight size={20} aria-hidden />, { mode: 'transfer', account: id }), adjust('Adjust')];
}

/** The broker's own page: what it keeps and its cash beside it, with Buy and Sell (owner, 8 Dec 2026). */
const brokerAction = (brokerId: string): RoundAction => ({
  key: 'broker',
  label: 'Broker',
  glyph: <Building2 size={20} aria-hidden />,
  to: '/net-worth/investments/broker/$accountId',
  params: { accountId: brokerId },
  testId: 'account-broker',
});

/** What a foreign balance comes to here, and the rate that says so: "≈ Rp 39.000.000 at 16.250 IDR per 1 USD". */
function ForeignLine({ currency, minor, rates }: { currency: string; minor: number; rates: { rates: Record<string, number>; stale: string[] } | undefined }) {
  const { ws } = useApp();
  const rate = rates?.rates[currency];
  return (
    <span className="block">
      {approxLine(minor, currency, ws.baseCurrency, rates?.rates ?? {})}
      {rate !== undefined && ` at ${rateLine(rate, currency, ws.baseCurrency)}`}
      {rate !== undefined && rates?.stale.includes(currency) && ' (last known)'}
    </span>
  );
}

/**
 * The currency an account holds, as the round flag in its card's corner, named for a screen reader. While the household
 * files jointly it wears its owner's ring (`useOwnRing`), as the account's row does on Net worth.
 */
function CurrencyFlag({ currency, ring }: { currency: string; ring?: string | null }) {
  return (
    <span
      role="img"
      aria-label={`${currency} · ${currencyName(currency)}`}
      data-testid="card-currency"
      data-ring={ring ?? undefined}
      className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--ph-fill)] text-body leading-none"
      style={ring ? { boxShadow: `inset 0 0 0 2.5px ${ring}` } : undefined}
    >
      {currencyFlag(currency)}
    </span>
  );
}

/**
 * This person's own ring, for the hero's circle, while the household files jointly: on the household's Net worth every
 * account is ringed in its owner's colour, so the account's own page is too, in the same colour as on both phones.
 * Read from this phone's copy of the group alone, so it never waits on the household. Null on a single person's Net
 * worth, or with separate tax IDs, which stay unringed.
 */
function useOwnRing(): string | null {
  const owners = useOwnerRings();
  if (!owners || owners.mode !== 'joint') return null;
  return ownerRing(owners.rings, owners.me);
}

/** The sheet's name says what the action was: there are no tabs to say it (Spend opens an expense, and only that). */
const ADD_CURRENCY_FORM = 'account-add-currency';
const ADJUST_FORM = 'account-adjust-balance';
const MONEY_IN_FORM = 'account-money-in';

/** What a new transaction opened from an account starts with: its mode, and the account on the side the action says. */
interface NewTxDraft {
  mode: 'expense' | 'income' | 'transfer';
  account?: string;
  to?: string;
}

/**
 * An account with pockets: what they come to in the base currency with the month behind it, or which rate is missing
 * to add them up. The line is each pocket's own balance, added up at today's rates, as the figure is.
 */
function ParentCard({ pockets, typeLabel, inst, held }: { pockets: AccountRow[]; typeLabel: string; inst: string | null; held: Record<string, number> }) {
  const { ws } = useApp();
  const balances = useBalances();
  const flows = useAccountFlows(pockets.map((p) => p.id));
  const total = parentTotal(pockets, balances.data ?? {}, ws.baseCurrency, held);
  const count = new Set(pockets.map((p) => p.currency)).size;
  if (total.totalMinor === null) {
    return <Empty>No {total.missing.join(', ')} rate yet, so the pockets cannot be added up. Each balance below is exact.</Empty>;
  }
  const series: DayBalance[] | null =
    flows.data && balances.isSuccess
      ? pocketsSeries(
          pockets.map((pocket) => ({
            currency: pocket.currency!,
            series: balanceSeries({
              todayMinor: balances.data?.[pocket.id] ?? 0,
              today: isoDate(),
              days: LINE_DAYS,
              flows: flows.data.filter((flow) => flow.accountId === pocket.id),
            }),
          })),
          ws.baseCurrency,
          held,
        )
      : null;
  return (
    <BalanceHero
      label="Balance, all pockets"
      minor={total.totalMinor}
      currency={ws.baseCurrency}
      approximate={pockets.some((p) => p.currency !== ws.baseCurrency)}
      series={series}
      testId="balance-card"
      caption={[inst, typeLabel, `${count} ${count === 1 ? 'currency' : 'currencies'}`].filter(Boolean).join(' · ')}
    />
  );
}

/**
 * Each pocket in its own currency, with what a foreign one comes to here, opening to the pocket's own page: its flag,
 * its code, and the amount. The currency's name is not repeated under the code the flag already says.
 */
function PocketList({ pockets, held, onAdd }: { pockets: AccountRow[]; held: Record<string, number>; onAdd: () => void }) {
  const { ws } = useApp();
  const balances = useBalances();
  return (
    <InsetGroup header="Pockets">
      {pockets.map((pocket) => {
        const minor = balances.data?.[pocket.id] ?? 0;
        return (
          <InsetRow
            key={pocket.id}
            testId={`pocket-${pocket.currency}`}
            icon={<span className="text-body leading-none">{currencyFlag(pocket.currency!)}</span>}
            title={pocket.currency}
            value={<ApproxFigure figure={<Money minor={minor} currency={pocket.currency!} />} beneath={approxLine(minor, pocket.currency!, ws.baseCurrency, held)} />}
            valueTone="ink"
            to="/accounts/$accountId"
            params={{ accountId: pocket.id }}
          />
        );
      })}
      <InsetRow
        key="add"
        testId="pocket-add"
        icon={<Plus size={16} aria-hidden />}
        title="Add a currency"
        onClick={onAdd}
      />
    </InsetGroup>
  );
}

/**
 * The last few rows behind the balance, drawn with the list's own row, and the way to the rest of them. A tap opens
 * the receipt, as a tap on the list does on a phone; editing, deleting and re-filing stay on the list and the
 * receipt, which know which workspace a row is filed in.
 */
function Recent({ accountId, accountIds }: { accountId: string; accountIds: string[] }) {
  const navigate = useNavigate();
  const accounts = useAccounts();
  const recent = useRecentTransactions(accountIds);
  // An opening balance (each pocket's included) is how the account was started, not something that happened to it: it
  // stays out of Recent, as it stays out of the list.
  const rows = buildRows(recent.data ?? [], [], accounts.data ?? [], [])
    .filter((row) => row.type !== 'opening')
    .slice(0, RECENT_LIMIT);
  return (
    <Panel header="Recent" testId="account-recent">
      <ErrorBox error={recent.error} />
      {recent.isSuccess && rows.length === 0 ? (
        <p className="py-1 text-subheadline leading-[20px] text-[var(--ph-ink-3)]">No transactions yet.</p>
      ) : (
        <ul className="[&>*+*]:border-t-[0.5px] [&>*+*]:border-[var(--ph-hair)]">
          {rows.map((row) => (
            <TransactionRow
              key={row.id}
              row={row}
              accounts={accounts.data ?? []}
              testId="account-recent-row"
              title="Open the receipt"
              // An account's own rows: each reads what it moved the balance by, excluded from the report or not.
              view="balance"
              keptIn={accountIds}
              onOpen={() => void navigate({ to: '/transactions/$transactionId', params: { transactionId: row.id } })}
            />
          ))}
          {/* The way to the rest is the box's last row; no padding under it, so the panel's own edge is its bottom gap. */}
          <li>
            <Link
              to="/transactions"
              search={{ account: accountId }}
              className="ph-focus flex items-center justify-between pt-[10px] text-subheadline leading-[20px] text-[var(--ph-tint)]"
            >
              See all
              <ChevronRight size={16} aria-hidden className="text-[var(--ph-chevron)]" />
            </Link>
          </li>
        </ul>
      )}
    </Panel>
  );
}

/**
 * What this broker keeps: every holding whose Kept at names this fund account, with how much of it and what it is
 * worth, each opening its own page. Nothing is drawn while it keeps nothing.
 */
function HeldAtBroker({ brokerAccountId, header = 'Held at this broker', brokerPage }: { brokerAccountId: string; header?: string; brokerPage?: string }) {
  const links = useHoldingLinks();
  const securities = useSecurities();
  const values = useAssetValues();
  const profiles = useAssetProfiles();
  const positions = usePositions();
  const held = (links.data ?? []).filter((link) => link.brokerAccountId === brokerAccountId);
  const rows = held.flatMap((link) => {
    const value = (values.data ?? []).find((row) => row.accountId === link.accountId);
    if (!value) return [];
    const security = (securities.data ?? []).find((row) => row.id === link.securityId);
    const profile = (profiles.data ?? []).find((row) => row.accountId === link.accountId);
    const units = positions.data?.[link.accountId]?.unitsMicro ?? 0;
    return [{ id: link.accountId, title: security?.ticker || security?.name || value.name, units, unitKind: profile?.unitKind ?? null, lotSize: security?.lotSize ?? profile?.lotSize ?? null, value }];
  });
  if (rows.length === 0) return null;
  return (
    <InsetGroup
      header={header}
      // The header names the broker, and opens its page.
      headerLink={brokerPage ? { to: '/net-worth/investments/broker/$accountId', params: { accountId: brokerPage }, testId: 'held-at-broker-link' } : undefined}
    >
      {rows.map((row) => (
        <InsetRow
          key={row.id}
          testId="broker-holding"
          title={row.title}
          subtitle={
            row.units > 0
              ? quantityLabel(row.units, row.unitKind, row.lotSize)
              : row.value.mode === 'amount' && (row.value.valueMinor > 0 || row.value.costMinor > 0)
                ? 'Mutual fund'
                : 'Sold'
          }
          value={<Money minor={row.value.valueMinor} currency={row.value.currency} />}
          valueTone="ink"
          to="/net-worth/assets/$accountId"
          params={{ accountId: row.id }}
        />
      ))}
    </InsetGroup>
  );
}

/** The plain facts, one to a row. Nothing is drawn when the account has none to say. */
function Details({ rows }: { rows: (ReactElement | null)[] }) {
  const present = rows.filter((row): row is ReactElement => row !== null);
  if (present.length === 0) return null;
  return <InsetGroup header="Details">{present}</InsetGroup>;
}

