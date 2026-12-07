import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type HTMLAttributes,
  type ReactNode,
} from 'react';
import { Link } from 'react-router-dom';
import { addDays, formatQuantityRange, weekDates } from '@hearth/shared';
import { trpc } from '../lib/trpc';
import { AllergenBadges } from './AllergenBadges';
import type { AllergenHit } from '@hearth/shared';
import styles from './Plan.module.css';
import { useDocumentTitle } from '../lib/useDocumentTitle';
import { formatDay, localToday } from '../lib/dates';
import { CookLogForm } from './CookLog';
import { useMediaQuery } from '../lib/useMediaQuery';

// One entry as `plan.week` returns it (repo/plan.ts `PlanEntry`).
type Entry = {
  // Household allergens in the recipe (D66); missing on a week cached before they existed.
  allergens?: AllergenHit[];
  // Names the warning as shown; "I've checked" sends it back (D66). Missing on an older cache.
  allergenKey?: string | null;
  allergensChecked?: boolean;
  // Lines made with something else on this meal (D81); missing on an older cache.
  swaps?: Array<{
    ingredientId: string;
    original: string;
    substitute: string | null;
    substituteAllergens?: string[];
  }>;
  id: string;
  date: string;
  // The household's meal slot (D67).
  slotId: string;
  servings: number;
  onList: boolean;
  listServings: number | null;
  recipe: { id: string; slug: string; title: string; servings: number };
};

// A household's meal slot as `plan.week` returns it (repo/slots.ts `MealSlot`), and one day's.
type MealSlot = { id: string; name: string; hidden: boolean; suggestedTypes: string[] };
type Slot = { date: string; slot: MealSlot };

// Meals drag between slots only where the week is a grid and there is a mouse (D27, D60): the
// desktop breakpoint of Plan.module.css. A phone keeps its day cards and the Move sheet, which is
// also the keyboard's way to move a meal.
const DRAG_QUERY = '(min-width: 900px) and (pointer: fine)';
// The drag's payload, for browsers that start a drag only when it carries data.
const DRAG_TYPE = 'application/x-hearth-plan-entry';

// Kept exported from here as well, where the planner's tests and PlanThisRecipe find it.
export { localToday };

function weekLabel(start: string): string {
  const end = addDays(start, 6);
  return `${formatDay(start, { month: 'short', day: 'numeric' })} – ${formatDay(end, {
    month: 'short',
    day: 'numeric',
  })}`;
}

