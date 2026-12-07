import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { Link } from 'react-router-dom';
import {
  inBuyUnits,
  labelsForFood,
  labelsForTypedLine,
  listAmountText,
  MAX_LIST_AMOUNT_LENGTH,
  parseListAmount,
  shoppingQuantity,
  type BuyUnit,
} from '@hearth/shared';
import { trpc } from '../lib/trpc';
import { departmentStyle } from '../lib/departments';
import { useOnKeptSession } from '../lib/offline-context';
import { keptListTime } from '../lib/kept-list-time';
import styles from './ShoppingList.module.css';
import { useDocumentTitle } from '../lib/useDocumentTitle';
import { ShoppingListPrint } from './ShoppingListPrint';

// One shopping-list item as returned by `shoppingList.get`.
type Item = {
  id: string;
  foodId: string | null;
  name: string;
  quantity: number | null;
  unit: string | null;
  note: string | null;
  department: string | null;
  checked: boolean;
  source: 'recipe' | 'manual';
  sourceRecipeId: string | null;
  position: number;
  // Missing on a list kept on this phone from before buy units (D77).
  buyUnit?: BuyUnit | null;
  // Which recipes need how much (D63); missing on a list kept from before shares existed.
  shares?: Array<{ recipeId: string; title: string; quantity: number | null; unit: string | null }>;
  // Allergens to read this food's label for (D80); missing on a list kept from before.
  labelChecks?: string[];
  // What a planned meal's swap says about the line (D81); missing on a list kept from before.
  swapNotes?: string[];
  // Where it is bought (D69): its own pick, else its food's usual store; missing on older copies.
  storeId?: string | null;
  ownStoreId?: string | null;
  foodStoreId?: string | null;
  preferredBrand?: string | null;
  brandOnly?: boolean;
};

type StoreRow = { id: string; name: string };
type Section = { department: string; items: Item[] };

/**
 * Unchecked items by store, in the household's trip order, with "Any store" last (D69); each
 * store's items then by department. With no stores, one group with no name: the list as before.
 */
function groupByStore(
  items: Item[],
  stores: readonly StoreRow[],
): Array<{ key: string; name: string | null; sections: Section[] }> {
  if (stores.length === 0) return [{ key: 'all', name: null, sections: groupByDepartment(items) }];
  const known = new Set(stores.map((s) => s.id));
  const groups = [
    ...stores.map((s) => ({
      key: s.id,
      name: s.name,
      items: items.filter((i) => i.storeId === s.id),
    })),
    {
      key: 'any',
      name: 'Any store',
      items: items.filter((i) => !i.storeId || !known.has(i.storeId)),
    },
  ];
  return groups
    .filter((g) => g.items.length > 0)
    .map((g) => ({ key: g.key, name: g.name, sections: groupByDepartment(g.items) }));
}

/** "Check label: corn, milk", or null when nothing is marked. */
export function labelCheckText(labels: readonly string[] | undefined): string | null {
  if (!labels || labels.length === 0) return null;
  return `Check label: ${labels.map((l) => l.toLowerCase()).join(', ')}`;
}

// Compose the "2 cups", "1 cup", "3" amount prefix. Empty when no quantity. A counted item
// reads as whole ones to buy ("17 cloves", not "16.17"); the stored quantity stays exact.
function amountLabel(stored: number | null, unit: string | null): string {
  return listAmountText(shoppingQuantity(stored, unit), unit);
}

/**
 * What the list shows for an item: its amount in the food's buy unit when it converts ("1 head"
 * for 8 cloves), else in its own unit (D77). The amount itself stays stored in recipe units.
 */
function shownAmount(item: Pick<Item, 'quantity' | 'unit' | 'buyUnit'>): string {
  const bought = inBuyUnits(item.quantity, item.unit, item.buyUnit ?? null);
  return bought
    ? listAmountText(bought.quantity, bought.unit)
    : amountLabel(item.quantity, item.unit);
}

/**
 * A line's recipe shares, one entry per recipe with its amounts joined ("1 cup + 2 tbsp"). They
 * say what each recipe needs, in its own units, which a hand edit of the line does not change.
 */
