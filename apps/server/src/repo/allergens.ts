import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import {
  ALLERGENS,
  allergenKeyForName,
  allergenWordProblem,
  findAllergens,
  isAllergenKey,
  type AllergenHit,
  type AllergenLevel,
  type AllergenWordLevel,
  type AllergenToFind,
} from '@hearth/shared';
import {
  food,
  foodLabelCheck,
  mealPlanEntry,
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
  /** The household's words; `level` null means the allergen's own. */
  words: Array<{ id: string; word: string; level: AllergenWordLevel | null }>;
}

// ── Settings ────────────────────────────────────────────────────────────────

// Any change to what the household watches for opens every folded warning again (D79): a cook
// who removed an allergen and added it back has not read the warning since.
async function reopenWarningsTx(tx: Tx, householdId: string): Promise<void> {
  await tx
    .update(mealPlanEntry)
    .set({ allergensCheckedKey: null })
    .where(
      and(
        eq(mealPlanEntry.householdId, householdId),
        sql`${mealPlanEntry.allergensCheckedKey} is not null`,
      ),
    );
}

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
    words: words
      .filter((w) => w.allergenId === r.id)
      .map((w) => ({ id: w.id, word: w.word, level: w.level })),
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
    // "Corn" or "Tree nuts" typed by hand is Hearth's allergen, with all its words.
    const same = allergenKeyForName(label);
    if (same) {
      key = same;
      label = ALLERGENS[same].label;
    }
  }
  // Adding one already watched never weakens it: "avoid" wins over "check", and the household's
  // own row of the same name takes Hearth's words. One statement, so two adds at once cannot
  // leave the weaker level behind.
  await withHousehold(householdId, async (tx) => {
    await reopenWarningsTx(tx, householdId);
    await tx.execute(sql`
      insert into household_allergen (household_id, allergen_key, label, level)
      values (${householdId}, ${key}, ${label}, ${input.level})
      on conflict (household_id, lower(label)) do update set
        allergen_key = coalesce(household_allergen.allergen_key, excluded.allergen_key),
        level = case
          when household_allergen.level = 'avoid' or excluded.level = 'avoid' then 'avoid'::allergen_level
          else 'check'::allergen_level
        end
    `);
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
    await reopenWarningsTx(tx, householdId);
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
    if (deleted.length > 0) await reopenWarningsTx(tx, householdId);
    return deleted.length > 0;
  });
}

export async function addAllergenWord(
  householdId: string,
  allergenId: string,
  word: string,
  level: AllergenWordLevel | null = null,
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
    await reopenWarningsTx(tx, householdId);
    await tx
      .insert(householdAllergenWord)
      .values({ householdId, allergenId, word: clean, level })
      // Added again: a new level replaces the old, but adding it with no level keeps the one it
      // has, so a word set to avoid is never lowered by an add that didn't mean to.
      .onConflictDoUpdate({
        target: [householdAllergenWord.allergenId, householdAllergenWord.word],
        set: { level: sql`coalesce(excluded.level, ${householdAllergenWord.level})` },
      });
  });
}

// A word's own level, or null for the allergen's.
export async function setAllergenWordLevel(
  householdId: string,
  id: string,
  level: AllergenWordLevel | null,
): Promise<boolean> {
  return withHousehold(householdId, async (tx) => {
    const updated = await tx
      .update(householdAllergenWord)
      .set({ level })
      .where(
        and(eq(householdAllergenWord.householdId, householdId), eq(householdAllergenWord.id, id)),
      )
      .returning({ id: householdAllergenWord.id });
    if (updated.length > 0) await reopenWarningsTx(tx, householdId);
    return updated.length > 0;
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
    if (deleted.length > 0) await reopenWarningsTx(tx, householdId);
    return deleted.length > 0;
  });
}

// ── Matching ────────────────────────────────────────────────────────────────

// What to look for in this household's meals.
export async function householdAllergensTx(tx: Tx, householdId: string): Promise<AllergenToFind[]> {
  return toFind(await allergensTx(tx, householdId));
}

function toFind(watched: readonly HouseholdAllergen[]): AllergenToFind[] {
  return watched.map((a) => ({
    label: a.label,
    level: a.level,
    key: a.key,
    // The household's own allergen is found by its name too, so "Mustard" matches "mustard".
    words: [
      ...a.words.filter((w) => w.level === null).map((w) => w.word),
      ...(a.key === null && allergenWordProblem(a.label) === null ? [a.label] : []),
    ],
    wordLevels: Object.fromEntries(
      a.words.filter((w) => w.level !== null).map((w) => [w.word, w.level!]),
    ),
  }));
}

/** One recipe line with the allergens found in it, and in what it links to. */
export interface LineAllergens {
  ingredientId: string;
  hits: AllergenHit[];
}

