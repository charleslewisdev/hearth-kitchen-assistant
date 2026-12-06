import type { AllergenHit } from '@hearth/shared';
import styles from './AllergenBadges.module.css';

/** "Contains shellfish (shrimp)" or "Check corn (cornstarch)": the warning, and what named it. */
export function allergenText(hit: AllergenHit): string {
  const what = hit.label.toLowerCase();
  if (hit.unchecked) return `Couldn’t check for ${what}`;
  const named = hit.words.join(', ');
  return `${hit.level === 'avoid' ? 'Contains' : 'Check'} ${what}${named ? ` (${named})` : ''}`;
}

/**
 * Allergen warnings (D66): red for an allergen to avoid, flag colours for one that matters in
 * larger amounts. Words, not colour alone, with the word that named it, so a warning reads in a
 * bright kitchen, on a phone and to a screen reader.
 */
export function AllergenBadges({ hits }: { hits: readonly AllergenHit[] | undefined }) {
  if (!hits || hits.length === 0) return null;
  return (
    <span className={styles.badges}>
      {hits.map((hit, i) => (
        <span
          key={`${hit.label}-${i}`}
          className={hit.level === 'avoid' || hit.unchecked ? styles.avoid : styles.check}
        >
          <span aria-hidden="true">⚠ </span>
          {allergenText(hit)}
        </span>
      ))}
    </span>
  );
}

/**
 * The whole recipe's allergens, above its ingredients and steps, so the warning is in view on
 * either pane however far down the matching line is. Says so plainly when the check could not
 * run: no warning must never look like no allergens.
 */
export function AllergenSummary({
  hits,
  failed,
  pending = false,
}: {
  hits: readonly AllergenHit[];
  failed: boolean;
  /** Still looking, or waiting for a signal: not yet "nothing found". */
  pending?: boolean;
}) {
  if (failed) {
    return (
      <p className={styles.failed} role="alert">
        <span aria-hidden="true">⚠ </span>
        Couldn’t check this recipe for your allergies. Check the ingredients yourself.
      </p>
    );
  }
  if (pending) {
    return (
      <p className={styles.pending} role="status">
        Checking for your allergies…
      </p>
    );
  }
  if (hits.length === 0) return null;
  return (
    <div
      className={hits.some((h) => h.level === 'avoid') ? styles.summaryAvoid : styles.summaryCheck}
      role="note"
      aria-label="Allergy warning"
    >
      <AllergenBadges hits={hits} />
    </div>
  );
}

/** Merge each line's hits into one per allergen, words gathered, at the strictest level. */
export function mergeHits(lists: ReadonlyArray<readonly AllergenHit[]>): AllergenHit[] {
  const merged = new Map<string, AllergenHit>();
  for (const hits of lists) {
    for (const hit of hits) {
      const key = `${hit.label}|${hit.unchecked ? 'u' : ''}`;
      const seen = merged.get(key);
      if (!seen) {
        merged.set(key, { ...hit, words: [...hit.words] });
        continue;
      }
      // One badge per allergen, at the strictest level any line gave it.
      if (hit.level === 'avoid') seen.level = 'avoid';
      for (const w of hit.words) if (!seen.words.includes(w)) seen.words.push(w);
    }
  }
  return [...merged.values()];
}
