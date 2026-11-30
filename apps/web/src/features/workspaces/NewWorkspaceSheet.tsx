import type { BusinessKind } from '@expanses/core';
import { applyCategoryStart, type BookKind, type CategoryStart, createBook } from '@expanses/db';
import { useState } from 'react';
import { useApp } from '../../app/context';
import { Sheet, useChanged } from '../../app/Sheet';
import { cx, ErrorBox } from '../../ui';
import { InsetGroup, PickerRow, SelectRow, SwitchRow, TextRow } from '../../ui/native';
import { CurrencySheet } from '../currency/CurrencySheet';
import { useBooks, useReimbursementReady } from './queries';
import { kindsOffered } from './reimbursement-gate';

const KINDS: { value: BookKind; label: string }[] = [
  { value: 'personal', label: 'Personal' },
  { value: 'business', label: 'Business' },
  { value: 'work', label: 'Work' },
  { value: 'family', label: 'Family' },
  { value: 'shared', label: 'Shared' },
];

/**
 * Making a workspace: a name, what kind it is, what it starts with, and the currency it reads in.
 *
 * Categories are the only thing copied, and only when asked for. A workspace that starts empty is still given the
 * handful the app posts into by itself — loan interest, a realised gain — so its own records stay its own; the
 * rest are added from the picker as they are needed. Business offers a list of its own (`BUSINESS_GROUPS`), chosen in
 * Categories, for what it sells (Kind of business), and applied right after the workspace is made. Work always starts
 * with the Work list (`WORK_GROUPS`): what is claimed back from an employer, so nothing to copy and nothing to choose.
 */
