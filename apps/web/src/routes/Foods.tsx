import { useMemo, useState, type FormEvent } from 'react';
import {
  BRANDS,
  BUY_UNITS,
  CANONICAL_UNITS,
  DEPARTMENTS,
  defaultBuyUnit,
  normalizeFoodName,
  unitLabel,
  type BuyUnit,
} from '@hearth/shared';
import { FOOD_NAME_TAKEN_MESSAGE, STORE_NAME_TAKEN_MESSAGE } from '@hearth/server/src/messages';
import { trpc } from '../lib/trpc';
import styles from './Foods.module.css';
import { useDocumentTitle } from '../lib/useDocumentTitle';

// One food as `food.all` returns it (repo/foods.ts `FoodRow`).
type Food = {
  id: string;
  name: string;
  normalizedName: string;
  department: string | null;
  alwaysHave: boolean;
  needNext: boolean;
  buyUnit: BuyUnit | null;
  uses: number;
  // Allergens its label is read for every time it is bought (D80).
  labelChecks?: Array<{ allergenId: string; label: string }>;
  // Where it is usually bought, the brand preferred, and whether only that brand will do (D69).
  usualStoreId?: string | null;
  preferredBrand?: string | null;
  brandOnly?: boolean;
};

/** The select's value for "no department", which the list shows as Other. */
const OTHER = '';

/**
 * Tidy what the parser made (D48): one name per food, and a department for each, because the
 * shopping list adds up and groups by food. Reached from More.
 */
export function Foods() {
  useDocumentTitle('Foods');
  const utils = trpc.useUtils();
  const foods = trpc.food.all.useQuery();
  const [filter, setFilter] = useState('');
  const [editing, setEditing] = useState<string | null>(null);

  const refresh = () => {
    void utils.food.all.invalidate();
    void utils.shoppingList.get.invalidate();
  };
  const setDepartment = trpc.food.setDepartment.useMutation({ onSuccess: refresh });
  const removeUnused = trpc.food.removeUnused.useMutation({ onSuccess: refresh });
  const setAlwaysHave = trpc.food.setAlwaysHave.useMutation({ onSettled: refresh });
  const setLabelCheck = trpc.allergen.setLabelCheck.useMutation({ onSettled: refresh });

  const shown = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    const all: Food[] = foods.data ?? [];
    return needle ? all.filter((f) => f.name.toLowerCase().includes(needle)) : all;
  }, [foods.data, filter]);

  if (foods.isLoading) {
    return (
      <section className={styles.screen}>
        <h1 className={styles.title}>Foods</h1>
        <p className={styles.status}>Loading…</p>
      </section>
    );
  }
  if (foods.isError) {
    return (
      <section className={styles.screen}>
        <h1 className={styles.title}>Foods</h1>
        <p className={styles.error} role="alert">
          Couldn’t load your foods. Please try again.
        </p>
      </section>
    );
  }

  const all: Food[] = foods.data ?? [];
  const unfiled = all.filter((f) => f.department === null).length;
  const unused = all.filter((f) => f.uses === 0).length;

  return (
    <section className={styles.screen}>
      <h1 className={styles.title}>Foods</h1>
      <p className={styles.lead}>
        The shopping list adds amounts up by food and groups them by department. Merge two names for
        the same thing, and file anything under Other where you shop for it.
        {unfiled > 0 && ` ${unfiled} ${unfiled === 1 ? 'food has' : 'foods have'} no department.`}
      </p>
      {unused > 0 && (
        <button
          type="button"
          className={styles.textButton}
          disabled={removeUnused.isPending}
          onClick={() => removeUnused.mutate()}
        >
          Remove {unused} unused {unused === 1 ? 'food' : 'foods'}
        </button>
      )}
      <MergeSuggestions onChange={refresh} />
      <Stores />
      <Brands />
      <input
        className={styles.search}
        type="search"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        placeholder="Find a food"
        aria-label="Find a food"
      />
      <ul className={styles.list}>
        {shown.map((f) => (
          <li key={f.id} className={styles.row}>
            <div className={styles.rowMain}>
              <span className={styles.name}>{f.name}</span>
              <span className={styles.uses}>
                {f.uses === 0
                  ? 'unused'
                  : `${f.uses} ${f.uses === 1 ? 'recipe line' : 'recipe lines'}`}
              </span>
            </div>
            <div className={styles.rowControls}>
              <select
                aria-label={`Department for ${f.name}`}
                value={f.department ?? OTHER}
                onChange={(e) =>
                  setDepartment.mutate({ id: f.id, department: e.target.value || null })
                }
              >
                <option value={OTHER}>Other</option>
                {DEPARTMENTS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
              {/* D65: Build shopping list leaves it off and shows it as assumed on hand. */}
              <label className={styles.alwaysHave}>
                <input
                  type="checkbox"
                  checked={f.alwaysHave}
                  aria-label={`Always have ${f.name}`}
                  onChange={(e) => setAlwaysHave.mutate({ id: f.id, alwaysHave: e.target.checked })}
                />
                Always have
              </label>
              <button
                type="button"
                className={styles.textButton}
                onClick={() => setEditing(editing === f.id ? null : f.id)}
                aria-expanded={editing === f.id}
              >
                Edit
              </button>
            </div>
            {(f.labelChecks ?? []).length > 0 && (
              <LabelChecks
                food={f}
                pending={setLabelCheck.isPending}
                onRemove={(allergenId) =>
                  setLabelCheck.mutate({ foodId: f.id, allergenId, on: false })
                }
              />
            )}
            {editing === f.id && (
              <FoodEditor
                food={f}
                others={all}
                onDone={() => setEditing(null)}
                onChange={refresh}
              />
            )}
          </li>
        ))}
      </ul>
      {shown.length === 0 && <p className={styles.status}>No foods match.</p>}
    </section>
  );
}

