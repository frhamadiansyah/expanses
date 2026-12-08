import { formatMinor, isoDate } from '@expanses/core';
import { type AccountRow, pastSidesOf, postTransaction } from '@expanses/db';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpDown } from 'lucide-react';
import { useNavigate, useParams, useRouter } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { useApp } from '../../app/context';
import { useAccounts, useBalances, useInvalidateAll, useResolveRates } from '../../lib/queries';
import { Empty, ErrorBox } from '../../ui';
import { InsetGroup, InsetRow, LargeTitle, ReadOnlyRow, SCREEN, TextRow } from '../../ui/native';
import { useCanHold } from '../goals/queries';
import { doorOfForm, postForDoor } from '../goals/set-aside-question';
import { useSetAside } from '../goals/SetAsideQuestion';
import { formToPost, settledAmount } from '../transactions/tx-form';
import { ratesForSave } from '../transactions/tx-save';
import { currencyName, figureFace, figurePlaceholder, figureFromTyped, MOVE_ROUNDING, moveDescription, moveDraft, movePostsNote, moveView, pocketMoveInput, pocketsOf, wholeMove, swapPockets, withPockets } from './pockets';
import { MovePocketRow } from './MovePocketRow';
import { useHeldRates } from './queries';
import { rateInput } from '../../lib/grouped-field';
import { isPaste } from '../../lib/grouped-field';

export function MovePage() {
  const { accountId = '' } = useParams({ strict: false }) as { accountId?: string };
  const accounts = useAccounts();
  if (!accounts.isSuccess) return <div className={SCREEN}>Loading…</div>;
  const parent = accounts.data.find((a) => a.id === accountId);
  const pockets = pocketsOf(accountId, accounts.data);
  if (!parent || pockets.length < 2)
    return (
      <div className={SCREEN}>
        <LargeTitle title="Move between pockets" back="Wallet" backTo="/wallet" />
        <Empty>This account has fewer than two pockets.</Empty>
      </div>
    );
  return <MoveBody parent={parent} pockets={pockets} accounts={accounts.data} />;
}

/**
 * An ordinary transfer between two pockets. Nothing here reads a figure or builds a line: `moveView` draws from the
 * kit's field records, and the save is the Transfer tab's own `formToPost` → `ratesForSave` → `postTransaction`.
 * It is a transfer door like the Transfer tab (set-aside ruling I5): silent unless the move takes more than is free in
 * the pocket it leaves, and then it asks the same question, "Move the promise" or "No — borrowing".
 */