function byRecipe(
  shares: NonNullable<Item['shares']>,
): Array<{ recipeId: string; title: string; amounts: string }> {
  const out: Array<{ recipeId: string; title: string; amounts: string[] }> = [];
  for (const share of shares) {
    let entry = out.find((e) => e.recipeId === share.recipeId);
    if (!entry) out.push((entry = { recipeId: share.recipeId, title: share.title, amounts: [] }));
    const amount = amountLabel(share.quantity, share.unit);
    if (amount) entry.amounts.push(amount);
  }
  return out.map((e) => ({ ...e, amounts: e.amounts.join(' + ') }));
}

/** What an amount edit sends: the text typed, and the amount the item had when the edit began. */
type AmountEdit = {
  itemId: string;
  text: string;
  seen: { quantity: number | null; unit: string | null };
};

/**
 * Why an amount edit did not go through, in words for the cook, or null when the list says it
 * already. NOT_FOUND means the item is gone: removed on another phone, or merged into another line
 * by this same edit sent twice. Either way the refetch shows the truth, and a "removed" notice
 * would be wrong for the second.
 */
function amountErrorMessage(err: unknown): string | null {
  const code = (err as { data?: { code?: string } } | null)?.data?.code;
  if (code === 'CONFLICT') {
    return 'That amount was changed on another phone, so your change was not saved. Check it and try again.';
  }
  if (code === 'NOT_FOUND') return null;
  // A dropped connection mid-request lands here too, when the change may have been saved.
  return 'That amount may not have been saved. Check it and try again.';
}

// Group unchecked items into department sections in the server's stable order,
// with the null-department ("Other") section always rendered LAST.
function groupByDepartment(items: Item[]): Array<{ department: string; items: Item[] }> {
  const sections: Array<{ department: string; items: Item[] }> = [];
  const byName = new Map<string, Item[]>();
  let other: Item[] | null = null;

  for (const item of items) {
    if (item.department == null) {
      if (!other) other = [];
      other.push(item);
      continue;
    }
    let bucket = byName.get(item.department);
    if (!bucket) {
      bucket = [];
      byName.set(item.department, bucket);
      sections.push({ department: item.department, items: bucket });
    }
    bucket.push(item);
  }

  if (other) sections.push({ department: 'Other', items: other });
  return sections;
}

/** The server said no to this session, as opposed to not being reached: the list is not theirs. */
function refusedByServer(error: unknown): boolean {
  const code = (error as { data?: { code?: string } } | null)?.data?.code;
  return code === 'UNAUTHORIZED' || code === 'FORBIDDEN';
}

/** How often an open list picks up another device's changes. */
export const LIST_REFRESH_MS = 5_000;

/** The id an added item wears until the server confirms it. */
const PENDING_PREFIX = 'pending-';

/** Whether the browser thinks it has a network, following it as it changes. */
function useOnline(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      window.addEventListener('online', onChange);
      window.addEventListener('offline', onChange);
      return () => {
        window.removeEventListener('online', onChange);
        window.removeEventListener('offline', onChange);
      };
    },
    () => navigator.onLine,
    () => true,
  );
}

