import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import {
  ALLERGENS,
  findAllergens,
  isAllergenKey,
  type AllergenHit,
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
// then needs words of its own to match anything). Adding one already watched changes nothing.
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
  }
  await withHousehold(householdId, (tx) =>
    tx
      .insert(householdAllergen)
      .values({ householdId, allergenKey: key, label, level: input.level })
      .onConflictDoNothing(),
  );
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
    words: a.words.map((w) => w.word),
  }));
}

// How deep a chain of linked recipes is followed (pizza → dough → starter), as the list does.
const MAX_LINK_DEPTH = 5;

/** One recipe line with the allergens found in it, and in what it links to. */
export interface LineAllergens {
  ingredientId: string;
  hits: AllergenHit[];
}

// The text Hearth reads for allergens on each line of a recipe (D66): its raw text, its food's
// name and its note, and for a linked line, everything in the linked recipe, followed down.
async function lineTextsTx(
  tx: Tx,
  householdId: string,
  recipeId: string,
  path: ReadonlySet<string>,
): Promise<Array<{ ingredientId: string; text: string }>> {
  const rows = await tx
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
      and(eq(recipeIngredient.householdId, householdId), eq(recipeIngredient.recipeId, recipeId)),
    )
    .orderBy(asc(recipeIngredient.position));
  const next = new Set(path).add(recipeId);
  const out: Array<{ ingredientId: string; text: string }> = [];
  for (const row of rows) {
    // " | " keeps the parts apart, so no phrase is read across them.
    const parts = [row.rawText, row.foodName ?? '', row.note ?? ''];
    const linked = row.linkedRecipeId;
    if (linked !== null && !next.has(linked) && next.size <= MAX_LINK_DEPTH) {
      for (const inner of await lineTextsTx(tx, householdId, linked, next)) parts.push(inner.text);
    }
    out.push({ ingredientId: row.id, text: parts.join(' | ') });
  }
  return out;
}

// Each line of a recipe with the household allergens found in it (D66), linked recipes followed.
export async function recipeAllergensTx(
  tx: Tx,
  householdId: string,
  recipeId: string,
  allergens: readonly AllergenToFind[],
): Promise<LineAllergens[]> {
  if (allergens.length === 0) return [];
  const lines = await lineTextsTx(tx, householdId, recipeId, new Set());
  return lines
    .map((l) => ({ ingredientId: l.ingredientId, hits: findAllergens(l.text, allergens) }))
    .filter((l) => l.hits.length > 0);
}

export async function recipeAllergens(
  householdId: string,
  recipeId: string,
): Promise<LineAllergens[]> {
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
  const owned = await tx
    .select({ id: recipe.id })
    .from(recipe)
    .where(and(eq(recipe.householdId, householdId), inArray(recipe.id, unique)));
  for (const { id } of owned) {
    const merged = new Map<string, AllergenHit>();
    for (const line of await recipeAllergensTx(tx, householdId, id, allergens)) {
      for (const hit of line.hits) {
        const seen = merged.get(hit.label);
        if (!seen) merged.set(hit.label, { ...hit, words: [...hit.words] });
        else for (const w of hit.words) if (!seen.words.includes(w)) seen.words.push(w);
      }
    }
    out.set(id, [...merged.values()]);
  }
  return out;
}
