import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import {
  ALLERGENS,
  allergenWordProblem,
  findAllergens,
  isAllergenKey,
  type AllergenHit,
  type AllergenKey,
  type AllergenLevel,
  type AllergenToFind,
} from '@hearth/shared';
import {
  food,
  householdAllergen,
  householdAllergenWord,
  recipe,
  recipeIngredient,
} from '../db/schema';
import { withHousehold, type Tx } from './tenant';

/** A household allergen as the settings screen shows it. */
export interface HouseholdAllergen {
  id: string;
  key: string | null;
  label: string;
  level: AllergenLevel;
  words: Array<{ id: string; word: string }>;
}

// ── Settings ────────────────────────────────────────────────────────────────

export async function listAllergens(householdId: string): Promise<HouseholdAllergen[]> {
  return withHousehold(householdId, (tx) => allergensTx(tx, householdId));
}

async function allergensTx(tx: Tx, householdId: string): Promise<HouseholdAllergen[]> {
  const rows = await tx
    .select()
    .from(householdAllergen)
    .where(eq(householdAllergen.householdId, householdId))
    .orderBy(asc(sql`lower(${householdAllergen.label})`));
  const words = await tx
    .select()
    .from(householdAllergenWord)
    .where(eq(householdAllergenWord.householdId, householdId))
    .orderBy(asc(householdAllergenWord.word));
  return rows.map((r) => ({
    id: r.id,
    key: r.allergenKey,
    label: r.label,
    level: r.level,
    words: words.filter((w) => w.allergenId === r.id).map((w) => ({ id: w.id, word: w.word })),
  }));
}

// Watch for an allergen Hearth knows (`key`) or one the household names itself (`label`, which
// then needs words of its own to match anything). See below for adding one already watched.
export async function addAllergen(
  householdId: string,
  input: { key: string; level: AllergenLevel } | { label: string; level: AllergenLevel },
): Promise<void> {
  let key: string | null = null;
  let label: string;
  if ('key' in input) {
    if (!isAllergenKey(input.key)) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: 'Unknown allergen' });
    }
    key = input.key;
    label = ALLERGENS[input.key].label;
  } else {
    label = input.label
      .split(' ')
      .filter((w) => w !== '')
      .join(' ');
    // "Corn" typed by hand is Hearth's corn, with all its words, not an empty one of the same name.
    const same = (Object.keys(ALLERGENS) as AllergenKey[]).find(
      (k) => ALLERGENS[k].label.toLowerCase() === label.toLowerCase(),
    );
    if (same) {
      key = same;
      label = ALLERGENS[same].label;
    }
  }
  // Adding one already watched never weakens it: "avoid" wins over "check", and the household's
  // own row of the same name takes Hearth's words.
  await withHousehold(householdId, async (tx) => {
    const [existing] = await tx
      .select()
      .from(householdAllergen)
      .where(
        and(
          eq(householdAllergen.householdId, householdId),
          sql`lower(${householdAllergen.label}) = lower(${label})`,
        ),
      )
      .for('update');
    if (!existing) {
      await tx
        .insert(householdAllergen)
        .values({ householdId, allergenKey: key, label, level: input.level })
        .onConflictDoNothing();
      return;
    }
    await tx
      .update(householdAllergen)
      .set({
        allergenKey: existing.allergenKey ?? key,
        level: existing.level === 'avoid' || input.level === 'avoid' ? 'avoid' : 'check',
      })
      .where(
        and(eq(householdAllergen.householdId, householdId), eq(householdAllergen.id, existing.id)),
      );
  });
}

async function ownAllergen(tx: Tx, householdId: string, id: string) {
  const [row] = await tx
    .select({ id: householdAllergen.id })
    .from(householdAllergen)
    .where(and(eq(householdAllergen.householdId, householdId), eq(householdAllergen.id, id)));
  if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: 'Allergen not found' });
}

export async function setAllergenLevel(
  householdId: string,
  id: string,
  level: AllergenLevel,
): Promise<void> {
  await withHousehold(householdId, async (tx) => {
    await ownAllergen(tx, householdId, id);
    await tx
      .update(householdAllergen)
      .set({ level })
      .where(and(eq(householdAllergen.householdId, householdId), eq(householdAllergen.id, id)));
  });
}