export function NewWorkspaceSheet({ onClose }: { onClose: () => void }) {
  const { database, ws, switchBook } = useApp();
  const books = useBooks();
  const hasPersonal = (books.data ?? []).some((book) => book.kind === 'personal');
  const [name, setName] = useState('');
  // Null until a tile is pressed, so the default settles when the list of workspaces arrives rather than being
  // fixed on the first render — a sheet opened before it loads would otherwise start on a disabled Personal.
  const [chosenKind, setChosenKind] = useState<BookKind | null>(null);
  const kind = chosenKind ?? (hasPersonal ? 'business' : 'personal');
  // Work waits for every linked device to be on 0.5.16 (createBook refuses it till then): not offered meanwhile.
  const kinds = kindsOffered(KINDS, useReimbursementReady(), kind);
  const [copyFrom, setCopyFrom] = useState('');
  // A Business workspace chooses its categories here instead of copying a tree: its own list, Personal's, or none.
  const [chosenStart, setChosenStart] = useState<CategoryStart>('business');
  const work = kind === 'work';
  const categoriesChoice = kind === 'business' && copyFrom === '';
  const [businessKind, setBusinessKind] = useState<BusinessKind>('both');
  const personalBookId = (books.data ?? []).find((book) => book.kind === 'personal')?.id ?? null;
  const [baseCurrency, setBaseCurrency] = useState(ws.baseCurrency);
  const [pickingCurrency, setPickingCurrency] = useState(false);
  // Null while nobody has touched the switch: a business counts an event as spending like any other, where a
  // personal budget is usually kept for the ordinary month with the holiday counted apart.
  const [events, setEvents] = useState<boolean | null>(null);
  const countEventsInBudget = events ?? kind === 'business';
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const dirty = useChanged([name.trim()]);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      // 'Same as Personal' is a copy of Personal's tree; with no Personal to copy it starts empty, like Empty.
      const copy = work ? null : categoriesChoice ? (chosenStart === 'personal' ? personalBookId : null) : copyFrom || null;
      const id = await createBook(database, ws, { name, kind, baseCurrency, countEventsInBudget, copyCategoriesFrom: copy });
      // The workspace exists now; if the list cannot be added it can be, from its page, later.
      if (categoriesChoice && chosenStart === 'business') await applyCategoryStart(database, ws, { bookId: id, start: 'business', businessKind }).catch(() => undefined);
      if (work) await applyCategoryStart(database, ws, { bookId: id, start: 'work' }).catch(() => undefined);
      // Made to be used: the app lands in it rather than leaving it to be found in the list.
      await switchBook(id);
      onClose();
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }

  // ✓ in the header saves, as every grouped sheet does; Enter in the name saves too.
  const canSave = name.trim() !== '' && !busy;
  return (
    <>
    <Sheet grouped title="New workspace" onClose={onClose} dirty={dirty} confirm={{ label: 'Create workspace', disabled: !canSave, run: () => void submit() }}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (canSave) void submit();
        }}
      >
        {/* The repository's words are the product's words: a refusal is shown as it comes. */}
        <ErrorBox error={error} />
        <InsetGroup>
          <TextRow label="Name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Required" required autoFocus />
        </InsetGroup>

        <InsetGroup header="Kind">
          {/* Five on one line at a phone's width; a narrower screen wraps them rather than squeezing a name out of its tile. */}
          <div className="grid grid-cols-[repeat(auto-fit,minmax(62px,1fr))] gap-1.5 p-1.5" role="group" aria-label="Kind">
            {kinds.map((option) => {
              // There is only ever one Personal: it is where categories and expected income fall back to.
              const disabled = option.value === 'personal' && hasPersonal;
              return (
                <button
                  key={option.value}
                  type="button"
                  disabled={disabled}
                  title={disabled ? 'There is already a Personal workspace' : undefined}
                  aria-pressed={kind === option.value}
                  onClick={() => setChosenKind(option.value)}
                  className={cx(
                    'ph-focus min-h-9 rounded-[8px] px-1 text-footnote font-semibold disabled:opacity-35',
                    kind === option.value ? 'bg-[var(--ph-ink)] text-[var(--ph-surface)]' : 'bg-[var(--ph-fill)] text-[var(--ph-ink-2)]',
                  )}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </InsetGroup>

        <InsetGroup
          footer={
            work
              ? 'Starts with the Work list. Cashflow reads in its currency.'
              : 'A copy is its own tree: renaming one afterwards leaves the other alone. Cashflow, budgets and bills read in its currency.'
          }
        >
          {/* Work starts with the Work list, so there is nothing to copy. */}
          {!work && (
            <SelectRow label="Starts with" value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)}>
              <option value="">Start empty</option>
              {(books.data ?? []).map((book) => (
                <option key={book.id} value={book.id}>
                  Copy from {book.name}
                </option>
              ))}
            </SelectRow>
          )}
          {/* Only for a Business workspace that is not copying a tree: a copy already is its categories. */}
          {categoriesChoice && (
            <SelectRow label="Categories" value={chosenStart} onChange={(e) => setChosenStart(e.target.value as CategoryStart)}>
              <option value="business">Business</option>
              <option value="personal">Same as Personal</option>
              <option value="empty">Empty</option>
            </SelectRow>
          )}
          {/* What it sells decides which groups the Business list brings: Product cost, Service cost, or both. */}
          {categoriesChoice && chosenStart === 'business' && (
            <SelectRow label="Kind of business" value={businessKind} onChange={(e) => setBusinessKind(e.target.value as BusinessKind)}>
              <option value="products">Products</option>
              <option value="services">Services</option>
              <option value="both">Both</option>
            </SelectRow>
          )}
          <PickerRow label="Reads in" value={baseCurrency} onOpen={() => setPickingCurrency(true)} />
        </InsetGroup>

        <InsetGroup>
          <SwitchRow label="Count event spending in its monthly budget" checked={countEventsInBudget} onChange={setEvents} />
        </InsetGroup>
      </form>
    </Sheet>
      {pickingCurrency && <CurrencySheet value={baseCurrency} baseCurrency={ws.baseCurrency} onPick={setBaseCurrency} onClose={() => setPickingCurrency(false)} />}
    </>
  );
}
