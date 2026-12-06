import { useMemo, useState, type FormEvent } from 'react';
import {
  BUY_UNITS,
  CANONICAL_UNITS,
  DEPARTMENTS,
  defaultBuyUnit,
  normalizeFoodName,
  unitLabel,
  type BuyUnit,
} from '@hearth/shared';
import { FOOD_NAME_TAKEN_MESSAGE } from '@hearth/server/src/messages';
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
      <Brands />
    </section>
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

/**
 * Foods that look like one food once brand and descriptors are set aside (D77), each with Merge
 * or "Not the same". A pair dismissed here is not suggested again.
 */
function MergeSuggestions({ onChange }: { onChange: () => void }) {
  const utils = trpc.useUtils();
  const suggestions = trpc.food.mergeSuggestions.useQuery();
  const done = () => {
    void utils.food.mergeSuggestions.invalidate();
    onChange();
  };
  const merge = trpc.food.merge.useMutation({ onSuccess: done });
  const dismiss = trpc.food.dismissMerge.useMutation({ onSuccess: done });
  const list = suggestions.data ?? [];
  if (list.length === 0) return null;
  const busy = merge.isPending || dismiss.isPending;
  return (
    <section className={styles.suggestions} aria-labelledby="merge-suggestions">
      <h2 id="merge-suggestions" className={styles.sectionTitle}>
        Looks like one food
      </h2>
      <ul className={styles.suggestionList}>
        {list.map(({ from, into }) => (
          <li key={`${from.id}:${into.id}`} className={styles.suggestion}>
            <span>
              Merge <strong>{from.name}</strong> into <strong>{into.name}</strong>?
            </span>
            <span className={styles.rowControls}>
              <button
                type="button"
                className={styles.button}
                disabled={busy}
                onClick={() => merge.mutate({ fromId: from.id, intoId: into.id })}
              >
                Merge
              </button>
              <button
                type="button"
                className={styles.textButton}
                disabled={busy}
                onClick={() => dismiss.mutate({ fromId: from.id, intoId: into.id })}
                aria-label={`${from.name} and ${into.name} are not the same`}
              >
                Not the same
              </button>
            </span>
          </li>
        ))}
      </ul>
      {(merge.isError || dismiss.isError) && (
        <p className={styles.error} role="alert">
          Couldn’t save that. Please try again.
        </p>
      )}
    </section>
  );
}

/** The household's own brand names, which Hearth keeps out of food names (D77). */
function Brands() {
  const utils = trpc.useUtils();
  const brands = trpc.food.brands.useQuery();
  const refresh = () => void utils.food.brands.invalidate();
  const add = trpc.food.addBrand.useMutation({ onSuccess: refresh });
  const remove = trpc.food.removeBrand.useMutation({ onSuccess: refresh });
  const [name, setName] = useState('');

  function submit(e: FormEvent) {
    e.preventDefault();
    const value = name.trim();
    if (!value) return;
    add.mutate({ name: value }, { onSuccess: () => setName('') });
  }

  return (
    <section className={styles.brands} aria-labelledby="brand-names">
      <h2 id="brand-names" className={styles.sectionTitle}>
        Brand names
      </h2>
      <p className={styles.lead}>
        A brand at the start of an ingredient goes in its note, so “Acme butter” is butter. Hearth
        knows common brands; add the ones you buy. Recipes saved from now on use them.
      </p>
      {(brands.data ?? []).length > 0 && (
        <ul className={styles.brandList}>
          {(brands.data ?? []).map((b) => (
            <li key={b.id}>
              {b.name}
              <button
                type="button"
                className={styles.textButton}
                disabled={remove.isPending}
                onClick={() => remove.mutate({ id: b.id })}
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
          <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </label>
        <button type="submit" className={styles.button} disabled={!name.trim() || add.isPending}>
          Add
        </button>
      </form>
      {(add.isError || remove.isError) && (
        <p className={styles.error} role="alert">
          Couldn’t save that. Please try again.
        </p>
      )}
    </section>
  );
}