/**
 * A food's "Check label" marks (D80). Removing one drops a safeguard for an allergy, so it asks
 * once more before it does.
 */
function LabelChecks({
  food,
  pending,
  onRemove,
}: {
  food: Food;
  pending: boolean;
  onRemove: (allergenId: string) => void;
}) {
  const [confirming, setConfirming] = useState<string | null>(null);
  return (
    <div className={styles.labelChecks}>
      {(food.labelChecks ?? []).map((c) => {
        const what = c.label.toLowerCase();
        return (
          <span key={c.allergenId} className={styles.labelCheck}>
            Check label: {what}
            {confirming === c.allergenId ? (
              <>
                <button
                  type="button"
                  className={styles.chipButton}
                  disabled={pending}
                  onClick={() => {
                    setConfirming(null);
                    onRemove(c.allergenId);
                  }}
                  aria-label={`Remove: stop checking the ${food.name} label for ${what}`}
                >
                  Remove
                </button>
                <button
                  type="button"
                  className={styles.chipButton}
                  onClick={() => setConfirming(null)}
                  aria-label={`Keep checking the ${food.name} label for ${what}`}
                >
                  Keep
                </button>
              </>
            ) : (
              <button
                type="button"
                className={styles.chipButton}
                onClick={() => setConfirming(c.allergenId)}
                aria-label={`Remove the ${what} label check from ${food.name}`}
              >
                Remove…
              </button>
            )}
          </span>
        );
      })}
    </div>
  );
}

