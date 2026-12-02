import { KEYPAD_TYPING_ATTR } from '../../app/keypad-dock';
import { Camera, Globe, Percent, X } from 'lucide-react';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { AccountRow } from '@expanses/db';
import { useApp } from '../../app/context';
import { usePhone } from '../../app/use-phone';
import { useStoredRates } from '../../lib/queries';
import { currencyInfo, isSupportedCurrency } from '@expanses/core';
import { amountInput } from '../../lib/grouped-field';
import { cx } from '../../ui';
import { CurrencySheet } from './CurrencySheet';
import { Chevron, ROW_BODY_FLUSH, RowGlyph, RowLead } from './FormRow';
import { Keypad } from './Keypad';
import {
  amountAfterEnter,
  amountFace,
  amountFields,
  chargedInNeeded,
  chargedIsEstimate,
  currencyChoosable,
  currencyShown,
  currencyFlag,
  estimatedCharge,
  type FormDraft,
  isRefund,
  keypadBottom,
  type MoneyFieldSpec,
  prefilledCharge,
  refundAllowed,
  suggestedRate,
  typedCurrency,
  withoutRefundMinusFrom,
} from './tx-form';

/** What the day's rate says, and what it could not say — the rate row's only producer of `missingRate`. */
export interface SuggestedRate {
  rate: number | null;
  /** The pair `resolveRates` had nothing stored for, for `extraRows`'s `missingRate`. */
  missing: { from: string; to: string; onDate: string } | null;
  /** True when the rate shown came from some other day than `onDate`. */
  stale: boolean;
}

const NOTHING: SuggestedRate = { rate: null, missing: null, stale: false };

/**
 * A rate for the day, for the estimate in the charged row and the hint under it. It is only ever a suggestion:
 * the figure that posts is whatever the account actually charged, and the row stays editable.
 *
 * It reads **only what this device already stored** (`useStoredRates`). Opening a form is not consent to talk
 * to a rate server: the fetch belongs to Save, where the eight existing callers of `useResolveRates` keep it.
 * When nothing is stored the pair comes back in `missing`, which is what asks the user for a rate by hand.
 */
export function useSuggestedRate(from: string, to: string, onDate: string): SuggestedRate {
  const { ws } = useApp();
  const storedRates = useStoredRates();
  const pair = !!from && !!to && from !== to;
  // 'suggested-rate' is used by nothing else in the app; it is narrowed by workspace like every other key here.
  const query = useQuery({
    queryKey: ['suggested-rate', ws.workspaceId, from, to, onDate],
    queryFn: () => storedRates([from, to].filter((c) => c !== ws.baseCurrency), onDate),
    enabled: pair,
  });
  if (!pair) return from && to ? { ...NOTHING, rate: 1 } : NOTHING;
  if (!query.data) return NOTHING;
  const rate = suggestedRate({ rates: query.data.rates, from, to, base: ws.baseCurrency });
  const absent = [from, to].filter((c) => query.data!.missing.includes(c));
  return {
    rate,
    missing: rate === null || absent.length > 0 ? { from, to, onDate } : null,
    stale: [from, to].some((c) => query.data!.stale.includes(c)),
  };
}

/**
 * One money field, wherever it appears on this row.
 *
 * On a phone it is a button that opens the keypad, because the keypad is the only way to type money on a touch
 * screen — including the "Charged in …" row, which is the figure that actually posts. On a desktop it is a real
 * text input whose blur and Enter run the same evaluator the keypad's = runs, so `272400+5000` works in
 * either field at either width. A field with no evaluator is a second, weaker way to enter money.
 *
 * The label, the text and the currency arrive together as one `MoneyFieldSpec` from `amountFields`, so this
 * component never decides which currency it is reading in — that decision is made once, in the kit.
 */