export function ShoppingList() {
  useDocumentTitle('Shopping list');
  const utils = trpc.useUtils();
  const invalidate = () => utils.shoppingList.get.invalidate();

  // Two people shopping together each check items off, so the list asks again every few seconds
  // while it is on screen. React Query stops polling in a background tab by default.
  const query = trpc.shoppingList.get.useQuery(undefined, {
    refetchInterval: LIST_REFRESH_MS,
  });

  /*
    Every change shows at once and is sent when it can be (optimistic). In a store with patchy
    signal a tap made offline is paused by React Query and sent when the phone reconnects; before
    this, the checkbox followed the server and a tap simply did nothing. A change the server then
    refuses rolls back, and every one ends with a refetch so the list converges on the truth.
  */
  type ListData = NonNullable<typeof query.data>;
  type ServerItem = ListData['items'][number];
  const optimistic = <T,>(
    apply: (items: ServerItem[], input: T, list: ListData['list'], data: ListData) => ServerItem[],
  ) => ({
    onMutate: async (input: T) => {
      await utils.shoppingList.get.cancel();
      const previous = utils.shoppingList.get.getData();
      utils.shoppingList.get.setData(undefined, (old: ListData | undefined) =>
        old ? { ...old, items: apply(old.items, input, old.list, old) } : old,
      );
      return { previous };
    },
    onError: (_err: unknown, _input: T, context?: { previous?: ListData }) => {
      if (context?.previous) utils.shoppingList.get.setData(undefined, context.previous);
    },
    onSettled: invalidate,
  });

  const addItem = trpc.shoppingList.addItem.useMutation(
    optimistic<{ text: string }>((items, { text }, list, data) => [
      ...items,
      {
        id: `${PENDING_PREFIX}${text}`,
        householdId: list.householdId,
        listId: list.id,
        foodId: null,
        name: text,
        quantity: null,
        unit: null,
        note: null,
        department: null,
        checked: false,
        source: 'manual',
        sourceRecipeId: null,
        buyUnit: null,
        shares: [],
        // Said at once, offline too, from the household's marks the list last loaded (D80).
        labelChecks: labelsForTypedLine(text, data.labelMarks ?? []),
        swapNotes: [],
        storeId: null,
        ownStoreId: null,
        foodStoreId: null,
        preferredBrand: null,
        brandOnly: false,
        position: Number.MAX_SAFE_INTEGER,
      },
    ]),
  );
  const toggleChecked = trpc.shoppingList.toggleChecked.useMutation(
    optimistic<{ itemId: string; checked: boolean }>((items, { itemId, checked }) =>
      items.map((i) => (i.id === itemId ? { ...i, checked } : i)),
    ),
  );
  // Shows at once, offline too: a set value, so a replay lands the same (D59).
  const storeUpdates = optimistic<{ itemId: string; storeId: string | null }>(
    (items, { itemId, storeId }) =>
      items.map((i) =>
        i.id === itemId
          ? { ...i, ownStoreId: storeId, storeId: storeId ?? i.foodStoreId ?? null }
          : i,
      ),
  );
  const setStore = trpc.shoppingList.setStore.useMutation({
    ...storeUpdates,
    onError: (err, input, context) => {
      storeUpdates.onError(err, input, context);
      // A store removed on another phone, or a dropped signal: say so, never just jump back.
      setMoved(null);
      setNotice('Couldn’t move that to another store. Please try again.');
    },
  });
  // Where the last store pick sent a line, said politely: the line leaves the cook's view.
  const [moved, setMoved] = useState<string | null>(null);
  const removeItem = trpc.shoppingList.removeItem.useMutation(
    optimistic<{ itemId: string }>((items, { itemId }) => items.filter((i) => i.id !== itemId)),
  );
  // An amount edit (D54). Queued edits run one after another on reconnect (`scope`): each says
  // which amount it started from, so a second edit to the same item must land after the first.
  const [notice, setNotice] = useState<string | null>(null);
  const amountUpdates = optimistic<AmountEdit>((items, { itemId, text }) => {
    const amount = parseListAmount(text);
    return amount ? items.map((i) => (i.id === itemId ? { ...i, ...amount } : i)) : items;
  });
  const setAmount = trpc.shoppingList.setAmount.useMutation({
    ...amountUpdates,
    scope: { id: 'shopping-list-amount' },
    onError: (err, input, context) => {
      amountUpdates.onError(err, input, context);
      setNotice(amountErrorMessage(err));
    },
  });
  // Things you always have, and Running low (D65). All three are list changes, so a tap made
  // offline shows at once and is queued with the rest (D56).
  const failed = (what: string) => () => setNotice(`Couldn’t ${what}. Please try again.`);
  const withMarks = <T,>(
    apply: (data: ListData, input: T) => ListData,
  ): {
    onMutate: (input: T) => Promise<{ previous?: ListData }>;
    onError: (err: unknown, input: T, context?: { previous?: ListData }) => void;
    onSettled: () => Promise<void>;
  } => ({
    onMutate: async (input: T) => {
      await utils.shoppingList.get.cancel();
      const previous = utils.shoppingList.get.getData();
      utils.shoppingList.get.setData(undefined, (old: ListData | undefined) =>
        old ? apply(old, input) : old,
      );
      return { previous };
    },
    onError: (_err, _input, context) => {
      if (context?.previous) utils.shoppingList.get.setData(undefined, context.previous);
    },
    onSettled: invalidate,
  });
  const addFoodUpdates = withMarks<{ foodId: string }>((data, { foodId }) => {
    const f = data.onHand.find((o) => o.foodId === foodId);
    if (!f) return data;
    return {
      ...data,
      onHand: data.onHand.filter((o) => o.foodId !== foodId),
      items: [
        ...data.items,
        {
          id: `${PENDING_PREFIX}${foodId}`,
          householdId: data.list.householdId,
          listId: data.list.id,
          foodId,
          name: f.name,
          quantity: null,
          unit: null,
          note: null,
          department: f.department,
          checked: false,
          source: 'manual',
          sourceRecipeId: null,
          buyUnit: null,
          shares: [],
          // The food's marks from the list last loaded, until the server answers (D80).
          labelChecks: labelsForFood(foodId, data.labelMarks ?? []),
          swapNotes: [],
          // Its usual store, so it lands in the right group before the server answers.
          storeId: f.storeId ?? null,
          ownStoreId: null,
          foodStoreId: f.storeId ?? null,
          preferredBrand: null,
          brandOnly: false,
          position: Number.MAX_SAFE_INTEGER,
        },
      ],
    };
  });
  const addFood = trpc.shoppingList.addFood.useMutation({
    ...addFoodUpdates,
    onError: (err, input, context) => {
      addFoodUpdates.onError(err, input, context);
      failed('add that')();
    },
  });
  // What "We always have this" took off, so Undo can put it back.
  const [assumed, setAssumed] = useState<{ foodId: string; name: string; lines: Item[] } | null>(
    null,
  );
  const alwaysHaveUpdates = withMarks<{ foodId: string; itemId: string }>(
    (data, { foodId, itemId }) => ({
      ...data,
      items: data.items.filter(
        (i) => i.checked || i.foodId !== foodId || (i.source !== 'recipe' && i.id !== itemId),
      ),
    }),
  );
  const markAlwaysHave = trpc.shoppingList.markAlwaysHave.useMutation({
    ...alwaysHaveUpdates,
    onError: (err, input, context) => {
      alwaysHaveUpdates.onError(err, input, context);
      setAssumed(null);
      failed('mark that')();
    },
  });
  const unmarkAlwaysHave = trpc.food.setAlwaysHave.useMutation({
    onSettled: invalidate,
    onError: failed('undo that'),
  });
  function alwaysHave(item: Item) {
    const lines = items.filter(
      (i) => !i.checked && i.foodId === item.foodId && (i.source === 'recipe' || i.id === item.id),
    );
    setNotice(null);
    setAssumed({ foodId: item.foodId!, name: item.name, lines });
    markAlwaysHave.mutate({ foodId: item.foodId!, itemId: item.id });
  }
  // Undo puts the lines back as typed lines with their amounts, and the food back to a normal one.
  function undoAlwaysHave() {
    if (!assumed) return;
    unmarkAlwaysHave.mutate({ id: assumed.foodId, alwaysHave: false });
    for (const line of assumed.lines) {
      addItem.mutate({ text: `${listAmountText(line.quantity, line.unit)} ${line.name}`.trim() });
    }
    setAssumed(null);
  }
  const runningLowUpdates = withMarks<{ foodId: string; runningLow: boolean }>(
    (data, { foodId, runningLow }) => {
      const rest = data.runningLow.filter((f) => f.foodId !== foodId);
      const known =
        data.items.find((i) => i.foodId === foodId) ?? data.onHand.find((f) => f.foodId === foodId);
      if (!runningLow || !known) return { ...data, runningLow: rest };
      return {
        ...data,
        runningLow: [
          ...rest,
          {
            foodId,
            name: known.name,
            department: known.department,
            storeId:
              data.onHand.find((f) => f.foodId === foodId)?.storeId ??
              data.items.find((i) => i.foodId === foodId)?.foodStoreId ??
              null,
          },
        ],
      };
    },
  );
  const setRunningLow = trpc.shoppingList.setRunningLow.useMutation({
    ...runningLowUpdates,
    onError: (err, input, context) => {
      runningLowUpdates.onError(err, input, context);
      failed('save that')();
    },
  });
  const clearChecked = trpc.shoppingList.clearChecked.useMutation(
    optimistic<void>((items) => items.filter((i) => !i.checked)),
  );
  // Offline per the browser, or open from this phone's copy because the server could not be
  // reached (D56), which is also what a signal too weak to carry a request looks like.
  const browserOnline = useOnline();
  const onKeptSession = useOnKeptSession();
  const online = browserOnline && !onKeptSession;

  const [text, setText] = useState('');

  function handleAdd(e: FormEvent) {
    e.preventDefault();
    const value = text.trim();
    if (!value) return;
    // Cleared straight away: the item is already on the list, offline or not.
    addItem.mutate({ text: value });
    setText('');
  }

  // Nothing to show yet. Paused rather than loading when there is no signal and no copy here.
  if (query.isPending) {
    return (
      <section className={styles.screen}>
        <h1 className={styles.title}>Shopping list</h1>
        <p
          className={query.fetchStatus === 'paused' ? styles.offline : styles.status}
          role="status"
        >
          {query.fetchStatus === 'paused'
            ? 'You’re offline, and this phone has no copy of your list yet. It will load when the connection comes back.'
            : 'Loading your list…'}
        </p>
      </section>
    );
  }

  // A failed refresh keeps the list it already had on screen, unless the server refused it.
  if (query.isError && (!query.data || refusedByServer(query.error))) {
    return (
      <section className={styles.screen}>
        <h1 className={styles.title}>Shopping list</h1>
        <p className={styles.error} role="alert">
          Couldn’t load your shopping list. Please try again.
        </p>
      </section>
    );
  }

  const items: Item[] = query.data?.items ?? [];
  const unchecked = items.filter((i) => !i.checked);
  const checked = items.filter((i) => i.checked);
  const stores: StoreRow[] = query.data?.stores ?? [];
  const groups = groupByStore(unchecked, stores);
  // `?? []`: a copy kept on this phone from before these fields existed has neither.
  const onHand = query.data?.onHand ?? [];
  const runningLow = query.data?.runningLow ?? [];
  const lowIds = new Set(runningLow.map((f) => f.foodId));
  const rowActions = (item: Item) => ({
    onToggle: () => toggleChecked.mutate({ itemId: item.id, checked: !item.checked }),
    onRemove: () => removeItem.mutate({ itemId: item.id }),
    onSetAmount: (text: string, seen: AmountEdit['seen']) => {
      setNotice(null);
      setAmount.mutate({ itemId: item.id, text, seen });
    },
    stores,
    onStore: (storeId: string | null) => {
      const to = storeId ?? item.foodStoreId ?? null;
      setMoved(`Moved ${item.name} to ${stores.find((s) => s.id === to)?.name ?? 'Any store'}.`);
      setStore.mutate({ itemId: item.id, storeId });
    },
    food: item.foodId
      ? {
          runningLow: lowIds.has(item.foodId),
          onAlwaysHave: () => alwaysHave(item),
          onRunningLow: (on: boolean) =>
            setRunningLow.mutate({ foodId: item.foodId!, runningLow: on }),
        }
      : null,
  });

  return (
    <section className={styles.screen}>
      <div className={styles.header}>
        <h1 className={styles.title}>Shopping list</h1>
        {/* What is left to buy, on paper: checked items are in the basket already. */}
        {unchecked.length > 0 && (
          <button type="button" className={styles.printButton} onClick={() => window.print()}>
            Print
          </button>
        )}
      </div>
      {unchecked.length > 0 && (
        <ShoppingListPrint
          sections={groups.flatMap((g) =>
            g.sections.map(({ department, items }) => ({
              department: g.name ? `${g.name} · ${department}` : department,
              items: items.map((item) => ({
                id: item.id,
                name: item.name,
                brand: item.preferredBrand
                  ? `${item.preferredBrand}${item.brandOnly ? ' only' : ''}`
                  : null,
                note: [item.note, ...(item.swapNotes ?? [])].filter(Boolean).join('; ') || null,
                labelCheck: labelCheckText(item.labelChecks),
                amount: shownAmount(item),
              })),
            })),
          )}
        />
      )}

      {items.length > 0 && (
        <div className={styles.progress}>
          <div
            className={styles.progressTrack}
            role="progressbar"
            aria-label="Items in the basket"
            aria-valuemin={0}
            aria-valuemax={items.length}
            aria-valuenow={checked.length}
          >
            <div
              className={styles.progressFill}
              style={{ width: `${(checked.length / items.length) * 100}%` }}
            />
          </div>
          <span className={styles.progressText}>
            {checked.length} of {items.length} in the basket
          </span>
        </div>
      )}

      {!online && (
        <p className={styles.offline} role="status">
          You’re offline. Showing your list from {keptListTime(query.dataUpdatedAt)}. Changes you
          make here will be saved when the connection comes back.
        </p>
      )}

      {/* Online, but the last refresh failed: the list on screen may be behind. */}
      {online && query.isError && (
        <p className={styles.offline} role="status">
          Can’t reach Hearth right now. Showing your list from {keptListTime(query.dataUpdatedAt)}.
        </p>
      )}

      {moved && (
        <p className={styles.srOnly} role="status">
          {moved}
        </p>
      )}
      {notice && (
        <div className={styles.notice} role="alert">
          <span>{notice}</span>
          <button type="button" className={styles.noticeDismiss} onClick={() => setNotice(null)}>
            Dismiss
          </button>
        </div>
      )}

      {assumed && (
        <div className={styles.notice} role="status">
          <span>{assumed.name} is assumed on hand now, and left off your lists.</span>
          <button type="button" className={styles.noticeDismiss} onClick={undoAlwaysHave}>
            Undo
          </button>
          <button type="button" className={styles.noticeDismiss} onClick={() => setAssumed(null)}>
            Dismiss
          </button>
        </div>
      )}

      <form className={styles.addBar} onSubmit={handleAdd}>
        <input
          className={styles.addInput}
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={'Add a staple — e.g. "2 dozen eggs"'}
          aria-label="Add a staple"
        />
        <button className={styles.addButton} type="submit" disabled={text.trim() === ''}>
          Add
        </button>
      </form>

      {checked.length > 0 && (
        <div className={styles.clearBar}>
          <button
            className={styles.clearButton}
            type="button"
            onClick={() => clearChecked.mutate()}
          >
            Clear checked
          </button>
        </div>
      )}

      {items.length === 0 && (
        <div className={styles.empty}>
          <p className={styles.emptyBody}>
            Your list is empty. Add recipes from the{' '}
            <Link to="/recipes" className={styles.emptyLink}>
              Library
            </Link>
            , or add a staple above.
          </p>
        </div>
      )}

      {groups.map((group) => (
        <div key={group.key} className={group.name ? styles.storeGroup : undefined}>
          {group.name && <h2 className={styles.storeTitle}>{group.name}</h2>}
          {group.sections.map((section) => (
            <div
              key={section.department}
              className={styles.section}
              style={departmentStyle(section.department)}
            >
              <div className={styles.sectionHead}>
                {group.name ? (
                  <h3 className={styles.sectionTitle}>{section.department}</h3>
                ) : (
                  <h2 className={styles.sectionTitle}>{section.department}</h2>
                )}
                <span className={styles.sectionCount}>
                  {section.items.length}
                  <span className={styles.srOnly}> items</span>
                </span>
              </div>
              <ul className={styles.items}>
                {section.items.map((item) => (
                  <ItemRow key={item.id} item={item} {...rowActions(item)} />
                ))}
              </ul>
            </div>
          ))}
        </div>
      ))}

      {checked.length > 0 && (
        <details className={styles.done} open>
          <summary className={styles.doneSummary}>Done ({checked.length})</summary>
          <ul className={styles.items}>
            {checked.map((item) => (
              <ItemRow key={item.id} item={item} done {...rowActions(item)} />
            ))}
          </ul>
        </details>
      )}

      {runningLow.length > 0 && (
        <div className={styles.runningLow}>
          <p className={styles.runningLowText}>
            Running low, so the next Build shopping list adds these. Tap one to take it off.
          </p>
          <ul className={styles.runningLowList}>
            {runningLow.map((f) => (
              <li key={f.foodId}>
                <button
                  type="button"
                  className={styles.menuAction}
                  aria-pressed="true"
                  onClick={() => setRunningLow.mutate({ foodId: f.foodId, runningLow: false })}
                  aria-label={`${f.name}, running low. Take it off the next build`}
                >
                  {f.name}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Folded away (D63): the foods the household always has, one tap from the list. */}
      {onHand.length > 0 && (
        <details className={styles.done}>
          <summary className={styles.doneSummary}>Assumed on hand ({onHand.length})</summary>
          <ul className={styles.items}>
            {onHand.map((f) => (
              <li key={f.foodId} className={styles.item}>
                <div className={styles.itemRow}>
                  <span className={styles.itemText}>
                    <span className={styles.name}>{f.name}</span>
                  </span>
                  <button
                    type="button"
                    className={styles.menuAction}
                    onClick={() => addFood.mutate({ foodId: f.foodId })}
                    aria-label={`Need ${f.name} this time`}
                  >
                    Need it this time
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

/** What a line can do to its food (D65); null for a line with no food behind it. */
type FoodActions = {
  runningLow: boolean;
  onAlwaysHave: () => void;
  onRunningLow: (on: boolean) => void;
} | null;

function ItemRow({
  item,
  done = false,
  onToggle,
  onRemove,
  onSetAmount,
  stores,
  onStore,
  food,
}: {
  item: Item;
  done?: boolean;
  onToggle: () => void;
  onRemove: () => void;
  onSetAmount: (text: string, seen: AmountEdit['seen']) => void;
  stores: readonly StoreRow[];
  onStore: (storeId: string | null) => void;
  food: FoodActions;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const shares = item.shares ?? [];
  // Detail on request (D63): the ⋯ opens what this line is for and what can be done with it.
  const hasMenu = food !== null || shares.length > 0 || stores.length > 0;
  // Added on this phone and not yet confirmed: the server has no id for it to tick or remove.
  const pending = item.id.startsWith(PENDING_PREFIX);
  const amount = shownAmount(item);
  // The amount in recipe units, when the buy unit shows something else: what the editor opens on.
  const stored = amountLabel(item.quantity, item.unit);
  // The amount the cook was looking at when they opened the box. Kept from that moment, not read
  // at Save, so a change from another phone that arrives meanwhile is caught as a clash (D54).
  const [editingFrom, setEditingFrom] = useState<AmountEdit['seen'] | null>(null);
  const editing = editingFrom !== null;
  const amountButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);

  // Back to the amount once the box closes, so a keyboard user carries on where they were.
  useEffect(() => {
    if (wasEditing.current && !editing) amountButton.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  return (
    <li className={done ? `${styles.item} ${styles.itemDone}` : styles.item}>
      <div className={styles.itemRow}>
        <label className={styles.itemLabel}>
          <input
            type="checkbox"
            className={styles.check}
            checked={item.checked}
            onChange={onToggle}
            disabled={pending}
            aria-label={item.checked ? `Uncheck ${item.name}` : `Check ${item.name}`}
          />
          <span className={styles.itemText}>
            <span className={styles.name}>{item.name}</span>
            {item.preferredBrand && (
              <span className={styles.brand}>
                {item.preferredBrand}
                {item.brandOnly && ' only'}
              </span>
            )}
            {item.note && <span className={styles.note}>{item.note}</span>}
            {(item.swapNotes ?? []).map((n) => (
              <span
                key={n}
                className={n.startsWith('pick a swap') ? styles.labelCheck : styles.note}
              >
                {n.startsWith('pick a swap') && <span aria-hidden="true">⚠ </span>}
                {n}
              </span>
            ))}
            {labelCheckText(item.labelChecks) && (
              <span className={styles.labelCheck}>
                <span aria-hidden="true">⚠ </span>
                {labelCheckText(item.labelChecks)}
              </span>
            )}
          </span>
        </label>
        <button
          ref={amountButton}
          type="button"
          className={amount ? styles.amount : `${styles.amount} ${styles.amountEmpty}`}
          onClick={() => setEditingFrom({ quantity: item.quantity, unit: item.unit })}
          disabled={pending}
          aria-expanded={editing}
          // Starts with the words on the button, so a voice user can say what they see.
          aria-label={
            amount
              ? `${amount}${stored !== amount ? ` (${stored})` : ''}, change amount of ${item.name}`
              : `Add amount for ${item.name}`
          }
        >
          {amount ? <span>{amount}</span> : 'Add amount'}
        </button>
        <button
          type="button"
          className={styles.remove}
          onClick={onRemove}
          disabled={pending}
          aria-label={`Remove ${item.name}`}
        >
          ×
        </button>
        {hasMenu && (
          <button
            type="button"
            className={styles.menuButton}
            onClick={() => setMenuOpen((o) => !o)}
            disabled={pending}
            aria-expanded={menuOpen}
            aria-label={`More for ${item.name}`}
          >
            ⋯
          </button>
        )}
      </div>
      {hasMenu && menuOpen && (
        <div className={styles.menu}>
          {shares.length > 0 && (
            <div className={styles.shares}>
              <p className={styles.sharesTitle}>Needed for</p>
              <ul className={styles.sharesList}>
                {byRecipe(shares).map(({ recipeId, title, amounts }) => (
                  <li key={recipeId}>
                    {title}
                    {amounts && ` (${amounts})`}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {stores.length > 0 && (
            <label className={styles.storePick}>
              Buy at
              <select
                value={item.ownStoreId ?? ''}
                onChange={(e) => onStore(e.target.value || null)}
                aria-label={`Store for ${item.name}`}
              >
                <option value="">
                  {item.foodStoreId
                    ? `Usual (${stores.find((s) => s.id === item.foodStoreId)?.name ?? 'any store'})`
                    : 'Any store'}
                </option>
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {food && (
            <button
              type="button"
              className={styles.menuAction}
              onClick={() => {
                setMenuOpen(false);
                food.onAlwaysHave();
              }}
            >
              We always have this
            </button>
          )}
          {/* Only on a bought line: one still to buy is already on its way home. */}
          {food && done && (
            <button
              type="button"
              className={styles.menuAction}
              aria-pressed={food.runningLow}
              onClick={() => {
                setMenuOpen(false);
                food.onRunningLow(!food.runningLow);
              }}
            >
              Running low{food.runningLow && <span aria-hidden="true"> ✓</span>}
            </button>
          )}
        </div>
      )}
      {editingFrom && (
        <AmountEditor
          name={item.name}
          initial={amountLabel(editingFrom.quantity, editingFrom.unit)}
          shownAs={stored !== amount ? amount : null}
          onSave={(text) => {
            setEditingFrom(null);
            onSetAmount(text, editingFrom);
          }}
          onClose={() => setEditingFrom(null)}
        />
      )}
    </li>
  );
}

/**
 * The box an item's amount is changed in: "3", "1 ½ lb", "12 oz", or empty for none. Read with
 * the same parser as the server, so a typo is caught here rather than refused after a round trip.
 */
function AmountEditor({
  name,
  initial,
  shownAs,
  onSave,
  onClose,
}: {
  name: string;
  initial: string;
  /** What the list shows instead, in the food's buy unit, when that differs (D77). */
  shownAs: string | null;
  onSave: (text: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(initial);
  const [invalid, setInvalid] = useState(false);
  const id = useId();
  const hintId = `${id}-hint`;

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const value = text.trim();
    if (value === initial) return onClose();
    if (parseListAmount(value) === null) return setInvalid(true);
    onSave(value);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  }

  return (
    <form className={styles.amountForm} onSubmit={handleSubmit}>
      <label className={styles.amountFieldLabel} htmlFor={id}>
        Amount of {name}
      </label>
      <div className={styles.amountFieldRow}>
        <input
          id={id}
          className={styles.amountInput}
          type="text"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setInvalid(false);
          }}
          onKeyDown={handleKeyDown}
          onFocus={(e) => e.currentTarget.select()}
          maxLength={MAX_LIST_AMOUNT_LENGTH}
          autoComplete="off"
          enterKeyHint="done"
          aria-invalid={invalid}
          aria-describedby={hintId}
          // The box opens because the cook asked for it; typing should start at once.
          autoFocus
        />
        <button type="submit" className={styles.amountSave}>
          Save
        </button>
        <button type="button" className={styles.amountCancel} onClick={onClose}>
          Cancel
        </button>
      </div>
      <p
        id={hintId}
        className={invalid ? styles.amountError : styles.amountHint}
        aria-live="polite"
      >
        {invalid
          ? 'Type an amount and unit only, like 3, 1 ½ lb or 12 oz.'
          : shownAs
            ? `In the recipe’s units; the list shows it as ${shownAs}. Like 3, 1 ½ lb or 12 oz.`
            : 'Like 3, 1 ½ lb or 12 oz. Leave it empty for no amount.'}
      </p>
    </form>
  );
}
