import type { AllergenHit } from '@hearth/shared';
import styles from './AllergenBadges.module.css';

/**
 * Allergen warnings (D66): "Shellfish" in alarm colours for an allergen to avoid, "Check: corn"
 * in flag colours for one that matters in larger amounts. Words, not colour alone, so a warning
 * reads in a bright kitchen and to a screen reader.
 */
export function AllergenBadges({ hits }: { hits: readonly AllergenHit[] | undefined }) {
  if (!hits || hits.length === 0) return null;
  return (
    <span className={styles.badges}>
      {hits.map((hit) => (
        <span
          key={hit.label}
          className={hit.level === 'avoid' ? styles.avoid : styles.check}
          title={`Named by: ${hit.words.join(', ')}`}
        >
          <span aria-hidden="true">⚠ </span>
          {hit.level === 'avoid'
            ? `Contains ${hit.label.toLowerCase()}`
            : `Check ${hit.label.toLowerCase()}`}
        </span>
      ))}
    </span>
  );
}