export function Plan() {
  useDocumentTitle('Plan');
  const today = localToday();
  const [anchor, setAnchor] = useState(today);
  const [picking, setPicking] = useState<Slot | null>(null);
  // A meal whose warning offered "Pick another recipe": the picker replaces it in place.
  const [replacing, setReplacing] = useState<Entry | null>(null);
  // A meal whose warning offered "Read the label": the sheet of its foods to remember (D80).
  const [labeling, setLabeling] = useState<Entry | null>(null);
  // The meal whose swaps are open (D81), by id, so the sheet reads it as the week now has it.
  const [swappingId, setSwappingId] = useState<string | null>(null);
  // A line about what the last replacement left on the list.
  const [notice, setNotice] = useState<string | null>(null);
  // The meal whose "I've checked" (or its undo) failed, and why: its warning changed meanwhile, or
  // the answer could not be saved.
  const [checkFailed, setCheckFailed] = useState<{ id: string; stale: boolean } | null>(null);
  const [moving, setMoving] = useState<Entry | null>(null);
  // A planned meal being logged as cooked, and the last one that was, for the status line.
  const [logging, setLogging] = useState<Entry | null>(null);
  const [logged, setLogged] = useState<string | null>(null);
  const [built, setBuilt] = useState<{
    added: number;
    runningLow: number;
    skipped: number;
  } | null>(null);
  // The starter staples panel, open after Build shopping list was tapped on a first build (D65).
  const [offering, setOffering] = useState(false);

  const utils = trpc.useUtils();
  // The week on screen, and what Build shopping list would add, which any plan change can move.
  const invalidate = () =>
    Promise.all([utils.plan.week.invalidate(), utils.plan.toBuild.invalidate()]);
  // Build adds every unlisted meal from today on, in any week (D76), so it counts them on its own.
  const toBuild = trpc.plan.toBuild.useQuery({ today });
  const week = trpc.plan.week.useQuery(
    { date: anchor },
    { placeholderData: (previous) => previous },
  );
  const list = trpc.shoppingList.get.useQuery();
  const starter = trpc.food.starterStaples.useQuery();
  // A move or a servings change shows at once (a dropped meal must not jump back to where it
  // was while the server answers), rolls back if the server refuses, and ends with a refetch.
  // The cached week is the one on screen; a move never leaves it.
  type WeekData = NonNullable<typeof week.data>;
  const update = trpc.plan.update.useMutation({
    onMutate: async ({ id, ...patch }) => {
      await utils.plan.week.cancel();
      const previous = utils.plan.week.getData({ date: anchor });
      utils.plan.week.setData({ date: anchor }, (old: WeekData | undefined) =>
        old
          ? { ...old, entries: old.entries.map((e) => (e.id === id ? { ...e, ...patch } : e)) }
          : old,
      );
      return { previous };
    },
    onError: (_err, _input, context) => {
      if (context?.previous) utils.plan.week.setData({ date: anchor }, context.previous);
    },
    onSettled: invalidate,
  });
  const canDrag = useMediaQuery(DRAG_QUERY);
  const [dragged, setDragged] = useState<Entry | null>(null);
  const [dropOver, setDropOver] = useState<string | null>(null);
  const remove = trpc.plan.remove.useMutation({ onSuccess: invalidate });
  const setChecked = trpc.plan.setAllergensChecked.useMutation({
    onMutate: ({ id }) => setCheckFailed((f) => (f?.id === id ? null : f)),
    onError: (err, { id }) => setCheckFailed({ id, stale: err.data?.code === 'CONFLICT' }),
    onSettled: invalidate,
  });
  const syncList = trpc.plan.syncListServings.useMutation({
    onSuccess: () => {
      void invalidate();
      void utils.shoppingList.get.invalidate();
    },
  });
  const build = trpc.plan.buildList.useMutation({
    onSuccess: (result) => {
      setBuilt(result);
      void invalidate();
      void utils.shoppingList.get.invalidate();
    },
  });

  // On a phone the week is a column of seven cards, and today is often below the fold. Bring it
  // into view once per visit to the current week, not on every refetch after an edit.
  const todayCard = useRef<HTMLElement | null>(null);
  const scrolledFor = useRef<string | null>(null);
  const loadedStart = week.data?.start;
  useEffect(() => {
    if (!loadedStart || scrolledFor.current === loadedStart || !todayCard.current) return;
    scrolledFor.current = loadedStart;
    todayCard.current.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  }, [loadedStart]);

  if (week.isLoading) {
    return (
      <section className={styles.screen}>
        <h1 className={styles.title}>Plan</h1>
        <p className={styles.status}>Loading your week…</p>
      </section>
    );
  }
  if (week.isError || !week.data) {
    return (
      <section className={styles.screen}>
        <h1 className={styles.title}>Plan</h1>
        <p className={styles.error} role="alert">
          Couldn’t load your plan. Please try again.
        </p>
      </section>
    );
  }

  const { start } = week.data;
  const entries: Entry[] = week.data.entries;
  // The household's slots, hidden ones too (D67). The server always sends them; the week is not
  // kept offline, so a copy from before slots existed cannot reach here.
  const slots: MealSlot[] = week.data.slots ?? [];
  // Until the count loads, or if it cannot, the week on screen still says whether there is work.
  const pending = toBuild.data?.toAdd ?? entries.filter((e) => !e.onList && e.date >= today).length;
  const elsewhere = (toBuild.data?.dates ?? []).filter((d) => !weekDates(start).includes(d));
  // Foods marked Running low go on with the next build, even when no meal is new (D65).
  // `?.` twice: a list kept on this phone from before Running low existed has no such field.
  const runningLow = list.data?.runningLow?.length ?? 0;
  const canBuild = pending > 0 || runningLow > 0;

  function startBuild() {
    setBuilt(null);
    setNotice(null);
    // Asked once per household, and only when it has any of the starter foods to mark. Build waits
    // for the question to load; if it could not, the build goes ahead and the offer waits.
    if (starter.data && !starter.data.offered && starter.data.foods.length > 0) setOffering(true);
    else build.mutate({ today: localToday() });
  }
  const days = weekDates(start);

  function go(date: string) {
    setAnchor(date);
    setBuilt(null);
    setNotice(null);
  }

  // A slot accepts a dragged meal: a planned meal's row, or an empty meal's pill. Dropping on a
  // slot that already has meals adds this one beside them, as planning into it would (a slot
  // holds any number); its own slot is a no-op. Only the date and meal change, so a meal already
  // on the shopping list stays on it (D44).
  function dropTarget(date: string, slotId: string): HTMLAttributes<HTMLElement> {
    if (!canDrag || !dragged) return {};
    const key = `${date} ${slotId}`;
    const accept = (e: DragEvent) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setDropOver(key);
    };
    return {
      onDragEnter: accept,
      onDragOver: accept,
      onDragLeave: (e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDropOver((current) => (current === key ? null : current));
        }
      },
      onDrop: (e) => {
        e.preventDefault();
        setDropOver(null);
        setDragged(null);
        if (dragged.date !== date || dragged.slotId !== slotId) {
          update.mutate({ id: dragged.id, date, slotId });
        }
      },
    };
  }
  const dropClass = (date: string, slotId: string) =>
    dropOver === `${date} ${slotId}` ? ` ${styles.dropOver}` : '';

  return (
    <section className={styles.screen}>
      <header className={styles.header}>
        {/* A week cached before allergens were checked carries none: say so, never imply none. */}
        {entries.some((e) => e.allergens === undefined) && (
          <p className={styles.error} role="alert">
            This week was loaded before allergy checks existed. Refresh the page to check it.
          </p>
        )}
        <div className={styles.headRow}>
          <h1 className={styles.title}>Plan</h1>
          <span className={styles.range}>{weekLabel(start)}</span>
        </div>
        <div className={styles.headRow}>
          <nav className={styles.weekNav} aria-label="Week">
            <button
              type="button"
              className={styles.navButton}
              onClick={() => go(addDays(start, -7))}
            >
              ‹ Prev
            </button>
            <button
              type="button"
              className={styles.navButton}
              onClick={() => go(today)}
              disabled={days.includes(today)}
            >
              This week
            </button>
            <button
              type="button"
              className={styles.navButton}
              onClick={() => go(addDays(start, 7))}
            >
              Next ›
            </button>
          </nav>
          <button
            type="button"
            className={styles.build}
            disabled={!canBuild || build.isPending || offering || starter.isPending}
            onClick={startBuild}
          >
            Build shopping list{pending > 0 ? ` (${pending} from today)` : ''}
          </button>
        </div>
        {/* The count spans every week; say when some of it is beyond the one on screen. */}
        {elsewhere.length > 0 && (
          <p className={styles.buildNote}>
            Includes {elsewhere.length === 1 ? 'a meal' : 'meals'} on{' '}
            {elsewhere.map(dayLabel).join(', ')}
            {pending > (toBuild.data?.dates.length ?? 0) ? ' and later' : ''}.
          </p>
        )}
        {offering && starter.data && (
          <StarterStaples
            foods={starter.data.foods}
            onCancel={() => setOffering(false)}
            onAnswered={() => {
              setOffering(false);
              void utils.food.starterStaples.invalidate();
              build.mutate({ today: localToday() });
            }}
          />
        )}
        {built !== null && (
          <p className={styles.built} role="status">
            {builtMessage(built)} <Link to="/shop">Open the list</Link>
          </p>
        )}
        {/* A refused move or servings change has already been put back on screen; say so. */}
        {update.isError && (
          <p className={styles.error} role="alert">
            Couldn’t save that change, so the meal is back as it was. Please try again.
          </p>
        )}
        {syncList.isError && (
          <p className={styles.error} role="alert">
            Couldn’t update the shopping list. Please try again.
          </p>
        )}
      </header>

      <div className={styles.days}>
        {days.map((date) => (
          <article
            key={date}
            ref={date === today ? todayCard : undefined}
            className={date === today ? `${styles.day} ${styles.today}` : styles.day}
            aria-label={formatDay(date, { weekday: 'long', month: 'long', day: 'numeric' })}
          >
            <h2 className={styles.dayTitle}>
              {formatDay(date, { weekday: 'short', month: 'short', day: 'numeric' })}
              {date === today && <span className={styles.todayMark}>Today</span>}
            </h2>
            {slots.map((slot) => {
              const inSlot = entries.filter((e) => e.date === date && e.slotId === slot.id);
              // A meal with nothing planned is one small pill in the row below, not a row of its
              // own: an empty week was 21 "+ Add" rows (D49).
              if (inSlot.length === 0) return null;
              return (
                <div
                  key={slot.id}
                  className={`${styles.slot}${dropClass(date, slot.id)}`}
                  role="group"
                  aria-label={`${formatDay(date, { weekday: 'long' })} ${slot.name}`}
                  {...dropTarget(date, slot.id)}
                >
                  <div className={styles.slotHead}>
                    <h3 className={styles.mealName}>{slot.name}</h3>
                    <button
                      type="button"
                      className={styles.addButton}
                      onClick={() => setPicking({ date, slot })}
                      aria-label={`Add to ${formatDay(date, { weekday: 'long' })} ${slot.name}`}
                    >
                      + Add
                    </button>
                  </div>
                  <ul className={styles.entries}>
                    {inSlot.map((entry) => (
                      <EntryRow
                        key={entry.id}
                        entry={entry}
                        {...(canDrag
                          ? {
                              drag: {
                                dragging: dragged?.id === entry.id,
                                onStart: () => setDragged(entry),
                                onEnd: () => {
                                  setDragged(null);
                                  setDropOver(null);
                                },
                              },
                            }
                          : {})}
                        onServings={(servings) => update.mutate({ id: entry.id, servings })}
                        onMove={() => setMoving(entry)}
                        onSyncList={(choice) => syncList.mutate({ id: entry.id, choice })}
                        // Also while a servings change is still on its way: the server would
                        // answer for the count before it.
                        syncing={syncList.isPending || update.isPending}
                        onRemove={() => remove.mutate({ id: entry.id })}
                        onChecked={(key) => setChecked.mutate({ id: entry.id, key })}
                        checking={setChecked.isPending}
                        checkFailed={checkFailed?.id === entry.id ? checkFailed : null}
                        onPickAnother={() => {
                          setNotice(null);
                          setReplacing(entry);
                        }}
                        onReadLabel={() => setLabeling(entry)}
                        onSwap={() => setSwappingId(entry.id)}
                        // Today's and earlier meals only: a meal cannot have been cooked yet.
                        {...(entry.date <= today
                          ? {
                              onCooked: () => {
                                setLogged(null);
                                setNotice(null);
                                setLogging(entry);
                              },
                            }
                          : {})}
                      />
                    ))}
                  </ul>
                </div>
              );
            })}
            {/* A slot the household shows, with nothing planned: one small pill, not a row (D49).
                A hidden slot gets no pill, but its row shows above while it holds a meal (D67). */}
            {slots.some(
              (slot) =>
                !slot.hidden && !entries.some((e) => e.date === date && e.slotId === slot.id),
            ) && (
              <div className={styles.emptyMeals}>
                {slots
                  .filter(
                    (slot) =>
                      !slot.hidden && !entries.some((e) => e.date === date && e.slotId === slot.id),
                  )
                  .map((slot) => (
                    <button
                      key={slot.id}
                      type="button"
                      className={`${styles.mealPill}${dropClass(date, slot.id)}`}
                      onClick={() => setPicking({ date, slot })}
                      {...dropTarget(date, slot.id)}
                      aria-label={`Add to ${formatDay(date, { weekday: 'long' })} ${slot.name}`}
                    >
                      + {slot.name}
                    </button>
                  ))}
              </div>
            )}
          </article>
        ))}
      </div>

      {picking && (
        <RecipePicker
          slot={picking}
          onClose={() => setPicking(null)}
          onAdded={() => {
            setPicking(null);
            setBuilt(null);
            void invalidate();
          }}
        />
      )}
      {replacing && (
        <RecipePicker
          slot={{
            date: replacing.date,
            slot: slots.find((s) => s.id === replacing.slotId) ?? {
              id: replacing.slotId,
              name: '',
              hidden: false,
              suggestedTypes: [],
            },
          }}
          replacing={replacing}
          onClose={() => setReplacing(null)}
          onAdded={(title) => {
            if (replacing.onList) {
              setNotice(
                `${replacing.recipe.title}’s groceries are still on the list. ${title} goes on with the next build.`,
              );
            }
            setReplacing(null);
            setBuilt(null);
            void invalidate();
          }}
        />
      )}
      {labeling && <LabelSheet entry={labeling} onClose={() => setLabeling(null)} />}
      {swappingId && entries.some((e) => e.id === swappingId) && (
        <SwapSheet
          entry={entries.find((e) => e.id === swappingId)!}
          onClose={() => setSwappingId(null)}
        />
      )}
      {notice && (
        <p className={styles.logged} role="status">
          {notice}
        </p>
      )}
      {logged && (
        <p className={styles.logged} role="status">
          Logged {logged}. It’s in the recipe’s Cooked it history.
        </p>
      )}

      {logging && (
        <Sheet title={`Cooked ${logging.recipe.title}`} onClose={() => setLogging(null)}>
          <CookLogForm
            recipeId={logging.recipe.id}
            defaults={{ cookedOn: logging.date, servings: logging.servings }}
            onDone={() => {
              setLogged(logging.recipe.title);
              setLogging(null);
            }}
            onCancel={() => setLogging(null)}
          />
        </Sheet>
      )}

      {moving && (
        <MoveSheet
          entry={moving}
          days={days}
          slots={slots}
          onClose={() => setMoving(null)}
          onMove={(date, slotId) => {
            update.mutate({ id: moving.id, date, slotId }, { onSuccess: () => setMoving(null) });
          }}
        />
      )}
    </section>
  );
}