function MoneyField({
  field,
  phone,
  onChange,
  onKeypad,
  className,
  placeholder = 'Amount',
  selectOnOpen = false,
  refund = false,
  disabled = false,
  typing = false,
  end = false,
  invalid = false,
}: {
  /** The figure is refused as it stands (a sell of more than is held): said to a screen reader. */
  invalid?: boolean;
  field: MoneyFieldSpec;
  /** The figure sits at the row's end, as a value on the right of a row does: the fee beside its category. */
  end?: boolean;
  /** The dock is typing into this figure: a phone draws a text cursor after it, as any field being typed in has. */
  typing?: boolean;
  /** Drawn, not typed into: a figure that is someone else's to change (shared events D8). */
  disabled?: boolean;
  /** A desktop field takes focus with its text selected on first draw, so typing replaces the figure. */
  selectOnOpen?: boolean;
  placeholder?: string;
  /** A minus typed first may make this figure a refund (`refundAllowed`). */
  refund?: boolean;
  phone: boolean;
  onChange: (value: string) => void;
  onKeypad: () => void;
  className: string;
}) {
  const { label, value, currency, fractional } = field;
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!selectOnOpen || phone) return;
    inputRef.current?.focus();
    inputRef.current?.select();
    // Once, on first draw: later renders must not take the focus back from wherever the user has moved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (phone) {
    return (
      /*
       * The whole height of the row it sits in is the tap target, not the height of the figure printed in it.
       * A bare button's box is its text — 32px in a 56px row — which is under the 44pt minimum for a thumb, on
       * the most-pressed control on the card. `self-stretch` gives the button its row's height and the inner
       * span keeps the figure exactly where it was, so this changes what receives the tap and not the look.
       */
      <button
        type="button"
        aria-label={label}
        aria-invalid={invalid || undefined}
        // The figure the dock is typing into: what a sheet scrolls clear of the keys (app/keypad-dock.ts).
        {...{ [KEYPAD_TYPING_ATTR]: typing ? '' : undefined }}
        onClick={onKeypad}
        disabled={disabled}
        className={cx(className, 'flex items-center self-stretch', end ? 'justify-end text-right' : 'text-left')}>
        {/* Nothing typed yet: the cursor stands before the placeholder's first letter, as in any empty field, not after the word. */}
        {typing && !value && <span aria-hidden data-testid="typing-mark" className="ph-caret" style={{ marginLeft: 0, marginRight: -1 }} />}
        <span className="min-w-0 truncate">{value ? amountFace(value, currency, refund, fractional) : <span className="text-[var(--ph-ink-3)]">{placeholder}</span>}</span>
        {typing && !!value && <span aria-hidden data-testid="typing-mark" className="ph-caret" />}
      </button>
    );
  }
  // The figure is grouped as it is typed, as the phone's face draws it; what the draft holds stays the plain figure (or
  // the sum being typed) the evaluator reads. A whole-unit currency's one field that takes cents takes two here too.
  const typed = amountInput(value, currency, onChange, { negative: true, expressions: true, places: fractional && isSupportedCurrency(currency) && currencyInfo(currency).exponent === 0 ? 2 : undefined });
  return (
    <input
      ref={inputRef}
      aria-label={label}
      aria-invalid={invalid || undefined}
      inputMode="decimal"
      value={typed.value}
      disabled={disabled}
      onChange={typed.onChange}
      onBlur={() => {
        const { text } = amountAfterEnter(value, currency, refund, fractional);
        if (text !== value) onChange(text);
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter') return;
        // Enter evaluates; it does not also save. A second Enter, on a field that no longer changes, submits.
        const { text, submit } = amountAfterEnter(value, currency, refund, fractional);
        if (text !== value) onChange(text);
        if (!submit) e.preventDefault();
      }}
      placeholder={placeholder}
      className={cx(className, 'border-0 bg-transparent p-0 placeholder:text-[var(--ph-ink-3)] focus:outline-none', end && 'text-right')}
    />
  );
}

/**
 * The figure, and the currency it was typed in.
 *
 * On a phone both figures open the keypad, which is the only way in on a touch screen and carries the
 * arithmetic with it. **On a desktop they are real text inputs and the keyboard does what the keypad
 * does**: the same evaluator runs when a field is left and when Enter is pressed, so `85000+15000` works where
 * there is no keypad to press = on. A desktop is not a phone with the keypad taken away.
 *
 * When the currency on the flag is not the paying account's, the "Charged in …" row appears underneath: that
 * figure is what posts, and the typed one is recorded as what the merchant charged. It opens pre-filled at the
 * day's rate (§3.3) and is editable to what the bank actually took.
 */
