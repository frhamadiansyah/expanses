import { CARD_CASHBACK, CASH_ITEMS, fitTypedCents, groupedMajorString, groupTypedAmount, isoDate, type MoneyAccountSubtype, type PaymentOption, statementCycleFor, tradeRateNeeds } from '@expanses/core';
import {
  type AccountRow,
  type CardRow,
  editMemberTransfer,
  itemIdOf,
  listAccounts,
  guessCategoryFromHistory,
  memberTransfersOf,
  moveIntoSharedEvent,
  isBookShared,
  tagDroppedText,
  ownerScope,
  sharedEventOf,
  paidFromAccount,
  type PaidWithItem,
  type SetAsideChoice,
  type NoteSuggestion,
  postTransaction,
  recordMemberTransfer,
  recordTaggedTransfer,
  replaceTransaction,
  getCardTerms,
  settledBeforeAppOf,
  pastPurchaseOf,
  pastSidesOf,
  saveMerchantMcc,
  splitBill,
  cardTopsUpWallet,
  inBook,
  TOP_UP_KEY,
  topUpsCategory,
  type TransactionView,
  uncategorisedCategory,
  cardCashbackCategory,
  type ChargeRef,
  recordBuyFromDraft,
  recordReimbursement,
  replaceExpenseWithBuy,
  filedBookOf,
} from '@expanses/db';
import { ArrowDownLeft, ArrowUpRight, Check, CreditCard, Hash, Home, Landmark, Plane, Tag, Target, User } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { type CSSProperties, type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../app/context';
import { Sheet } from '../../app/Sheet';
import { canPayWith, canReceiveInto, canTransferBetween, canTransferWith, SPENDABLE_SUBTYPES } from '../../lib/account-types';
import { useHoldingLinks } from '../investments/queries';
import { moneyHolders, useAccounts, useAccountsFor, useInvalidateAll, useIsBookShared, useResolveRates } from '../../lib/queries';
import { Card, cx, ErrorBox, InputRow, RowHint } from '../../ui';
import { PushedTitle, SegmentedControl } from '../../ui/native';
import { useCards, useCardsWithArchived } from '../cards/card-queries';
import { payableOptions, resolveDefaultPaidWith, useStoredDefaultPaidWith } from '../account/default-paid-with';
import { useEventColourOf } from '../events/event-colours';
import { useEvents } from '../events/queries';
import { useSharedEventSummaries, useSharedEventView } from '../events/shared-queries';
import { moneyAccounts } from '../events/shared-view';
import { EventChip } from '../events/EventMode';
import { showToast } from '../../ui/Toast';
import { moveAfterSave } from './shared-move';
import { CategoryIcon } from '../categories/CategoryIcon';
import { fitsEventSet } from '../categories/offered';
import { useCategorySetMembership } from '../categories/set-queries';
import { useCanHold, useGoals, useKeptGoalPrefill, useSetAsideChoiceOf } from '../goals/queries';
import { upkeepAfterSave } from '../../lib/goal-upkeep';
import { doorOfForm, postForDoor } from '../goals/set-aside-question';
import { useSetAside } from '../goals/SetAsideQuestion';
import { useAssetProfiles, useAssetValues } from '../networth/queries';
import { assetKindTile } from '../ownables/catalogue-view';
import { useActiveNetWorthGroup, usePaidWithItems } from '../sharing/net-worth-queries';
import { usePurchasePayers } from '../sharing/queries';
import { useOpenBook, useReimbursementSources } from '../workspaces/queries';
import { reimbursedFrom, reimbursementBookIn, reimbursementFrom, reimbursementLanding, reimbursementName, reimbursementRefusal } from './reimbursement-form';
import { WorkspaceSheet } from '../workspaces/WorkspaceSheet';
import { AmountRow, FeeRow, FigureRow } from './AmountRow';
import { buyChoices, emptyPurchaseDraft, type PurchaseDraft, shownTradeCard, tradeMoneyChoices, tradeMoneyText, transferTargets } from './buy-in-form';
import { InvestmentSheet } from './InvestmentSheet';
import { amountRowText, chargedRowText, feeRowText, holdingFace, holdingRowText, payRowText, unitsRowText } from './buy-rows';
import { DateRow, NoteRow } from './CardRows';
import { CardCashbackMark, CategoryPicker, EventCategoryGlyph } from './CategoryPicker';
import { EventSheet } from './EventSheet';
import { ChoiceSheet } from './ChoiceSheet';
import { useOpenings, useOpeningDay } from '../accounts/queries';
import { Chevron, FieldRow, FixedRow, FormRow, FormRows, ROW_BODY, RowGlyph, RowLead, SelectFormRow } from './FormRow';
import { CARD_PAY_OMITS, cardPayFrom, cardPayReimburses, offersTransferGoal } from '../cards/card-pay';
import { MoreDetails } from './MoreDetails';
import { TradeDetailRows, TradeHoldingRow, TradeMoneyRow, TradeUnitsRow, TradeWorkspaceRow } from './TradeRows';
import { NoteSuggestions } from './NoteSuggestions';
import { partnerTitle, partnerTransferSections } from './member-transfer';
import { WithdrawalLine } from './WithdrawalLine';
import { PastBadge, PastBadgeOverRow } from './PastBadge';
import { PaymentSheet, chosenPayment, removedCardPayment, sharedTitle, usePaymentDigits } from './PaymentSheet';
import { useTransactionPhotoIds } from './queries';
import { cardAccountDigits, paymentOptions, placeholderLabel, withoutPlaceholders } from './quick-row';
import { extraRowRefusal, extraRows, offersTransferFee, pastMarkOn, postingCurrency, splitTotalMinor } from './tx-form';
import { SplitSheet } from './SplitSheet';
import { SplitCategoriesRows } from './SplitCategoriesRows';
import { freshSharedExtra, paidBySomeoneElse, type SharedExpenseDraft, type SharedExtra, sharedDraftOf, splitSummary as sharedSplitSummary } from './shared-expense-form';
import { ShareSplitSheet } from './ShareSplitSheet';
import { sharedDraftReady, useEventRate, useSaveSharedExpense } from './use-shared-expense';
import { offerStatement } from '../../capture/statements';
import { PhotosSheet, usePhotoAttach } from './PhotosSheet';
import { PicturesSheet } from './PicturesSheet';
import { draftIn } from './move-workspace';
import { useBooks, useCategoryBooks } from '../workspaces/queries';
import { heldForm, releaseForm } from './receipt-split-hold';
import { applyReceipt, filledLine, type ReceiptFilled, readReceiptPhoto, recognizeEach } from './receipt-fill';
import { CARD_CASHBACK_CHOICE, cardCashbackOffered, withCardCashback, withoutStrayCashback, withoutStrayRefund, autoCategoryOutOfSet, categoryFromNote, categoryLater, type CategorySource, initialCategorySource, currencyChoosable, currencyFlag, isRefund, withCategoryLater, detailsToggleLabel, duplicateDraft, emptyForm, type CardSeed, type ExtraRow, type FormDraft, type FormMode, formFromTransaction, formToMemory, formToPost, isExpenseTopUp, eventForMode, memberTransferOf, topUpWallets, typedCurrency, ownTransferAccountId, rateDateFor, receivedField, sayPaidWithError, seeded, sharedPaymentOf, transferFigure } from './tx-form';
import { ratesForSave, submitTrade } from './tx-save';
import { backFromBuy, type BeforeBuy, buyableExpense, chargeParam } from './charge-buy';

/** Stands in for Uncategorised while the ✓ asks whether the form would post; Save files under the real one. */
const CATEGORY_LATER = '\u0000category-later';

/** What a draft cannot carry to the ledger: `confirmDraft` posts one category, paid by one account. */
const DRAFT_OMITS: readonly ExtraRow[] = ['split', 'with'];
/** Extras drawn on the card rather than under Add more details: Split on the Category row, Channel on Note's glyph. */
const ON_CARD: readonly ExtraRow[] = ['split', 'channel'];

// The Note and Date rows, and how they read a day, are shared with a shared event's card (`CardRows`).
export { dayLabel, stepDay } from './CardRows';

/**
 * What a caller finishing something already half-read hands the card — Review, opening a captured draft. The card
 * stays an add: the fields start from `prefill` instead of empty, and Save is the caller's (`onSubmit`) because a
 * draft is confirmed rather than posted. A capture is recorded as an expense, income or a transfer — or, money out,
 * as a buy (`buyFrom`) — so the card offers nothing a draft cannot carry: no Sell, no workspace switch, no split, no
 * With, no partner's items.
 */
/** What a finished form says of the start day rule, as `postTransaction` reads it: handed to the caller that saves. */
export type StartMark = { settledBeforeApp?: boolean; pastPurchase?: boolean; beforeStart?: boolean };

export interface CardFinish {
  /** The form's fields, spread over an empty form. */
  prefill: Partial<FormDraft>;
  /** Saves the form in the caller's own way; a throw is shown on the card, as a failed save is. */
  onSubmit: (draft: FormDraft, setAside: SetAsideChoice | null, mark: StartMark) => Promise<void>;
  /** A condition of the caller's on top of the card's own, for when the ✓ lights. */
  canSubmit?: (draft: FormDraft) => boolean;
  /**
   * Why the caller cannot take the form as it stands, or null: shown under the card, in the words a save would show,
   * and the ✓ stays dim while there is one.
   */
  refusal?: (draft: FormDraft) => string | null;
  /** The ✓'s name. */
  saveLabel?: string;
  /**
   * The caller files a row left with no category under Uncategorised itself, so the picker offers No category. Left
   * out, a capture's draft needs its own category.
   */
  categoryLater?: boolean;
  /**
   * The form fills a row of a list (the wallet check's), which carries its tab, figure, category, note, day and
   * accounts only: nothing else is offered — no Add more details, no receipt camera, no online or offline, no split,
   * no transfer fee, no set-aside question — so nothing is typed that the row would drop.
   */
  rowOnly?: boolean;
  /**
   * A captured charge still to review (owner, 28 Nov 2026): the tabs gain Buy, and a buy is recorded for the draft
   * itself (`recordBuyFromDraft`) — the capture's record — rather than handed to `onSubmit`.
   */
  buyFrom?: { draftId: string };
  /** Drawn above the card's tabs: what the form was filled from. */
  header?: ReactNode;
  /** Drawn under Add more details. */
  footer?: ReactNode;
  /**
   * A money row that asks rather than offers, drawn on the warning panel while it is empty: an account only the
   * owner can name. `side` is which row asks; picking there is also `onAnswer`.
   */
  accountAsk?: { side: 'money' | 'to'; label: string; note: string; onAnswer: (accountId: string) => void };
}

/** See `TransactionCard`'s `sharedSeed`. */
export interface SharedSeed {
  categoryId?: string | null;
  itemId?: string;
}

/** See `TransactionCard`'s `paysPurchases`. */
export interface PaysPurchases {
  /** Drawn under the card's rows: the purchases the payment is for, read against the amount as it stands. */
  list: (draft: FormDraft) => ReactNode;
  /** The amount is their total and not a control; false when one purchase is paid and its amount may be typed. */
  fixed: boolean;
  /** Saves the form in the caller's own way; a throw is shown on the card, as a failed save is. */
  save: (draft: FormDraft, setAside: SetAsideChoice | null) => Promise<void>;
}

/**
 * A save that answers something more than the ledger — "Buy it now", whose payment is also the item it bought.
 *
 * The card stays an add and posts as it always does; this only asks one question before anything is written and
 * hands over the id afterwards. `refuse` is asked first, so a draft the follow-up could not use leaves no
 * transaction behind. `posted` is handed the new transaction's id once it is written, and takes the screen's way out
 * itself in place of `onDone`, because where to go next is part of its answer. A throw from it is shown on the card.
 */
export interface CardFollowUp {
  refuse: (draft: FormDraft) => string | null;
  posted: (transactionId: string) => Promise<void>;
  /** Drawn above the card's tabs: what the form was filled from. */
  header?: ReactNode;
}

/**
 * Add Transaction, as one card.
 *
 * It replaces the old `TransactionForm` wholesale, so it has to carry everything that form carried: it is the
 * only way into a transaction, and an entry point that quietly drops a field is a field nobody can record any
 * more. §B2's rows — Workspace, Paid with, Amount, Category, Note, Date — are built from Task 8's kit; the
 * remaining fields keep the shapes they have today until Tasks 11–15 turn each into a row of its own.
 *
 * Nothing here reads a typed figure: `AmountRow` owns the amount and `formToPost` owns what is posted, so the
 * card never gets a second opinion about what a number means.
 */
export function TransactionCard(props: {
  initial?: TransactionView;
  /** Opens with the split sheet up, for an edit asked for by the wide Cashflow's Split (Mac Cashflow D). */
  openSplit?: boolean;
  /**
   * Start an add from this transaction: every entry field is copied, the amount is selected to be typed over, and
   * Save posts a new, independent transaction. Never an edit — `initial` is what edits.
   */
  duplicateOf?: TransactionView;
  mode?: FormMode;
  /** A new transaction's fields, filled in before the form opens: the page it was opened from knows them. */
  seed?: CardSeed;
  /** Opened for one kind only (Spend, Receive, Transfer on an account, Trade from Net worth): no Add tabs; a trade draws its own Buy / Sell. */
  fixedMode?: boolean;
  /**
   * A credit card's Pay (owner, 17 Nov 2026): a transfer whose To is the card in `seed.toId`, fixed — drawn as a row
   * with no way in. From offers the Transfer list in the card's currency; Add more details has no Exclude from report.
   * It saves as every new transfer saves, which posts what the old Pay sheet's Record payment posted (`card-pay.test.ts`).
   */
  payCard?: boolean;
  /**
   * The statement's Pay for ticked purchases (owner, 17 Nov 2026), with `payCard`: the amount is their total and fixed,
   * `list` names them under the card's rows, and Save is `save`'s — `payCardPurchases`, which marks exactly those
   * purchases paid — rather than a plain transfer. What it cannot record is not offered: no fee, no goal, no photos.
   */
  paysPurchases?: PaysPurchases;
  /**
   * Save lives in the sheet's header (✕ … ✓) rather than a bar at the card's foot: the form takes this id so the
   * header's ✓ can submit it, and says whether it would save so the ✓ is dimmed until then.
   */
  headerSave?: { formId: string; onReady: (ready: boolean) => void };
  onDone: () => void;
  full?: boolean;
  label?: string;
  /** On a screen of its own: the bar's name and its way back. The card draws the bar, because Save lives in it. */
  title?: string;
  onBack?: () => void;
  /** Opened on something already half-read, saved by the caller: see `CardFinish`. */
  finish?: CardFinish;
  /** Posted by the card, then answered by the caller with the new id: see `CardFollowUp`. */
  followUp?: CardFollowUp;
  /**
   * Told when a save begins, before anything is written. An edit voids the transaction it opened, so its screen,
   * which reads that transaction, has to know the void is its own doing and not a reason to send anyone away.
   */
  onSaveStart?: () => void;
  /**
   * A plain blank form, which opens with Paid with on the Default set in Account (when it is still a way to pay).
   * Left off by every opener that brings an account of its own, and by edits, duplicates and captures.
   */
  defaultPaidWith?: boolean;
  /**
   * Event mode (screen 3): the event the form opened with, drawn as a chip at its top while the Event row still names
   * it. Its ✕ leaves this one transaction out; the Event row under Add more details is the same field.
   */
  eventChip?: { eventId: string; name: string; sharedWith?: readonly string[] };
  /**
   * What a new expense in the shared event `seed.eventId` starts with beyond the form's own fields: one of the event's
   * categories, and the shared plan's item "Buy it now" pays for (D7), which takes the whole expense as its share.
   */
  sharedSeed?: SharedSeed;
}) {
  // An edit can read a placeholder the purchase is already posted against: one another member paid for (§4.4).
  const accounts = useAccountsFor(props.initial ?? props.duplicateOf);
  // The pictures this transaction already has, so reopening one that has a receipt does not say "Photos: None".
  // `ready` is the reader's own answer about when it may be read.
  const photos = useTransactionPhotoIds(props.initial?.id ?? null);
  // The draft is built from the accounts once, so it must not be built before they are here: `formFromTransaction`
  // reads each account's currency, and a draft seeded from an empty list opens a foreign purchase with no currency.
  // The same holds for the photo rows: a draft seeded before they arrive opens an edit with none of them.
  const wantsDefault = !!props.defaultPaidWith && !props.initial && !props.duplicateOf && !props.finish && (props.mode ?? 'expense') === 'expense';
  const storedDefault = useStoredDefaultPaidWith();
  const defaultCards = useCards();
  if (!accounts.isSuccess || !photos.ready || (wantsDefault && (storedDefault.isPending || defaultCards.isPending))) return <Card>Loading…</Card>;
  const fallback = wantsDefault ? resolveDefaultPaidWith(storedDefault.data, payableOptions(accounts.data, (defaultCards.data ?? []) as CardRow[])) : null;
  return <CardBody {...props} accounts={accounts.data} photoIds={photos.ids} defaultPay={fallback ? { moneyId: fallback.accountId, cardId: fallback.cardId ?? '' } : undefined} />;
}

function CardBody({
  initial,
  duplicateOf,
  mode,
  seed,
  fixedMode,
  payCard = false,
  paysPurchases,
  headerSave,
  onDone,
  full,
  label,
  title,
  onBack,
  finish,
  followUp,
  onSaveStart,
  accounts: ownAccounts,
  photoIds,
  defaultPay,
  eventChip,
  openSplit = false,
  sharedSeed,
}: {
  initial?: TransactionView;
  openSplit?: boolean;
  duplicateOf?: TransactionView;
  mode?: FormMode;
  seed?: CardSeed;
  fixedMode?: boolean;
  payCard?: boolean;
  paysPurchases?: PaysPurchases;
  headerSave?: { formId: string; onReady: (ready: boolean) => void };
  onDone: () => void;
  full?: boolean;
  /** The form's accessible name, on a screen of its own where no sheet's title names it. */
  label?: string;
  title?: string;
  onBack?: () => void;
  finish?: CardFinish;
  followUp?: CardFollowUp;
  onSaveStart?: () => void;
  accounts: AccountRow[];
  photoIds: string[];
  /** The Default Paid with, already checked against what can pay: the blank form opens on it. */
  defaultPay?: { moneyId: string; cardId: string };
  eventChip?: { eventId: string; name: string; sharedWith?: readonly string[] };
  sharedSeed?: SharedSeed;
}) {
  const { database, ws, self } = useApp();
  const navigate = useNavigate();
  const invalidate = useInvalidateAll();
  const resolveRates = useResolveRates();
  const openBook = useOpenBook();
  const bookId = ws.bookId ?? '';
  // Joint net worth §7.1: the partner's placeholder a shared item was picked onto, which this device's list leaves out.
  const [picked, setPicked] = useState<AccountRow[]>([]);
  const accounts = useMemo(
    () => (picked.length ? [...ownAccounts, ...picked.filter((p) => !ownAccounts.some((a) => a.id === p.id))] : ownAccounts),
    [ownAccounts, picked],
  );
  // The partner's shared items Paid with offers, in the group's workspace only (D14), and what the edited purchase says.
  const netWorthGroup = useActiveNetWorthGroup();
  const paidWith = usePaidWithItems(bookId);
  const bookShared = useIsBookShared();
  const savedPayer = usePurchasePayers(initial ? [initial.id] : [], bookShared);
  const allCards = useCards().data ?? [];
  // Removed cards too, read only to name the one an older purchase was made on: never offered to pay with.
  const everyCard = useCardsWithArchived().data ?? [];
  const goals = useGoals().data ?? [];
  const assetValues = useAssetValues();
  // What this device lists, placeholders left out; `accounts` may also hold one the edited purchase names.
  const listed = useAccounts();
  const listedIds = new Set((listed.data ?? accounts).map((a) => a.id));
  // The placeholders among `accounts`: what the edited purchase names that this device's own list leaves out (§4.4).
  const placeholders = new Set(accounts.filter((a) => !listedIds.has(a.id)).map((a) => a.id));
  const assetProfiles = useAssetProfiles();
  // Back from the receipt page: the form as it was left, with the amounts the receipt gave, and the With sheet open on them.
  const [held] = useState(() => (full && !initial && !duplicateOf && !finish ? heldForm() : null));
  useEffect(() => releaseForm(), []);
  const [draft, setDraft] = useState<FormDraft>(() =>
    held
      ? held.draft
      : initial
      ? formFromTransaction(initial, accounts, bookId, photoIds)
      : duplicateOf
        ? duplicateDraft(duplicateOf, accounts, bookId)
        : ((blank) => (defaultPay && !blank.moneyId ? { ...blank, ...defaultPay } : blank))({
            ...emptyForm(bookId),
            mode: mode ?? 'expense',
            ...seeded(seed, accounts),
            ...finish?.prefill,
          }),
  );
  /*
   * Who filled Category. One the form opened with — an edit, a duplicate, a capture already filed — counts as chosen
   * by hand: the note's history only ever fills a category nobody chose, and only follows one it filled itself.
   */
  const prefilled = !!initial || !!finish || !!duplicateOf;
  // A capture under review (`finish`) with no category yet guesses one from its note, as an add does; anything else that
  // opened filled counts as chosen.
  const guessesOnOpen = !initial && !duplicateOf;
  const categorySource = useRef<CategorySource>(draft.categoryId ? 'hand' : initialCategorySource(prefilled && !guessesOnOpen));
  const latest = useRef(draft);
  latest.current = draft;
  /*
   * A receipt photo fills what is still empty — amount, note, date — and says so under the card with an Undo that
   * puts those fields back. Read on the phone; a picture that cannot be read fills nothing and is still attached.
   */
  const [receipt, setReceipt] = useState<ReceiptFilled | null>(null);
  const [readingReceipt, setReadingReceipt] = useState(false);
  async function readReceiptFrom(files: readonly File[]) {
    const file = files.find((one) => one.type.startsWith('image/'));
    // Only a new expense is filled from its receipt; a saved one is a correction, and its photo is only kept.
    if (!file || latest.current.mode !== 'expense' || latest.current.editing) return;
    setReadingReceipt(true);
    const fill = await readReceiptPhoto(file, postingCurrency(latest.current, accounts, ws.baseCurrency));
    setReadingReceipt(false);
    if (!fill) return;
    const now = latest.current;
    const { next, filled } = applyReceipt(now, fill, {
      postingCurrency: postingCurrency(now, accounts, ws.baseCurrency),
      today: isoDate(),
      foreignAllowed: currencyChoosable(now),
    });
    if (!filled) return;
    // Only the fields a receipt fills: the photo it came on may have joined the draft since it was read.
    setDraft((d) => ({ ...d, amount: next.amount, currency: next.currency, description: next.description, occurredOn: next.occurredOn }));
    setReceipt(filled);
  }
  /*
   * The Amount row's camera goes straight to the system's own picker (on iOS its sheet of Photo Library, Take Photo and
   * Choose Files): one tap, not our sheet and then the picker. Once there are pictures the glyph opens the Photos sheet
   * instead, which is where they are seen and removed, and which still has its own + for more.
   */
  const queryClient = useQueryClient();
  const receiptInput = useRef<HTMLInputElement>(null);
  const receiptPicks = usePhotoAttach(async (added, files) => {
    setDraft((d) => ({ ...d, photoIds: [...d.photoIds, ...added] }));
    await queryClient.invalidateQueries({ queryKey: ['all-photo-rows', ws.workspaceId] });
    void readReceiptFrom(files);
  });
  const [pictures, setPictures] = useState<File[] | null>(null);
  const [listBusy, setListBusy] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  /*
   * "Read as a list of transactions": the chosen files are read here, by the same reader the receipt uses
   * (`native.recognizeImage`, which takes a web File's bytes — no second native picker), and handed to the card picker
   * as one batch with the form's account first.
   */
  async function readPicturesAsList(files: File[]) {
    setListError(null);
    setListBusy(true);
    const images = await recognizeEach(files);
    setListBusy(false);
    if (!images) {
      setListError('Nothing could be read from those pictures');
      return;
    }
    const batch = offerStatement(images);
    setPictures(null);
    const account = latest.current.moneyId;
    void navigate({ to: '/statement/shared', search: account ? { batch, account } : { batch } });
  }
  const undoReceipt = () => {
    if (receipt) setDraft((d) => ({ ...d, ...receipt.before }));
    setReceipt(null);
  };

  const [sheet, setSheet] = useState<
    null | 'workspace' | 'money' | 'category' | 'to' | 'goal' | 'split' | 'move' | 'photos' | 'feeCategory' | 'tradeMoney' | 'investment' | 'event' | 'eventSplit'
  >(openSplit ? 'split' : null);
  /*
   * A saved transaction moved to another workspace on its Edit screen: the workspace it goes to, or null while it stays.
   * Its category is swapped for that workspace's copy as the move is chosen, and the save says to move it.
   */
  const [moveTo, setMoveTo] = useState<string | null>(null);
  const allBooks = useBooks().data ?? [];
  const categoryBooks = useCategoryBooks().data ?? {};
  /*
   * The open book's Top-ups, which a credit card's top-up of a digital wallet names on the card's line (`topUpsOf`).
   * A book without one has it made at Save, as the quick Top up door makes it.
   */
  const bookTopUps =
    accounts.find((account) => account.systemKey === TOP_UP_KEY.key && !account.archivedAt && (allBooks.length < 2 || categoryBooks[account.id] === ws.bookId))?.id ?? '';
  const withTopUps = (d: FormDraft, id = bookTopUps): FormDraft => (d.mode === 'transfer' && id ? { ...d, topUpCategoryId: id } : d);
  // Add more details opens in place, under the card, rather than over it: the extras are part of the one form.
  // Opened from an event it starts open, because the Event row it fills in lives there and should be seen set.
  // Event mode's event shows as the chip at the top instead, so Add more details stays folded.
  // A capture that arrived with its event picked (event mode) opens them too, so the Event row is seen set.
  // A transfer that opens with its goal set opens them too: the Goal row is one of them, and is seen set.
  const [detailsOpen, setDetailsOpen] = useState(
    () => !!held || (!!draft.eventId && ((!!seed?.eventId && !eventChip) || !!finish?.prefill.eventId)) || (draft.mode === 'transfer' && !!draft.goalId),
  );
  const formRef = useRef<HTMLFormElement>(null);
  const [needsRate, setNeedsRate] = useState<string | null>(null);
  /*
   * A save that finds another currency's rate missing moves the one rate field on to it; what was typed there was for
   * the last currency, so it is cleared rather than carried over and filed as the new one's (fix round 1).
   */
  const askRate = (currency: string) => {
    if (currency !== needsRate) setDraft((d) => ({ ...d, manualRate: '' }));
    setNeedsRate(currency);
  };
  /*
   * The payment a follow-up was handed, once it is written: see the first lines of `submit`. The ref is what Save
   * reads, so a second press can never post a second payment; the flag is what the form draws from it.
   */
  const written = useRef<string | null>(null);
  const [recorded, setRecorded] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<FormDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const setPurchase = (patch: Partial<PurchaseDraft>) => setDraft((d) => ({ ...d, purchase: { ...d.purchase, ...patch } }));

  /*
   * The set the chosen event draws on, if any: Category then offers that set's categories in place of the monthly
   * tree, as the event page's own Add spending form did before it opened this screen instead. Read off the Event
   * row, so it follows the row however it was set — by the address an event opened this screen with, or by hand.
   */
  const events = useEvents().data ?? [];
  const eventSet = draft.eventId ? (events.find((event) => event.id === draft.eventId)?.setId ?? null) : null;
  /*
   * What Category may hold while recording into that set: its own categories, as the picker offers. A category the
   * form fills by itself — the note's guess, a note suggestion's — is asked the same question, or a renovation's
   * "Indomaret" lands in the monthly Groceries the set's list never offers. Read through a ref by the guess, which
   * answers a quarter of a second after the typing and must judge by the Event row as it is then.
   */
  const membership = useCategorySetMembership();
  const fitsSet = (categoryId: string) => fitsEventSet(categoryId, membership.data ?? {}, eventSet);
  const fitsRef = useRef(fitsSet);
  fitsRef.current = fitsSet;
  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const choices = useMemo(() => buyChoices(assetValues.data ?? [], assetProfiles.data ?? []), [assetValues.data, assetProfiles.data]);
  const account = byId.get(draft.moneyId);
  const purchase = draft.purchase;
  /*
   * Money a Business or Work workspace pays back (owner, 30 Nov 2026): a transfer whose From is "Reimbursement ·
   * <workspace>" — a stand-in naming the workspace, since its account is made by the first save. No Workspace row, no
   * Fee, no details: `recordReimbursement` takes the day, the figure, where it landed and a note.
   */
  const reimbursementSourcesQuery = useReimbursementSources();
  const sources = reimbursementSourcesQuery.data ?? [];
  const paysBack = draft.mode === 'transfer' ? reimbursementBookIn(draft.moneyId) : null;
  // A saved reimbursement is corrected as one: From offers the workspaces alone, never an account it cannot become.
  const savedReimbursement = !!initial && reimbursedFrom(initial) !== null;
  // From opened by Income's Reimbursement with several workspaces: the sheet opens with their group in view.
  const [fromAtReimbursement, setFromAtReimbursement] = useState(false);

  /*
   * A shared event picked on a new expense (owner, 26 Nov 2026): the form keeps its layout — the tabs, every row in its
   * place — and only the rows a shared expense reads differently change their words, in the event's purple: Workspace
   * names the event, Category offers the event's own categories, With becomes Split, and Payment method also lists the
   * event's people without the app, for what one of them paid. The amount, its currency, the note, the date and the
   * account stay the form's own fields, so the Event row's None (or a private event) brings the form back with them.
   * Saved, it writes exactly what the shared card wrote (`useSaveSharedExpense`): a saved shared expense is changed on
   * that card, its event fixed.
   */
  const sharedAllowed = !initial && !finish && !paysPurchases && !payCard;
  const sharedQuery = useSharedEventView(sharedAllowed && draft.eventId ? draft.eventId : null);
  const sharedView = sharedAllowed && draft.mode === 'expense' && sharedQuery.data && sharedQuery.data.eventId === draft.eventId ? sharedQuery.data : null;
  // Whether the Event row's event is shared is not known yet: Save waits for the answer.
  const sharedPending = sharedAllowed && !!draft.eventId && sharedQuery.isPending;
  const [sharedExtra, setSharedExtra] = useState<SharedExtra | null>(null);
  if (sharedView) {
    // The figure keeps the currency it reads in now; an empty one starts in the event's.
    const shownCurrency = draft.currency || (draft.amount.trim() ? (account?.currency ?? ws.baseCurrency) : sharedView.currency);
    if (sharedExtra?.eventId !== sharedView.eventId) {
      setSharedExtra(freshSharedExtra(sharedView, shownCurrency, sharedSeed && seed?.eventId === sharedView.eventId ? sharedSeed.categoryId : null));
      // Its Split row is under Add more details: open, as picking the event there left it — event mode's chip aside.
      if (!eventChip || eventChip.eventId !== sharedView.eventId) setDetailsOpen(true);
    }
    if (!draft.currency) setDraft((d) => (d.currency ? d : { ...d, currency: shownCurrency }));
  }
  const sharedAccounts = listed.data ?? accounts;
  const sh =
    sharedView && sharedExtra?.eventId === sharedView.eventId && draft.currency
      ? { view: sharedView, extra: sharedExtra, draft: sharedDraftOf(draft, sharedExtra, sharedView) }
      : null;
  const sharedMine = !sh || sh.extra.payer === sh.view.me;
  const setExtra = (patch: Partial<SharedExtra>) => setSharedExtra((e) => (e ? { ...e, ...patch } : e));
  useEventRate({
    event: sh ? { eventId: sh.view.eventId, currency: sh.view.currency } : null,
    currency: draft.currency,
    occurredOn: draft.occurredOn,
    opensOn: sh?.view.currency ?? '',
    setRate: (rate) => setExtra({ rate }),
    fillRate: (currency, rate) => {
      if (latest.current.currency === currency) setSharedExtra((e) => (e && !e.rate ? { ...e, rate } : e));
    },
  });
  const saveShared = useSaveSharedExpense();
  // The accounts a shared expense may be paid from, cards included, as the shared card offered them.
  const sharedPayable = sh ? paymentOptions(moneyAccounts(sharedAccounts), allCards as CardRow[]) : [];
  const eventPaying =
    sh && sharedMine
      ? (sharedPayable.find((option) => option.accountId === draft.moneyId && (option.cardId ?? '') === draft.cardId) ??
        sharedPayable.find((option) => option.accountId === draft.moneyId && option.cardId === null))
      : undefined;
  const eventPayer = sh && !sharedMine ? (sh.view.people.find((p) => p.personId === sh.extra.payer)?.name ?? '') : null;
  const eventCategory = sh ? (sh.view.categories.find((c) => c.categoryId === sh.extra.categoryId) ?? null) : null;
  const eventColour = useEventColourOf(sh?.view.categories ?? []);
  const sharedSummaries = useSharedEventSummaries().data ?? {};
  const chosen = [...choices.buys, ...choices.sells].find((option) => option.value === `${purchase.mode}:${purchase.accountId}`);
  const purchaseMoney = byId.get(purchase.moneyId);
  // A buy paid from an account whose money waits for one goal (its Kept in, or reserved there) starts on that goal, so
  // the reserved money becomes the tagged holding (owner, 28 Nov 2026). An edit keeps the goal it was saved with.
  useKeptGoalPrefill({
    cashAccountId: purchase.moneyId,
    current: purchase.goalId,
    buy: draft.mode === 'trade' && purchase.mode === 'buy' && purchaseMoney?.subtype !== 'credit_card',
    goalIds: goals.map((goal) => goal.id),
    off: !!initial,
    set: (goalId) => {
      setPurchase({ goalId });
      if (goalId) setDetailsOpen(true);
    },
  });
  // Buy is paid with what a purchase may be paid with, cards included; Sell's money lands in a bank or cash account.
  const tradeMoneyOptions: PaymentOption[] = tradeMoneyChoices(accounts, purchase.mode, purchase.moneyId, listedIds, allCards as CardRow[]);
  /*
   * The holding's currency once one is chosen. Before that, the paying or receiving account's (owner, 28 Nov 2026: a USD
   * account Paid with still showed rupiah), so a USD payer reads in USD alone and no "Charged in" row is asked for.
   */
  const purchaseHolding = byId.get(purchase.accountId);
  const purchaseCurrency = purchaseHolding ? (purchaseHolding.currency ?? ws.baseCurrency) : (purchaseMoney?.currency ?? ws.baseCurrency);
  // The paying or receiving account's currency; with none chosen yet, the holding's own (nothing crosses).
  const purchaseCashCurrency = purchaseMoney ? (purchaseMoney.currency ?? ws.baseCurrency) : purchaseCurrency;
  const purchaseNeeds = tradeRateNeeds(purchaseCurrency, purchaseCashCurrency, ws.baseCurrency);
  /*
   * A holding picked (or changed, or Paid with changed before one is picked) after the amount or the fee was typed: the
   * cents the currency they now read in cannot hold are cut, not kept for Save to refuse in rupiah ("998,37" becomes
   * 998). The digits otherwise stay as typed; nothing is converted.
   */
  const tradeCurrencyWas = useRef(purchaseCurrency);
  useEffect(() => {
    if (tradeCurrencyWas.current === purchaseCurrency) return;
    tradeCurrencyWas.current = purchaseCurrency;
    setDraft((d) => {
      const amount = fitTypedCents(d.purchase.amount, purchaseCurrency);
      const fee = fitTypedCents(d.purchase.fee, purchaseCurrency);
      return amount === d.purchase.amount && fee === d.purchase.fee ? d : { ...d, purchase: { ...d.purchase, amount, fee } };
    });
  }, [purchaseCurrency]);
  const toAccount = byId.get(draft.toId);
  // The Received row reads the same record the save reads (`receivedField`), so the two cannot disagree on its currency.
  const received = receivedField(draft, accounts);
  const canHold = useCanHold();
  // What Save would send, read by the function that builds it (a category not chosen yet does not hide the door).
  const post = useMemo(() => postForDoor(draft, accounts), [draft, accounts]);
  const door = post ? doorOfForm(draft, post, accounts, canHold) : null;
  /*
   * A transfer or a card's payment dated before an account was added (owner, 22 Nov 2026): that account's balance stays,
   * by the rule the ledger posts by (`pastSidesOf`) — a money account only, so a card being paid always owes less. No
   * words and no choice: that row's icon carries a small ✓ (`PastBadge`). A partner's transfer and a card's top-up of a
   * wallet are not this. A saved move with no pair (recorded before the rule) keeps none until its day, accounts or amounts change, as the ledger keeps it (review fix).
   */
  const startSides = useQuery({
    queryKey: ['past-sides', ws.workspaceId, draft.moneyId, draft.toId, draft.occurredOn],
    enabled: draft.mode === 'transfer' && !draft.partner && !!account && account.subtype !== 'credit_card',
    queryFn: () => pastSidesOf(database, ws, [draft.moneyId, draft.toId].filter(Boolean), draft.occurredOn),
  });
  const savedMove = useMemo(() => (initial && draft.mode === 'transfer' ? formFromTransaction(initial, accounts) : null), [initial, accounts, draft.mode]);
  const moveDecided =
    !initial ||
    initial.past === true ||
    !savedMove ||
    (['occurredOn', 'moneyId', 'toId', 'amount', 'toAmount', 'fee'] as const).some((field) => savedMove[field] !== draft[field]);
  const keptSides = draft.mode === 'transfer' && !draft.partner && startSides.isSuccess && moveDecided ? startSides.data : [];
  const toKept = !!draft.toId && keptSides.includes(draft.toId);
  // Money that left before its account was added draws on no goal: the question is not asked (the ledger agrees).
  const fromKept = keptSides.includes(draft.moneyId);
  const saved = useSetAsideChoiceOf(initial?.id ?? null);
  const setAside = useSetAside(finish?.rowOnly || fromKept || sh ? null : door, { excludeTransactionId: initial?.id ?? null, initial: saved.data ?? null, toName: toAccount?.name, flush: true });

  /*
   * One list per question, because the label asks three different things. A purchase is paid with money you can spend
   * from, or with a card that settles later. Income is received into money you hold — a broker's cash included,
   * where a dividend or a coupon lands. A transfer moves money between the accounts money can move between. A loan,
   * a person's account and a thing you own are on none of them: an instalment is paid, a person is settled, a house
   * is bought through flows of their own. The account the row already names is kept, so an old row opens as saved.
   */
  const namedBy = draft.mode === 'transfer' ? canTransferWith : draft.mode === 'income' ? canReceiveInto : canPayWith;
  // A transfer's From also has to pair with the To already chosen: a broker's cash moves only with a current account.
  const pairsWithTo = (a: AccountRow) => draft.mode !== 'transfer' || !toAccount || a.id === draft.moneyId || canTransferBetween(a, toAccount);
  const transferable = moneyHolders(accounts).filter((a) => namedBy(a, draft.moneyId) && pairsWithTo(a));
  // A card's Pay: the same list, in the card's own currency, as the old Pay sheet offered it.
  const money = payCard ? cardPayFrom(transferable, toAccount) : transferable;
  // A card is a way to pay, never somewhere money arrives or moves to.
  // Never a placeholder to choose; the one the row names stays as its current value (final review, minor 2).
  // Joint net worth §7.1: the partner's shared item Paid with names now, if any; its placeholder is then no row of its own.
  const sharedPaying = sharedPaymentOf(draft, initial ? savedPayer(initial.id) : null);
  const payable: PaymentOption[] = withoutPlaceholders(
    paymentOptions(money, draft.mode === 'expense' || draft.mode === 'trade' ? (allCards as CardRow[]) : []),
    listedIds,
    sharedPaying ? '' : draft.moneyId,
  );
  const sharedItem = sharedPaying ? (paidWith.data ?? []).find((item) => item.itemId === sharedPaying.itemId) : undefined;
  // What Paid with reads while it names a partner's item: the item's name, and whose it is; an item no longer shared keeps the saved label.
  const sharedShown = sharedPaying
    ? {
        value: sharedItem?.name ?? (initial ? (savedPayer(initial.id)?.paidLabel ?? '') : ''),
        caption: sharedItem ? sharedTitle(sharedItem.ownerName) : 'Shared',
      }
    : null;
  /** Picking a partner's item (§7.1): the money side goes on their placeholder here, which the item's owner's phone reads as the item. */
  async function payWithShared(item: PaidWithItem) {
    try {
      const id = await paidFromAccount(database, bookId, item.owner, item.currency);
      if (!accounts.some((a) => a.id === id)) {
        const row = (await listAccounts(database, ws, { includeArchived: true, includePlaceholders: true })).find((a) => a.id === id);
        if (row) setPicked((rows) => [...rows, row]);
      }
      set({ moneyId: id, cardId: '', paidFrom: { owner: item.owner, itemId: item.itemId } });
    } catch (e) {
      setError(e);
    }
  }

  /*
   * Joint net worth §7.2: a transfer with a partner. To lists their shared items — and From, for money received from
   * them — in the group's workspace only, and only those in the other side's currency once that side is chosen; with
   * it still empty, all of them, the pick setting the currency. The transfer is recorded once in the group log; a side
   * of one being corrected is corrected as the transfer (`editMemberTransfer`).
   */
  const workspaceName = openBook?.name ?? 'the household';
  const partnerWhere = { formBookId: draft.bookId, groupWorkspaceBookId: netWorthGroup.data?.workspaceBookId };
  const partnerItem = draft.mode === 'transfer' && draft.partner ? (paidWith.data ?? []).find((i) => i.itemId === draft.partner!.itemId) : undefined;
  const partnerShown = draft.mode === 'transfer' && draft.partner
    ? { value: partnerItem?.name ?? '', caption: partnerTitle(partnerItem?.ownerName ?? null, workspaceName) }
    : null;
  const toPartners = draft.mode === 'transfer' && draft.partner?.side !== 'from' && !initial
    ? partnerTransferSections(paidWith.data ?? [], partnerWhere, draft.moneyId ? byId.get(draft.moneyId)?.currency : null, workspaceName)
    : [];
  const fromPartners = draft.mode === 'transfer' && draft.partner?.side !== 'to' && !initial
    ? partnerTransferSections(paidWith.data ?? [], partnerWhere, draft.toId ? byId.get(draft.toId)?.currency : null, workspaceName)
    : [];
  const partnerOf = (item: PaidWithItem, side: 'to' | 'from') => ({ side, owner: item.owner, itemId: item.itemId, currency: item.currency });
  /*
   * Opened from a partner's joint card in Wallet (`seed.partnerItemId`): its item is Paid with — a transfer's From —
   * as soon as Paid with lists it, once. An item this workspace does not offer leaves the row as it was.
   */
  const seededPartner = useRef(initial || duplicateOf || finish ? null : (seed?.partnerItemId ?? null));
  useEffect(() => {
    const wanted = seededPartner.current;
    if (!wanted || !paidWith.data) return;
    seededPartner.current = null;
    const found = paidWith.data.find((each) => each.itemId === wanted);
    if (!found) return;
    if (latest.current.mode === 'transfer') set({ moneyId: '', cardId: '', partner: partnerOf(found, 'from') });
    else void payWithShared(found);
  }, [paidWith.data]);
  /*
   * The workspace a saved transaction is filed in, which the Workspace row names (fix 4 Dec 2026): a transfer moved into
   * the shared Family is Family's even while Business is open. Filed nowhere, the row names the open workspace.
   */
  const filedBook = useQuery({
    queryKey: ['filed-book', ws.workspaceId, initial?.id ?? ''],
    queryFn: () => filedBookOf(database, ws, initial!.id),
    enabled: !!initial,
  }).data ?? null;
  // The transfer a corrected row is one side of, when it is one: its from, to and currency never change.
  const savedTransferQuery = useQuery({
    queryKey: ['member-transfer', initial?.id ?? ''],
    queryFn: async () => (initial ? ((await memberTransfersOf(database, [initial.id]))[initial.id] ?? null) : null),
    enabled: !!initial,
  });
  // Corrected as the transfer only while it is the current group's; a side of an ended group is this phone's own row.
  const savedTransfer =
    savedTransferQuery.data && netWorthGroup.data && savedTransferQuery.data.groupBookId === netWorthGroup.data.groupBookId && !savedTransferQuery.data.transferVoid
      ? savedTransferQuery.data
      : null;
  // Until both are read, an edit does not know which way it saves: From, To and Save wait (review round 1).
  const transferUnknown = !!initial && (!savedTransferQuery.isFetched || netWorthGroup.isPending);
  const accountsLocked = !!savedTransfer || transferUnknown;
  // An expense, income or transfer, saved, can move to another workspace from its Workspace row. A transfer is filed in
  // the workspace it is moved to, its fee and a withdrawal's or top-up's other half going with it; a purchase split
  // across workspaces keeps its parts where they are (its Split changes a part's category instead). A transfer to a
  // goal or between partners keeps its own screen (`accountsLocked`, the goal's own door).
  /*
   * Buy in Review (owner, 28 Nov 2026): a captured charge, or an expense already recorded, that was a bond, a stock or a
   * fund bought — recorded as the buy itself, once. Never on a new transaction: buying starts from Net worth.
   */
  const chargeRef: ChargeRef | null = finish?.buyFrom
    ? { draftId: finish.buyFrom.draftId }
    : initial && !finish && !fixedMode && !paysPurchases && !payCard && !followUp && buyableExpense(initial)
      ? { transactionId: initial.id }
      : null;
  const canMove = !!initial && !finish && !accountsLocked && !paysBack && !savedReimbursement && (draft.mode === 'expense' || draft.mode === 'income' || (draft.mode === 'transfer' && !draft.goalId)) && allBooks.length > 1 && !initial.splitBooks;

  /*
   * The workspace row and the open workspace are the same fact, so the row follows the app rather than keeping a
   * second answer. Changing it clears the category: two workspaces hold copies of the same category under
   * different ids, and a category chosen in one of them would file this spending in the other.
   */
  useEffect(() => {
    if (draft.bookId === bookId) return;
    if (!prefilled) categorySource.current = null;
    setDraft((d) => ({ ...d, bookId, categoryId: '', splits: [] }));
  }, [bookId, draft.bookId]);

  // Cashback & rewards is money back into a credit card only: Into moved off the card, or the minus gone, takes it away
  // rather than leave a category the save would refuse.
  useEffect(() => {
    setDraft((d) => withoutStrayCashback(d, accounts));
  }, [draft.mode, draft.amount, draft.moneyId, draft.categoryId, draft.splits.length, accounts]);

  // A refund's minus belongs where a refund may be typed: another tab, or a split or a person added after it, takes it
  // off, since +/− is disabled there and could not.
  useEffect(() => {
    setDraft((d) => withoutStrayRefund(d));
  }, [draft.mode, draft.splits.length, draft.with.length, draft.editing]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    // Enter submits too: the question is a condition on Save however Save is reached.
    if (!setAside.ready) return;
    setError(null);
    setBusy(true);
    try {
      if (transferUnknown || sharedPending) return;
      onSaveStart?.();
      // A shared event's expense: saved as the shared card saved it, nothing of the workspace's posting path.
      if (sh) {
        await saveShared(sh.view, sh.draft, sharedAccounts, sharedSeed?.itemId && seed?.eventId === sh.view.eventId ? { itemId: sharedSeed.itemId } : {});
        onDone();
        return;
      }
      /*
       * A payment already written for a follow-up that then refused (an item deleted on another phone meanwhile, or a
       * failure linking it): Save never posts again — that would record one purchase twice for one press too many.
       * It asks the follow-up again, or, when the screen no longer has one to ask (the item is gone from the plan),
       * just leaves. The lists hear about it either way: the app reads them once and keeps them, so a plan not told
       * would go on showing the item unbought, and buying it a second time is exactly what this guards against.
       */
      const paid = written.current;
      if (paid) {
        try {
          if (followUp) await followUp.posted(paid);
        } finally {
          await invalidate();
        }
        if (!followUp) onDone();
        return;
      }
      if (chargeRef && draft.mode === 'trade') {
        // The charge becomes the buy: one record, the capture's ref and its draft following it.
        const post = formToPost(draft, accounts);
        if (post.kind !== 'trade') return;
        await submitTrade({
          database, ws, input: post.input, holdingCurrency: purchaseCurrency, cashCurrency: purchaseCashCurrency,
          needsRate, manualRate: draft.manualRate, resolveRates, onMissing: askRate, where: 'Add more details',
          setAside: setAside.choice,
          record: (input) => ('draftId' in chargeRef ? recordBuyFromDraft(database, ws, chargeRef.draftId, input) : replaceExpenseWithBuy(database, ws, chargeRef.transactionId, input)),
        });
        await invalidate();
        onDone();
        return;
      }
      if (finish) {
        // The form's own start day answer, as an add would post it: the card's Paid off, the money account's past mark.
        await finish.onSubmit(draft, setAside.choice, {
          settledBeforeApp: paidOff,
          ...(offersPast ? { pastPurchase: pastOn } : {}),
          ...(draft.mode === 'transfer' ? { beforeStart: true } : {}),
        });
        await invalidate();
        onDone();
        return;
      }
      if (initial && savedTransfer && netWorthGroup.data) {
        // A side of a transfer with a partner: its date, figure and note are the transfer's, and both phones follow.
        const own = byId.get(draft.moneyId)?.currency ?? byId.get(draft.toId)?.currency ?? ws.baseCurrency;
        await editMemberTransfer(database, netWorthGroup.data.workspaceBookId, savedTransfer.transferId, {
          occurredOn: draft.occurredOn,
          amountMinor: transferFigure(draft, own),
          // The row's own words ("Transfer to Andi") are this phone's; only a note typed here becomes the transfer's.
          ...(draft.description !== initial.description ? { description: draft.description.trim() || null } : {}),
        });
        await invalidate();
        onDone();
        return;
      }
      if (draft.mode === 'transfer' && draft.partner) {
        const group = netWorthGroup.data;
        if (!group) throw new Error('The household no longer shares net worth');
        const ownItemId = await itemIdOf(group.groupBookId, ownTransferAccountId(draft));
        await recordMemberTransfer(database, bookId, memberTransferOf(draft, accounts, group.me, ownItemId));
        await invalidate();
        onDone();
        return;
      }
      // Money a workspace paid back: the ledger's own call, which makes the workspace's Reimbursement on first use. The
      // statement's Pay saves its own way below, the purchases marked paid by the same write.
      if (draft.mode === 'transfer' && reimbursementBookIn(draft.moneyId) && !paysPurchases) {
        const post = formToPost(draft, accounts);
        if (post.kind !== 'reimbursement') return;
        try {
          await recordReimbursement(database, ws, { ...post.input, ...(initial ? { transactionId: initial.id } : {}) });
        } catch (e) {
          throw reimbursementRefusal(e);
        }
        await invalidate();
        onDone();
        return;
      }
      // Before anything is written — Uncategorised included, which the next line may create.
      const refusal = followUp?.refuse(draft);
      if (refusal) throw new Error(refusal);
      // "Choose later": an expense or an income saved with no category is filed under its kind's Uncategorised,
      // made the first time one is needed. A capture's draft keeps its own rule (`finish` returned above). Moving to
      // another workspace names that workspace's Uncategorised, never the open one's, so the move happens.
      const later = categoryLater(draft);
      const laterFiled = later ? withCategoryLater(draft, await uncategorisedCategory(database, moveTo ? inBook(ws, moveTo) : ws, later)) : draft;
      // Cashback & rewards into a credit card is made the first time one is saved, in the workspace it is saved into.
      const categorised = laterFiled.categoryId === CARD_CASHBACK_CHOICE ? withCardCashback(laterFiled, await cardCashbackCategory(database, moveTo ? inBook(ws, moveTo) : ws)) : laterFiled;
      const from = accounts.find((account) => account.id === categorised.moneyId);
      const to = accounts.find((account) => account.id === categorised.toId);
      const topsUp = categorised.mode === 'transfer' && !!from && !!to && cardTopsUpWallet(from, to);
      // Moving a top-up to another workspace names that workspace's Top-ups, never the open one's.
      const filed = withTopUps(categorised, topsUp ? (moveTo ? await topUpsCategory(database, inBook(ws, moveTo)) : bookTopUps || (await topUpsCategory(database, ws))) : '');
      const post = formToPost(filed, accounts);
      // The statement's Pay for ticked purchases: checked as a transfer above, saved by the statement's own call.
      if (paysPurchases) {
        try {
          await paysPurchases.save(filed, setAside.choice);
        } catch (e) {
          throw reimbursementRefusal(e);
        }
        await invalidate();
        onDone();
        return;
      }
      let posted: string | null = null;
      /*
       * Into a shared event by the Event row (shared events §6, D2): the purchase is saved with no tag and then moved
       * there — it leaves this workspace and becomes this person's own expense on the event, keeping its card, MCC,
       * photos and points. Read from the database, never from the summaries while they load (sync gaps F2): a tag
       * stays on this phone alone. A move that is refused (a split bill, no rate yet, the partner's purchase) leaves it
       * saved here, untagged, and the reason is shown. A shared workspace's spending takes no other event (D1).
       */
      const target = draft.eventId ? await sharedEventOf(database, ownerScope(ws), draft.eventId) : null;
      const movesIn = target !== null && draft.eventId !== '' && (!initial || draft.eventId !== initial.eventId || bookShared);
      // A private event newly chosen for a shared workspace's spending is refused before anything is written; one an
      // older build left on the row is simply dropped by the save (D1).
      const keptOldTag = !!initial && draft.eventId === (initial.eventId ?? '');
      if (bookShared && draft.eventId && target === null && !keptOldTag) {
        throw new Error('A shared workspace’s spending is never tagged to a private event, so both phones count it alike. Record it in another workspace, or choose a shared event.');
      }
      const withoutEventTag = <T extends { eventId?: string | null }>(input: T): T =>
        movesIn || (bookShared && target === null) ? { ...input, eventId: null } : input;
      // A refused move is told after the form closes (fix round 1, #3): the purchase is saved by then, and a form left
      // open as an add would record it a second time on the next Save.
      let notMoved: string | null = null;
      const moveInto = movesIn
        ? async (transactionId: string) => {
            notMoved = await moveAfterSave(
              async () => {
                // The day's rates the move converts by: the purchase's currencies and the event's, each to the base.
                const wanted = [target.currency, typedCurrency(filed, accounts), byId.get(filed.moneyId)?.currency].filter((c): c is string => !!c);
                await resolveRates([...new Set(wanted)], filed.occurredOn).catch(() => undefined);
                return moveIntoSharedEvent(database, ownerScope(ws), draft.eventId, [transactionId]);
              },
              { bookName: openBook?.name ?? 'this workspace', eventName: target.name },
            );
          }
        : null;
      if (post.kind === 'trade') {
        // Units are recorded, so this saves as a purchase and never touches spending. Its rates come from the one
        // place every trade form gets them; a missing day rate is asked for under Add more details, dated by the
        // trade. `submitTrade` is the one call, so the set-aside answer cannot be sent on one trade form and
        // dropped on the other.
        await submitTrade({
          database, ws, input: post.input, holdingCurrency: purchaseCurrency, cashCurrency: purchaseCashCurrency,
          needsRate, manualRate: draft.manualRate, resolveRates, onMissing: askRate, where: 'Add more details',
          setAside: setAside.choice,
        });
      } else if (post.kind === 'reimbursement') {
        // Saved above, before anything else was read: never reached.
        return;
      } else {
        // The manual rate, the rates the posting needs and the message asking for a missing one, all in the
        // one place both ways into a save go through. The rate field lives under Add more details and only
        // there (§3.3), so that is the name this screen gives it.
        const ratesToBase = await ratesForSave({
          database, ws, draft: filed, post, accounts, rateDate, needsRate, resolveRates, onMissing: askRate, where: 'Add more details',
        });
        // Every branch sends the answer — an edit explicitly, so a question no longer asked clears the old answer.
        // The new id is kept from the two that make a purchase, for a follow-up that answers something with it.
        if (post.kind === 'split') posted = (await splitBill(database, ws, { ...post.input, ratesToBase, setAside: setAside.choice })).transactionId;
        else if (post.kind === 'transfer-goal') await recordTaggedTransfer(database, ws, { ...post.input, ratesToBase, setAside: setAside.choice, beforeStart: true });
        else if (initial) {
          const replaced = await replaceTransaction(database, ws, initial.id, {
            ...withoutEventTag(post.input),
            ratesToBase,
            setAside: setAside.choice,
            ...(moveTo ? { moveToBook: true, toBookId: moveTo } : {}),
            ...(offersAlreadyPaid && savedSettled.isSuccess ? { settledBeforeApp: paidOff } : {}),
            ...(offersPast && savedPast.isSuccess ? { pastPurchase: pastOn } : {}),
            // A transfer or a card's payment: a side dated before its account's start day stays (decided by the ledger).
            ...(filed.mode === 'transfer' ? { beforeStart: true } : {}),
          });
          /*
           * Tagged into a shared event by the Event row: it moves there now (shared events §6, D2) — it leaves this
           * workspace and becomes this person's own expense on the event, keeping its card, MCC, photos and points.
           * The edit is saved first, so what moves is the purchase as corrected; a purchase the move keeps
           * (a split bill) stays here, saved, and the reason is shown.
           */
          if (moveInto) await moveInto(replaced);
          // Moved into a shared workspace, a private event's tag went with the move (sync gaps fix round 1, #5).
          else if (moveTo && draft.eventId && target === null && (await isBookShared(database, moveTo))) {
            notMoved = tagDroppedText(allBooks.find((book) => book.id === moveTo)?.name ?? 'That workspace');
          }
        }
        else {
          posted = await postTransaction(database, ws, {
            ...withoutEventTag(post.input),
            ratesToBase,
            setAside: setAside.choice,
            settledBeforeApp: paidOff,
            ...(offersPast ? { pastPurchase: pastOn } : {}),
            ...(filed.mode === 'transfer' ? { beforeStart: true } : {}),
          });
          if (moveInto) await moveInto(posted);
        }
        const memory = formToMemory(filed, accounts);
        if (memory) await saveMerchantMcc(database, ws, memory);
      }
      if (followUp && posted) {
        // The payment is written whatever the follow-up answers, so the lists hear about it either way. It stays
        // written for this form's whole life: a refusal leaves the form open on a payment that already exists.
        written.current = posted;
        try {
          await followUp.posted(posted);
          if (notMoved) showToast(notMoved);
        } catch (e) {
          setRecorded(true);
          throw e;
        } finally {
          await invalidate();
        }
        return;
      }
      // A transfer into a goal's Kept in account can give its month the transfer's rate (code review item 4: only then,
      // and for the goals kept there).
      if (filed.mode === 'transfer' && filed.toId) await upkeepAfterSave({ database, ws, syncNow: self ? () => self.syncNow() : null }, { accountIds: [filed.toId] });
      await invalidate();
      if (notMoved) showToast(notMoved);
      onDone();
    } catch (e) {
      setError(sayPaidWithError(e, sharedShown?.value));
    } finally {
      setBusy(false);
    }
  }

  // Rates are resolved no later than today, so the row asks for the rate under the date the save will store it.
  const rateDate = rateDateFor(draft);
  const missingRate = needsRate ? { from: needsRate, to: ws.baseCurrency, onDate: rateDate } : null;
  /*
   * Two of §4's extras live on the card itself now: a split is chosen in the category picker and read on the Category
   * row, and online or offline is the Note's own glyph. `extraRows` still says whether each is offered here.
   */
  const offered = finish?.rowOnly ? [] : extraRows(draft, accounts, { missingRate, sharedBook: bookShared }).filter((row) => !(finish ? DRAFT_OMITS : []).includes(row));
  const offersSplit = offered.includes('split');
  const offersChannel = offered.includes('channel');
  /*
   * A transfer's fee: in the From account's currency, between two currencies too, a transfer for a goal included — the fee is spending
   * beside the move, never counted toward the goal. Its category starts on the workspace's built-in Fees & charges, the
   * one a fee the app knows of is filed under.
   */
  const feeFrom = accounts.find((account) => account.id === draft.moneyId);
  const feeTo = accounts.find((account) => account.id === draft.toId);
  const feeCurrency = feeFrom?.currency ?? ws.baseCurrency;
  // Not on the statement's Pay: `payCardPurchases` records the payment alone, so a fee typed there would be dropped.
  const offersFee = !finish?.rowOnly && !paysPurchases && !paysBack && draft.mode === 'transfer' && offersTransferFee(feeFrom, feeTo, accountsLocked);
  const defaultFeeCategory =
    accounts.find((account) => account.systemKey === 'miscellaneous.fees_charges' && (allBooks.length < 2 || categoryBooks[account.id] === ws.bookId))?.id ?? '';
  /*
   * A transfer's second figure, on the Amount row beside what left: what arrived, between two currencies — required, in
   * the To account's. Within one currency the Amount row is the amount alone, and the fee is its own row under it.
   */
  const transferSecond =
    draft.mode === 'transfer' && received
      ? { field: received, code: received.currency, placeholder: 'Received', onChange: (toAmount: string) => set({ toAmount }) }
      : null;
  const setFee = (fee: string) => set({ fee, feeCategoryId: latest.current.feeCategoryId || defaultFeeCategory });
  // Photos live on the Amount row's camera for a purchase, new or saved: its receipt. Income, a transfer and a buy or
  // sell keep them under Add more details.
  const photosOnAmount = !sh && draft.mode === 'expense' && offered.includes('photos');
  const splitCurrency = postingCurrency(draft, accounts, ws.baseCurrency);
  /*
   * A split with no amount of its own — a saved split reopened, or parts typed before any total — reads its parts added
   * up on the Amount row, which opens the split: the parts are the figure (owner, 28 Nov 2026). An amount typed before
   * splitting stays the amount, typed as ever, and the Rest follows it.
   */
  const partsTotal = draft.mode === 'expense' && !sh && draft.splits.length > 0 && !draft.amount.trim() ? groupedMajorString(splitTotalMinor(draft.splits, splitCurrency), splitCurrency) : null;

  // B2 reads a card as its account's name with the digits as the caption — "BCA KrisFlyer · ···· 1467" — and
  // anything else as its name with what the row is for: "Cash · Deposit method".
  const paying = payable.find((option) => option.accountId === draft.moneyId && (option.cardId ?? '') === draft.cardId);
  // Any account with digits on record reads them as a card does — a bank's number, a wallet's phone — whatever the
  // row is for: "BCA Tahapan · ···· 0917" under Income as under Expense, as the account sheet lists it.
  const digitsOf = usePaymentDigits(accounts);
  const payingDigits = paying && !paying.cardId ? digitsOf(paying) : null;
  // To reads as From does (owner, 3 Dec 2026): the account's digits when it has them — a card's own, a bank's number,
  // a wallet's phone — else the word. A card being paid reads its primary card's digits.
  const toDigits = toAccount ? (cardAccountDigits(toAccount, allCards) ?? digitsOf({ accountId: toAccount.id, last4: null })) : null;
  const toCaption = toDigits ? `···· ${toDigits}` : 'To';
  /*
   * A credit card purchase can be recorded as already paid off: the spending it was, with a settlement beside it so
   * what the card owes today stays as it is. The card's icon on Paid with says so with a tick and is what changes it.
   * Set by itself from the date, as a money account's past purchase is (owner, 22 Nov 2026): before the day the card
   * is counted from, paid off — what it owed when it was added already holds it; on or after, owed — until a tap says
   * otherwise. A saved one reads back what it was saved as until its date or account changes.
   */
  const payingAccount = accounts.find((account) => account.id === draft.moneyId);
  // A card's purchase under Top-ups grows Into and Fee rows under Category, and saves as the top-up it is.
  const expenseTopUp = isExpenseTopUp(draft, accounts);
  const cardOpening = useOpenings(payingAccount?.subtype === 'credit_card' ? [payingAccount.id] : []);
  const cardStart = payingAccount?.subtype === 'credit_card' ? (cardOpening.data?.[payingAccount.id]?.occurredOn ?? payingAccount.createdAt.slice(0, 10)) : null;
  /*
   * A saved purchase offers the tick only while its bill is open: once the statement has closed, the card's statement
   * is where it is marked or taken back, and the form leaves it as it was. A new purchase always offers it, as
   * recording an old one is what it is for. A card without a statement day has no bill to close.
   */
  const cardTerms = useQuery({
    queryKey: ['card-terms', ws.workspaceId, payingAccount?.id ?? ''],
    enabled: !!initial && cardStart !== null,
    queryFn: async () => (await getCardTerms(database, ws, payingAccount!.id)) ?? null,
  });
  const statementDay = cardTerms.data?.statementDay ?? null;
  const billOpen = !initial || !statementDay || statementCycleFor(draft.occurredOn, statementDay).end >= isoDate();
  const offersAlreadyPaid = !sh && draft.mode === 'expense' && cardStart !== null && !accountsLocked && billOpen;
  // A saved purchase reads its answer back from whether a settlement stands beside it; a new one goes by the date.
  const savedSettled = useQuery({
    queryKey: ['settled-before-app', ws.workspaceId, initial?.id ?? ''],
    enabled: !!initial,
    queryFn: () => settledBeforeAppOf(database, ws, initial!.id),
  });
  const cardOpeningDay = useOpeningDay(offersAlreadyPaid ? payingAccount : null);
  // An edit that keeps its day and its account keeps what it was saved as; anything else is decided by the date again.
  const sameAsSaved = !!initial && initial.occurredOn === draft.occurredOn && initial.entries.some((e) => e.accountId === draft.moneyId);
  const paidOff = pastMarkOn({
    offered: offersAlreadyPaid, touched: draft.alreadyPaid, sameAsSaved, saved: savedSettled.data, openedOn: cardOpeningDay, occurredOn: draft.occurredOn,
  });
  /*
   * An expense or income on a money account can be a past purchase: its balance does not hold it, while reports do.
   * The icon on Paid with is the button. It is set by itself from the date — before the day the account's balance
   * is counted from, past; on or after, not — until a tap says otherwise; a saved one reads back what it was saved
   * as until its date or account changes. Never for a transfer, a top-up or a card.
   */
  const moneyPaying = payingAccount !== undefined && payingAccount.kind === 'asset' && SPENDABLE_SUBTYPES.includes(payingAccount.subtype);
  const offersPast = !sh && (draft.mode === 'expense' || draft.mode === 'income') && moneyPaying && !expenseTopUp && !accountsLocked;
  const moneyOpeningDay = useOpeningDay(offersPast ? payingAccount : null);
  const openedOn = offersPast ? moneyOpeningDay : null;
  const savedPast = useQuery({
    queryKey: ['past-purchase', ws.workspaceId, initial?.id ?? ''],
    enabled: !!initial && offersPast,
    queryFn: () => pastPurchaseOf(database, ws, initial!.id),
  });
  const pastOn = pastMarkOn({ offered: offersPast, touched: draft.pastPurchase, sameAsSaved, saved: savedPast.data, openedOn, occurredOn: draft.occurredOn });
  // An older purchase made on a card since removed reads as that card, with its digits, and says it was removed.
  const removedCard = draft.mode === 'expense' || draft.mode === 'trade' ? removedCardPayment(everyCard, accounts, draft.moneyId, draft.cardId) : null;
  // Money back lands in the account it was paid with, so the row says where it goes.
  const payLabel = draft.mode === 'income' ? 'Deposit method' : draft.mode === 'transfer' ? 'From' : !finish && isRefund(draft) ? 'Into' : 'Payment method';
  const categoryName = draft.categoryId === CARD_CASHBACK_CHOICE ? CARD_CASHBACK.name : draft.categoryId ? (byId.get(draft.categoryId)?.name ?? '') : '';
  // Where a transfer may land: money you hold, by the rule the From list uses — never a motorbike, a laptop or a
  // car, which hold value but receive nothing; never a card or a loan, which are paid through their own Pay; never
  // a time deposit or a loan with a person, which have flows of their own. And only what pairs with the From
  // already chosen. Only what this device lists: a placeholder the edited purchase names (useAccountsFor) is never a
  // place money can be moved to (spec §4.4, fix round 1). The account the row names is kept, so an old transfer
  // opens as it was saved.
  const landingAll = moneyHolders(transferTargets(accounts.filter((a) => listedIds.has(a.id)), assetValues.data ?? []));
  // A reimbursement lands only where a transfer can, in the base currency the workspace pays back in.
  const landing = paysBack
    ? reimbursementLanding(landingAll, ws.baseCurrency, draft.toId)
    : landingAll.filter((a) => a.id === draft.toId || (canTransferWith(a) && (!account || canTransferBetween(account, a))));
  /*
   * The workspaces that pay back, offered on a transfer's From under the accounts — on a card's Pay too, when the card is
   * in the base currency (the business pays the card itself), and on the statement's Pay for chosen purchases, which
   * `payCardPurchases` then saves as a reimbursement that marks them paid (owner, 3 Dec 2026). Never on a capture's
   * draft, a shared event or a partner's transfer, none of which saves a reimbursement; an edit only of a reimbursement.
   */
  const reimbursementOffered =
    draft.mode === 'transfer' && sources.length > 0 && !finish && !sh && !accountsLocked &&
    (!initial || savedReimbursement) && (!payCard || cardPayReimburses(toAccount, ws.baseCurrency));
  // Income's Reimbursement row: a new transaction on the plain Add screen.
  const reimbursementFromIncome = sources.length > 0 && !finish && !sh && !initial && !fixedMode && !paysPurchases && !moveTo;
  /** A workspace picked in From: To stays only where a reimbursement may land (a card's Pay keeps its card). */
  const pickReimbursement = (bookId: string) => {
    const keepTo = payCard || reimbursementLanding(landingAll, ws.baseCurrency).some((a) => a.id === draft.toId);
    set({ moneyId: reimbursementFrom(bookId), cardId: '', paidFrom: null, partner: null, fee: '', goalId: '', ...(keepTo ? {} : { toId: '', toAmount: '' }) });
  };
  /*
   * Income › Reimbursement: the form becomes the transfer. With one workspace that pays back, From is it; with several,
   * the From sheet opens at their group. The account the income was going into becomes To, where it may take one.
   */
  const startReimbursement = () => {
    const only = sources.length === 1 ? sources[0]! : null;
    const into = draft.mode === 'income' && reimbursementLanding(landingAll, ws.baseCurrency).some((a) => a.id === draft.moneyId) ? draft.moneyId : '';
    if (!prefilled) categorySource.current = null;
    set({
      mode: 'transfer',
      categoryId: '',
      splits: [],
      currency: '',
      chargedAmount: '',
      fee: '',
      goalId: '',
      eventId: '',
      cardId: '',
      paidFrom: null,
      partner: null,
      toId: into,
      toAmount: '',
      moneyId: only ? reimbursementFrom(only.bookId) : '',
    });
    if (!only) {
      setFromAtReimbursement(true);
      setSheet('money');
    }
  };
  /*
   * Every row of the card leads with a circle of the same size, so the lead column reads as one column. The rest
   * wear the kit's fill; a chosen category keeps its own colour, as it does everywhere else a category is drawn.
   */
  const categoryLead = draft.categoryId === CARD_CASHBACK_CHOICE ? (
    <CardCashbackMark size="row" />
  ) : draft.categoryId ? (
    <CategoryIcon categoryId={draft.categoryId} accounts={accounts} size="row" />
  ) : (
    <RowGlyph>
      <Tag size={15} />
    </RowGlyph>
  );
  // What the bar's ✓ answers: whether this would post as it stands — the same question Save asks, asked early.
  const ready = (() => {
    if (busy || !setAside.ready || transferUnknown || sharedPending) return false;
    if (sh) return sharedDraftReady(sh.draft, sh.view, sharedAccounts);
    try {
      if (draft.mode === 'transfer' && draft.partner) memberTransferOf(draft, accounts, '', '');
      // A category left for later is answered at Save (Uncategorised); a capture's draft still needs its own.
      else formToPost(withTopUps(finish && !finish.categoryLater ? draft : withCategoryLater(draft, CATEGORY_LATER)), accounts);
      // A charge's buy is the trade's to check: the draft's own rules are for an expense, income or transfer.
      if (chargeRef && draft.mode === 'trade') return true;
      return (finish?.canSubmit?.(draft) ?? true) && !finish?.refusal?.(draft);
    } catch {
      return false;
    }
  })();

  const onReady = headerSave?.onReady;
  useEffect(() => onReady?.(ready), [onReady, ready]);

  /*
   * What every row of the Buy / sell tab says, worked out once in `buy-rows.ts`: the accessible name each row
   * has always had, and — separately — the caption, the prompt and the hint that are drawn. The tab reads like
   * Expense, Income and Transfer now, and moving the currency onto the flag must not move it out of the name.
   */
  const holdingRow = holdingRowText();
  const costRow = amountRowText(purchase.mode, purchaseCurrency);
  const unitsRow = unitsRowText({ useLots: purchase.useLots, lotSize: purchase.lotSize, unitLabel: chosen?.unitLabel ?? 'Units' });
  const feeRow = feeRowText(purchaseCurrency);
  const payRow = payRowText(purchase.mode);
  const chargedRow = chargedRowText({ mode: purchase.mode, cashCurrency: purchaseCashCurrency, moneyName: purchaseMoney?.name ?? 'the account' });
  /* The holding wears the drawing the Assets page gives its kind, as a transfer's accounts do in their own list. */
  const HoldingGlyph = assetKindTile('invest', byId.get(purchase.accountId)?.subtype ?? '');

  /*
   * The row that asks rather than offers, while it is still empty: which account a capture's source is. It stands on
   * the warning panel, because it is the one question only the owner can answer, and says under it what answering it
   * does. Picking there is an ordinary pick, and also the answer (`accountAsk.onAnswer`).
   */
  const ask = finish?.accountAsk;
  const asking = ask && (ask.side === 'money' ? !draft.moneyId : !draft.toId) ? ask.side : null;
  /** Whether the card's first row is Workspace; the row under it carries the hairline between them. */
  const workspaceRow = (draft.mode !== 'transfer' || canMove) && !finish && !paysBack;
  const askRow = (glyph: ReactNode, open: () => void) => (
    <button
      type="button"
      onClick={open}
      aria-label={ask!.label}
      className="ph-focus-inset flex w-full items-center gap-[10px] bg-[var(--ph-warn-panel)] pl-[10px] text-left"
    >
      <RowLead>
        <RowGlyph>{glyph}</RowGlyph>
      </RowLead>
      <span className={cx(ROW_BODY, workspaceRow && 'border-t-[0.5px] border-[var(--ph-hair)]')}>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-subheadline leading-5 font-semibold text-[var(--ph-ink)]">{ask!.label}</span>
          <span className="text-footnote leading-4 text-[var(--ph-warn-ink)]">{ask!.note}</span>
        </span>
        <Chevron />
      </span>
    </button>
  );

  /** Which glyph leads the paying row: a card, a bank for what came in, the account money leaves. */
  const payGlyph = draft.mode === 'income' ? <Landmark size={15} /> : draft.mode === 'transfer' ? <ArrowUpRight size={15} /> : <CreditCard size={15} />;
  const modes = [
    { key: 'expense', label: 'Expense' },
    { key: 'income', label: 'Income' },
    { key: 'transfer', label: 'Transfer' },
    // Buy / sell is not a tab any more (owner, 24 Oct): it opens from Net worth's corner, as `mode: 'trade'` with its own Buy and Sell tabs.
    // Buy is one again on a charge under review (owner, 28 Nov 2026): the charge was the buy.
    ...(chargeRef ? [{ key: 'trade', label: 'Buy' }] : []),
  ];
  // What the tab held when a charge's Buy was chosen, given back when the form leaves Buy for it.
  const beforeBuy = useRef<BeforeBuy | null>(null);
  const chooseMode = (value: FormMode) => {
    if (value === draft.mode) return;
    if (value !== 'trade') {
      // A tab that offers no flag must not carry one. The currency and the "Charged in …" row belong
      // to the tab they were chosen on: leaving USD on the draft while moving to Transfer left the
      // save reading a figure in a currency the screen no longer showed. `currencyChoosable` is the
      // one question about that, asked here too rather than restated.
      const flag = currencyChoosable({ ...draft, mode: value }) ? {} : { currency: '', chargedAmount: '' };
      // A new transaction starts its guessing again on another tab; one that already exists never guesses.
      if (!prefilled) categorySource.current = null;
      // A shared event holds spending only: another tab leaves it, and the form is the plain one again.
      // Back from a charge's Buy to the tab it left: its category, split and event as they were.
      const back = draft.mode === 'trade' ? backFromBuy(beforeBuy.current, value) : null;
      if (back) return set({ mode: value, ...flag, ...back });
      const eventId = sharedView ? '' : eventForMode(draft.eventId, value, !!eventChip && !draft.editing && draft.eventId === eventChip.eventId);
      // A workspace's Reimbursement is a transfer's From only: another tab starts with no account.
      const from = reimbursementBookIn(draft.moneyId) ? { moneyId: '' } : {};
      return set({ mode: value, categoryId: '', splits: [], ...flag, eventId, ...from });
    }
    if (chargeRef) startBuyFromCharge();
    else startTrade();
  };
  /*
   * The Event row's pick, from Add more details or from the shared event in the Workspace row's place. A shared event
   * is spending: picked on Income, the form moves to Expense with it (the shared card it once opened had no other tab).
   */
  const pickEvent = (eventId: string) => {
    if (eventId && sharedAllowed && sharedSummaries[eventId] && draft.mode === 'income') {
      if (!prefilled) categorySource.current = null;
      set({ mode: 'expense', categoryId: '', splits: [], eventId });
      return;
    }
    set({ eventId });
  };
  /** Trade's Buy / Sell tabs: the kind changes and the holding moves to the first one of that kind, unless the same one can be traded either way. */
  const [nothingToSell, setNothingToSell] = useState(false);
  // Trade opens on Buy, as Add opens on Expense; the holding is the one thing left to choose by hand (owner, 26 Oct).
  const [kindPicked, setKindPicked] = useState(true);
  // A share kept at a broker pays from, and is paid into, that broker's cash: chosen with the holding, still changeable.
  const holdingLinks = useHoldingLinks();
  // The cash account the form put there itself for a broker's share: when the next holding keeps none, it goes with it.
  const autoCash = useRef('');
  const brokerCash = (accountId: string): { moneyId: string; moneyIsCard: boolean; cardId: string; charged: string } | Record<string, never> => {
    const broker = holdingLinks.data?.find((link) => link.accountId === accountId)?.brokerAccountId;
    if (broker) {
      autoCash.current = broker;
      return { moneyId: broker, moneyIsCard: false, cardId: '', charged: '' };
    }
    // No broker for this one: a cash account chosen by the form for the last one is let go; one chosen by hand stays.
    if (autoCash.current && purchase.moneyId === autoCash.current) {
      autoCash.current = '';
      return { moneyId: '', moneyIsCard: false, cardId: '', charged: '' };
    }
    return {};
  };
  const chooseTradeKind = (kind: 'buy' | 'sell') => {
    if (kindPicked && kind === purchase.mode) return;
    const options = kind === 'buy' ? choices.buys : choices.sells;
    setNothingToSell(options.length === 0);
    if (options.length === 0) return;
    setKindPicked(true);
    // The holding is chosen by hand; one already chosen stays only if it can be traded this way too.
    const option = options.find((row) => row.accountId === purchase.accountId);
    setPurchase(
      option
        ? { mode: option.mode, accountId: option.accountId, lotSize: option.lotSize, useLots: (option.lotSize ?? 1) > 1, ...brokerCash(option.accountId) }
        : { mode: kind, accountId: '', lotSize: null, useLots: false },
    );
  };
  /** A charge's Buy: paid with the charge's account, its figure and its day; the holding is chosen by hand. */
  function startBuyFromCharge() {
    if (draft.mode !== 'trade') beforeBuy.current = { mode: draft.mode, categoryId: draft.categoryId, splits: draft.splits, eventId: draft.eventId };
    const moneyId = draft.mode === 'expense' ? draft.moneyId : purchase.moneyId || draft.moneyId;
    set({
      mode: 'trade',
      purchase: {
        ...emptyPurchaseDraft(purchase.accountId, moneyId, draft.occurredOn),
        amount: draft.amount,
        moneyIsCard: byId.get(moneyId)?.subtype === 'credit_card',
        // The card the charge was made on goes with it.
        cardId: draft.mode === 'expense' ? draft.cardId : purchase.moneyId === moneyId ? purchase.cardId : '',
        ...(purchase.accountId ? { lotSize: purchase.lotSize, useLots: purchase.useLots, units: purchase.units, lots: purchase.lots } : {}),
      },
      eventId: '',
    });
  }
  /** The trade rows, opened with no holding chosen: Buy or Sell first, then the holding, both by hand. */
  function startTrade() {
    if (!choices.buys[0]) return;
    set({ mode: 'trade', purchase: emptyPurchaseDraft('', draft.moneyId, isoDate()), eventId: eventForMode(draft.eventId, 'trade') });
  }

  /*
   * B2's Note and Date rows (`CardRows`, shared with a shared event's card). Note is still today's Description — the same field, typed in place — drawn as the
   * row's title with ☰ in the lead. Date is ‹ [the day] ›: the arrows step a day, which is nearly always what a
   * correction is, and the middle is the real date input laid over the day it shows, so it is still labelled
   * Date and still opens the browser's own picker.
   */
  /*
   * Notes written before, over the keyboard while Note is typed in; a pick brings the category it was last filed
   * under, but only into an empty Category — one chosen by hand is never overwritten.
   */
  const [noteFocused, setNoteFocused] = useState(false);
  const suggestKind = draft.mode === 'expense' || draft.mode === 'income' ? draft.mode : null;
  const categoryNameOf = (id: string) => accounts.find((a) => a.id === id)?.name;
  const pickNote = (suggestion: NoteSuggestion) => {
    // A suggestion picked is a choice: on a form opened on something that exists it still fills an empty Category, as
    // it always has, and the category then stays the owner's.
    const fill =
      !!suggestion.categoryId && fitsSet(suggestion.categoryId) && draft.splits.length === 0 && (prefilled ? !draft.categoryId : categorySource.current !== 'hand');
    if (fill && !prefilled) categorySource.current = 'auto';
    setDraft((d) => ({ ...d, description: suggestion.description, ...(fill ? { categoryId: suggestion.categoryId! } : {}) }));
  };
  /*
   * Typing the note fills Category with the one that note was last filed under — Expense from spending, Income from
   * income — a quarter of a second after the typing stops. Nothing says where it came from: it reads as a category
   * chosen. While it is only the note's guess it follows the note: a new match replaces it, and no match (an emptied
   * note included) puts the row back to Choose later. Once a category is picked by hand, typing never changes it. A
   * guess that comes back after the note has changed again is dropped.
   *
   * The same note paid with the same account decides first (`guessCategoryFromHistory`), so a guess also follows Paid
   * with: changing it asks again, and a category still only guessed takes the new account's answer. One picked by
   * hand stays, as for the note.
   */
  useEffect(() => {
    const typed = draft.description.trim();
    if (!guessesOnOpen || !suggestKind || categorySource.current === 'hand' || draft.splits.length > 0) return;
    if (!typed && categorySource.current !== 'auto') return;
    const paidWith = draft.moneyId || null;
    let stale = false;
    const timer = setTimeout(() => {
      void (typed ? guessCategoryFromHistory(database, ws, typed, suggestKind, paidWith) : Promise.resolve(null)).then((guess) => {
        const now = latest.current;
        if (stale || now.description.trim() !== typed || now.mode !== suggestKind || (now.moneyId || null) !== paidWith) return;
        const next = categoryFromNote(now, guess, categorySource.current, fitsRef.current);
        if (next === null) return;
        categorySource.current = next ? 'auto' : null;
        setDraft((d) => ({ ...d, categoryId: next }));
      });
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [draft.description, draft.moneyId, suggestKind, database, ws]);
  /*
   * The Event row changed — or the events and the sets arrived after the guess — and the set it draws on no longer
   * offers the category the note filled in: that guess goes, and the row is back to Choose later. A category picked
   * by hand stays whatever the Event row says; the picker shows what it may be changed to.
   */
  useEffect(() => {
    if (!membership.isSuccess) return;
    if (!autoCategoryOutOfSet(latest.current.categoryId, categorySource.current, fitsRef.current)) return;
    categorySource.current = null;
    setDraft((d) => ({ ...d, categoryId: '' }));
  }, [eventSet, membership.isSuccess, membership.data, draft.categoryId]);
  const body = (
    <form ref={formRef} id={headerSave?.formId} onSubmit={submit} aria-label={label} data-testid={sh ? 'shared-expense-card' : undefined} className="flex flex-col gap-[10px]">
      {eventChip && draft.eventId === eventChip.eventId && !recorded && <EventChip name={eventChip.name} sharedWith={eventChip.sharedWith} onRemove={() => set({ eventId: '' })} />}
      {finish?.header}
      {/*
        Once the payment is written and only the follow-up is left to answer, the form says so and its fields stop
        taking changes: Save never writes the payment again, so an edit made now would be one nothing reads.
      */}
      {recorded ? <RowHint>{followUp ? 'Payment recorded. Save links it to the item.' : 'Payment recorded.'}</RowHint> : followUp?.header}
      <fieldset disabled={recorded} className="m-0 flex min-w-0 flex-col gap-[10px] border-0 p-0">
      {/* Option B: one card — the four tabs across its top, then every row of the tab under them. */}
      <div className="overflow-hidden rounded-[11px] bg-[var(--ph-surface)]">
        {!fixedMode && (
          <div className="px-3 pt-[10px] pb-[6px]">
            <SegmentedControl label="What this is" segments={modes} value={draft.mode} onChange={(key) => chooseMode(key as FormMode)} />
          </div>
        )}
        {fixedMode && draft.mode === 'trade' && (
          // Trade's own tabs, the Add form's control in the Add form's place: they set the trade's kind, and the holdings below follow it.
          <div className="px-3 pt-[10px] pb-[6px]">
            <SegmentedControl
              label="Kind of trade"
              segments={[{ key: 'buy', label: 'Buy' }, { key: 'sell', label: 'Sell' }]}
              value={kindPicked ? purchase.mode : ''}
              onChange={(key) => chooseTradeKind(key as 'buy' | 'sell')}
            />
            {nothingToSell && <RowHint>Nothing held can be sold yet.</RowHint>}
          </div>
        )}
        {draft.mode === 'trade' ? (
          /*
           * Expense's order and look (owner, 13 Nov 2026): Paid with (Deposit method) first, the same account sheet;
           * the amount as Expense's amount row; the holding as Expense's Category row, opening its own sheet; the
           * units its kind is counted in; the date. The goal, a card's two facts for points and the fee are under
           * Add more details. Workspace leads, as on Expense (owner, 2 Dec 2026): a trade is recorded in the open
           * workspace, and its put-away counts in that workspace's charts alone (0145). No Note: a trade's words are
           * its holding's.
           *
           * `purchaseDraftToInput` and `recordTrade` are called exactly as before; only the layout moved. Every
           * message they throw still arrives in the `ErrorBox`, which is the whole of this tab's validation —
           * nothing here reads a figure for itself.
           */
          <FormRows className="rounded-none">
            {workspaceRow && !initial && <TradeWorkspaceRow name={openBook?.name ?? ''} onClick={() => setSheet('workspace')} />}
            <TradeMoneyRow
              kind={purchase.mode}
              value={
                purchaseMoney
                  ? placeholders.has(purchaseMoney.id)
                    ? placeholderLabel(purchaseMoney.name)
                    : tradeMoneyText(purchaseMoney, purchase.cardId, allCards as CardRow[])
                  : ''
              }
              onClick={() => setSheet('tradeMoney')}
            />
            <FigureRow
              field={{ which: 'amount', label: costRow.label, value: purchase.amount, currency: purchaseCurrency }}
              flag={currencyFlag(purchaseCurrency)}
              onChange={(amount) => setPurchase({ amount })}
            />
            {purchaseNeeds.charged && (
              <FigureRow
                field={{ which: 'charged', label: chargedRow.label, value: purchase.charged, currency: purchaseCashCurrency }}
                flag={currencyFlag(purchaseCashCurrency)}
                clearLabel="Clear charged"
                onChange={(charged) => setPurchase({ charged })}
              />
            )}
            <TradeHoldingRow glyph={<HoldingGlyph size={15} />} label={holdingRow.label} name={chosen ? holdingFace(chosen.label) : ''} onClick={() => setSheet('investment')} />
            <TradeUnitsRow
              label={unitsRow.label}
              caption={unitsRow.caption}
              placeholder={unitsRow.placeholder}
              value={purchase.useLots ? purchase.lots : purchase.units}
              // A par value is money, grouped as typed; grams, units and lots keep their decimals as typed.
              onChange={(text) =>
                setPurchase(purchase.useLots ? { lots: text } : { units: chosen?.byPar ? groupTypedAmount(text, purchaseCurrency, purchase.units) : text })
              }
            />
            <DateRow on={purchase.occurredOn} onChange={(occurredOn) => setPurchase({ occurredOn })} max={isoDate()} />
          </FormRows>
        ) : (
          <FormRows className="rounded-none">
            {/*
              A correction stays in the workspace it was filed in. `replaceTransaction` refuses a write that
              crosses books, and a refusal met at Save is a choice that should never have been offered: the
              switch also clears the category on its way, so what it costs is the whole edit. The row stays,
              greyed, because which workspace this is in is still worth reading — it is the offer that goes.

              §3.5: a transfer has **no workspace row**. Moving your own money belongs to no workspace — the ledger
              files by the categories a transaction touches, and a transfer touches none — so a row offering to file
              it would be offering something the save cannot honour.
            */}
            {/* A draft belongs to the workspace it was captured in: switching here would leave it behind. */}
            {workspaceRow && sh ? (
              // A shared event in the workspace's place: the spending goes to the event, and tapping it picks another.
              <FormRow
                lead="value"
                icon={
                  <RowGlyph tone="trip">
                    <Plane size={15} />
                  </RowGlyph>
                }
                label="Shared event"
                value={sh.view.name}
                caption={<span className="text-[var(--ph-trip)]">Shared event</span>}
                onClick={() => setSheet('event')}
              />
            ) : workspaceRow && (
              <FormRow
                lead="value"
                icon={
                  <RowGlyph>
                    <Home size={15} />
                  </RowGlyph>
                }
                label="Workspace"
                name="Workspace for this transaction"
                // A purchase split across workspaces is in each of its parts' workspaces: the row names them all.
                value={(moveTo ? allBooks.find((book) => book.id === moveTo)?.name : initial?.splitBooks ? initial.splitBooks.map((book) => book.name).join(' · ') : (filedBook?.name ?? openBook?.name)) ?? ''}
                caption={moveTo ? 'Moving to' : 'Workspace'}
                chevron={!initial || canMove}
                disabled={!!initial && !canMove}
                onClick={() => setSheet(initial ? 'move' : 'workspace')}
              />
            )}
            {asking === 'money' ? (
              askRow(payGlyph, () => setSheet('money'))
            ) : (
            <div className="relative">
            <FormRow
              lead="value"
              divided={workspaceRow}
              icon={
                eventPayer !== null ? (
                  <RowGlyph tone="trip">
                    <User size={15} />
                  </RowGlyph>
                ) : (
                <span className="relative">
                  <RowGlyph>{payGlyph}</RowGlyph>
                  {/* A past purchase is ticked the way a card's Already paid off is: the account's own icon with a small tick at its corner. */}
                  {pastOn && (
                    <span
                      aria-hidden
                      data-testid="past-tick"
                      className="absolute -right-1 -bottom-1 flex h-[14px] w-[14px] items-center justify-center rounded-full bg-[var(--ph-tint)] text-[var(--ph-surface)] ring-2 ring-[var(--ph-surface)]"
                    >
                      <Check size={9} strokeWidth={3.5} />
                    </span>
                  )}
                  {/* A card purchase paid off: only the statement's ✓ on the card's icon, no words (owner, 22 Nov 2026). */}
                  {paidOff && (
                    <PastBadge label="Paid off" testId="paid-off-tick" />
                  )}
                </span>
                )
              }
              label={payLabel}
              value={
                paysBack
                  ? reimbursementName(draft.moneyId, sources)
                  : eventPayer !== null
                  ? eventPayer
                  : sh
                  ? eventPaying?.cardId ? eventPaying.accountName : chosenPayment(sharedPayable, draft)
                  : partnerShown && draft.partner?.side === 'from'
                  ? partnerShown.value
                  : sharedShown ? sharedShown.value : removedCard ? removedCard.value : paying?.cardId ? paying.accountName : chosenPayment(payable, draft, placeholders)
              }
              caption={
                paysBack
                  ? payLabel
                  : eventPayer !== null
                  ? <span className="text-[var(--ph-trip)]">Paid by</span>
                  : sh
                  ? eventPaying?.cardId ? `···· ${eventPaying.last4 ?? '????'}` : eventPaying && digitsOf(eventPaying) ? `···· ${digitsOf(eventPaying)}` : payLabel
                  : partnerShown && draft.partner?.side === 'from'
                  ? partnerShown.caption
                  : sharedShown ? sharedShown.caption : removedCard ? removedCard.caption : paying?.cardId ? `···· ${paying.last4 ?? '????'}` : payingDigits ? `···· ${payingDigits}` : payLabel
              }
              onClick={() => setSheet('money')}
              // A side of a transfer with a partner keeps its accounts: only its date, figure and note change (§7.2).
              disabled={accountsLocked}
              chevron={!accountsLocked}
            />
            {/* Dated before this account was added: its balance stays, said by a ✓ on its icon (owner, 22 Nov 2026). */}
            {fromKept && <PastBadgeOverRow label="Balance stays" testId="past-side-badge" />}
            {/* The card's icon is its own button, laid over the row's lead: a tap ticks or unticks Already paid off. */}
            {offersAlreadyPaid && (
              <button
                type="button"
                aria-label="Already paid off"
                aria-pressed={paidOff}
                title={paidOff ? 'Paid off' : 'Not paid off'}
                onClick={() => set({ alreadyPaid: !paidOff })}
                className="ph-focus absolute top-0 bottom-0 left-[10px] w-[34px] rounded-full"
              />
            )}
            {offersPast && (
              <button
                type="button"
                aria-label="Past purchase"
                aria-pressed={pastOn}
                title={pastOn ? 'Past purchase: the balance stays' : 'Counts in the balance'}
                onClick={() => set({ pastPurchase: !pastOn })}
                className="ph-focus absolute top-0 bottom-0 left-[10px] w-[34px] rounded-full"
              />
            )}
            </div>
            )}

            {/* A transfer reads From, To, then how much: the two places first, as a statement line does. */}
            {draft.mode === 'transfer' && (
              /*
                The hint is the To row's own second line rather than the group's: it is about where this money may
                land, and a fund bought by transfer is the one mistake this row exists to head off.
              */
              asking === 'to' ? (
                askRow(<ArrowDownLeft size={15} />, () => setSheet('to'))
              ) : payCard ? (
                // The card being paid: the screen's whole point, read and never changed.
                <FixedRow
                  testId="pay-card-to"
                  icon={
                    <RowGlyph>
                      <CreditCard size={15} />
                    </RowGlyph>
                  }
                  value={toAccount?.name ?? ''}
                  caption={toCaption}
                />
              ) : (
              // Wrapped, for the ✓ laid over its icon, so it draws its own hairline under From.
              <div className="relative">
              <FormRow
                lead="value"
                divided
                icon={
                  <RowGlyph>
                    <ArrowDownLeft size={15} />
                  </RowGlyph>
                }
                label="To"
                value={partnerShown && draft.partner?.side === 'to' ? partnerShown.value : (toAccount?.name ?? '')}
                caption={partnerShown && draft.partner?.side === 'to' ? partnerShown.caption : toCaption}
                disabled={accountsLocked}
                chevron={!accountsLocked}
                onClick={() => setSheet('to')}
              />
              {toKept && <PastBadgeOverRow label="Balance stays" testId="past-side-badge" />}
              </div>
              )
            )}
            <AmountRow
              // Paid by someone else: none of this person's accounts paid, so nothing was charged to one.
              draft={sh && !sharedMine ? { ...draft, moneyId: '', cardId: '' } : draft}
              accounts={accounts}
              set={set}
              selectOnOpen={!!duplicateOf}
              noRefund={!!finish || !!sh}
              fixed={paysPurchases?.fixed === true}
              {...(partsTotal !== null ? { partsTotal: { value: partsTotal, open: () => setSheet('split') } } : {})}
              {...(photosOnAmount ? { photos: { count: draft.photoIds.length, open: () => (draft.photoIds.length === 0 ? receiptInput.current?.click() : setSheet('photos')) } } : {})}
              {...(transferSecond ? { second: transferSecond } : {})}
            />
            {/* A transfer's fee (option A): its category on the left, the figure on the right, under the Amount. */}
            {offersFee && (
              <FeeRow
                field={{ which: 'fee', label: `Fee in ${feeCurrency}`, value: draft.fee, currency: feeCurrency }}
                onChange={setFee}
                category={byId.get(draft.feeCategoryId || defaultFeeCategory)?.name ?? ''}
                onCategory={() => setSheet('feeCategory')}
              />
            )}
            {/* A shared event in another currency: its rate, in the amount's own box, under the figure. */}
            {sh && draft.currency !== sh.view.currency && (
              <EventRateLine eventCurrency={sh.view.currency} currency={draft.currency} rate={sh.extra.rate} onChange={(rate) => setExtra({ rate })} />
            )}
            {/* Withdrawal rate §7: what this foreign spend comes to at what the money cost. */}
            {draft.mode === 'expense' && !sh && <WithdrawalLine draft={draft} accounts={accounts} editingId={initial?.id ?? null} />}

            {draft.mode === 'transfer' ? null : sh ? (
              // A shared event's own categories, never the workspace's: the workspace's choice comes back with None.
              <FormRow
                lead="value"
                label="Category"
                placeholder="Category"
                icon={
                  eventCategory ? (
                    <EventCategoryGlyph icon={eventCategory.icon} colour={eventColour(eventCategory.categoryId)} />
                  ) : (
                    <RowGlyph tone="trip">
                      <Tag size={15} />
                    </RowGlyph>
                  )
                }
                value={eventCategory?.name ?? ''}
                caption={<span className="text-[var(--ph-trip)]">Event's</span>}
                onClick={() => setSheet('category')}
              />
            ) : draft.splits.length > 0 ? (
              // Split, the row counts the parts, each listed under it, and opens the split; taking every part out of it
              // gives the Category row back.
              <SplitCategoriesRows splits={draft.splits} accounts={accounts} currency={splitCurrency} onOpen={() => setSheet('split')} />
            ) : (
              <FormRow
                lead="value"
                label="Category"
                placeholder={(!finish || finish.categoryLater) && categoryLater(draft) ? 'Category' : 'Select category'}
                icon={categoryLead}
                value={categoryName}
                caption=""
                onClick={() => setSheet('category')}
              />
            )}
            {/* A card's purchase filed under Top-ups is a top-up of a wallet: where it went, and the fee in the charge. */}
            {expenseTopUp && !sh && (
              <>
                <SelectFormRow
                  icon={
                    <RowGlyph>
                      <ArrowDownLeft size={15} />
                    </RowGlyph>
                  }
                  label="Into"
                  caption="Into"
                  placeholder="Into"
                  value={draft.toId}
                  onChange={(toId) => set({ toId })}
                >
                  <option value="">Choose a wallet</option>
                  {topUpWallets(payingAccount, accounts).map((wallet) => (
                    <option key={wallet.id} value={wallet.id}>
                      {wallet.name}
                    </option>
                  ))}
                </SelectFormRow>
                <FieldRow
                  icon={
                    <RowGlyph>
                      <Hash size={15} />
                    </RowGlyph>
                  }
                  label="Fee"
                  caption="Fee"
                  placeholder="Fee"
                  inputMode="decimal"
                  value={draft.fee}
                  // In the card's own currency, as a top-up is charged: grouped as typed.
                  onChange={(fee) => setFee(groupTypedAmount(fee, byId.get(draft.moneyId)?.currency ?? ws.baseCurrency, draft.fee))}
                />
              </>
            )}

            <NoteRow
              value={draft.description}
              onChange={(description) => set({ description })}
              onFocus={() => setNoteFocused(true)}
              onBlur={() => setNoteFocused(false)}
              {...(offersChannel && !sh ? { channel: draft.channel || null, onChannel: (channel: 'online' | 'offline' | null) => set({ channel: channel ?? '' }) } : {})}
              // A new expense, on a screen of its own: the list glyph opens Paste a list, carrying who pays.
              {...(full && !initial && !duplicateOf && !finish && !sh && draft.mode === 'expense'
                ? { onPasteList: () => void navigate({ to: '/transactions/paste', search: { ...(draft.moneyId ? { account: draft.moneyId } : {}), ...(draft.cardId ? { card: draft.cardId } : {}) } }) }
                : {})}
            />
            <DateRow on={draft.occurredOn} onChange={(occurredOn) => set({ occurredOn })} />
            <NoteSuggestions typed={draft.description} kind={suggestKind} open={noteFocused} categoryName={categoryNameOf} onPick={pickNote} />
          </FormRows>
        )}
      </div>

      {paysPurchases?.list(draft)}

      {/*
        §4's rows, every one of them, behind one way in — B2's green "Add more details" under the card. The card
        used to carry "Someone owes part of this" here as well — one name, one figure, the shape the form had
        before `splitBill` learned to take several people. It is now the With row inside this sheet, where a
        dinner for four can be recorded.

        Outside the tab branch, because Trade has extras too: `extraRows` answers Photos and Exclude for
        every mode, and this row used to be drawn in the expense branch alone — so a trade computed two rows
        that nothing drew, and a contract note could not be kept with the purchase it belongs to.
      */}
      {readingReceipt && (
        <p data-testid="receipt-reading" className="px-[6px] text-footnote leading-4 text-[var(--ph-ink-3)]">
          Reading the receipt…
        </p>
      )}
      {receipt && (
        <p data-testid="receipt-filled" className="flex items-center gap-2 px-[6px] text-footnote leading-4 text-[var(--ph-ink-2)]">
          <span className="min-w-0 flex-1">{filledLine(receipt.fields)}</span>
          <button type="button" onClick={undoReceipt} className="ph-focus ph-tap shrink-0 font-semibold text-[var(--ph-tint)]" style={{ '--ph-tap-y': '14px', '--ph-tap-x': '8px' } as CSSProperties}>
            Undo
          </button>
        </p>
      )}
      {/* One implementation of §4's rows, for adding and for correcting alike. */}
      {detailsOpen && !finish?.rowOnly && !paysPurchases && !paysBack && (
        <section aria-label="More details">
          {/*
            A transfer's For goal is one of the details, first in their group. Offered only while adding — `formToPost`
            refuses to tag an edit, and a row that cannot be honoured is worse than no row.
          */}
          <MoreDetails
            receiptSplit={full && !initial && !duplicateOf && !finish && draft.mode === 'expense'}
            openWith={!!held && !held.recorded}
            lead={
              offersTransferGoal(draft, { editing: !!initial, payCard, goals: goals.length }) ? (
                // A transfer's goal is one of its details (owner, 26 Nov 2026), first in their group.
                <FormRow
                  icon={
                    <RowGlyph>
                      <Target size={15} />
                    </RowGlyph>
                  }
                  label="Goal"
                  value={goals.find((goal) => goal.id === draft.goalId)?.name ?? 'None'}
                  onClick={() => setSheet('goal')}
                />
              ) : draft.mode === 'trade' ? (
                // Goal, a card's two facts for points, then the fee: the trade's own details, ahead of Photos and Exclude.
                <TradeDetailRows
                  kind={purchase.mode}
                  goal={{ goals, value: purchase.goalId, onPick: (goalId) => setPurchase({ goalId }) }}
                  {...(purchase.mode === 'buy' && purchaseMoney?.subtype === 'credit_card'
                    ? {
                        points: {
                          accounts,
                          categoryId: purchase.spendCategoryId,
                          mcc: purchase.mcc,
                          onCategory: (spendCategoryId: string) => setPurchase({ spendCategoryId }),
                          onMcc: (mcc: string) => setPurchase({ mcc }),
                        },
                      }
                    : {})}
                  fee={{ label: feeRow.label, value: purchase.fee, onChange: (fee) => setPurchase({ fee }), currency: purchaseCurrency }}
                />
              ) : undefined
            }
            draft={draft} onChange={setDraft} accounts={accounts} missingRate={missingRate} omit={[...(finish ? DRAFT_OMITS : []), ...ON_CARD, ...(photosOnAmount ? (['photos'] as const) : []), ...(payCard ? CARD_PAY_OMITS : [])]} opensSharedEvent={!finish} onPhotos={(files) => void readReceiptFrom(files)}
            onPickEvent={pickEvent}
            {...(sh ? { shared: { eventName: sh.view.name, split: sh.view.splitCosts ? sharedSplitSummary(sh.extra) : null, onSplit: () => setSheet('eventSplit') } } : {})}
          />
        </section>
      )}
      {/*
        Plain text across the column, not a white pill: the fold is a way of *reading* the form, not a thing you
        can do to a transaction, and a filled button gave it the same weight as Save. Transparent, no edge, no
        shadow — the secondary ink, so it follows the theme. It keeps the 44 pt reach the drawn 40 px does not
        have, and keeps `aria-expanded`, because the word is now the only thing that tells the two states apart.
      */}
      {/* The statement's Pay has nothing to add: its one detail, Photos, is not something `payCardPurchases` keeps. */}
      {!finish?.rowOnly && !paysPurchases && !paysBack && (
      <button
        type="button"
        aria-expanded={detailsOpen}
        onClick={() => setDetailsOpen((open) => !open)}
        className="ph-focus flex min-h-11 w-full items-center justify-center rounded-full text-subheadline font-medium text-[var(--ph-ink-2)]"
      >
        {detailsToggleLabel(detailsOpen)}
      </button>
      )}
      </fieldset>

      {(() => {
        const refusal = finish?.refusal?.(draft);
        return refusal ? (
          <p data-testid="finish-refusal" role="alert" className="px-[13px] text-footnote leading-4 text-[var(--ph-alarm-ink)]">
            {refusal}
          </p>
        ) : null;
      })()}
      {finish?.footer}

      {/* The set-aside question (E2) sits above the dock, in the kit's inset groups, so the dock stays one line. */}
      {setAside.node}

      {/*
        The dock: Save across the foot, where B2 puts it. Inside a sheet it rides the sheet's foot while the rows
        scroll; on its own screen or in a list it simply ends the card. Cancel stays beside it — the sheet's ✕ is
        a way out, but the full-screen form has no ✕, and a form with no Cancel there has no way out but Back.
      */}
      {headerSave ? (
        <ErrorBox error={error ?? receiptPicks.error} />
      ) : (
      <div className="flex flex-col gap-2 pt-1 in-[[role=dialog]]:shadow-[0_40px_0_0_var(--ph-surface)] in-[[role=dialog]]:sticky in-[[role=dialog]]:bottom-0 in-[[role=dialog]]:-mx-4 in-[[role=dialog]]:border-t-[0.5px] in-[[role=dialog]]:border-[var(--ph-hair)] in-[[role=dialog]]:bg-[var(--ph-surface)] in-[[role=dialog]]:px-4 in-[[role=dialog]]:py-2 in-[[data-testid=sheet-panel]]:static! in-[[data-testid=sheet-panel]]:mx-0! in-[[data-testid=sheet-panel]]:border-0! in-[[data-testid=sheet-panel]]:bg-transparent! in-[[data-testid=sheet-panel]]:px-0! in-[[data-testid=sheet-panel]]:shadow-none!">
        <ErrorBox error={error ?? receiptPicks.error} />
        <div className={cx('flex items-center gap-2 in-[[data-testid=sheet-panel]]:justify-end', title !== undefined && 'hidden')}>
          <button
            type="button"
            onClick={onDone}
            className="ph-focus min-h-11 shrink-0 rounded-full px-4 text-subheadline text-[var(--ph-ink-2)] active:bg-[var(--ph-fill)] in-[[data-testid=sheet-panel]]:min-h-[34px]! in-[[data-testid=sheet-panel]]:bg-[var(--mk-pill)] in-[[data-testid=sheet-panel]]:text-[13.5px]! in-[[data-testid=sheet-panel]]:font-semibold in-[[data-testid=sheet-panel]]:text-[var(--mk-ink)]!"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || !setAside.ready || (fixedMode && draft.mode === 'trade' && (!kindPicked || purchase.accountId === ''))}
            className="ph-focus min-h-11 flex-1 rounded-full bg-[var(--ph-ink)] text-subheadline font-semibold text-[var(--ph-surface)] disabled:opacity-50 in-[[data-testid=sheet-panel]]:min-h-[34px]! in-[[data-testid=sheet-panel]]:flex-none! in-[[data-testid=sheet-panel]]:bg-[var(--mk-blue)]! in-[[data-testid=sheet-panel]]:px-[18px] in-[[data-testid=sheet-panel]]:text-[13.5px]! in-[[data-testid=sheet-panel]]:text-white! in-[[data-testid=sheet-panel]]:disabled:opacity-35!"
          >
            Save
          </button>
        </div>
      </div>
      )}
    </form>
  );

  return (
    <>
      {/* On its own screen the card sits on the page's ground; anywhere else — a sheet, a list — on a panel of
          that ground, so its white groups read as cards the way B2 draws them. */}
      {/*
        On a screen of its own the bar is the card's: Save is the ✓ in its corner, dimmed until the form would post,
        and the dock at the foot goes — Back is the way out, as it is on every other subpage.
      */}
      {title !== undefined && (
        <PushedTitle
          title={title}
          back="Back"
          onBack={onBack}
          actions={[
            { key: 'save', label: finish?.saveLabel ?? 'Save', glyph: <Check size={20} aria-hidden />, disabled: !ready, run: () => formRef.current?.requestSubmit() },
          ]}
        />
      )}
      {full ? body : <div className="rounded-2xl bg-[var(--ph-ground)] p-0 in-[[role=dialog]]:rounded-none">{body}</div>}

      {sheet === 'workspace' && <WorkspaceSheet onClose={() => setSheet(null)} />}
      {sheet === 'to' && (
        // The same sheet From uses — search, the picked row marked, Add account at the foot — so both sides read alike.
        <PaymentSheet
          title="To"
          options={paymentOptions(landing, [])}
          accounts={accounts}
          chosenAccountId={draft.partner?.side === 'to' ? '' : draft.toId}
          // Within an account, the pocket in the From's currency first — a partner's item's, when From is theirs: a
          // same-currency move is one tap away.
          leadCurrency={draft.partner?.side === 'from' ? draft.partner.currency : account?.currency}
          // One's own account clears a partner's item on this side; a partner on the From side stays.
          onPick={(option) => {
            set({ toId: option.accountId, partner: draft.partner?.side === 'from' ? draft.partner : null });
            if (asking === 'to') finish?.accountAsk?.onAnswer(option.accountId);
          }}
          // Joint net worth §7.2: the partner's shared items in the From's currency, a section of their own under the
          // money one holds — not accounts of this person's, so the money-you-hold rule above does not judge them.
          shared={
            toPartners.length > 0 && !finish
              ? {
                  items: toPartners.flatMap((section) => section.items),
                  formBookId: draft.bookId,
                  groupWorkspaceBookId: netWorthGroup.data?.workspaceBookId,
                  chosenItemId: draft.partner?.side === 'to' ? draft.partner.itemId : null,
                  onPick: (item) => set({ toId: '', partner: partnerOf(item, 'to') }),
                  title: (ownerName) => partnerTitle(ownerName, workspaceName),
                }
              : undefined
          }
          onClose={() => setSheet(null)}
          footer="Buying a fund, shares or gold? Use Trade on Net worth, so units are counted."
          adding={
            initial
              ? undefined
              : {
                  kinds: CASH_ITEMS.map((item) => item.id as MoneyAccountSubtype).filter((subtype) => canTransferWith({ id: '', kind: 'asset', subtype })),
                  onAdded: (toId) => set({ toId }),
                }
          }
        />
      )}
      {sheet === 'goal' && (
        <ChoiceSheet
          title="Goal"
          value={draft.mode === 'trade' ? purchase.goalId : draft.goalId}
          groups={[{ choices: [{ value: '', label: 'None', glyph: <Target size={15} /> }, ...goals.map((goal) => ({ value: goal.id, label: goal.name, glyph: <Target size={15} /> }))] }]}
          onPick={(goalId) => (draft.mode === 'trade' ? setPurchase({ goalId }) : set({ goalId }))}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === 'investment' && (
        <InvestmentSheet
          choices={purchase.mode === 'buy' ? choices.buys : choices.sells}
          chosenAccountId={purchase.accountId}
          onPick={(option) =>
            setPurchase({ mode: option.mode, accountId: option.accountId, lotSize: option.lotSize, useLots: (option.lotSize ?? 1) > 1, ...brokerCash(option.accountId) })
          }
          /* Buying one not held yet: Add asset, on New purchase, records the holding and this buy together, then opens
             the holding's page — so there is no second trade to make here (owner's mockup, panel 4). */
          // Never while editing a saved buy: that trade is already of a holding, and leaving would drop the edit.
          // The account Paid with already names goes with it, so the new holding's purchase starts paid with it.
          // A charge's Buy takes the charge along: Add asset records the buy, and the charge takes it as its record.
          onNew={
            chargeRef && purchase.mode === 'buy'
              ? () =>
                  void navigate({
                    to: '/net-worth/assets/new',
                    search: { from: 'trade', ...(purchase.moneyId ? { pay: purchase.moneyId } : {}), charge: chargeParam(chargeRef), cost: purchase.amount, on: purchase.occurredOn },
                  })
              : purchase.mode === 'buy' && !initial
                ? () => void navigate({ to: '/net-worth/assets/new', search: { from: 'trade', ...(purchase.moneyId ? { pay: purchase.moneyId } : {}) } })
                : undefined
          }
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === 'tradeMoney' && (
        <PaymentSheet
          title={payRow.label}
          options={tradeMoneyOptions}
          accounts={accounts}
          placeholders={placeholders}
          chosenAccountId={purchase.moneyId}
          chosenCardId={shownTradeCard(purchase.moneyId, purchase.cardId, allCards as CardRow[])}
          onPick={(option) => setPurchase({ moneyId: option.accountId, moneyIsCard: byId.get(option.accountId)?.subtype === 'credit_card', cardId: option.cardId ?? '', charged: '' })}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === 'money' && sh && (
        <PaymentSheet
          title={payLabel}
          options={sharedPayable}
          accounts={sharedAccounts}
          chosenAccountId={sharedMine ? draft.moneyId : ''}
          chosenCardId={sharedMine ? (eventPaying?.cardId ?? draft.cardId) : ''}
          cards
          // An account of this person's: this person paid. What it was charged starts afresh, as on the shared card.
          onPick={(option) => {
            set({ moneyId: option.accountId, cardId: option.cardId ?? '', chargedAmount: '', paidFrom: null });
            setExtra({ payer: sh.view.me });
          }}
          people={{
            people: paidBySomeoneElse(sh.view),
            chosenId: sharedMine ? null : sh.extra.payer,
            // Someone without the app paid; the account the form holds stays for None to bring back.
            onPick: (payer) => setExtra({ payer }),
          }}
          onClose={() => setSheet(null)}
          adding={{
            kinds: CASH_ITEMS.map((item) => item.id as MoneyAccountSubtype).filter((subtype) => canPayWith({ id: '', kind: 'asset', subtype }, '')),
            onAdded: (accountId) => {
              set({ moneyId: accountId, cardId: '', chargedAmount: '', paidFrom: null });
              setExtra({ payer: sh.view.me });
            },
          }}
        />
      )}
      {sheet === 'money' && !sh && (
        <PaymentSheet
          title={payLabel}
          options={savedReimbursement ? [] : payable}
          accounts={accounts}
          placeholders={placeholders}
          chosenAccountId={draft.moneyId}
          chosenCardId={draft.cardId}
          chosenCardRemoved={removedCard !== null}
          cards={draft.mode === 'expense'}
          // A transfer to a partner's item picked first: the pocket in its currency leads, as To leads with From's.
          leadCurrency={draft.mode === 'transfer' && draft.partner?.side === 'to' ? draft.partner.currency : undefined}
          // One's own account clears a partner's item; the placeholder a saved purchase names keeps what it says.
          onPick={(option) => {
            const picked = byId.get(option.accountId);
            // A To that cannot pair with the new From is no longer an answer (the From list already keeps them apart;
            // this covers an old row opened with a pair made before the rule).
            const unpaired = draft.mode === 'transfer' && picked && toAccount && !canTransferBetween(picked, toAccount);
            set({
              moneyId: option.accountId,
              cardId: option.cardId ?? '',
              paidFrom: placeholders.has(option.accountId) ? undefined : null,
              ...(draft.partner?.side === 'from' ? { partner: null } : {}),
              ...(unpaired ? { toId: '' } : {}),
            });
            if (asking === 'money') finish?.accountAsk?.onAnswer(option.accountId);
          }}
          shared={
            finish
              ? undefined
              : draft.mode === 'expense'
              ? {
                  items: paidWith.data ?? [],
                  formBookId: draft.bookId,
                  groupWorkspaceBookId: netWorthGroup.data?.workspaceBookId,
                  chosenItemId: sharedPaying?.itemId ?? null,
                  onPick: (item) => void payWithShared(item),
                }
              : draft.mode === 'transfer' && fromPartners.length > 0
                ? {
                    // Money received from a partner (§7.2): their shared items in the To account's currency.
                    items: fromPartners.flatMap((section) => section.items),
                    formBookId: draft.bookId,
                    groupWorkspaceBookId: netWorthGroup.data?.workspaceBookId,
                    chosenItemId: draft.partner?.side === 'from' ? draft.partner.itemId : null,
                    onPick: (item) => set({ moneyId: '', cardId: '', partner: partnerOf(item, 'from') }),
                    title: (ownerName) => partnerTitle(ownerName, workspaceName),
                  }
                : undefined
          }
          onClose={() => {
            setSheet(null);
            setFromAtReimbursement(false);
          }}
          {...(reimbursementOffered
            ? {
                reimbursement: {
                  sources,
                  chosenBookId: paysBack,
                  scrollTo: fromAtReimbursement,
                  onPick: pickReimbursement,
                },
              }
            : {})}
          // Only a new transaction: an edit changes what is there rather than making more. The kinds offered are the
          // ones this question can name, so the account made is always one the row can then hold.
          adding={
            initial || savedReimbursement
              ? undefined
              : {
                  kinds: CASH_ITEMS.map((item) => item.id as MoneyAccountSubtype).filter((subtype) => namedBy({ id: '', kind: 'asset', subtype }, '')),
                  onAdded: (accountId) => set({ moneyId: accountId, cardId: '' }),
                }
          }
        />
      )}
      {sheet === 'category' && sh && (
        <CategoryPicker kind="expense" value={sh.extra.categoryId} eventCategories={sh.view.categories} onPick={(categoryId) => setExtra({ categoryId })} onClose={() => setSheet(null)} />
      )}
      {sheet === 'event' && <EventSheet value={draft.eventId} sharedOnly={bookShared} onPick={pickEvent} onClose={() => setSheet(null)} />}
      {sheet === 'eventSplit' && sh && sh.view.splitCosts && (
        <ShareSplitSheet
          view={sh.view}
          draft={sh.draft}
          set={(patch: Partial<SharedExpenseDraft>) =>
            setExtra({
              ...(patch.splitMode !== undefined ? { splitMode: patch.splitMode } : {}),
              ...(patch.ticked !== undefined ? { ticked: patch.ticked } : {}),
              ...(patch.amounts !== undefined ? { amounts: patch.amounts } : {}),
            })
          }
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === 'category' && !sh && (
        <CategoryPicker
          kind={draft.mode === 'income' ? 'income' : 'expense'}
          value={draft.categoryId}
          setId={eventSet}
          cardCashback={cardCashbackOffered(draft, accounts)}
          {...(reimbursementFromIncome ? { reimbursement: { onPick: startReimbursement } } : {})}
          onPick={(categoryId) => {
            categorySource.current = 'hand';
            /*
             * The picker has its own Expense / Income control. An income category picked while on Expense (Salary)
             * moves the form to Income, and the other way round, as the tab itself would — keeping the category.
             */
            const kind = byId.get(categoryId)?.kind;
            const to = kind === 'income' ? 'income' : kind === 'expense' ? 'expense' : null;
            if (to && to !== draft.mode && (draft.mode === 'expense' || draft.mode === 'income')) {
              const flag = currencyChoosable({ ...draft, mode: to }) ? {} : { currency: '', chargedAmount: '' };
              set({ mode: to, categoryId, splits: [], ...flag });
            } else set({ categoryId });
          }}
          onClose={() => setSheet(null)}
          // No category: a wrong category taken back, filed under its kind's Uncategorised at Save, where the form may.
          {...(draft.categoryId && (finish ? finish.categoryLater : true) && categoryLater({ ...draft, categoryId: '' })
            ? {
                onNone: () => {
                  categorySource.current = 'hand';
                  set({ categoryId: '' });
                },
              }
            : {})}
          {...(offersSplit ? { onSplit: () => setSheet('split'), splitRefusal: extraRowRefusal('split', draft) } : {})}
          {...(moveTo ? { bookId: moveTo } : {})}
        />
      )}
      {sheet === 'feeCategory' && (
        <CategoryPicker
          kind="expense"
          lockKind
          title="Fee category"
          value={draft.feeCategoryId}
          onPick={(feeCategoryId) => set({ feeCategoryId })}
          onClose={() => setSheet(null)}
        />
      )}
      <input
        ref={receiptInput}
        data-testid="amount-photo-input"
        type="file"
        accept="image/*,application/pdf"
        multiple
        hidden
        onChange={(e) => {
          const chosen = [...(e.target.files ?? [])];
          // Two or more: asked what they are first (a list of transactions, or this purchase's photos).
          if (chosen.length >= 2) setPictures(chosen);
          else void receiptPicks.attach(chosen);
          // Cleared, so choosing the same file twice in a row is still a change the input reports.
          e.target.value = '';
        }}
      />
      {pictures && (
        <PicturesSheet
          files={pictures}
          busy={listBusy}
          error={listError}
          onList={() => void readPicturesAsList(pictures)}
          onAttach={() => {
            void receiptPicks.attach(pictures);
            setPictures(null);
          }}
          onClose={() => setPictures(null)}
        />
      )}
      {sheet === 'photos' && <PhotosSheet draft={draft} onChange={setDraft} onClose={() => setSheet(null)} onAttached={(files) => void readReceiptFrom(files)} />}
      {sheet === 'move' && (
        <ChoiceSheet
          title="Move to workspace"
          value={moveTo ?? filedBook?.id ?? ws.bookId ?? ''}
          groups={[{ choices: allBooks.map((book) => ({ value: book.id, label: book.name, glyph: <Home size={16} /> })) }]}
          footer="Its category is matched in that workspace; the card or account, amount and date stay as they are."
          onPick={(bookId) => {
            const { draft: next } = draftIn(latest.current, bookId, accounts, categoryBooks);
            setDraft(next);
            // A transfer is filed nowhere until moved, so choosing the open workspace files it here and gathers its fee.
            setMoveTo(bookId === (filedBook?.id ?? ws.bookId) && draft.mode !== 'transfer' ? null : bookId);
          }}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === 'split' && <SplitSheet draft={draft} onChange={setDraft} accounts={accounts} currency={splitCurrency} onClose={() => setSheet(null)} />}
    </>
  );
}

/**
 * A shared event's rate, in the amount row's own box (owner, 26 Nov 2026): a line under the figure, not a row of its
 * own, so no row below moves to make room for it. Units of the event currency per one of the amount's, suggested from
 * the day's rates and always editable (`useEventRate`).
 */
function EventRateLine({ eventCurrency, currency, rate, onChange }: { eventCurrency: string; currency: string; rate: string; onChange: (rate: string) => void }) {
  return (
    <div className="flex items-center gap-2 pr-[13px] pb-[8px] pl-[54px] text-footnote leading-4 text-[var(--ph-ink-3)]">
      <span className="shrink-0">Rate</span>
      <input
        aria-label={`Rate to ${eventCurrency}`}
        inputMode="decimal"
        autoComplete="off"
        placeholder="Rate"
        value={rate}
        onChange={(event) => onChange(event.target.value)}
        className="ph-focus-inset tabular w-28 min-w-0 rounded-lg bg-[var(--ph-fill)] px-2 py-[3px] text-right text-body text-[var(--ph-ink)] md:text-subheadline"
      />
      <span className="min-w-0 truncate">
        {eventCurrency} per 1 {currency}
      </span>
    </div>
  );
}