function EntryRow({
  entry,
  drag,
  onServings,
  onMove,
  onRemove,
  onCooked,
  onSyncList,
  syncing,
  onChecked,
  checking,
  checkFailed,
  onPickAnother,
  onReadLabel,
  onSwap,
}: {
  entry: Entry;
  // Present on a desktop only: the row can be picked up and dropped on another slot.
  drag?: { dragging: boolean; onStart: () => void; onEnd: () => void };
  onServings: (servings: number) => void;
  onMove: () => void;
  onRemove: () => void;
  onCooked?: () => void;
  onSyncList: (choice: 'update' | 'leave') => void;
  syncing: boolean;
  onChecked: (key: string | null) => void;
  checking: boolean;
  checkFailed: { stale: boolean } | null;
  onPickAnother: () => void;
  onReadLabel: () => void;
  onSwap: () => void;
}) {
  const title = entry.recipe.title;
  // The servings changed after Build shopping list added this meal (D61): ask, never change the
  // list behind the cook's back.
  const listBehind =
    entry.onList && entry.listServings !== null && entry.listServings !== entry.servings;
  const dragProps: HTMLAttributes<HTMLLIElement> & { draggable?: boolean } = drag
    ? {
        draggable: true,
        title: 'Drag to another day or meal',
        onDragStart: (e) => {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData(DRAG_TYPE, entry.id);
          drag.onStart();
        },
        onDragEnd: drag.onEnd,
      }
    : {};
  return (
    <li
      className={`${styles.entry}${drag ? ` ${styles.draggable}` : ''}${
        drag?.dragging ? ` ${styles.dragging}` : ''
      }${
        !entry.allergensChecked && entry.allergens?.some((h) => h.level === 'avoid' || h.unchecked)
          ? ` ${styles.entryAvoid}`
          : ''
      }`}
      {...dragProps}
    >
      <div className={styles.entryMain}>
        <Link
          to={`/recipes/${entry.recipe.slug}`}
          className={styles.entryTitle}
          // The whole row is the thing dragged, not the link's address.
          {...(drag ? { draggable: false } : {})}
        >
          {title}
        </Link>
        {entry.onList && <span className={styles.onList}>On list</span>}
      </div>
      {(entry.allergens ?? []).length === 0 && (entry.swaps ?? []).length > 0 && (
        <div className={styles.entryAllergens}>
          <SwapList swaps={entry.swaps} />
          <button
            type="button"
            className={styles.textButton}
            onClick={onSwap}
            aria-label={`Swaps in ${entry.recipe.title}`}
          >
            Swaps
          </button>
        </div>
      )}
      {entry.allergens && entry.allergens.length > 0 && (
        <EntryAllergens
          entry={entry}
          onChecked={onChecked}
          checking={checking}
          failed={checkFailed}
          onPickAnother={onPickAnother}
          onReadLabel={onReadLabel}
          onSwap={onSwap}
        />
      )}
      <div className={styles.entryControls}>
        <div className={styles.stepper}>
          <button
            type="button"
            onClick={() => onServings(entry.servings - 1)}
            disabled={entry.servings <= 1}
            aria-label={`Fewer servings of ${title}`}
          >
            −
          </button>
          <span aria-label={`${entry.servings} servings`}>{entry.servings}</span>
          <button
            type="button"
            onClick={() => onServings(entry.servings + 1)}
            aria-label={`More servings of ${title}`}
          >
            +
          </button>
        </div>
        {onCooked && (
          <button
            type="button"
            className={styles.textButton}
            onClick={onCooked}
            aria-label={`Cooked ${title}`}
          >
            Cooked it
          </button>
        )}
        <button type="button" className={styles.textButton} onClick={onMove}>
          Move
        </button>
        <button
          type="button"
          className={styles.remove}
          onClick={onRemove}
          aria-label={`Remove ${title}`}
        >
          ×
        </button>
      </div>
      {listBehind && (
        <div className={styles.listBehind} role="status">
          <span>
            The list has amounts for {entry.listServings}{' '}
            {entry.listServings === 1 ? 'serving' : 'servings'}.
          </span>
          <button
            type="button"
            className={styles.textButton}
            disabled={syncing}
            onClick={() => onSyncList('update')}
            aria-label={`Update list for ${title}`}
          >
            Update list
          </button>
          <button
            type="button"
            className={styles.textButton}
            disabled={syncing}
            onClick={() => onSyncList('leave')}
            aria-label={`Leave it for ${title}`}
          >
            Leave it
          </button>
        </div>
      )}
    </li>
  );
}

