import { useState, type FormEvent } from 'react';
import { ALLERGENS, type AllergenKey, type AllergenLevel } from '@hearth/shared';
import { trpc } from '../lib/trpc';
import styles from './AllergenSettings.module.css';

const LEVELS: Array<{ value: AllergenLevel; label: string }> = [
  { value: 'avoid', label: 'Avoid: any amount' },
  { value: 'check', label: 'Check: larger amounts' },
];

/**
 * The allergens this household watches for in every meal (D66). Hearth warns on the plan and the
 * recipe, and never blocks: whether a dish is safe can depend on a brand or one line, which only
 * the cook can judge.
 */
export function AllergenSettings() {
  const utils = trpc.useUtils();
  const allergens = trpc.allergen.list.useQuery();
  const refresh = () => {
    void utils.allergen.invalidate();
    void utils.plan.week.invalidate();
  };
  const add = trpc.allergen.add.useMutation({ onSuccess: refresh });
  const setLevel = trpc.allergen.setLevel.useMutation({ onSuccess: refresh });
  const remove = trpc.allergen.remove.useMutation({ onSuccess: refresh });
  const addWord = trpc.allergen.addWord.useMutation({ onSuccess: refresh });
  const removeWord = trpc.allergen.removeWord.useMutation({ onSuccess: refresh });

  const [choice, setChoice] = useState('');
  const [own, setOwn] = useState('');
  const watched = allergens.data ?? [];
  const known = (Object.keys(ALLERGENS) as AllergenKey[]).filter(
    (k) => !watched.some((w) => w.key === k),
  );
  const failed =
    add.isError || setLevel.isError || remove.isError || addWord.isError || removeWord.isError;

  function addKnown(e: FormEvent) {
    e.preventDefault();
    if (choice === '') return;
    add.mutate({ key: choice, level: 'avoid' }, { onSuccess: () => setChoice('') });
  }

  function addOwn(e: FormEvent) {
    e.preventDefault();
    const label = own.trim();
    if (label === '') return;
    add.mutate({ label, level: 'avoid' }, { onSuccess: () => setOwn('') });
  }

  return (
    <section className={styles.section} aria-labelledby="allergies-title">
      <h2 id="allergies-title" className={styles.title}>
        Allergies
      </h2>
      <p className={styles.lead}>
        Hearth warns on any planned meal or recipe line that names one of these. It never stops you
        planning: a different brand or one swapped line can make a dish safe.
      </p>
      {allergens.isError && (
        <p className={styles.error} role="alert">
          Couldn’t load your allergies, so meals are not being checked. Please try again.
        </p>
      )}

      {watched.length > 0 && (
        <ul className={styles.list}>
          {watched.map((a) => (
            <li key={a.id} className={styles.allergen}>
              <div className={styles.row}>
                <span className={styles.name}>{a.label}</span>
                <select
                  aria-label={`How ${a.label} affects you`}
                  value={a.level}
                  onChange={(e) =>
                    setLevel.mutate({ id: a.id, level: e.target.value as AllergenLevel })
                  }
                >
                  {LEVELS.map((l) => (
                    <option key={l.value} value={l.value}>
                      {l.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className={styles.textButton}
                  onClick={() => remove.mutate({ id: a.id })}
                  aria-label={`Stop watching for ${a.label}`}
                >
                  Remove
                </button>
              </div>
              <AllergenWords
                label={a.label}
                known={a.key !== null}
                words={a.words}
                onAdd={(word) => addWord.mutate({ allergenId: a.id, word })}
                onRemove={(id) => removeWord.mutate({ id })}
              />
            </li>
          ))}
        </ul>
      )}

      <form className={styles.row} onSubmit={addKnown}>
        <label className={styles.field}>
          Add an allergy
          <select value={choice} onChange={(e) => setChoice(e.target.value)}>
            <option value="">Choose…</option>
            {known.map((k) => (
              <option key={k} value={k}>
                {ALLERGENS[k].label}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className={styles.button} disabled={choice === '' || add.isPending}>
          Add
        </button>
      </form>
      <form className={styles.row} onSubmit={addOwn}>
        <label className={styles.field}>
          Or one Hearth doesn’t list
          <input value={own} maxLength={40} onChange={(e) => setOwn(e.target.value)} />
        </label>
        <button type="submit" className={styles.button} disabled={!own.trim() || add.isPending}>
          Add
        </button>
      </form>
      {failed && (
        <p className={styles.error} role="alert">
          Couldn’t save that. Please try again.
        </p>
      )}
    </section>
  );
}

/** The household's own words for one allergen, such as a label ingredient Hearth doesn't know. */
function AllergenWords({
  label,
  known,
  words,
  onAdd,
  onRemove,
}: {
  label: string;
  known: boolean;
  words: Array<{ id: string; word: string }>;
  onAdd: (word: string) => void;
  onRemove: (id: string) => void;
}) {
  const [word, setWord] = useState('');
  return (
    <div className={styles.words}>
      <p className={styles.hint}>
        {known
          ? `Hearth knows the usual words for ${label}. Add any others you look for on labels.`
          : `Add the words that name ${label} in a recipe. Hearth can only find it by these.`}
      </p>
      {words.length > 0 && (
        <ul className={styles.wordList}>
          {words.map((w) => (
            <li key={w.id}>
              {w.word}
              <button
                type="button"
                className={styles.textButton}
                onClick={() => onRemove(w.id)}
                aria-label={`Remove ${w.word} from ${label}`}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className={styles.row}
        onSubmit={(e) => {
          e.preventDefault();
          if (!word.trim()) return;
          onAdd(word.trim());
          setWord('');
        }}
      >
        <label className={styles.field}>
          A word for {label}
          <input value={word} maxLength={60} onChange={(e) => setWord(e.target.value)} />
        </label>
        <button type="submit" className={styles.button} disabled={!word.trim()}>
          Add word
        </button>
      </form>
    </div>
  );
}
