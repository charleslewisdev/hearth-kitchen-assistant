import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { addDays } from '@hearth/shared';
import { trpc } from '../lib/trpc';
import { localToday } from './Plan';
import styles from './RecipeView.module.css';

/** How far ahead the recipe screen offers days. The Plan tab reaches any week. */
const DAYS_AHEAD = 14;

function dayLabel(date: string, today: string): string {
  if (date === today) return 'Today';
  if (date === addDays(today, 1)) return 'Tomorrow';
  return new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

/**
 * "Add to plan" from the recipe itself, for planning while browsing. The servings start at
 * whatever the cook scaled the recipe to on this screen.
 */
export function PlanThisRecipe({ recipeId, servings }: { recipeId: string; servings: number }) {
  const today = localToday();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(today);
  // The household's shown slots (D67). The first pick is the slot that suggests dinners, however
  // the household named it, else the last shown slot of the day.
  const slotList = trpc.slot.list.useQuery(undefined, { enabled: open });
  const shown = (slotList.data ?? []).filter((s) => !s.hidden);
  const [picked, setPicked] = useState<string | null>(null);
  const slotId =
    (picked !== null && shown.some((s) => s.id === picked) ? picked : null) ??
    shown.find((s) => s.suggestedTypes?.includes('dinner'))?.id ??
    shown.at(-1)?.id ??
    null;
  const slotName = shown.find((s) => s.id === slotId)?.name ?? '';
  const [planned, setPlanned] = useState<string | null>(null);
  const utils = trpc.useUtils();
  const add = trpc.plan.add.useMutation({
    onSuccess: () => {
      void utils.plan.week.invalidate();
      void utils.plan.toBuild.invalidate();
      setPlanned(`${dayLabel(date, today)} · ${slotName}`);
      setOpen(false);
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (add.isPending || slotId === null) return;
    add.mutate({ date, slotId, recipeId, servings });
  }

  if (!open) {
    return (
      <div className={styles.planThis}>
        <button
          type="button"
          className={styles.addButton}
          onClick={() => {
            setPlanned(null);
            setOpen(true);
          }}
        >
          Add to plan
        </button>
        {planned && (
          <p className={styles.confirmation} role="status">
            Planned for {planned} ({servings} servings). <Link to="/plan">Open the plan</Link>
          </p>
        )}
      </div>
    );
  }

  const days = Array.from({ length: DAYS_AHEAD }, (_, i) => addDays(today, i));
  return (
    <form className={styles.planForm} onSubmit={submit} aria-label="Add to plan">
      <label>
        Day
        <select value={date} onChange={(e) => setDate(e.target.value)}>
          {days.map((d) => (
            <option key={d} value={d}>
              {dayLabel(d, today)}
            </option>
          ))}
        </select>
      </label>
      <label>
        Meal
        <select
          value={slotId ?? ''}
          onChange={(e) => setPicked(e.target.value)}
          disabled={shown.length === 0}
        >
          {shown.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      {slotList.isLoading && (
        <p className={styles.confirmation} role="status">
          Loading your meal slots…
        </p>
      )}
      {slotList.isError && (
        <p className={styles.error} role="alert">
          Couldn’t load your meal slots. Please try again.
        </p>
      )}
      <div className={styles.confirmActions}>
        <button type="button" className={styles.secondaryButton} onClick={() => setOpen(false)}>
          Cancel
        </button>
        <button
          type="submit"
          className={styles.addButton}
          disabled={add.isPending || slotId === null}
        >
          Plan {servings} servings
        </button>
      </div>
      {add.isError && (
        <p className={styles.error} role="alert">
          Couldn’t add this to the plan. Please try again.
        </p>
      )}
    </form>
  );
}