/**
 * A planned meal's allergen warning with the cook's answers (D66): "I've checked" folds it to one
 * line that still names the allergens, and "Pick another recipe" offers recipes with none. A
 * folded warning opens again with a tap, and by itself when anything it names changes.
 */
function EntryAllergens({
  entry,
  onChecked,
  checking,
  failed,
  onPickAnother,
  onReadLabel,
  onSwap,
}: {
  entry: Entry;
  onChecked: (key: string | null) => void;
  checking: boolean;
  failed: { stale: boolean } | null;
  onPickAnother: () => void;
  onReadLabel: () => void;
  onSwap: () => void;
}) {
  const [open, setOpen] = useState(false);
  const hits = entry.allergens ?? [];
  const title = entry.recipe.title;
  const names = hits.map((h) => h.label.toLowerCase()).join(', ');
  // Said as the cook's answer, not Hearth's: for an allergen Hearth could not look for, the cook
  // checking it is the only check there was.
  if (entry.allergensChecked && !open) {
    return (
      <div className={styles.entryAllergens}>
        <button
          type="button"
          className={styles.checkedLine}
          onClick={() => setOpen(true)}
          aria-expanded={false}
          aria-label={`You checked ${title} for ${names}. Show the warning`}
        >
          <span aria-hidden="true">✓ </span>You checked this for {names}
        </button>
        <SwapList swaps={entry.swaps} />
      </div>
    );
  }
  return (
    <div className={styles.entryAllergens}>
      <AllergenBadges hits={hits} />
      <SwapList swaps={entry.swaps} />
      <div className={styles.allergenMoves}>
        {entry.allergensChecked ? (
          <>
            <button
              type="button"
              className={styles.textButton}
              onClick={() => setOpen(false)}
              aria-label={`Fold the warning for ${title}`}
            >
              Fold
            </button>
            <button
              type="button"
              className={styles.textButton}
              disabled={checking}
              onClick={() => onChecked(null)}
              aria-label={`Not checked yet: ${title}`}
            >
              Not checked yet
            </button>
          </>
        ) : (
          // A warning from a cache older than its key cannot be answered until it reloads.
          entry.allergenKey && (
            <button
              type="button"
              className={styles.textButton}
              disabled={checking}
              onClick={() => {
                setOpen(false);
                onChecked(entry.allergenKey!);
              }}
              aria-label={`I’ve checked ${title}`}
            >
              I’ve checked
            </button>
          )
        )}
        <button
          type="button"
          className={styles.textButton}
          onClick={onReadLabel}
          aria-label={`Read the label: foods in ${title}`}
        >
          Read the label
        </button>
        <button
          type="button"
          className={styles.textButton}
          onClick={onSwap}
          aria-label={`Swap an ingredient in ${title}`}
        >
          Swap an ingredient
        </button>
        <button
          type="button"
          className={styles.textButton}
          onClick={onPickAnother}
          aria-label={`Pick another recipe instead of ${title}`}
        >
          Pick another recipe
        </button>
      </div>
      {failed && (
        <p className={styles.error} role="alert">
          {failed.stale
            ? 'The warning changed while it was open. Read it again.'
            : 'Couldn’t save that. Please try again.'}
        </p>
      )}
    </div>
  );
}