export async function removeAllergen(householdId: string, id: string): Promise<boolean> {
  return withHousehold(householdId, async (tx) => {
    const deleted = await tx
      .delete(householdAllergen)
      .where(and(eq(householdAllergen.householdId, householdId), eq(householdAllergen.id, id)))
      .returning({ id: householdAllergen.id });
    return deleted.length > 0;
  });
}

export async function addAllergenWord(
  householdId: string,
  allergenId: string,
  word: string,
): Promise<void> {
  // A word that could never match is refused with the reason, never kept to look watched.
  const problem = allergenWordProblem(word);
  if (problem !== null) throw new TRPCError({ code: 'BAD_REQUEST', message: problem });
  const clean = word
    .toLowerCase()
    .split(' ')
    .filter((w) => w !== '')
    .join(' ');
  await withHousehold(householdId, async (tx) => {
    await ownAllergen(tx, householdId, allergenId);
    await tx
      .insert(householdAllergenWord)
      .values({ householdId, allergenId, word: clean })
      .onConflictDoNothing();
  });
}

export async function removeAllergenWord(householdId: string, id: string): Promise<boolean> {
  return withHousehold(householdId, async (tx) => {
    const deleted = await tx
      .delete(householdAllergenWord)
      .where(
        and(eq(householdAllergenWord.householdId, householdId), eq(householdAllergenWord.id, id)),
      )
      .returning({ id: householdAllergenWord.id });
    return deleted.length > 0;
  });
}

// ── Matching ────────────────────────────────────────────────────────────────

// What to look for in this household's meals.
export async function householdAllergensTx(tx: Tx, householdId: string): Promise<AllergenToFind[]> {
  return (await allergensTx(tx, householdId)).map((a) => ({
    label: a.label,
    level: a.level,
    key: a.key,
    // The household's own allergen is found by its name too, so "Mustard" matches "mustard".
    words: [...a.words.map((w) => w.word), ...(a.key === null ? [a.label] : [])],
  }));
}

/** One recipe line with the allergens found in it, and in what it links to. */
export interface LineAllergens {
  ingredientId: string;
  hits: AllergenHit[];
}

// Hits from several places, one per allergen and level, their words gathered.
function mergeHits(lists: ReadonlyArray<readonly AllergenHit[]>): AllergenHit[] {
  const merged = new Map<string, AllergenHit>();
  for (const hits of lists) {
    for (const hit of hits) {
      const key = `${hit.label}|${hit.level}|${hit.unchecked ? 'u' : ''}`;
      const seen = merged.get(key);
      if (!seen) merged.set(key, { ...hit, words: [...hit.words] });
      else for (const w of hit.words) if (!seen.words.includes(w)) seen.words.push(w);
    }
  }
  return [...merged.values()];
}

/**
 * Allergens in recipes, worked out once per recipe for the whole request (D66). A line's hits
 * are those in its raw text, its food's name and its note, each read on its own so no phrase is
 * made across them, plus every hit in the recipe it links to, followed all the way down. A
 * recipe already being read up the chain (a loop) adds nothing more. Each recipe costs one query
 * however many lines link it, so there is no budget to run out and no line left unread.
 */
class AllergenReader {
  private readonly lines = new Map<string, LineAllergens[]>();

  constructor(
    private readonly tx: Tx,
    private readonly householdId: string,
    private readonly allergens: readonly AllergenToFind[],
  ) {}