export function AmountRow({
  draft,
  accounts,
  set,
  selectOnOpen = false,
  noRefund = false,
  locked = false,
  fixed = false,
  photos,
  second,
  partsTotal,
}: {
  draft: FormDraft;
  accounts: readonly AccountRow[];
  set: (patch: Partial<FormDraft>) => void;
  /** No minus-for-refund here: a capture under review is confirmed by its own rule, not posted as a refund. */
  noRefund?: boolean;
  /** Opened on a copied figure: a desktop field is selected, a phone's keypad opens and its first digit replaces it. */
  selectOnOpen?: boolean;
  /** Every figure and the flag drawn, none of them a control: a shared expense another member paid (D8). */
  locked?: boolean;
  /**
   * The figure drawn as it is, at full strength, and not a control: no keypad, no ✕ — a total worked out elsewhere (the
   * statement's Pay for ticked purchases). The flag stays only drawn.
   */
  fixed?: boolean;
  /**
   * The transaction's photos, on this row: a grey camera at its end — with how many there are, once there are any —
   * that opens them. A receipt is where the amount comes from, so its way in is the amount's row.
   */
  photos?: { count: number; open: () => void };
  /**
   * A second figure beside the amount that is not "Charged in …": a transfer's received amount between two currencies.
   * Its code is printed before it ("IDR"), and the dock types into it as into a charge. A transfer's fee within one
   * currency is a row of its own (`FeeRow`), beside the category it is spent in.
   */
  second?: { field: MoneyFieldSpec; code: string; placeholder: string; onChange: (value: string) => void };
  /**
   * A split with no amount of its own: its parts added up, read here in the normal ink, and a tap opens the split
   * rather than the keypad — the parts are the figure, changed where they are. Never the placeholder while parts exist.
   */
  partsTotal?: { value: string; open: () => void };
}) {
  const phone = usePhone();
  const { ws } = useApp();
  const [keypad, setKeypad] = useState<'amount' | 'charged' | null>(phone && selectOnOpen ? 'amount' : null);
  /*
   * The field whose figure the first key types over: a copied amount (it stands until the first key of the keypad it
   * opened on), or the charged row's ≈ estimate, which the bank's own figure replaces rather than extends.
   */
  const [replace, setReplace] = useState<'amount' | 'charged' | null>(selectOnOpen ? 'amount' : null);
  const [picking, setPicking] = useState(false);
  const account = accounts.find((a) => a.id === draft.moneyId);
  const currency = typedCurrency(draft, accounts);
  const settled = account?.currency ?? '';
  const needsCharged = chargedInNeeded(draft, accounts);
  // A shared book's flag is a control too (owner, 22 Nov 2026: a USD purchase on a card in Family). The household
  // spec first drew it disabled there, but a purchase's foreign figure has travelled to the partner with its charged
  // one since sharing's first build (`originalCurrency` in the money atom), so nothing on the other phone is missing.
  const choosable = currencyChoosable(draft) && !locked && !fixed;
  const named = currencyShown(draft) || !!partsTotal;
  // One decision about which currency each figure is typed in, read by the row, the keypad and nothing else.
  const typedFields = amountFields(draft, accounts, ws.baseCurrency);
  const fields = partsTotal ? { ...typedFields, amount: { ...typedFields.amount, value: partsTotal.value } } : typedFields;
  // Money back: a minus typed first on an expense. The figure turns the green of money coming in; Into says where to
  // (owner, 17 Nov 2026: no line under the amount saying so).
  const refundable = !noRefund && refundAllowed(draft);
  const refund = !noRefund && isRefund(draft);
  const { rate } = useSuggestedRate(needsCharged ? currency : '', needsCharged ? settled : '', draft.occurredOn);

  /*
   * §3.3: "pre-filled with an estimate at that day's rate", and it tracks the amount for as long as the row is
   * still the estimate's. A row reopened on an existing transaction already holds what the bank actually took,
   * so it starts out the user's and is never written over.
   *
   * Emptiness is **not** what says the row is free: a figure typed one digit at a time fills the row on its
   * first keystroke, and reading emptiness as "untouched" is exactly how ¥120 came to post Rp 2.270 — the rate
   * for ¥1. `touched` is set by the two writers that are the user (the field itself, and the dock while it is
   * typing into this field) and by nothing else.
   */
  // The amount's new text; a minus taken off it (+/− toggled off) goes off the charged figure too, or it would stay as a lone refund.
  const setAmount = (amount: string) => set({ amount, chargedAmount: withoutRefundMinusFrom(draft.amount, amount, draft.chargedAmount) });
  const touched = useRef(draft.chargedAmount.trim() !== '');
  const setCharged = (chargedAmount: string) => {
    touched.current = true;
    set({ chargedAmount });
  };
  const estimate = needsCharged ? estimatedCharge({ amount: draft.amount, currency, accountCurrency: settled, rate }) : null;
  const prefill = prefilledCharge({ estimate, charged: draft.chargedAmount, touched: touched.current });
  useEffect(() => {
    if (prefill !== null) set({ chargedAmount: prefill });
    // `prefill` is already the whole decision — null the moment the row holds what it should — so this settles
    // in one pass rather than re-filling a row that agrees with the estimate.
  }, [prefill]);

  const fieldBase = 'min-w-0 flex-1 text-body leading-[22px] md:text-subheadline md:leading-5 text-[var(--ph-ink)] tabular ph-focus-inset';
  /** A code and the figure it names, side by side: the pair is what shares out the row's width. */
  const codeGroup = 'flex min-w-0 items-center gap-[5px] self-stretch';
  const codeClass = 'shrink-0 text-footnote leading-4 font-semibold tracking-[0.2px] text-[var(--ph-ink-3)]';
  const toggle = (which: 'amount' | 'charged') => {
    if (which === 'charged' && !second && keypad !== 'charged' && guessed) setReplace('charged');
    setKeypad((was) => (was === which ? null : which));
  };
  /* Which figure the open keypad types into, marked under it, so a tap from one figure to the other shows it landed. */
  /*
   * Which figure the dock is typing into: a cursor after that one (`MoneyField`'s `typing`), and the other of the two
   * stepping back while the dock is up. No colour of its own — the tint is spent on actions and on money in.
   */
  const fadeUnlessTyping = (which: 'amount' | 'charged') => (other && keypad !== null && keypad !== which ? 'opacity-45' : '');
  // The same 28 px circle every other row of the card leads with; the flag is its glyph.
  const flagCircle = 'flex h-7 w-7 items-center justify-center rounded-full bg-[var(--ph-fill)] text-subheadline leading-none';
  /*
   * Whether the charged figure is still this form's own guess. Read at render from the same ref `prefilledCharge`
   * reads, so the mark in front of the figure and the pre-fill behind it can never disagree: every writer of the
   * ref also calls `set`, which is what brings us back here.
   */
  const guessed = fields.charged !== null && chargedIsEstimate({ value: fields.charged.value, touched: touched.current });
  /** The figure beside the amount, whichever it is: the caller's, else what a foreign purchase was charged. */
  const other =
    second ??
    (fields.charged ? { field: fields.charged, code: guessed ? `≈ ${fields.charged.currency}` : fields.charged.currency, placeholder: 'Amount', onChange: setCharged } : null);
  /** The field the dock is typing into, or null when it is shut. */
  const open = keypad === null ? null : keypad === 'amount' ? fields.amount : (other?.field ?? null);
  /** Whether a minus first may make the open field's figure money back: the amount's own rule, or the charged figure of a refund. */
  const fieldRefund = open?.which === 'amount' ? refundable : !second && refund;

  /*
   * Option B's amount row (§3.3, C1-C3), with both figures on it: it reads like any other row — a round flag for
   * the currency in the lead, then each figure behind the code it is read in, the two parted by a hairline. It is
   * **not** a giant number. The row is drawn straight into the card's group, so the hairline above it is the
   * group's own.
   */
  return (
    <>
      {/* While the dock is open the figure sits above the dock's own backdrop (z-30), so tapping it again
          puts the dock away rather than being swallowed by the sheet of glass the dock lays over the page —
          without that, the fourth way out is unreachable, which an e2e now holds in place. Only while the
          dock is open: raised at all times it would paint over any sheet that opened later. */}
      <div className={cx('flex items-center gap-[10px] pl-[10px]', keypad !== null && 'relative z-40 bg-[var(--ph-surface)]', locked && 'opacity-40')}>
        <RowLead>
          {/* The flag is a control only where a figure may be typed in a currency of its own. A transfer's may
              not — `currencyChoosable` says why — and a control the save ignores is worse than no control: this
              one drew "Charged in IDR = 1600000" over a transfer that moved Rp 100. There the flag is only
              drawn, so the row still says what it is being read in. */}
          {choosable ? (
            <button
              type="button"
              onClick={() => {
                // One thing open at a time: the dock is over the page, and the sheet has to be over the dock.
                setKeypad(null);
                setPicking(true);
              }}
              aria-label="Currency"
              className={cx(flagCircle, 'ph-focus')}
            >
              {named ? <span aria-hidden>{currencyFlag(fields.amount.currency)}</span> : <Globe size={16} aria-hidden className="text-[var(--ph-ink-3)]" />}
            </button>
          ) : (
            <span aria-hidden className={flagCircle}>
              {named ? currencyFlag(fields.amount.currency) : <Globe size={16} className="text-[var(--ph-ink-3)]" />}
            </span>
          )}
        </RowLead>
        {/* No vertical padding: the figure's button takes the row's whole 48px as its target, not 36 of it. */}
        <span className={cx(ROW_BODY_FLUSH, 'gap-[10px]')}>
          {/* The code names the field; the field holds the figure. Kept out of the control on purpose: a button
              whose text is "IDR450.000" reads that to a screen reader and to every test that asks a money field
              what it is showing, and the figure is what a money field shows. */}
          {/* Two figures share the row in halves, the rule between them at its middle: a nine-digit amount and a seven-digit fee each fit their half. */}
          <span className={cx(codeGroup, 'relative transition-opacity', other ? 'flex-1 basis-0' : 'flex-1', fadeUnlessTyping('amount'))}>
            {named && (
              <span aria-hidden className={codeClass}>
                {fields.amount.currency}
              </span>
            )}
            <MoneyField
              field={fields.amount}
              // The parts' total is a button on a desktop too: it opens the split, as a tap does on a phone.
              phone={phone || !!partsTotal}
              onChange={setAmount}
              onKeypad={partsTotal ? () => { setKeypad(null); partsTotal.open(); } : () => toggle('amount')}
              typing={keypad === 'amount'}
              className={cx(fieldBase, refund && 'text-[var(--ph-up-tone)]')}
              selectOnOpen={selectOnOpen}
              refund={refundable}
              disabled={locked || fixed}
            />
          </span>
          {other && (
            <>
              {/* What parts the two figures. A rule rather than a printed bar: the app spends "·" as a joiner in
                  running text, and a second kind of punctuation between two money figures reads as arithmetic. */}
              <span aria-hidden className="mx-[4px] h-[22px] w-px shrink-0 bg-[var(--ph-hair)]" />
              <span className={cx(codeGroup, 'relative flex-1 basis-0 transition-opacity', fadeUnlessTyping('charged'))}>
                {/* The ≈ is the whole of what the line under this row used to say: this figure is the day's
                    estimate, not what the bank took. It goes on the first keystroke of the user's own. */}
                <span aria-hidden className={codeClass}>
                  {other.code}
                </span>
                <MoneyField
                  field={other.field}
                  phone={phone}
                  onChange={other.onChange}
                  onKeypad={() => toggle('charged')}
                  typing={keypad === 'charged'}
                  className={cx(fieldBase, refund && 'text-[var(--ph-up-tone)]')}
                  placeholder={other.placeholder}
                  refund={!second && refund}
                  disabled={locked || fixed}
                />
              </span>
            </>
          )}
          {/* The desktop field's clear. A phone has none (owner, 2 Dec 2026, K5b): C on the keypad clears the figure. */}
          {!phone && draft.amount !== '' && !locked && !fixed && (
            <button
              type="button"
              aria-label="Clear amount"
              onClick={() => set({ amount: '' })}
              className="ph-focus ph-tap flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--ph-fill)] text-[var(--ph-ink-3)]"
              style={{ '--ph-tap-y': '12px', '--ph-tap-x': '12px' } as CSSProperties}
            >
              <X size={12} aria-hidden />
            </button>
          )}
          {photos && !locked && !fixed && (
            <button
              type="button"
              aria-label={photos.count > 0 ? `Photos, ${photos.count}` : 'Photos'}
              data-testid="amount-photos"
              onClick={() => {
                setKeypad(null);
                photos.open();
              }}
              className="ph-focus ph-tap relative flex h-7 shrink-0 items-center justify-center gap-[3px] rounded-full px-[4px] text-[var(--ph-ink-3)]"
              style={{ '--ph-tap-y': '8px', '--ph-tap-x': '6px' } as CSSProperties}
            >
              <Camera size={18} aria-hidden />
              {photos.count > 0 && <span className="tabular text-footnote leading-4 font-semibold">{photos.count}</span>}
            </button>
          )}
        </span>
      </div>

      {picking && (
        <CurrencySheet
          value={currency}
          accountCurrency={settled}
          baseCurrency={ws.baseCurrency}
          onPick={(code) => {
            // A new currency makes whatever is in the charged row a conversion of nothing: it was worked out
            // from, or typed against, the code that has just been replaced. The row goes back to the estimate's.
            touched.current = false;
            set({ currency: code, chargedAmount: code === settled ? '' : draft.chargedAmount });
          }}
          onClose={() => setPicking(false)}
        />
      )}
      {/* The dock types into whichever field opened it, in that field's own currency — the same record the
          field itself was drawn from, so the two can never read one figure at two different scales. */}
      {open && (
        <Keypad
          value={open.value}
          currency={open.currency}
          fractional={open.fractional}
          replaceFirst={replace === open.which}
          onFirstKey={() => setReplace(null)}
          onChange={(text) => (open.which === 'amount' ? setAmount(text) : other?.onChange(text))}
          refund={fieldRefund}
          // +/− on an expense, live only where a minus first may make this figure money back; 000 / 00 elsewhere.
          bottom={keypadBottom(draft.mode, fieldRefund)}
          onClose={() => setKeypad(null)}
        />
      )}
    </>
  );
}