function FoodEditor({
  food,
  others,
  onDone,
  onChange,
}: {
  food: Food;
  others: Food[];
  onDone: () => void;
  onChange: () => void;
}) {
  const [name, setName] = useState(food.name);
  const [into, setInto] = useState('');
  const [nameTaken, setNameTaken] = useState(false);
  const rename = trpc.food.rename.useMutation();
  const merge = trpc.food.merge.useMutation();
  const remove = trpc.food.remove.useMutation();
  const [error, setError] = useState<string | null>(null);

  const targets = others.filter((o) => o.id !== food.id);
  // A rename that clashed names the food to merge into, which is almost always what was meant.
  const clash = targets.find((o) => o.normalizedName === normalizeFoodName(name));

  async function saveName(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNameTaken(false);
    try {
      await rename.mutateAsync({ id: food.id, name: name.trim() });
      onChange();
      onDone();
    } catch (err) {
      if ((err as { message?: string }).message === FOOD_NAME_TAKEN_MESSAGE) {
        setNameTaken(true);
        if (clash) setInto(clash.id);
      } else setError('Couldn’t rename it. Please try again.');
    }
  }

  async function doMerge() {
    if (!into) return;
    setError(null);
    try {
      await merge.mutateAsync({ fromId: food.id, intoId: into });
      onChange();
      onDone();
    } catch {
      setError('Couldn’t merge them. Please try again.');
    }
  }

  async function doRemove() {
    setError(null);
    try {
      await remove.mutateAsync({ id: food.id });
      onChange();
      onDone();
    } catch {
      setError('Recipes still use this food, so it can’t be deleted. Merge it instead.');
    }
  }

  return (
    <div className={styles.editor}>
      <form className={styles.editRow} onSubmit={(e) => void saveName(e)}>
        <label className={styles.editLabel}>
          Name
          <input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
        </label>
        <button
          type="submit"
          className={styles.button}
          disabled={rename.isPending || name.trim() === ''}
        >
          Rename
        </button>
      </form>
      {nameTaken && (
        <p className={styles.notice} role="status">
          {FOOD_NAME_TAKEN_MESSAGE}
        </p>
      )}
      <div className={styles.editRow}>
        <label className={styles.editLabel}>
          Merge into
          <select value={into} onChange={(e) => setInto(e.target.value)}>
            <option value="">Choose a food…</option>
            {targets.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className={styles.button}
          disabled={!into || merge.isPending}
          onClick={() => void doMerge()}
        >
          Merge
        </button>
      </div>
      <BuyUnitEditor food={food} onChange={onChange} />
      <StoreBrandEditor food={food} onChange={onChange} />
      {food.uses === 0 && (
        <button type="button" className={styles.textButton} onClick={() => void doRemove()}>
          Delete this unused food
        </button>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** The largest size the server takes for a buy unit. */
const MAX_BUY_SIZE = 10_000;

/** The select's value for "whole ones": a dozen eggs is 12 eggs, not 12 of a unit. */
const WHOLE = '';

/**
 * How the store sells a food (D77), so the list can say "1 head" rather than "8 cloves". Starts
 * from the household's setting, or from Hearth's suggestion for a well-known food.
 */
function BuyUnitEditor({ food, onChange }: { food: Food; onChange: () => void }) {
  // Hearth's suggestion for a well-known food, until the cook saves something.
  const suggested = food.buyUnit === null ? defaultBuyUnit(food.name) : null;
  const start = food.buyUnit ?? suggested;
  const [unit, setUnit] = useState(start?.unit ?? '');
  const [size, setSize] = useState(start ? String(start.size) : '');
  const [of, setOf] = useState(start?.of ?? WHOLE);
  const [saved, setSaved] = useState(false);
  const save = trpc.food.setBuyUnit.useMutation({
    onSuccess: () => {
      setSaved(true);
      onChange();
    },
  });
  // Any change after a save is unsaved again.
  const edit =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      setSaved(false);
      set(v);
    };
  // "A jar holds 1 jar" says nothing: picking the unit it is measured in clears that.
  const pickUnit = edit((u: string) => {
    setUnit(u);
    if (of === u) setOf(WHOLE);
  });
  const sizeNumber = Number(size);
  const valid =
    unit === '' || (Number.isFinite(sizeNumber) && sizeNumber > 0 && sizeNumber <= MAX_BUY_SIZE);
  const note = save.isError
    ? null
    : !valid
      ? `Say how much one ${unit} holds, up to ${MAX_BUY_SIZE.toLocaleString()}.`
      : saved
        ? 'Saved. The list shows amounts this way now.'
        : suggested
          ? 'Suggested by Hearth. Save to use it.'
          : null;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid) return;
    save.mutate({
      id: food.id,
      buyUnit:
        unit === ''
          ? null
          : {
              unit: unit as BuyUnit['unit'],
              size: sizeNumber,
              of: of === WHOLE ? null : (of as (typeof CANONICAL_UNITS)[number]),
            },
    });
  }

  return (
    <form className={`${styles.editRow} ${styles.buyUnitRow}`} onSubmit={submit}>
      <label className={styles.editLabel}>
        Buy it by
        <select value={unit} onChange={(e) => pickUnit(e.target.value)}>
          <option value="">The recipe’s units</option>
          {BUY_UNITS.map((u) => (
            <option key={u} value={u}>
              the {u}
            </option>
          ))}
        </select>
      </label>
      {unit !== '' && (
        <>
          <label className={styles.editLabel}>
            One {unit} holds
            <input
              type="number"
              inputMode="decimal"
              min="0"
              max={MAX_BUY_SIZE}
              step="any"
              value={size}
              onChange={(e) => edit(setSize)(e.target.value)}
              placeholder="e.g. 10"
              aria-invalid={!valid}
            />
          </label>
          <label className={styles.editLabel}>
            Measured in
            <select value={of} onChange={(e) => edit(setOf)(e.target.value)}>
              <option value={WHOLE}>whole ones</option>
              {CANONICAL_UNITS.filter((u) => u !== unit).map((u) => (
                <option key={u} value={u}>
                  {unitLabel(u, 2)}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      <button type="submit" className={styles.button} disabled={!valid || save.isPending}>
        Save
      </button>
      {note && (
        <p className={styles.buyUnitNote} role="status">
          {note}
        </p>
      )}
      {save.isError && (
        <p className={styles.error} role="alert">
          Couldn’t save that. Please try again.
        </p>
      )}
    </form>
  );
}

/** How many suggestions show before "Show all", so the food list stays in reach on a phone. */
const SUGGESTIONS_SHOWN = 3;

/**
 * Foods that look like one food once brand and descriptors are set aside (D78), each with
 * Merge (confirmed, since a merge cannot be undone) or "Not the same", which is remembered.
 */
function MergeSuggestions({ onChange }: { onChange: () => void }) {
  const utils = trpc.useUtils();
  const suggestions = trpc.food.mergeSuggestions.useQuery();
  const [confirming, setConfirming] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const done = (message: string) => () => {
    setStatus(message);
    setConfirming(null);
    void utils.food.mergeSuggestions.invalidate();
    onChange();
  };
  const merge = trpc.food.merge.useMutation();
  const dismiss = trpc.food.dismissMerge.useMutation();
  const list = suggestions.data ?? [];
  if (list.length === 0 && status === null) return null;
  const shown = showAll ? list : list.slice(0, SUGGESTIONS_SHOWN);
  const busy = merge.isPending || dismiss.isPending;
  return (
    <section className={styles.suggestions} aria-labelledby="merge-suggestions">
      <h2 id="merge-suggestions" className={styles.sectionTitle}>
        Looks like one food
      </h2>
      {list.length > 0 && (
        <p className={styles.lead}>The same food under a brand, size or “organic”, say.</p>
      )}
      {status && (
        <p className={styles.status} role="status">
          {status}
        </p>
      )}
      <ul className={styles.suggestionList}>
        {shown.map(({ from, into }) => {
          const key = `${from.id}:${into.id}`;
          return (
            <li key={key} className={styles.suggestion}>
              <span className={styles.suggestionText}>
                {confirming === key ? (
                  <>
                    Recipes and lists that use <strong>{from.name}</strong> will use{' '}
                    <strong>{into.name}</strong>. This can’t be undone.
                  </>
                ) : (
                  <>
                    Merge <strong>{from.name}</strong> into <strong>{into.name}</strong>?
                  </>
                )}
              </span>
              <span className={styles.rowControls}>
                {confirming === key ? (
                  <>
                    <button
                      type="button"
                      className={styles.button}
                      disabled={busy}
                      onClick={() =>
                        merge.mutate(
                          { fromId: from.id, intoId: into.id },
                          { onSuccess: done(`Merged ${from.name} into ${into.name}.`) },
                        )
                      }
                    >
                      {merge.isPending ? 'Merging…' : 'Merge them'}
                    </button>
                    <button
                      type="button"
                      className={styles.textButton}
                      disabled={busy}
                      onClick={() => setConfirming(null)}
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className={styles.button}
                      disabled={busy}
                      onClick={() => {
                        setStatus(null);
                        setConfirming(key);
                      }}
                      aria-label={`Merge ${from.name} into ${into.name}`}
                    >
                      Merge
                    </button>
                    <button
                      type="button"
                      className={styles.textButton}
                      disabled={busy}
                      onClick={() =>
                        dismiss.mutate(
                          { fromId: from.id, intoId: into.id },
                          {
                            onSuccess: done(
                              `Hearth won’t suggest merging ${from.name} into ${into.name} again.`,
                            ),
                          },
                        )
                      }
                      aria-label={`Not the same: ${from.name} and ${into.name}`}
                    >
                      Not the same
                    </button>
                  </>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {list.length > SUGGESTIONS_SHOWN && (
        <button type="button" className={styles.textButton} onClick={() => setShowAll((v) => !v)}>
          {showAll ? 'Show fewer' : `Show all ${list.length}`}
        </button>
      )}
      {(merge.isError || dismiss.isError) && (
        <p className={styles.error} role="alert">
          Couldn’t save that. Please try again.
        </p>
      )}
    </section>
  );
}

/**
 * The household's own brand names, which Hearth keeps out of food names (D78). Folded away near
 * the top: rarely needed, but findable without scrolling past every food.
 */
function Brands() {
  const utils = trpc.useUtils();
  const brands = trpc.food.brands.useQuery();
  const refresh = () => void utils.food.brands.invalidate();
  const add = trpc.food.addBrand.useMutation({ onSuccess: refresh });
  const remove = trpc.food.removeBrand.useMutation({ onSuccess: refresh });
  const [name, setName] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const own = brands.data ?? [];

  function submit(e: FormEvent) {
    e.preventDefault();
    const value = name.trim().replace(/\s{1,100}/g, ' ');
    if (!value) return;
    const lower = value.toLowerCase();
    if (BRANDS.includes(lower)) {
      setStatus(`Hearth already knows ${value}.`);
      return;
    }
    if (own.some((b) => b.name.toLowerCase() === lower)) {
      setStatus(`${value} is already on your list.`);
      return;
    }
    add.mutate(
      { name: value },
      {
        onSuccess: () => {
          setName('');
          setStatus(`Added ${value}.`);
        },
      },
    );
  }

  return (
    <details className={styles.brands}>
      <summary className={styles.sectionTitle}>
        Brand names{own.length > 0 ? ` (${own.length})` : ''}
      </summary>
      <p className={styles.lead}>
        A brand at the start of an ingredient goes in its note, so “Acme butter” is butter. Hearth
        knows common brands; add the ones you buy.
      </p>
      <p className={styles.lead}>
        Recipes already saved keep their foods until you save them again.
      </p>
      {own.length > 0 && (
        <ul className={styles.brandList}>
          {own.map((b) => (
            <li key={b.id}>
              <span className={styles.brandName}>{b.name}</span>
              <button
                type="button"
                className={styles.textButton}
                disabled={remove.isPending}
                onClick={() => {
                  setStatus(null);
                  remove.mutate({ id: b.id });
                }}
                aria-label={`Remove ${b.name}`}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className={styles.editRow} onSubmit={submit}>
        <label className={styles.editLabel}>
          Add a brand
          <input
            value={name}
            maxLength={60}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="words"
            spellCheck={false}
            enterKeyHint="done"
            onChange={(e) => {
              setStatus(null);
              setName(e.target.value);
            }}
          />
        </label>
        <button type="submit" className={styles.button} disabled={!name.trim() || add.isPending}>
          Add
        </button>
      </form>
      {status && (
        <p className={styles.status} role="status">
          {status}
        </p>
      )}
      {(add.isError || remove.isError) && (
        <p className={styles.error} role="alert">
          Couldn’t save that. Please try again.
        </p>
      )}
    </details>
  );
}

/**
 * The stores the household shops at, in trip order (D69): the shopping list groups by them, then
 * by department, with "Any store" last. Removing one sends its foods and lines to any store, so it
 * asks once more.
 */
function Stores() {
  const utils = trpc.useUtils();
  const stores = trpc.store.list.useQuery();
  const refresh = () =>
    Promise.all([
      utils.store.list.invalidate(),
      utils.food.all.invalidate(),
      utils.shoppingList.get.invalidate(),
    ]);
  const add = trpc.store.add.useMutation({ onSettled: refresh });
  const move = trpc.store.move.useMutation({ onSettled: refresh });
  const remove = trpc.store.remove.useMutation({ onSettled: refresh });
  const rename = trpc.store.rename.useMutation({ onSettled: refresh });
  const [name, setName] = useState('');
  const [confirming, setConfirming] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const all = stores.data ?? [];
  // As the server cleans a name: trimmed, runs of spaces as one, case aside.
  const key = (n: string) =>
    n
      .trim()
      .split(' ')
      .filter((w) => w !== '')
      .join(' ')
      .toLowerCase();
  const taken = all.some((s) => key(s.name) === key(name));
  const clash = [add.error, rename.error].some(
    (e) => (e as { message?: string } | null)?.message === STORE_NAME_TAKEN_MESSAGE,
  );

  function submit(e: FormEvent) {
    e.preventDefault();
    const value = name.trim();
    if (!value || taken) return;
    add.mutate({ name: value }, { onSuccess: () => setName('') });
  }

  return (
    <details className={styles.brands}>
      <summary className={styles.sectionTitle}>
        Stores{all.length > 0 ? ` (${all.length})` : ''}
      </summary>
      <p className={styles.lead}>
        Add the stores you shop at, in the order you visit them. The shopping list groups by store,
        then by aisle. Pick a food’s usual store under Edit.
      </p>
      {all.length > 0 && (
        <ol className={styles.brandList}>
          {all.map((st, i) => (
            <li key={st.id}>
              {renaming?.id === st.id ? (
                <form
                  className={styles.editRow}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const value = renaming.name.trim();
                    if (!value) return;
                    rename.mutate(
                      { id: st.id, name: value },
                      { onSuccess: () => setRenaming(null) },
                    );
                  }}
                >
                  <label className={styles.editLabel}>
                    New name for {st.name}
                    <input
                      value={renaming.name}
                      maxLength={40}
                      autoFocus
                      onChange={(e) => setRenaming({ id: st.id, name: e.target.value })}
                    />
                  </label>
                  <button
                    type="submit"
                    className={styles.button}
                    disabled={!renaming.name.trim() || rename.isPending}
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    className={styles.textButton}
                    onClick={() => setRenaming(null)}
                  >
                    Cancel
                  </button>
                </form>
              ) : (
                <>
                  <span className={styles.brandName}>{st.name}</span>
                  <button
                    type="button"
                    className={styles.textButton}
                    onClick={() => setRenaming({ id: st.id, name: st.name })}
                    aria-label={`Rename ${st.name}`}
                  >
                    Rename
                  </button>
                </>
              )}
              <button
                type="button"
                className={styles.textButton}
                disabled={i === 0 || move.isPending}
                onClick={() => move.mutate({ id: st.id, direction: 'up' })}
                aria-label={`Move ${st.name} earlier`}
              >
                Earlier
              </button>
              <button
                type="button"
                className={styles.textButton}
                disabled={i === all.length - 1 || move.isPending}
                onClick={() => move.mutate({ id: st.id, direction: 'down' })}
                aria-label={`Move ${st.name} later`}
              >
                Later
              </button>
              {confirming === st.id ? (
                <>
                  <button
                    type="button"
                    className={styles.textButton}
                    disabled={remove.isPending}
                    onClick={() => {
                      setConfirming(null);
                      remove.mutate({ id: st.id });
                    }}
                    aria-label={`Remove ${st.name}: its foods go to any store`}
                  >
                    Remove
                  </button>
                  <button
                    type="button"
                    className={styles.textButton}
                    onClick={() => setConfirming(null)}
                    aria-label={`Keep ${st.name}`}
                  >
                    Keep
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className={styles.textButton}
                  onClick={() => setConfirming(st.id)}
                  aria-label={`Remove ${st.name}…`}
                >
                  Remove…
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
      <form className={styles.editRow} onSubmit={submit}>
        <label className={styles.editLabel}>
          Add a store
          <input
            value={name}
            maxLength={40}
            autoComplete="off"
            autoCapitalize="words"
            enterKeyHint="done"
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <button
          type="submit"
          className={styles.button}
          disabled={!name.trim() || taken || add.isPending}
        >
          Add store
        </button>
      </form>
      {((taken && name.trim()) || clash) && (
        <p className={styles.status} role="status">
          {STORE_NAME_TAKEN_MESSAGE}.
        </p>
      )}
      {!clash && (add.isError || move.isError || remove.isError || rename.isError) && (
        <p className={styles.error} role="alert">
          Couldn’t save that. Please try again.
        </p>
      )}
    </details>
  );
}

/** A food's usual store, preferred brand, and "brand only" (D69). */
function StoreBrandEditor({ food, onChange }: { food: Food; onChange: () => void }) {
  const stores = trpc.store.list.useQuery();
  const setStore = trpc.food.setStore.useMutation({ onSettled: onChange });
  const setBrand = trpc.food.setBrand.useMutation({ onSettled: onChange });
  const [brand, setBrandText] = useState(food.preferredBrand ?? '');
  const [only, setOnly] = useState(food.brandOnly ?? false);
  const all = stores.data ?? [];

  function saveBrand(e: FormEvent) {
    e.preventDefault();
    const value = brand.trim();
    setBrand.mutate({ id: food.id, brand: value || null, brandOnly: value !== '' && only });
  }

  return (
    <div className={styles.editRow}>
      {all.length > 0 && (
        <label className={styles.editLabel}>
          Usual store
          <select
            value={food.usualStoreId ?? ''}
            disabled={setStore.isPending}
            onChange={(e) => setStore.mutate({ id: food.id, storeId: e.target.value || null })}
          >
            <option value="">Any store</option>
            {all.map((st) => (
              <option key={st.id} value={st.id}>
                {st.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <form className={styles.editRow} onSubmit={saveBrand}>
        <label className={styles.editLabel}>
          Preferred brand
          <input
            value={brand}
            maxLength={60}
            autoComplete="off"
            autoCapitalize="words"
            onChange={(e) => {
              setBrandText(e.target.value);
              if (!e.target.value.trim()) setOnly(false);
            }}
          />
        </label>
        <label className={styles.alwaysHave}>
          <input
            type="checkbox"
            checked={only}
            disabled={!brand.trim()}
            onChange={(e) => setOnly(e.target.checked)}
          />
          Only this brand
        </label>
        <button type="submit" className={styles.button} disabled={setBrand.isPending}>
          Save brand
        </button>
      </form>
      {(setStore.isError || setBrand.isError) && (
        <p className={styles.error} role="alert">
          Couldn’t save that. Please try again.
        </p>
      )}
    </div>
  );
}
