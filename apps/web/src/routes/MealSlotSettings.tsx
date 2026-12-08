import { useState, type FormEvent } from 'react';
import { RECIPE_TYPES } from '@hearth/shared';
import { SLOT_NAME_TAKEN_MESSAGE } from '@hearth/server/src/messages';
import { trpc } from '../lib/trpc';
import { typeLabels } from '../lib/tags';
import styles from './MealSlotSettings.module.css';

// As the server cleans a name: trimmed, runs of spaces as one, case aside.
const key = (n: string) =>
  n
    .trim()
    .split(' ')
    .filter((w) => w !== '')
    .join(' ')
    .toLowerCase();

/**
 * The meal slots the household plans by (D67), on the More screen: renamed, reordered, added and
 * hidden. A slot is hidden rather than deleted, so no planned meal is lost; a hidden slot still
 * shows on a day that holds a meal in it. Each slot names the recipe types its picker offers
 * first. Online only, like the other settings.
 */
export function MealSlotSettings() {
  const utils = trpc.useUtils();
  const slots = trpc.slot.list.useQuery();
  const refresh = () => Promise.all([utils.slot.list.invalidate(), utils.plan.week.invalidate()]);
  const add = trpc.slot.add.useMutation({ onSettled: refresh });
  const rename = trpc.slot.rename.useMutation({ onSettled: refresh });
  const move = trpc.slot.move.useMutation({ onSettled: refresh });
  const hide = trpc.slot.setHidden.useMutation({ onSettled: refresh });
  const types = trpc.slot.setTypes.useMutation({ onSettled: refresh });
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const all = slots.data ?? [];
  const shownCount = all.filter((s) => !s.hidden).length;
  const taken = name.trim() !== '' && all.some((s) => key(s.name) === key(name));
  const isClash = (e: unknown) =>
    (e as { message?: string } | null)?.message === SLOT_NAME_TAKEN_MESSAGE;
  const addClash = isClash(add.error);
  const renameClash = isClash(rename.error);
  const failed =
    (add.isError && !addClash) ||
    (rename.isError && !renameClash) ||
    [move, hide, types].some((m) => m.isError);

  function submit(e: FormEvent) {
    e.preventDefault();
    const value = name.trim();
    if (!value || taken) return;
    add.mutate({ name: value }, { onSuccess: () => setName('') });
  }

  return (
    <div className={styles.section}>
      <h2 className={styles.title}>Meal slots</h2>
      <p className={styles.hint}>
        The meals each day of the plan offers, top to bottom. A hidden slot keeps the meals already
        planned in it.
      </p>
      {slots.isError && (
        <p className={styles.error} role="alert">
          Couldn’t load your meal slots.
        </p>
      )}
      <ol className={styles.list}>
        {all.map((slot, i) => (
          <li key={slot.id} className={slot.hidden ? `${styles.row} ${styles.hidden}` : styles.row}>
            {renaming?.id === slot.id ? (
              <form
                className={styles.inline}
                onSubmit={(e) => {
                  e.preventDefault();
                  const value = renaming.name.trim();
                  if (!value) return;
                  rename.mutate(
                    { id: slot.id, name: value },
                    { onSuccess: () => setRenaming(null) },
                  );
                }}
              >
                <label className={styles.field}>
                  New name for {slot.name}
                  <input
                    value={renaming.name}
                    maxLength={30}
                    autoFocus
                    onChange={(e) => setRenaming({ id: slot.id, name: e.target.value })}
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
                  onClick={() => {
                    rename.reset();
                    setRenaming(null);
                  }}
                >
                  Cancel
                </button>
                {renameClash && (
                  <p className={styles.hint} role="status">
                    {SLOT_NAME_TAKEN_MESSAGE}.
                  </p>
                )}
              </form>
            ) : (
              <div className={styles.inline}>
                <span className={styles.name}>
                  {slot.name}
                  {slot.hidden && <span className={styles.badge}> hidden</span>}
                </span>
                <button
                  type="button"
                  className={styles.textButton}
                  onClick={() => setRenaming({ id: slot.id, name: slot.name })}
                  aria-label={`Rename ${slot.name}`}
                >
                  Rename
                </button>
                <button
                  type="button"
                  className={styles.textButton}
                  disabled={i === 0 || move.isPending}
                  onClick={() => move.mutate({ id: slot.id, direction: 'up' })}
                  aria-label={`Move ${slot.name} earlier`}
                >
                  Earlier
                </button>
                <button
                  type="button"
                  className={styles.textButton}
                  disabled={i === all.length - 1 || move.isPending}
                  onClick={() => move.mutate({ id: slot.id, direction: 'down' })}
                  aria-label={`Move ${slot.name} later`}
                >
                  Later
                </button>
                <button
                  type="button"
                  className={styles.textButton}
                  // The plan always keeps one slot to put a meal in.
                  disabled={hide.isPending || (!slot.hidden && shownCount <= 1)}
                  onClick={() => hide.mutate({ id: slot.id, hidden: !slot.hidden })}
                  aria-label={`${slot.hidden ? 'Show' : 'Hide'} ${slot.name}`}
                >
                  {slot.hidden ? 'Show' : 'Hide'}
                </button>
              </div>
            )}
            <details className={styles.types}>
              <summary>
                Suggests:{' '}
                {slot.suggestedTypes.length > 0
                  ? typeLabels(slot.suggestedTypes)
                      .map((t) => t.label)
                      .join(', ')
                  : 'nothing first'}
              </summary>
              <div
                className={styles.typeList}
                role="group"
                aria-label={`Types ${slot.name} suggests`}
              >
                {RECIPE_TYPES.map((type) => {
                  const on = slot.suggestedTypes.includes(type);
                  return (
                    <label key={type} className={styles.typeChoice}>
                      <input
                        type="checkbox"
                        checked={on}
                        disabled={types.isPending}
                        onChange={() =>
                          types.mutate({
                            id: slot.id,
                            types: on
                              ? slot.suggestedTypes.filter((t) => t !== type)
                              : [...slot.suggestedTypes, type],
                          })
                        }
                      />
                      {typeLabels([type])[0]!.label}
                    </label>
                  );
                })}
              </div>
            </details>
          </li>
        ))}
      </ol>
      <form className={styles.inline} onSubmit={submit}>
        <label className={styles.field}>
          Add a slot
          <input
            value={name}
            maxLength={30}
            autoComplete="off"
            autoCapitalize="words"
            placeholder="Packed lunch"
            onChange={(e) => {
              add.reset();
              setName(e.target.value);
            }}
          />
        </label>
        <button
          type="submit"
          className={styles.button}
          disabled={!name.trim() || taken || add.isPending}
        >
          Add slot
        </button>
      </form>
      {(taken || addClash) && (
        <p className={styles.hint} role="status">
          {SLOT_NAME_TAKEN_MESSAGE}.
        </p>
      )}
      {failed && (
        <p className={styles.error} role="alert">
          Couldn’t save that. Please try again.
        </p>
      )}
    </div>
  );
}