/**
 * A transfer's fee, one row under its Amount (option A): the category the fee is spent in on the left — a tap opens its
 * picker — and the fee itself on the right, grey "Fee" until one is typed. The figure is a money field like the
 * amount's, read and grouped by the same evaluator, and on a phone it opens the same dock.
 */
export function FeeRow({
  field,
  onChange,
  category,
  onCategory,
}: {
  /** The fee, in the From account's currency. */
  field: MoneyFieldSpec;
  onChange: (value: string) => void;
  /** The fee category's name, or empty while there is none to name. */
  category: string;
  onCategory: () => void;
}) {
  const phone = usePhone();
  const [keypad, setKeypad] = useState(false);
  const typed = field.value.trim() !== '';
  return (
    <>
      <div className={cx('flex items-center gap-[10px] pl-[10px]', keypad && 'relative z-40 bg-[var(--ph-surface)]')} data-testid="fee-row">
        <RowLead>
          <RowGlyph>
            <Percent size={15} />
          </RowGlyph>
        </RowLead>
        <span className={cx(ROW_BODY_FLUSH, 'gap-[10px]')}>
          <button
            type="button"
            aria-label="Fee category"
            onClick={() => {
              setKeypad(false);
              onCategory();
            }}
            className="ph-focus-inset flex min-w-0 flex-1 items-center gap-[6px] self-stretch text-left"
          >
            <span className={cx('min-w-0 truncate text-body leading-[22px] md:text-subheadline md:leading-5', typed ? 'text-[var(--ph-ink)]' : 'text-[var(--ph-ink-3)]')}>
              {category || 'Fee category'}
            </span>
            <Chevron />
          </button>
          <span className="flex w-[42%] min-w-0 shrink-0 items-center self-stretch">
            <MoneyField
              field={field}
              phone={phone}
              end
              onChange={onChange}
              onKeypad={() => setKeypad((open) => !open)}
              typing={keypad}
              placeholder="Fee"
              className="min-w-0 flex-1 text-body leading-[22px] md:text-subheadline md:leading-5 text-[var(--ph-ink)] tabular ph-focus-inset"
            />
          </span>
        </span>
      </div>
      {keypad && (
        // A transfer's fee has no refund: 000 or 00 bottom left, by its currency.
        <Keypad value={field.value} currency={field.currency} bottom="zeros" onChange={onChange} onClose={() => setKeypad(false)} />
      )}
    </>
  );
}