  async recipeLines(
    recipeId: string,
    path: ReadonlySet<string> = new Set(),
  ): Promise<LineAllergens[]> {
    const done = this.lines.get(recipeId);
    if (done) return done;
    const rows = await this.tx
      .select({
        id: recipeIngredient.id,
        rawText: recipeIngredient.rawText,
        note: recipeIngredient.note,
        linkedRecipeId: recipeIngredient.linkedRecipeId,
        foodName: food.name,
      })
      .from(recipeIngredient)
      .leftJoin(food, eq(food.id, recipeIngredient.foodId))
      .where(
        and(
          eq(recipeIngredient.householdId, this.householdId),
          eq(recipeIngredient.recipeId, recipeId),
        ),
      )
      .orderBy(asc(recipeIngredient.position));
    const next = new Set(path).add(recipeId);
    const out: LineAllergens[] = [];
    let cutByLoop = false;
    for (const row of rows) {
      const own = [row.rawText, row.foodName ?? '', row.note ?? ''].map((part) =>
        findAllergens(part, this.allergens),
      );
      let linked: AllergenHit[] = [];
      if (row.linkedRecipeId !== null) {
        if (next.has(row.linkedRecipeId)) cutByLoop = true;
        else linked = await this.recipeHits(row.linkedRecipeId, next);
      }
      out.push({ ingredientId: row.id, hits: mergeHits([...own, linked]) });
    }
    // Kept for reuse unless a loop cut it short here; from elsewhere it may see more.
    if (!cutByLoop) this.lines.set(recipeId, out);
    return out;
  }

  async recipeHits(
    recipeId: string,
    path: ReadonlySet<string> = new Set(),
  ): Promise<AllergenHit[]> {
    return mergeHits((await this.recipeLines(recipeId, path)).map((l) => l.hits));
  }
}

// Allergens Hearth can look for, and a warning for each it cannot (a key it no longer knows),
// given once per recipe rather than on every line (D66: never a silent "none").
function splitCheckable(allergens: readonly AllergenToFind[]): {
  checkable: AllergenToFind[];
  unchecked: AllergenHit[];
} {
  const checkable: AllergenToFind[] = [];
  const unchecked: AllergenHit[] = [];
  for (const a of allergens) {
    if (a.key !== null && !isAllergenKey(a.key)) {
      unchecked.push({ label: a.label, level: a.level, words: [], unchecked: true });
    } else checkable.push(a);
  }
  return { checkable, unchecked };
}

/** A recipe's lines with the allergens in them, and the allergens that could not be checked. */
export interface RecipeAllergens {
  lines: LineAllergens[];
  unchecked: AllergenHit[];
}

// Each line of a recipe with the household allergens found in it (D66), linked recipes followed.
export async function recipeAllergensTx(
  tx: Tx,
  householdId: string,
  recipeId: string,
  allergens: readonly AllergenToFind[],
): Promise<RecipeAllergens> {
  const { checkable, unchecked } = splitCheckable(allergens);
  if (checkable.length === 0) return { lines: [], unchecked };
  const lines = await new AllergenReader(tx, householdId, checkable).recipeLines(recipeId);
  return { lines: lines.filter((l) => l.hits.length > 0), unchecked };
}

export async function recipeAllergens(
  householdId: string,
  recipeId: string,
): Promise<RecipeAllergens> {
  return withHousehold(householdId, async (tx) => {
    const [own] = await tx
      .select({ id: recipe.id })
      .from(recipe)
      .where(and(eq(recipe.householdId, householdId), eq(recipe.id, recipeId)));
    if (!own) throw new TRPCError({ code: 'NOT_FOUND', message: 'Recipe not found' });
    return recipeAllergensTx(
      tx,
      householdId,
      recipeId,
      await householdAllergensTx(tx, householdId),
    );
  });
}

// The allergens in each of several recipes, merged across their lines: what a plan slot warns of.
export async function recipesAllergensTx(
  tx: Tx,
  householdId: string,
  recipeIds: readonly string[],
): Promise<Map<string, AllergenHit[]>> {
  const out = new Map<string, AllergenHit[]>();
  const unique = [...new Set(recipeIds)];
  if (unique.length === 0) return out;
  const allergens = await householdAllergensTx(tx, householdId);
  if (allergens.length === 0) return out;
  const { checkable, unchecked } = splitCheckable(allergens);
  const owned = await tx
    .select({ id: recipe.id })
    .from(recipe)
    .where(and(eq(recipe.householdId, householdId), inArray(recipe.id, unique)));
  const reader = new AllergenReader(tx, householdId, checkable);
  for (const { id } of owned) {
    out.set(id, [...(checkable.length > 0 ? await reader.recipeHits(id) : []), ...unchecked]);
  }
  return out;
}