/**
 * "Read the label" (D80): the foods in a meal's recipe that name an allergen, each with a switch
 * to read its label for that allergen every time it is bought. The mark is the food's, so every
 * list line of it says "Check label: corn", whatever meal or hand put it there.
 */
function LabelSheet({ entry, onClose }: { entry: Entry; onClose: () => void }) {
  const utils = trpc.useUtils();
  const foods = trpc.allergen.labelFoods.useQuery({ recipeId: entry.recipe.id });
  // The row being saved, so only its box waits for the server.
  const [saving, setSaving] = useState<string | null>(null);
  const set = trpc.allergen.setLabelCheck.useMutation({
    onSettled: () => {
      setSaving(null);
      return Promise.all([
        utils.allergen.labelFoods.invalidate(),
        utils.shoppingList.get.invalidate(),
        utils.food.all.invalidate(),
      ]);
    },
  });
  const data = foods.data;
  const rows = data ? data.foods.flatMap((f) => f.allergens.map((a) => ({ f, a }))) : [];
  return (
    <Sheet title={`Read the label: ${entry.recipe.title}`} onClose={onClose}>
      {foods.isLoading && (
        <p className={styles.status} role="status">
          Finding the foods to check…
        </p>
      )}
      {foods.isError && (
        <p className={styles.error} role="alert">
          Couldn’t load the foods in this recipe. Read the labels yourself.
        </p>
      )}
      {data && (
        <>
          <p className={styles.status}>
            A ticked food says “Check label” on the shopping list every time it is bought. The
            warning on the plan stays until you tap I’ve checked.
          </p>
          {data.unchecked.length > 0 && (
            <p className={styles.error} role="alert">
              Hearth can’t look for {data.unchecked.map((l) => l.toLowerCase()).join(', ')}, so read
              every label in this recipe for it yourself.
            </p>
          )}
          {rows.length === 0 && (
            <p className={styles.status}>
              {data.unmatched.length > 0
                ? 'None of the foods Hearth knows in this recipe name your allergens.'
                : 'No food in this recipe names your allergens.'}
            </p>
          )}
          <ul className={styles.labelFoods}>
            {rows.map(({ f, a }) => {
              const key = `${f.foodId}-${a.allergenId}`;
              return (
                <li key={key}>
                  <label className={styles.labelFood}>
                    <input
                      type="checkbox"
                      checked={a.checked}
                      disabled={saving === key}
                      onChange={(e) => {
                        setSaving(key);
                        set.mutate({
                          foodId: f.foodId,
                          allergenId: a.allergenId,
                          on: e.target.checked,
                        });
                      }}
                    />
                    <span>
                      Check the {f.name} label for {a.label.toLowerCase()}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          {data.unmatched.length > 0 && (
            <p className={styles.status}>
              Not a food Hearth knows, so it can’t remember these: {data.unmatched.join('; ')}. Read
              their labels yourself.
            </p>
          )}
          {set.isError && (
            <p className={styles.error} role="alert">
              Couldn’t save that. Please try again.
            </p>
          )}
        </>
      )}
    </Sheet>
  );
}

/** A meal's swaps (D81): "cornstarch → arrowroot", or "pick a swap" while none is chosen. */
function SwapList({ swaps }: { swaps: Entry['swaps'] }) {
  if (!swaps || swaps.length === 0) return null;
  return (
    <ul className={styles.swapList}>
      {swaps.map((s) => (
        <li key={s.ingredientId}>
          {s.substitute === null ? (
            <>
              <span className={styles.swapPending}>Pick a swap:</span> {s.original}
            </>
          ) : (
            <>
              Swapped: {s.original} <span aria-hidden="true">→</span>
              <span className={styles.visuallyHidden}> for</span> {s.substitute}
              {(s.substituteAllergens ?? []).length > 0 && (
                <span className={styles.swapWarn}>
                  {' '}
                  ⚠ names {(s.substituteAllergens ?? []).map((l) => l.toLowerCase()).join(', ')}
                </span>
              )}
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * "Swap an ingredient" (D81): the lines of a meal's recipe that name an allergen, each with
 * seeded swaps (none that name the household's allergens), a box for something else, and "Not
 * sure yet", which leaves the original on the list flagged. A meal already on the list changes
 * it at once.
 */
function SwapSheet({ entry, onClose }: { entry: Entry; onClose: () => void }) {
  const utils = trpc.useUtils();
  const lines = trpc.plan.swapLines.useQuery({ entryId: entry.id });
  // The lines being saved, so only their controls wait for the server, and the lines whose last
  // save failed.
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const [typed, setTyped] = useState<Record<string, string>>({});
  const without = (set: ReadonlySet<string>, id: string) => {
    const next = new Set(set);
    next.delete(id);
    return next;
  };
  const set = trpc.plan.setSwap.useMutation({
    onSuccess: (_data, { ingredientId, change }) => {
      // A typed name is cleared once saved, never before, so a failure keeps it to retry.
      if ('substitute' in change && change.substitute !== null) {
        setTyped((t) =>
          t[ingredientId]?.trim() === change.substitute ? { ...t, [ingredientId]: '' } : t,
        );
      }
    },
    onError: (_err, { ingredientId }) => setFailed((f) => new Set(f).add(ingredientId)),
    onSettled: (_data, _err, { ingredientId }) => {
      setSaving((s) => without(s, ingredientId));
      return Promise.all([
        utils.plan.swapLines.invalidate(),
        utils.plan.week.invalidate(),
        utils.shoppingList.get.invalidate(),
      ]);
    },
  });
  const change = (ingredientId: string, to: { substitute: string | null } | { clear: true }) => {
    setSaving((s) => new Set(s).add(ingredientId));
    setFailed((f) => without(f, ingredientId));
    set.mutate({ entryId: entry.id, ingredientId, change: to });
  };
  return (
    <Sheet title={`Swap an ingredient: ${entry.recipe.title}`} onClose={onClose}>
      {lines.isLoading && (
        <p className={styles.status} role="status">
          Finding the lines to swap…
        </p>
      )}
      {lines.isError && (
        <p className={styles.error} role="alert">
          Couldn’t load this recipe’s lines.
        </p>
      )}
      {lines.data && (
        <>
          <p className={styles.status}>
            A swap is for this meal only, in the recipe’s amount.{' '}
            {entry.onList
              ? 'The shopping list changes now.'
              : 'The shopping list gets it when you build.'}{' '}
            The warning stays until you tap I’ve checked.
          </p>
          {lines.data.unchecked.length > 0 && (
            <p className={styles.error} role="alert">
              Hearth can’t look for {lines.data.unchecked.map((l) => l.toLowerCase()).join(', ')},
              so check every line yourself.
            </p>
          )}
          {lines.data.lines.length === 0 && (
            <p className={styles.status}>No line in this recipe names your allergens.</p>
          )}
          <ul className={styles.swapLines}>
            {lines.data.lines.map((line) => {
              const busy = saving.has(line.ingredientId);
              const text = typed[line.ingredientId] ?? '';
              return (
                <li key={line.ingredientId} className={styles.swapLine}>
                  <p className={styles.swapOriginal}>
                    {line.rawText}{' '}
                    {line.allergens.length > 0 && (
                      <span className={styles.swapWhy}>
                        ({line.allergens.map((a) => a.label.toLowerCase()).join(', ')})
                      </span>
                    )}
                  </p>
                  {line.swap && (
                    <p className={styles.swapNow}>
                      {line.swap.substitute === null
                        ? 'Marked: pick a swap.'
                        : `Using ${line.swap.substitute} instead.`}
                      {line.swap.substituteAllergens.length > 0 && (
                        <span className={styles.swapWarn} role="alert">
                          {' '}
                          ⚠ {line.swap.substitute} names{' '}
                          {line.swap.substituteAllergens.map((l) => l.toLowerCase()).join(', ')}{' '}
                          too.
                        </span>
                      )}{' '}
                      <button
                        type="button"
                        className={styles.textButton}
                        disabled={busy}
                        onClick={() => change(line.ingredientId, { clear: true })}
                        aria-label={`Take the swap off ${line.rawText}`}
                      >
                        Take the swap off
                      </button>
                    </p>
                  )}
                  <div className={styles.swapChoices}>
                    {line.suggestions.map((s) => (
                      <button
                        key={s}
                        type="button"
                        className={styles.textButton}
                        disabled={busy || line.swap?.substitute === s}
                        onClick={() => change(line.ingredientId, { substitute: s })}
                        aria-label={`Use ${s} instead of ${line.rawText}`}
                      >
                        {s}
                      </button>
                    ))}
                    {line.swap?.substitute !== null && (
                      <button
                        type="button"
                        className={styles.textButton}
                        disabled={busy}
                        onClick={() => change(line.ingredientId, { substitute: null })}
                        aria-label={`Not sure yet what to use instead of ${line.rawText}`}
                      >
                        Not sure yet
                      </button>
                    )}
                  </div>
                  <form
                    className={styles.swapOther}
                    onSubmit={(e) => {
                      e.preventDefault();
                      const value = text.trim();
                      if (!value) return;
                      change(line.ingredientId, { substitute: value });
                    }}
                  >
                    <input
                      type="text"
                      maxLength={80}
                      value={text}
                      onChange={(e) =>
                        setTyped((t) => ({ ...t, [line.ingredientId]: e.target.value }))
                      }
                      placeholder="Something else"
                      aria-label={`Something else instead of ${line.rawText}`}
                    />
                    <button
                      type="submit"
                      className={styles.textButton}
                      disabled={busy || !text.trim()}
                    >
                      Use this
                    </button>
                  </form>
                  {failed.has(line.ingredientId) && (
                    <p className={styles.error} role="alert">
                      Couldn’t save that swap. Please try again.
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Sheet>
  );
}

function Sheet({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <>
      <div className={styles.scrim} onClick={onClose} />
      <div className={styles.sheet} role="dialog" aria-modal="true" aria-label={title}>
        <div className={styles.sheetBar}>
          <h2 className={styles.sheetTitle}>{title}</h2>
          <button type="button" className={styles.textButton} onClick={onClose}>
            Close
          </button>
        </div>
        <div className={styles.sheetBody}>{children}</div>
      </div>
    </>
  );
}

function RecipePicker({
  slot,
  replacing,
  onClose,
  onAdded,
}: {
  slot: Slot;
  // "Pick another recipe" (D66): only recipes with no allergen at either level, put in its place.
  replacing?: Entry;
  onClose: () => void;
  onAdded: (title: string) => void;
}) {
  const [text, setText] = useState('');
  const [chosen, setChosen] = useState<{ id: string; title: string; servings: number } | null>(
    null,
  );
  const [servings, setServings] = useState(1);
  const recipes = trpc.recipe.list.useQuery(text.trim() ? { text: text.trim() } : undefined, {
    placeholderData: (previous) => previous,
  });
  // Asked afresh each time the picker opens, and never kept: an answer from before a recipe or an
  // allergen changed must not pass for this one (D79).
  const free = trpc.allergen.allergenFreeRecipes.useQuery(undefined, {
    enabled: replacing !== undefined,
    gcTime: 0,
    refetchOnMount: 'always',
  });
  const add = trpc.plan.add.useMutation({ onSuccess: () => onAdded(chosen?.title ?? '') });
  const replace = trpc.plan.replaceRecipe.useMutation({
    onSuccess: () => onAdded(chosen?.title ?? ''),
  });
  const saving = add.isPending || replace.isPending;

  const title = replacing
    ? `Instead of ${replacing.recipe.title}`
    : `Add to ${formatDay(slot.date, { weekday: 'short' })} · ${slot.slot.name}`;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!chosen || saving) return;
    if (replacing) replace.mutate({ id: replacing.id, recipeId: chosen.id, servings });
    else add.mutate({ date: slot.date, slotId: slot.slot.id, recipeId: chosen.id, servings });
  }

  if (chosen) {
    return (
      <Sheet title={title} onClose={onClose}>
        <form className={styles.chosen} onSubmit={submit}>
          <p className={styles.chosenTitle}>{chosen.title}</p>
          <label className={styles.servingsField}>
            Servings
            <input
              type="number"
              min={1}
              max={100}
              value={servings}
              onChange={(e) => setServings(Math.max(1, Math.min(100, Number(e.target.value) || 1)))}
            />
          </label>
          <div className={styles.chosenActions}>
            <button type="button" className={styles.textButton} onClick={() => setChosen(null)}>
              Back
            </button>
            <button type="submit" className={styles.build} disabled={saving}>
              {replacing ? 'Use this instead' : 'Add to plan'}
            </button>
          </div>
          {add.isError && (
            <p className={styles.error} role="alert">
              Couldn’t add that. Please try again.
            </p>
          )}
          {replace.isError && (
            <p className={styles.error} role="alert">
              {replace.error?.data?.code === 'CONFLICT'
                ? `${chosen.title} has one of your allergens now. Pick another.`
                : 'Couldn’t swap that. Please try again.'}
            </p>
          )}
        </form>
      </Sheet>
    );
  }

  // While replacing, a recipe is offered only when the server has just named it free of every
  // allergen (an allowlist): a check that failed, is still running or is left over from before
  // offers nothing. The server checks the chosen recipe again on the swap.
  const fresh = free.isSuccess && free.isFetchedAfterMount && !free.isFetching && !free.isError;
  const allowed = new Set(fresh ? free.data.ids : []);
  const found = replacing
    ? (recipes.data ?? []).filter((c) => allowed.has(c.id) && c.id !== replacing.recipe.id)
    : (recipes.data ?? []);
  // The slot's suggested recipe types first (D67): breakfasts under Breakfast. The rest follow,
  // each group keeping the library's order.
  const suggested = new Set(slot.slot.suggestedTypes);
  const fits = (c: (typeof found)[number]) =>
    (c.mealTypes ?? []).some((t: string) => suggested.has(t));
  const cards =
    suggested.size > 0 ? [...found.filter(fits), ...found.filter((c) => !fits(c))] : found;
  if (replacing && !fresh) {
    return (
      <Sheet title={title} onClose={onClose}>
        {free.isError ? (
          <>
            <p className={styles.error} role="alert">
              Couldn’t check your recipes for allergies.
            </p>
            <button type="button" className={styles.textButton} onClick={() => void free.refetch()}>
              Try again
            </button>
          </>
        ) : (
          <p className={styles.status} role="status">
            Checking your recipes for allergies…
          </p>
        )}
      </Sheet>
    );
  }
  if (replacing && free.data?.unchecked) {
    return (
      <Sheet title={title} onClose={onClose}>
        <p className={styles.error} role="alert">
          Hearth can’t check for one of your allergies, so it can’t offer a recipe free of them.
          Check your allergies on the More page.
        </p>
      </Sheet>
    );
  }
  return (
    <Sheet title={title} onClose={onClose}>
      {replacing && <p className={styles.status}>Recipes with none of your allergens.</p>}
      <input
        className={styles.search}
        type="search"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Search your recipes"
        aria-label="Search your recipes"
        autoFocus
      />
      {recipes.isLoading && <p className={styles.status}>Loading recipes…</p>}
      {!recipes.isLoading && cards.length === 0 && (
        <p className={styles.status}>
          {replacing
            ? text.trim()
              ? 'No recipe without your allergens matches.'
              : 'No other recipe is free of your allergens.'
            : text.trim()
              ? 'No recipes match.'
              : 'No recipes yet. Add or import one first.'}
        </p>
      )}
      <ul className={styles.results}>
        {cards.map((card) => (
          <li key={card.id}>
            <button
              type="button"
              className={styles.result}
              onClick={() => {
                setChosen({ id: card.id, title: card.title, servings: card.servings });
                setServings(card.servings);
              }}
            >
              <span>{card.title}</span>
              <span className={styles.resultMeta}>
                serves {formatQuantityRange(card.servings, card.servingsHigh)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

function MoveSheet({
  entry,
  days,
  slots,
  onClose,
  onMove,
}: {
  entry: Entry;
  days: string[];
  slots: MealSlot[];
  onClose: () => void;
  onMove: (date: string, slotId: string) => void;
}) {
  const [date, setDate] = useState(entry.date);
  const [slotId, setSlotId] = useState(entry.slotId);
  // The shown slots, and the meal's own even when hidden, so it can stay where it is.
  const choices = slots.filter((s) => !s.hidden || s.id === entry.slotId);
  return (
    <Sheet title={`Move ${entry.recipe.title}`} onClose={onClose}>
      <form
        className={styles.chosen}
        onSubmit={(e) => {
          e.preventDefault();
          onMove(date, slotId);
        }}
      >
        <label className={styles.servingsField}>
          Day
          <select value={date} onChange={(e) => setDate(e.target.value)}>
            {days.map((d) => (
              <option key={d} value={d}>
                {formatDay(d, { weekday: 'long', month: 'short', day: 'numeric' })}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.servingsField}>
          Meal
          <select value={slotId} onChange={(e) => setSlotId(e.target.value)}>
            {choices.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <div className={styles.chosenActions}>
          <button type="submit" className={styles.build}>
            Move
          </button>
        </div>
      </form>
    </Sheet>
  );
}

/** What a build did, in one line. */
export function builtMessage({
  added,
  runningLow,
  skipped = 0,
}: {
  added: number;
  runningLow: number;
  skipped?: number;
}): string {
  const meals = added === 1 ? '1 meal' : `${added} meals`;
  const low = runningLow === 1 ? '1 thing you were low on' : `${runningLow} things you were low on`;
  const main =
    added === 0 && runningLow === 0
      ? 'Everything from today on is already on your list.'
      : runningLow === 0
        ? `Added ${meals} to your list.`
        : added === 0
          ? `Added ${low} to your list.`
          : `Added ${meals} and ${low} to your list.`;
  // Earlier days are left off on purpose (D76); say so, so a missing meal is not a surprise.
  if (skipped === 0) return main;
  const earlier = skipped === 1 ? '1 earlier meal' : `${skipped} earlier meals`;
  return `${main} Left off ${earlier} from the past week.`;
}

/**
 * Asked once, at a household's first Build shopping list (D65): the starter foods its recipes use,
 * all ticked, to mark as always have. Nothing is marked unless the cook says so.
 */
function StarterStaples({
  foods,
  onAnswered,
  onCancel,
}: {
  foods: Array<{ id: string; name: string }>;
  onAnswered: () => void;
  /** Close without answering: no build, and the offer is made again next time. */
  onCancel: () => void;
}) {
  const [kept, setKept] = useState(() => new Set(foods.map((f) => f.id)));
  const answer = trpc.food.answerStarterStaples.useMutation({ onSuccess: onAnswered });
  const toggle = (id: string) =>
    setKept((old) => {
      const next = new Set(old);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <div className={styles.starter} role="group" aria-labelledby="starter-title">
      <p id="starter-title" className={styles.starterTitle}>
        Do you always have these? Hearth will leave them off your lists.
      </p>
      <ul className={styles.starterList}>
        {foods.map((f) => (
          <li key={f.id}>
            <label>
              <input type="checkbox" checked={kept.has(f.id)} onChange={() => toggle(f.id)} />{' '}
              {f.name}
            </label>
          </li>
        ))}
      </ul>
      <div className={styles.starterActions}>
        <button
          type="button"
          className={styles.build}
          disabled={answer.isPending}
          onClick={() => answer.mutate({ foodIds: [...kept] })}
        >
          {kept.size > 0 ? 'Mark them and build' : 'Build'}
        </button>
        <button
          type="button"
          className={styles.navButton}
          disabled={answer.isPending}
          onClick={() => answer.mutate({ foodIds: [] })}
        >
          No, build without
        </button>
        <button
          type="button"
          className={styles.navButton}
          disabled={answer.isPending}
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
      {answer.isError && (
        <p className={styles.error} role="alert">
          Couldn’t save that. Please try again.
        </p>
      )}
    </div>
  );
}

/** "Thu, Dec 17" for a plan date. */
function dayLabel(date: string): string {
  return new Date(`${date}T12:00:00`).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}