/**
 * One money figure on a row of its own, drawn exactly as Expense's amount row draws its single figure: the currency's
 * flag in the lead, the code before the figure ("IDR 3.980.000"), on a desktop the clear ✕ once there is something to
 * clear, and on a phone the dock to type it on (whose C clears). The trade forms use it (owner, 13 Nov 2026), where the figure is not
 * `draft.amount`: it is handed in and handed back as text, which each form reads exactly as it always has.
 *
 * The flag is only drawn: a trade's money is in its holding's currency, or its account's, never one chosen here.
 */
export function FigureRow({
  field,
  flag,
  onChange,
  code,
  placeholder = 'Amount',
  pill,
  clearLabel = 'Clear amount',
  invalid = false,
}: {
  /** The figure is refused as it stands: more than is held. */
  invalid?: boolean;
  /** Its accessible name, its text and the currency it is read in. */
  field: MoneyFieldSpec;
  /** The flag to draw for `field.currency`. */
  flag: string;
  onChange: (value: string) => void;
  /** What is printed before the figure; the field's currency code when left out. */
  code?: string;
  placeholder?: string;
  /** A pill after the figure: a sell's All. Pressing it puts the dock away. */
  pill?: { label: string; on: boolean; run: () => void };
  clearLabel?: string;
}) {
  const phone = usePhone();
  const [keypad, setKeypad] = useState(false);
  return (
    <>
      <div className={cx('flex items-center gap-[10px] pl-[10px]', keypad && 'relative z-40 bg-[var(--ph-surface)]')}>
        <RowLead>
          <span aria-hidden className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--ph-fill)] text-subheadline leading-none">
            {flag}
          </span>
        </RowLead>
        <span className={cx(ROW_BODY_FLUSH, 'gap-[10px]')}>
          <span className="flex min-w-0 flex-1 items-center gap-[5px] self-stretch">
            <span aria-hidden className="shrink-0 text-footnote leading-4 font-semibold tracking-[0.2px] text-[var(--ph-ink-3)]">
              {code ?? field.currency}
            </span>
            <MoneyField
              field={field}
              phone={phone}
              onChange={onChange}
              onKeypad={() => setKeypad((open) => !open)}
              typing={keypad}
              invalid={invalid}
              placeholder={placeholder}
              className="min-w-0 flex-1 text-body leading-[22px] md:text-subheadline md:leading-5 text-[var(--ph-ink)] tabular ph-focus-inset"
            />
          </span>
          {pill && (
            <button
              type="button"
              aria-pressed={pill.on}
              onClick={() => {
                setKeypad(false);
                pill.run();
              }}
              className={cx(
                'ph-focus shrink-0 rounded-full px-[10px] py-[3px] text-footnote leading-[18px] font-semibold',
                pill.on ? 'bg-[var(--ph-tint)] text-[var(--ph-surface)]' : 'bg-[var(--ph-fill)] text-[var(--ph-tint)]',
              )}
            >
              {pill.label}
            </button>
          )}
          {/* The desktop field's clear; on a phone C on the keypad clears, as on Expense's amount row (K5b). */}
          {!phone && field.value !== '' && (
            <button
              type="button"
              aria-label={clearLabel}
              onClick={() => onChange('')}
              className="ph-focus ph-tap flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--ph-fill)] text-[var(--ph-ink-3)]"
              style={{ '--ph-tap-y': '12px', '--ph-tap-x': '12px' } as CSSProperties}
            >
              <X size={12} aria-hidden />
            </button>
          )}
        </span>
      </div>
      {/* A trade's figure has no refund: 000 or 00 bottom left, by its currency. */}
      {keypad && <Keypad value={field.value} currency={field.currency} bottom="zeros" onChange={onChange} onClose={() => setKeypad(false)} />}
    </>
  );
}