// Hits from several places, one per allergen, at the strictest level found, words gathered. An
// allergen Hearth could not check stays its own entry.
function mergeHits(lists: ReadonlyArray<readonly AllergenHit[]>): AllergenHit[] {
  const merged = new Map<string, AllergenHit>();
  for (const hits of lists) {
    for (const hit of hits) {
      const key = `${hit.label}|${hit.unchecked ? 'u' : ''}`;
      const seen = merged.get(key);
      if (!seen) {
        merged.set(key, { ...hit, words: [...hit.words] });
        continue;
      }
      if (hit.level === 'avoid') seen.level = 'avoid';
      for (const w of hit.words) if (!seen.words.includes(w)) seen.words.push(w);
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
interface LineRow {
  id: string;
  rawText: string;
  note: string | null;
  linkedRecipeId: string | null;
  foodName: string | null;
}

class AllergenReader {
  private readonly lines = new Map<string, LineAllergens[]>();
  // Every line of the household, by recipe, once `prefetchAll` has read them in one query.
  private all: Map<string, LineRow[]> | null = null;

  constructor(
    private readonly tx: Tx,
    private readonly householdId: string,
    private readonly allergens: readonly AllergenToFind[],
  ) {}

  /** Read every line of the household at once, for a question about the whole library. */
  async prefetchAll(): Promise<void> {
    const rows = await this.lineQuery()
      .where(eq(recipeIngredient.householdId, this.householdId))
      .orderBy(asc(recipeIngredient.recipeId), asc(recipeIngredient.position));
    const all = new Map<string, LineRow[]>();
    for (const { recipeId, ...row } of rows) {
      const list = all.get(recipeId);
      if (list) list.push(row);
      else all.set(recipeId, [row]);
    }
    this.all = all;
  }

  private lineQuery() {
    return this.tx
      .select({
        recipeId: recipeIngredient.recipeId,
        id: recipeIngredient.id,
        rawText: recipeIngredient.rawText,
        note: recipeIngredient.note,
        linkedRecipeId: recipeIngredient.linkedRecipeId,
        foodName: food.name,
      })
      .from(recipeIngredient)
      .leftJoin(food, eq(food.id, recipeIngredient.foodId))
      .$dynamic();
  }

  async recipeLines(recipeId: string): Promise<LineAllergens[]> {
    return (await this.read(recipeId, new Set())).lines;
  }

  async recipeHits(recipeId: string): Promise<AllergenHit[]> {
    return mergeHits((await this.recipeLines(recipeId)).map((l) => l.hits));
  }

  /**
   * A recipe's lines, and the recipes up the path that a loop cut short while reading it. A
   * result is kept only when nothing outside the recipe itself was cut: read from another
   * place, it would see those recipes' lines too.
   */
  private async read(
    recipeId: string,
    path: ReadonlySet<string>,
  ): Promise<{ lines: LineAllergens[]; cuts: Set<string> }> {
    const done = this.lines.get(recipeId);
    if (done) return { lines: done, cuts: new Set() };
    const rows: LineRow[] = this.all
      ? (this.all.get(recipeId) ?? [])
      : await this.lineQuery()
          .where(
            and(
              eq(recipeIngredient.householdId, this.householdId),
              eq(recipeIngredient.recipeId, recipeId),
            ),
          )
          .orderBy(asc(recipeIngredient.position));
    const next = new Set(path).add(recipeId);
    const lines: LineAllergens[] = [];
    const cuts = new Set<string>();
    for (const row of rows) {
      const own = [row.rawText, row.foodName ?? '', row.note ?? ''].map((part) =>
        findAllergens(part, this.allergens),
      );
      let linked: AllergenHit[] = [];
      const target = row.linkedRecipeId;
      if (target !== null) {
        if (next.has(target)) cuts.add(target);
        else {
          const inner = await this.read(target, next);
          linked = mergeHits(inner.lines.map((l) => l.hits));
          for (const c of inner.cuts) cuts.add(c);
        }
      }
      lines.push({ ingredientId: row.id, hits: mergeHits([...own, linked]) });
    }
    cuts.delete(recipeId);
    if (cuts.size === 0) this.lines.set(recipeId, lines);
    return { lines, cuts };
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
    // A key Hearth no longer knows, or the household's own allergen with nothing it could match
    // (a name no word can be made of, and no words of its own): either would read as "none".
    const unknown = a.key !== null && !isAllergenKey(a.key);
    const wordless =
      a.key === null &&
      a.words.length === 0 &&
      Object.values(a.wordLevels ?? {}).every((level) => level === 'ignore');
    if (unknown || wordless) {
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

/**
 * The household's recipes with no allergen at either level: all that "Pick another recipe"
 * offers (D66). An allowlist, so a recipe this answer has not seen is never offered as safe.
 * Every line is read in one query. `unchecked` says an allergen could not be looked for, which
 * leaves no recipe to offer, so the picker can say why.
 */
export async function allergenFreeRecipes(
  householdId: string,
): Promise<{ ids: string[]; unchecked: boolean }> {
  return withHousehold(householdId, async (tx) => {
    const ids = (
      await tx.select({ id: recipe.id }).from(recipe).where(eq(recipe.householdId, householdId))
    ).map((r) => r.id);
    const allergens = await householdAllergensTx(tx, householdId);
    if (allergens.length === 0) return { ids, unchecked: false };
    const { checkable, unchecked } = splitCheckable(allergens);
    if (unchecked.length > 0) return { ids: [], unchecked: true };
    const reader = new AllergenReader(tx, householdId, checkable);
    await reader.prefetchAll();
    const free: string[] = [];
    for (const id of ids) if ((await reader.recipeHits(id)).length === 0) free.push(id);
    return { ids: free, unchecked: false };
  });
}

// ── Read the label (D80) ────────────────────────────────────────────────────

/** A food in a recipe that names an allergen, and whether its label is checked for each. */
export interface LabelFood {
  foodId: string;
  name: string;
  allergens: Array<{ allergenId: string; label: string; level: AllergenLevel; checked: boolean }>;
}

/**
 * The foods in a recipe, linked recipes followed, that name a household allergen: what "Read the
 * label" offers to remember (D80). A matching line with no food is returned as its text, since
 * there is nothing to remember it on. An allergen that cannot be checked has no food to name.
 */
/** The household allergens Hearth can look for, as the matcher takes them. */
export async function checkableAllergensTx(tx: Tx, householdId: string): Promise<AllergenToFind[]> {
  return splitCheckable(await householdAllergensTx(tx, householdId)).checkable;
}

/** A recipe line, in the recipe or one it links to, that names a household allergen. */
export interface MatchingLine {
  ingredientId: string;
  recipeId: string;
  rawText: string;
  foodId: string | null;
  foodName: string | null;
  allergens: Array<{
    allergenId: string;
    key: string | null;
    label: string;
    level: AllergenLevel;
  }>;
}

/**
 * Every line of a recipe, linked recipes followed (each read once, loops included), that names
 * a household allergen at either level, with the allergen rows it names. One read of the
 * allergens feeds both the matcher and the label-to-row map, so every hit finds its row.
 * `unchecked` names allergens Hearth cannot look for, which no line can be said to be free of.
 * NOT_FOUND for a recipe that is not the household's.
 */
export async function matchingLinesTx(
  tx: Tx,
  householdId: string,
  recipeId: string,
): Promise<{ lines: MatchingLine[]; unchecked: string[] }> {
  const [own] = await tx
    .select({ id: recipe.id })
    .from(recipe)
    .where(and(eq(recipe.householdId, householdId), eq(recipe.id, recipeId)));
  if (!own) throw new TRPCError({ code: 'NOT_FOUND', message: 'Recipe not found' });
  const watched = await allergensTx(tx, householdId);
  const { checkable, unchecked: notChecked } = splitCheckable(toFind(watched));
  const unchecked = notChecked.map((h) => h.label);
  const byLabel = new Map(watched.map((a) => [a.label.toLowerCase(), a]));
  const lines: MatchingLine[] = [];
  if (checkable.length === 0) return { lines, unchecked };

  const seen = new Set<string>();
  let next = [recipeId];
  while (next.length > 0) {
    for (const id of next) seen.add(id);
    const rows = await tx
      .select({
        ingredientId: recipeIngredient.id,
        recipeId: recipeIngredient.recipeId,
        foodId: recipeIngredient.foodId,
        foodName: food.name,
        rawText: recipeIngredient.rawText,
        note: recipeIngredient.note,
        linkedRecipeId: recipeIngredient.linkedRecipeId,
      })
      .from(recipeIngredient)
      .leftJoin(food, eq(food.id, recipeIngredient.foodId))
      .where(
        and(
          eq(recipeIngredient.householdId, householdId),
          inArray(recipeIngredient.recipeId, next),
        ),
      )
      .orderBy(asc(recipeIngredient.recipeId), asc(recipeIngredient.position));
    next = [];
    for (const row of rows) {
      if (row.linkedRecipeId !== null && !seen.has(row.linkedRecipeId)) {
        next.push(row.linkedRecipeId);
      }
      const hits = mergeHits(
        [row.rawText, row.foodName ?? '', row.note ?? ''].map((part) =>
          findAllergens(part, checkable),
        ),
      ).filter((h) => !h.unchecked);
      if (hits.length === 0) continue;
      const line: MatchingLine = {
        ingredientId: row.ingredientId,
        recipeId: row.recipeId,
        rawText: row.rawText,
        foodId: row.foodId,
        foodName: row.foodName,
        allergens: [],
      };
      for (const hit of hits) {
        // Cannot miss with one read; if it did, the line still counts as matching, unnamed.
        const allergen = byLabel.get(hit.label.toLowerCase());
        line.allergens.push({
          allergenId: allergen?.id ?? '',
          key: allergen?.key ?? null,
          label: hit.label,
          level: hit.level,
        });
      }
      lines.push(line);
    }
    next = [...new Set(next)];
  }
  return { lines, unchecked };
}

/**
 * The foods in a recipe, linked recipes followed, that name a household allergen: what "Read the
 * label" offers to remember (D80). A matching line with no food is returned as its text, since
 * there is nothing to remember it on. Allergens Hearth cannot look for are named, so the sheet
 * never reads as "none" for them.
 */
export async function labelFoods(
  householdId: string,
  recipeId: string,
): Promise<{ foods: LabelFood[]; unmatched: string[]; unchecked: string[] }> {
  return withHousehold(householdId, async (tx) => {
    const { lines, unchecked } = await matchingLinesTx(tx, householdId, recipeId);
    const foods = new Map<string, LabelFood>();
    const unmatched: string[] = [];
    for (const line of lines) {
      const named = line.allergens.filter((a) => a.allergenId !== '');
      if (line.foodId === null || line.foodName === null || named.length < line.allergens.length) {
        if (!unmatched.includes(line.rawText)) unmatched.push(line.rawText);
        if (line.foodId === null || line.foodName === null) continue;
      }
      let entry = foods.get(line.foodId);
      if (!entry) {
        entry = { foodId: line.foodId, name: line.foodName, allergens: [] };
        foods.set(line.foodId, entry);
      }
      for (const a of named) {
        const had = entry.allergens.find((x) => x.allergenId === a.allergenId);
        if (!had) {
          entry.allergens.push({
            allergenId: a.allergenId,
            label: a.label,
            level: a.level,
            checked: false,
          });
        } else if (a.level === 'avoid') had.level = 'avoid';
      }
    }
    const checks = await labelChecksTx(tx, householdId, [...foods.keys()]);
    for (const entry of foods.values()) {
      const ids = new Set((checks.get(entry.foodId) ?? []).map((c) => c.allergenId));
      for (const a of entry.allergens) a.checked = ids.has(a.allergenId);
    }
    return {
      foods: [...foods.values()].sort((x, y) => x.name.localeCompare(y.name)),
      unmatched,
      unchecked,
    };
  });
}

/** The allergens each food's label is checked for, by food, labels in order. */
export async function labelChecksTx(
  tx: Tx,
  householdId: string,
  foodIds: readonly string[],
): Promise<Map<string, Array<{ allergenId: string; label: string }>>> {
  const out = new Map<string, Array<{ allergenId: string; label: string }>>();
  const unique = [...new Set(foodIds)];
  if (unique.length === 0) return out;
  const rows = await tx
    .select({
      foodId: foodLabelCheck.foodId,
      allergenId: householdAllergen.id,
      label: householdAllergen.label,
    })
    .from(foodLabelCheck)
    .innerJoin(householdAllergen, eq(householdAllergen.id, foodLabelCheck.allergenId))
    .where(and(eq(foodLabelCheck.householdId, householdId), inArray(foodLabelCheck.foodId, unique)))
    .orderBy(asc(sql`lower(${householdAllergen.label})`));
  for (const r of rows) {
    const list = out.get(r.foodId);
    const item = { allergenId: r.allergenId, label: r.label };
    if (list) list.push(item);
    else out.set(r.foodId, [item]);
  }
  return out;
}

// Remember, or forget, to read this food's label for this allergen every time (D80).
export async function setLabelCheck(
  householdId: string,
  foodId: string,
  allergenId: string,
  on: boolean,
): Promise<void> {
  await withHousehold(householdId, async (tx) => {
    const [ownedFood] = await tx
      .select({ id: food.id })
      .from(food)
      .where(and(eq(food.householdId, householdId), eq(food.id, foodId)));
    if (!ownedFood) throw new TRPCError({ code: 'NOT_FOUND', message: 'Food not found' });
    await ownAllergen(tx, householdId, allergenId);
    if (on) {
      await tx
        .insert(foodLabelCheck)
        .values({ householdId, foodId, allergenId })
        .onConflictDoNothing({ target: [foodLabelCheck.foodId, foodLabelCheck.allergenId] });
    } else {
      await tx
        .delete(foodLabelCheck)
        .where(
          and(
            eq(foodLabelCheck.householdId, householdId),
            eq(foodLabelCheck.foodId, foodId),
            eq(foodLabelCheck.allergenId, allergenId),
          ),
        );
    }
  });
}
