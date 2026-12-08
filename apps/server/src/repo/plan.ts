import { createHash } from 'node:crypto';
import { and, asc, eq, gte, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { addDays, DAYS_PER_WEEK, findAllergens, weekStartFor } from '@hearth/shared';
import {
  householdSettings,
  mealPlanEntry,
  planEntrySwap,
  recipe,
  recipeIngredient,
  shoppingListItem,
} from '../db/schema';
import { withHousehold, type Tx } from './tenant';
import { checkableAllergensTx, recipesAllergensTx } from './allergens';
import type { AllergenHit } from '@hearth/shared';

import { ownSlotTx, slotsTx, type MealSlot } from './slots';
import {
  addCandidatesTx,
  addRunningLowTx,
  entryListCandidates,
  subtractFromListTx,
  type Candidate,
} from './shopping';

// One planned meal as the Plan screen needs it: the entry, plus enough of its recipe to name it,
// link to it and show the serving count it was written for.
export interface PlanEntry {
  id: string;
  date: string;
  // The household's meal slot it is planned in (D67).
  slotId: string;
  servings: number;
  onList: boolean;
  // The servings the shopping list holds amounts for; null until Build shopping list adds it.
  listServings: number | null;
  recipe: { id: string; slug: string; title: string; servings: number };
  // The household allergens found in the recipe, linked recipes followed (D66); a warning.
  allergens: AllergenHit[];
  // Names this warning as it stands; null when there is none. "I've checked" sends it back.
  allergenKey: string | null;
  // The cook said "I've checked" to this very warning: the planner folds it, never hides it.
  allergensChecked: boolean;
  // Recipe lines made with something else on this meal (D81); substitute null: not picked yet.
  swaps: Array<{
    ingredientId: string;
    original: string;
    substitute: string | null;
    // Household allergens the substitute itself names: the swap is no safer than the original.
    substituteAllergens: string[];
  }>;
}

/**
 * A plan entry's allergen warning, named so that any change the cook should look at again gives
 * another name: the recipe (and its last edit), the day and meal it is planned for, and every
 * allergen found with its level and words. Servings are left out: they change how much, not
 * what. Null when nothing warns.
 */
export function allergenKey(
  entry: { recipeId: string; recipeUpdatedAt: Date; date: string; slotId: string },
  hits: readonly AllergenHit[],
): string | null {
  if (hits.length === 0) return null;
  const named = hits
    .map((h) => [h.label, h.level, h.unchecked ? 1 : 0, [...h.words].sort()] as const)
    .sort((x, y) => (x[0] === y[0] ? x[2] - y[2] : x[0] < y[0] ? -1 : 1));
  return createHash('sha256')
    .update(
      JSON.stringify([
        entry.recipeId,
        entry.recipeUpdatedAt.toISOString(),
        entry.date,
        entry.slotId,
        named,
      ]),
    )
    .digest('base64url');
}

export interface PlanWeek {
  start: string;
  weekStart: number;
  // Every slot, hidden ones too: a hidden slot still shows on a day that holds a meal in it.
  slots: MealSlot[];
  entries: PlanEntry[];
}

export interface NewEntry {
  date: string;
  slotId: string;
  recipeId: string;
  servings: number;
}

export interface EntryPatch {
  date?: string;
  slotId?: string;
  servings?: number;
}

// Defaults for a household with no settings row (D45).
const DEFAULT_WEEK_START = 0;

async function weekStartTx(tx: Tx, householdId: string): Promise<number> {
  const [row] = await tx
    .select({ weekStart: householdSettings.weekStart })
    .from(householdSettings)
    .where(eq(householdSettings.householdId, householdId));
  return row?.weekStart ?? DEFAULT_WEEK_START;
}

// The entries whose day falls in [start, start + 7), joined to their recipes, in the order the
// screen lays them out: by day, then by when they were added, so a slot keeps its order.
async function entriesTx(tx: Tx, householdId: string, start: string, id?: string) {
  const rows = await tx
    .select({
      id: mealPlanEntry.id,
      date: mealPlanEntry.planDate,
      slotId: mealPlanEntry.slotId,
      servings: mealPlanEntry.servings,
      addedToListAt: mealPlanEntry.addedToListAt,
      listServings: mealPlanEntry.listServings,
      checkedKey: mealPlanEntry.allergensCheckedKey,
      recipeId: recipe.id,
      recipeUpdatedAt: recipe.updatedAt,
      slug: recipe.slug,
      title: recipe.title,
      recipeServings: recipe.servings,
    })
    .from(mealPlanEntry)
    .innerJoin(recipe, eq(mealPlanEntry.recipeId, recipe.id))
    .where(
      and(
        eq(mealPlanEntry.householdId, householdId),
        id === undefined
          ? and(
              gte(mealPlanEntry.planDate, start),
              lt(mealPlanEntry.planDate, addDays(start, DAYS_PER_WEEK)),
            )
          : eq(mealPlanEntry.id, id),
      ),
    )
    .orderBy(asc(mealPlanEntry.planDate), asc(mealPlanEntry.createdAt), asc(mealPlanEntry.id));

  const allergens = await recipesAllergensTx(
    tx,
    householdId,
    rows.map((r) => r.recipeId),
  );
  const swapRows =
    rows.length === 0
      ? []
      : await tx
          .select({
            entryId: planEntrySwap.entryId,
            ingredientId: planEntrySwap.ingredientId,
            original: recipeIngredient.rawText,
            substitute: planEntrySwap.substitute,
          })
          .from(planEntrySwap)
          .innerJoin(recipeIngredient, eq(recipeIngredient.id, planEntrySwap.ingredientId))
          .where(
            and(
              eq(planEntrySwap.householdId, householdId),
              inArray(
                planEntrySwap.entryId,
                rows.map((r) => r.id),
              ),
            ),
          )
          .orderBy(asc(planEntrySwap.createdAt), asc(planEntrySwap.id));
  const checkable = swapRows.length === 0 ? [] : await checkableAllergensTx(tx, householdId);
  return rows.map((r): PlanEntry => {
    const hits = allergens.get(r.recipeId) ?? [];
    const key = allergenKey(r, hits);
    return {
      id: r.id,
      date: r.date,
      slotId: r.slotId,
      servings: r.servings,
      onList: r.addedToListAt !== null,
      listServings: r.listServings,
      recipe: { id: r.recipeId, slug: r.slug, title: r.title, servings: r.recipeServings },
      allergens: hits,
      allergenKey: key,
      allergensChecked: key !== null && r.checkedKey === key,
      swaps: swapRows
        .filter((w) => w.entryId === r.id)
        .map(({ ingredientId, original, substitute }) => ({
          ingredientId,
          original,
          substitute,
          substituteAllergens:
            substitute === null ? [] : findAllergens(substitute, checkable).map((h) => h.label),
        })),
    };
  });
}

async function oneEntryTx(tx: Tx, householdId: string, id: string): Promise<PlanEntry | null> {
  const [entry] = await entriesTx(tx, householdId, '', id);
  return entry ?? null;
}

// ── Public API ──────────────────────────────────────────────────────────────

export async function getWeekStart(householdId: string): Promise<number> {
  return withHousehold(householdId, (tx) => weekStartTx(tx, householdId));
}

export async function setWeekStart(householdId: string, weekStart: number): Promise<number> {
  return withHousehold(householdId, async (tx) => {
    await tx
      .insert(householdSettings)
      .values({ householdId, weekStart })
      .onConflictDoUpdate({ target: householdSettings.householdId, set: { weekStart } });
    return weekStart;
  });
}

// The household's week containing `date`, the client's idea of a day (see plan-week.ts).
export async function getWeek(householdId: string, date: string): Promise<PlanWeek> {
  return withHousehold(householdId, async (tx) => {
    const weekStart = await weekStartTx(tx, householdId);
    const start = weekStartFor(date, weekStart);
    return {
      start,
      weekStart,
      slots: await slotsTx(tx, householdId),
      entries: await entriesTx(tx, householdId, start),
    };
  });
}

// Plan a recipe. An unknown recipe, or one belonging to another household, is not visible here
// (household filter plus RLS), and is refused as NOT_FOUND rather than left to the foreign key.
export async function addEntry(householdId: string, input: NewEntry): Promise<PlanEntry> {
  return withHousehold(householdId, async (tx) => {
    const [found] = await tx
      .select({ id: recipe.id })
      .from(recipe)
      .where(and(eq(recipe.householdId, householdId), eq(recipe.id, input.recipeId)));
    if (!found) throw new TRPCError({ code: 'NOT_FOUND', message: 'Recipe not found' });
    await ownSlotTx(tx, householdId, input.slotId);

    const [created] = await tx
      .insert(mealPlanEntry)
      .values({
        householdId,
        planDate: input.date,
        slotId: input.slotId,
        recipeId: input.recipeId,
        servings: input.servings,
      })
      .returning({ id: mealPlanEntry.id });
    return (await oneEntryTx(tx, householdId, created!.id))!;
  });
}

// Change servings, or move the entry to another day or meal slot. Null when the household has no
// such entry. Whether it is already on the list does not change: moving a meal does not buy
// its groceries twice. A real move opens a folded allergen warning again (D79).
export async function updateEntry(
  householdId: string,
  id: string,
  patch: EntryPatch,
): Promise<PlanEntry | null> {
  return withHousehold(householdId, async (tx) => {
    const set: Partial<typeof mealPlanEntry.$inferInsert> = {};
    if (patch.date !== undefined) set.planDate = patch.date;
    if (patch.slotId !== undefined) {
      await ownSlotTx(tx, householdId, patch.slotId);
      set.slotId = patch.slotId;
    }
    if (patch.servings !== undefined) set.servings = patch.servings;
    if (patch.date !== undefined || patch.slotId !== undefined) {
      // Only a real move opens a folded warning: a meal dropped back on its own slot stays as it
      // was. Compared against the row before this update changes it.
      await tx
        .update(mealPlanEntry)
        .set({ allergensCheckedKey: null })
        .where(
          and(
            eq(mealPlanEntry.householdId, householdId),
            eq(mealPlanEntry.id, id),
            or(
              patch.date !== undefined ? ne(mealPlanEntry.planDate, patch.date) : undefined,
              patch.slotId !== undefined ? ne(mealPlanEntry.slotId, patch.slotId) : undefined,
            ),
          ),
        );
    }
    if (Object.keys(set).length > 0) {
      await tx
        .update(mealPlanEntry)
        .set(set)
        .where(and(eq(mealPlanEntry.householdId, householdId), eq(mealPlanEntry.id, id)));
    }
    return oneEntryTx(tx, householdId, id);
  });
}

/**
 * "Pick another recipe" (D66, D79): put a recipe with no allergen at either level in this meal's
 * place, at the servings given. The server checks the recipe itself, so a picker working from an
 * old list cannot put a warning back on the plan; a recipe that warns, or one that cannot be
 * checked, is refused (CONFLICT). The new recipe is not on the list yet, so the next build adds
 * it; what the old one put on the list stays, since some of it may already be bought. Null when
 * there is no such entry.
 */
export async function replaceRecipe(
  householdId: string,
  id: string,
  recipeId: string,
  servings: number,
): Promise<PlanEntry | null> {
  return withHousehold(householdId, async (tx) => {
    const [found] = await tx
      .select({ id: recipe.id })
      .from(recipe)
      .where(and(eq(recipe.householdId, householdId), eq(recipe.id, recipeId)));
    if (!found) throw new TRPCError({ code: 'NOT_FOUND', message: 'Recipe not found' });
    const hits = (await recipesAllergensTx(tx, householdId, [recipeId])).get(recipeId) ?? [];
    if (hits.length > 0) {
      throw new TRPCError({ code: 'CONFLICT', message: 'That recipe has one of your allergens' });
    }
    // The old recipe's swaps name its lines, which the new recipe does not have.
    await tx
      .delete(planEntrySwap)
      .where(and(eq(planEntrySwap.householdId, householdId), eq(planEntrySwap.entryId, id)));
    const updated = await tx
      .update(mealPlanEntry)
      .set({
        recipeId,
        servings,
        addedToListAt: null,
        listServings: null,
        allergensCheckedKey: null,
      })
      .where(and(eq(mealPlanEntry.householdId, householdId), eq(mealPlanEntry.id, id)))
      .returning({ id: mealPlanEntry.id });
    if (updated.length === 0) return null;
    return oneEntryTx(tx, householdId, id);
  });
}

/**
 * "I've checked" on a planned meal's allergen warning (D66), or undo it with null. The key is the
 * one the cook was shown: if the warning has changed since, it is refused (CONFLICT) so a tap
 * never folds a warning nobody has read. Null when there is no such entry.
 */
export async function setAllergensChecked(
  householdId: string,
  id: string,
  key: string | null,
): Promise<PlanEntry | null> {
  return withHousehold(householdId, async (tx) => {
    const [locked] = await tx
      .select({ id: mealPlanEntry.id })
      .from(mealPlanEntry)
      .where(and(eq(mealPlanEntry.householdId, householdId), eq(mealPlanEntry.id, id)))
      .for('update');
    if (!locked) return null;
    const entry = await oneEntryTx(tx, householdId, id);
    if (!entry) return null;
    if (key !== null && entry.allergenKey !== key) {
      throw new TRPCError({ code: 'CONFLICT', message: 'The allergen warning has changed' });
    }
    await tx
      .update(mealPlanEntry)
      .set({ allergensCheckedKey: key })
      .where(and(eq(mealPlanEntry.householdId, householdId), eq(mealPlanEntry.id, id)));
    return { ...entry, allergensChecked: key !== null };
  });
}

export async function removeEntry(householdId: string, id: string): Promise<boolean> {
  return withHousehold(householdId, async (tx) => {
    const deleted = await tx
      .delete(mealPlanEntry)
      .where(and(eq(mealPlanEntry.householdId, householdId), eq(mealPlanEntry.id, id)))
      .returning({ id: mealPlanEntry.id });
    return deleted.length > 0;
  });
}

// How far back Build shopping list looks for earlier meals it skips, to say so (D76). Older ones
// are plans that were never shopped for, and naming them every time would only be noise.
export const SKIPPED_LOOKBACK_DAYS = 7;

// Build shopping list (D44, D76): add every entry from `today` on, in any week, that is not on the
// list yet, and mark it, in one transaction, so a second build adds only what is new. Foods marked Running low go on
// too, and their marks clear, even when no meal is new (D65). Entries lock with FOR UPDATE
// SKIP LOCKED so two people tapping at once cannot both add the same meal.
export async function buildListFromToday(
  householdId: string,
  today: string,
): Promise<{ added: number; runningLow: number; skipped: number }> {
  return withHousehold(householdId, async (tx) => {
    const pending = await tx
      .select({
        id: mealPlanEntry.id,
        recipeId: mealPlanEntry.recipeId,
        servings: mealPlanEntry.servings,
      })
      .from(mealPlanEntry)
      .where(
        and(
          eq(mealPlanEntry.householdId, householdId),
          gte(mealPlanEntry.planDate, today),
          isNull(mealPlanEntry.addedToListAt),
        ),
      )
      .orderBy(asc(mealPlanEntry.planDate), asc(mealPlanEntry.createdAt), asc(mealPlanEntry.id))
      .for('update', { skipLocked: true });

    for (const entry of pending) {
      const candidates = await entryListCandidates(tx, householdId, entry, entry.servings);
      if (!candidates) throw new TRPCError({ code: 'NOT_FOUND', message: 'Recipe not found' });
      await addCandidatesTx(tx, householdId, candidates);
      await tx
        .update(mealPlanEntry)
        .set({ addedToListAt: sql`now()`, listServings: entry.servings })
        .where(and(eq(mealPlanEntry.householdId, householdId), eq(mealPlanEntry.id, entry.id)));
    }
    const runningLow = await addRunningLowTx(tx, householdId);
    const { skipped } = await countsTx(tx, householdId, today);
    return { added: pending.length, runningLow, skipped };
  });
}

// The total each food and unit comes to across candidates, per recipe they came from (a linked
// dough and sauce each keep their own share of the flour, D63), for the ones that can be summed
// (a Food and an amount); "to taste" and unmatched lines have nothing to take a difference of.
function totals(candidates: Candidate[]): Map<string, { candidate: Candidate; quantity: number }> {
  const byKey = new Map<string, { candidate: Candidate; quantity: number }>();
  for (const c of candidates) {
    if (c.foodId === null || c.quantity === null) continue;
    const key = `${c.foodId}::${c.unit ?? ''}::${c.sourceRecipeId}`;
    const seen = byKey.get(key);
    if (seen) seen.quantity += c.quantity;
    else byKey.set(key, { candidate: c, quantity: c.quantity });
  }
  return byKey;
}

/**
 * Bring the list from holding `before` to holding `after`: add what grew, take what shrank off
 * unchecked items (D61). A line with no amount or no food ("flour, for dusting") cannot be summed,
 * so it is matched whole: one that left is removed from this recipe's unchecked rows, one that
 * arrived is added (D81).
 */
export async function applyListDiffTx(
  tx: Tx,
  householdId: string,
  before: Candidate[],
  after: Candidate[],
  // Only a swap moves whole lines; a servings change leaves lines it cannot sum alone (D61).
  { wholeLines }: { wholeLines: boolean },
): Promise<void> {
  const was = totals(before);
  const now = totals(after);
  const adds: Candidate[] = [];
  for (const key of new Set([...was.keys(), ...now.keys()])) {
    const had = was.get(key);
    const has = now.get(key);
    const diff = Math.round(((has?.quantity ?? 0) - (had?.quantity ?? 0)) * 1000) / 1000;
    const { candidate } = (has ?? had)!;
    if (diff > 0) adds.push({ ...candidate, quantity: diff });
    else if (diff < 0) {
      await subtractFromListTx(tx, householdId, {
        foodId: candidate.foodId!,
        quantity: -diff,
        unit: candidate.unit,
        recipeId: candidate.sourceRecipeId,
      });
    }
  }
  if (!wholeLines) {
    await addCandidatesTx(tx, householdId, adds);
    return;
  }
  // Whole lines: what left and what arrived, each counted, so two alike stay two.
  const whole = (c: Candidate) => c.foodId === null || c.quantity === null;
  const keyOf = (c: Candidate) =>
    `${c.foodId ?? c.name}|${c.unit ?? ''}|${c.quantity ?? ''}|${c.sourceRecipeId}`;
  const left = new Map<string, Candidate[]>();
  for (const c of before.filter(whole)) left.set(keyOf(c), [...(left.get(keyOf(c)) ?? []), c]);
  for (const c of after.filter(whole)) {
    const same = left.get(keyOf(c));
    if (same && same.length > 0) same.pop();
    else adds.push(c);
  }
  for (const gone of [...left.values()].flat()) await removeWholeLineTx(tx, householdId, gone);
  await addCandidatesTx(tx, householdId, adds);
}

// Remove one unchecked recipe row a whole-line candidate put on the list, if one is still there.
async function removeWholeLineTx(tx: Tx, householdId: string, c: Candidate): Promise<void> {
  const [row] = await tx
    .select({ id: shoppingListItem.id })
    .from(shoppingListItem)
    .where(
      and(
        eq(shoppingListItem.householdId, householdId),
        eq(shoppingListItem.source, 'recipe'),
        eq(shoppingListItem.checked, false),
        eq(shoppingListItem.sourceRecipeId, c.sourceRecipeId),
        c.foodId === null
          ? and(isNull(shoppingListItem.foodId), eq(shoppingListItem.name, c.name))
          : eq(shoppingListItem.foodId, c.foodId),
        c.quantity === null
          ? isNull(shoppingListItem.quantity)
          : eq(shoppingListItem.quantity, String(c.quantity)),
      ),
    )
    .limit(1);
  if (row) {
    await tx
      .delete(shoppingListItem)
      .where(and(eq(shoppingListItem.householdId, householdId), eq(shoppingListItem.id, row.id)));
  }
}

// After a planned meal's servings change, bring the list in step (#12, D61). On 'update', the
// difference between the recipe at the servings on the list and at the planned servings is added
// to the list, or taken off its unchecked items; on 'leave', the list is kept as it is. Either
// way the list now counts as holding the planned servings, so the planner stops asking. A meal
// not on the list, or already in step, is returned unchanged. Null when there is no such entry.
export async function syncListServings(
  householdId: string,
  id: string,
  choice: 'update' | 'leave',
): Promise<PlanEntry | null> {
  return withHousehold(householdId, async (tx) => {
    const [entry] = await tx
      .select({
        recipeId: mealPlanEntry.recipeId,
        servings: mealPlanEntry.servings,
        listServings: mealPlanEntry.listServings,
      })
      .from(mealPlanEntry)
      .where(and(eq(mealPlanEntry.householdId, householdId), eq(mealPlanEntry.id, id)))
      .for('update');
    if (!entry) return null;
    if (entry.listServings === null || entry.listServings === entry.servings) {
      return oneEntryTx(tx, householdId, id);
    }

    if (choice === 'update') {
      const meal = { id, recipeId: entry.recipeId };
      const before = await entryListCandidates(tx, householdId, meal, entry.listServings);
      const after = await entryListCandidates(tx, householdId, meal, entry.servings);
      await applyListDiffTx(tx, householdId, before ?? [], after ?? [], { wholeLines: false });
    }

    await tx
      .update(mealPlanEntry)
      .set({ listServings: entry.servings })
      .where(and(eq(mealPlanEntry.householdId, householdId), eq(mealPlanEntry.id, id)));
    return oneEntryTx(tx, householdId, id);
  });
}

// Unlisted meals from `today` on, which a build would add, and earlier ones from the past week,
// which it skips (D76).
async function countsTx(
  tx: Tx,
  householdId: string,
  today: string,
): Promise<{ toAdd: number; skipped: number }> {
  const [row] = await tx
    .select({
      toAdd: sql<number>`count(*) filter (where ${mealPlanEntry.planDate} >= ${today})`,
      skipped: sql<number>`count(*) filter (where ${mealPlanEntry.planDate} < ${today})`,
    })
    .from(mealPlanEntry)
    .where(
      and(
        eq(mealPlanEntry.householdId, householdId),
        isNull(mealPlanEntry.addedToListAt),
        gte(mealPlanEntry.planDate, addDays(today, -SKIPPED_LOOKBACK_DAYS)),
      ),
    );
  return { toAdd: Number(row?.toAdd ?? 0), skipped: Number(row?.skipped ?? 0) };
}

// What Build shopping list would do now: meals it would add, and earlier ones it would skip, and
// the first few days the meals to add fall on, so the planner can say when they are in another
// week than the one on screen.
export async function toBuild(
  householdId: string,
  today: string,
): Promise<{ toAdd: number; skipped: number; dates: string[] }> {
  return withHousehold(householdId, async (tx) => {
    const counts = await countsTx(tx, householdId, today);
    const rows = await tx
      .selectDistinct({ date: mealPlanEntry.planDate })
      .from(mealPlanEntry)
      .where(
        and(
          eq(mealPlanEntry.householdId, householdId),
          isNull(mealPlanEntry.addedToListAt),
          gte(mealPlanEntry.planDate, today),
        ),
      )
      .orderBy(asc(mealPlanEntry.planDate))
      .limit(TO_BUILD_DATES);
    return { ...counts, dates: rows.map((r) => r.date) };
  });
}

/** How many days `toBuild` names. */
const TO_BUILD_DATES = 3;