function MoveBody({ parent, pockets, accounts }: { parent: AccountRow; pockets: AccountRow[]; accounts: AccountRow[] }) {
  const { database, ws } = useApp();
  const navigate = useNavigate();
  const router = useRouter();
  const invalidate = useInvalidateAll();
  const resolveRates = useResolveRates();
  // A step back in the history, not a new visit to the account: a link would stack the account page again on top of this
  // one, and the account's ✕ would then step back into this page instead of out to Wallet.
  const back = () => (router.history.canGoBack() ? router.history.back() : void navigate({ to: '/accounts/$accountId', params: { accountId: parent.id } }));
  const balances = useBalances().data ?? {};
  const [draft, setDraft] = useState(() => moveDraft(ws.bookId ?? '', pockets[0]!, pockets[1]!));
  const [needsRate, setNeedsRate] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...patch }));
  const from = pockets.find((p) => p.id === draft.moneyId)!;
  const to = pockets.find((p) => p.id === draft.toId)!;
  const held = useHeldRates([from.currency!, to.currency!], draft.occurredOn);
  const view = moveView(draft, accounts, ws.baseCurrency, held.data?.rates ?? {});
  const rateDate = draft.occurredOn > isoDate() ? isoDate() : draft.occurredOn;
  const canHold = useCanHold();
  // What posts: cents typed on a whole-unit currency rounded to whole units (From up, To down; owner, 8 Dec 2026).
  const whole = useMemo(() => wholeMove(draft, accounts, ws.baseCurrency), [draft, accounts, ws.baseCurrency]);
  const post = useMemo(() => postForDoor(whole, accounts), [whole, accounts]);
  /*
   * The Transfer tab's start day rule (owner, 22 Nov 2026; here 8 Dec 2026): a pocket dated before its start day keeps
   * its balance, by the rule the ledger posts by (`pastSidesOf`), said by a ✓ beside that pocket and no words. Money
   * that left before its pocket was added draws on no goal, so the question is not asked (the ledger agrees).
   */
  const startSides = useQuery({
    queryKey: ['past-sides', ws.workspaceId, draft.moneyId, draft.toId, draft.occurredOn],
    enabled: !!draft.occurredOn,
    queryFn: () => pastSidesOf(database, ws, [draft.moneyId, draft.toId].filter(Boolean), draft.occurredOn),
  });
  const kept = startSides.data ?? [];
  const fromKept = kept.includes(draft.moneyId);
  const toKept = kept.includes(draft.toId);
  const door = post && !fromKept ? doorOfForm(whole, post, accounts, canHold) : null;
  const setAside = useSetAside(door, { toName: to.name });

  // Cents on a whole-unit currency stay on screen until the save, as the single amount keeps them (`MOVE_ROUNDING`).
  const settle = (which: 'amount' | 'toAmount', value: string, currency: string) => {
    const text = settledAmount(value, currency, false, MOVE_ROUNDING[which]);
    if (text !== null && text !== value) set({ [which]: text });
  };

  async function save() {
    if (!setAside.ready) return;
    setError(null);
    setBusy(true);
    try {
      const final = { ...whole, description: moveDescription(parent, from, to) };
      const post = formToPost(final, accounts);
      if (post.kind !== 'post') throw new Error('A move between pockets is a plain transfer');
      const ratesToBase = await ratesForSave({ database, ws, draft: final, post, accounts, rateDate, needsRate, resolveRates, onMissing: setNeedsRate, where: 'Rate' });
      // A move between own accounts follows the start day rule, as the Transfer tab's save does (`beforeStart`).
      await postTransaction(database, ws, pocketMoveInput(post.input, { ratesToBase, setAside: setAside.choice }));
      await invalidate();
      await navigate({ to: '/accounts/$accountId', params: { accountId: parent.id } });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  const postsNotes = [
    movePostsNote(view.leaves.value, view.leaves.currency, MOVE_ROUNDING.amount),
    view.arrives ? movePostsNote(view.arrives.value, view.arrives.currency, MOVE_ROUNDING.toAmount) : null,
  ].filter((note): note is string => note !== null);
  const choice = (p: AccountRow) => ({ id: p.id, name: currencyName(p.currency!), available: formatMinor(balances[p.id] ?? 0, p.currency!) });
  const choices = pockets.map(choice);
  // A rate row asked for the old pair; the new pair asks again on Save if it needs one.
  const choose = (patch: { moneyId?: string; toId?: string }) => {
    setNeedsRate(null);
    setDraft((d) => withPockets(d, patch));
  };

  return (
    <div className={SCREEN}>
      <LargeTitle title="Move between pockets" back={parent.name} onBack={back} />
      <ErrorBox error={error} />
      {/* Layout E (owner, 17 Nov 2026): one box, the two pockets its rows, the ⇅ on the hairline between them. */}
      {/* A figure typed with cents in a whole-unit currency says what posts, in grey under the box (owner, 8 Dec 2026). */}
      <InsetGroup className="!mb-[22px]" footer={postsNotes.length > 0 ? <span data-testid="move-posts">{postsNotes.join(' · ')}</span> : undefined}>
        <MovePocketRow
          word="From"
          current={choice(from)}
          kept={fromKept}
          choices={choices}
          onPick={(id) => choose({ moneyId: id })}
          figure={{
            'aria-label': `Leaves ${view.leaves.currency}`,
            value: figureFace(view.leaves.value, view.leaves.currency),
            placeholder: figurePlaceholder(view.leaves.currency),
            onChange: (e) => set({ amount: figureFromTyped(e.target.value, view.leaves.currency, figureFace(view.leaves.value, view.leaves.currency), isPaste(e)) }),
            onBlur: () => settle('amount', view.leaves.value, view.leaves.currency),
          }}
        />
        <MovePocketRow
          word="To"
          current={choice(to)}
          kept={toKept}
          choices={choices}
          onPick={(id) => choose({ toId: id })}
          onLine={
            <button
              type="button"
              aria-label="Swap"
              onClick={() => {
                setNeedsRate(null);
                setDraft(swapPockets);
              }}
              className="ph-focus ph-tap flex h-[32px] w-[32px] items-center justify-center rounded-full border-[0.5px] border-[var(--ph-hair)] bg-[var(--ph-surface)] text-[var(--ph-ink-2)]"
            >
              <ArrowUpDown size={15} aria-hidden />
            </button>
          }
          figure={
            view.arrives
              ? {
                  'aria-label': `Arrives ${view.arrives.currency}`,
                  value: figureFace(view.arrives.value, view.arrives.currency),
                  placeholder: figurePlaceholder(view.arrives.currency),
                  onChange: (e) => set({ toAmount: figureFromTyped(e.target.value, view.arrives!.currency, figureFace(view.arrives!.value, view.arrives!.currency), isPaste(e)) }),
                  onBlur: () => settle('toAmount', view.arrives!.value, view.arrives!.currency),
                }
              : null
          }
        />
      </InsetGroup>
      <InsetGroup>
        <ReadOnlyRow label="Rate" value={view.rateText} />
        <TextRow label="Date" type="date" value={draft.occurredOn} onChange={(e) => set({ occurredOn: e.target.value })} />
        {needsRate && (
          <TextRow label={`Rate: ${ws.baseCurrency} per 1 ${needsRate}`} {...rateInput(draft.manualRate, (manualRate) => set({ manualRate }))} inputMode="decimal" />
        )}
      </InsetGroup>
      {setAside.node}
      <InsetGroup>
        <InsetRow title="Move" action onClick={() => !busy && setAside.ready && void save()} className={busy || !setAside.ready ? 'opacity-40' : undefined} />
      </InsetGroup>
    </div>
  );
}
