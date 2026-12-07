import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { findAllergens, swapSuggestions, type AllergenLevel } from '@hearth/shared';
import { mealPlanEntry, planEntrySwap, recipeIngredient } from '../db/schema';
import { withHousehold, type Tx } from './tenant';
import { checkableAllergensTx, matchingLinesTx } from './allergens';
import { entryListCandidates } from './shopping';
import { applyListDiffTx } from './plan';

/** One recipe line a planned meal could swap (D81), as the swap sheet shows it. */
export interface SwapLine {
  ingredientId: string;
  rawText: string;
  allergens: Array<{ label: string; level: AllergenLevel }>;
  // Absent: no swap. Null: marked, no substitute picked yet. A string: what to use instead.
  swap?: { substitute: string | null; substituteAllergens: string[] };
  // From the seeded table (ALLERGEN_SWAPS), leaving out any that name a household allergen.
  suggestions: string[];
}

async function ownEntry(tx: Tx, householdId: string, entryId: string) {
  const [entry] = await tx
    .select({
      id: mealPlanEntry.id,
      recipeId: mealPlanEntry.recipeId,
      onList: isNotNull(mealPlanEntry.addedToListAt),
      servings: mealPlanEntry.servings,
      listServings: mealPlanEntry.listServings,
    })
    .from(mealPlanEntry)
    .where(and(eq(mealPlanEntry.householdId, householdId), eq(mealPlanEntry.id, entryId)))
    .for('update');
  if (!entry) throw new TRPCError({ code: 'NOT_FOUND', message: 'Planned meal not found' });
  return entry;
}

/**
 * The lines of a planned meal's recipe (linked recipes followed) that name a household
 * allergen, each with its swap on this meal and suggestions. Allergens Hearth cannot look for
 * are named in `unchecked`.
 */
export async function swapLines(
  householdId: string,
  entryId: string,
): Promise<{ lines: SwapLine[]; unchecked: string[] }> {
  return withHousehold(householdId, async (tx) => {
    const entry = await ownEntry(tx, householdId, entryId);
    const matched = await matchingLinesTx(tx, householdId, entry.recipeId);
    // A line that stands for a linked recipe is swapped by its own lines, listed too.
    const lines = matched.lines.filter((l) => !l.linksRecipe);
    const unchecked = matched.unchecked;
    const checkable = await checkableAllergensTx(tx, householdId);
    const stored = await tx
      .select({ ingredientId: planEntrySwap.ingredientId, substitute: planEntrySwap.substitute })
      .from(planEntrySwap)
      .where(and(eq(planEntrySwap.householdId, householdId), eq(planEntrySwap.entryId, entryId)));
    const swapOf = new Map(stored.map((s) => [s.ingredientId, s.substitute]));
    const named = (text: string) => findAllergens(text, checkable).map((h) => h.label);
    // A swap whose line no longer names an allergen is still listed, so it can be taken off.
    const listed = new Set(lines.map((l) => l.ingredientId));
    const orphans = stored.filter((s) => !listed.has(s.ingredientId));
    const orphanRows =
      orphans.length === 0
        ? []
        : await tx
            .select({ id: recipeIngredient.id, rawText: recipeIngredient.rawText })
            .from(recipeIngredient)
            .where(
              and(
                eq(recipeIngredient.householdId, householdId),
                inArray(
                  recipeIngredient.id,
                  orphans.map((o) => o.ingredientId),
                ),
              ),
            );
    const all = [
      ...lines,
      ...orphanRows.map((r) => ({
        ingredientId: r.id,
        rawText: r.rawText,
        foodName: null,
        allergens: [] as Array<{ key: string | null; label: string; level: AllergenLevel }>,
      })),
    ];
    return {
      lines: all.map((line) => {
        const keys = line.allergens.flatMap((a) => (a.key ? [a.key] : []));
        const out: SwapLine = {
          ingredientId: line.ingredientId,
          rawText: line.rawText,
          allergens: line.allergens.map(({ label, level }) => ({ label, level })),
          suggestions: swapSuggestions(line.foodName ?? line.rawText, keys).filter(
            (s) => named(s).length === 0,
          ),
        };
        if (swapOf.has(line.ingredientId)) {
          const substitute = swapOf.get(line.ingredientId) ?? null;
          out.swap = {
            substitute,
            substituteAllergens: substitute === null ? [] : named(substitute),
          };
        }
        return out;
      }),
      unchecked,
    };
  });
}

/**
 * Swap a line on a planned meal (D81): `substitute` to use instead, null to mark it with none
 * picked yet, or `clear` to take the swap off. Only a line that names a household allergen can
 * be swapped. When the meal is already on the list, the list follows at once: the original's
 * share comes off unchecked items and the substitute goes on, by the D61 path.
 */
export async function setSwap(
  householdId: string,
  entryId: string,
  ingredientId: string,
  change: { substitute: string | null } | { clear: true },
): Promise<void> {
  await withHousehold(householdId, async (tx) => {
    const entry = await ownEntry(tx, householdId, entryId);
    const stored = await tx
      .select({ ingredientId: planEntrySwap.ingredientId, substitute: planEntrySwap.substitute })
      .from(planEntrySwap)
      .where(and(eq(planEntrySwap.householdId, householdId), eq(planEntrySwap.entryId, entryId)));
    // A swap already made can always be taken off, even once its line names no allergen; a new
    // one only on a line that names one, and not on a line standing for a linked recipe.
    const isStored = stored.some((s) => s.ingredientId === ingredientId);
    if (!('clear' in change && isStored)) {
      const { lines } = await matchingLinesTx(tx, householdId, entry.recipeId);
      const line = lines.find((l) => l.ingredientId === ingredientId);
      if (!line) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'No such line to swap on this meal' });
      }
      if (line.linksRecipe) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Swap a line inside the linked recipe instead',
        });
      }
    }
    let substitute: string | null = null;
    if ('substitute' in change && change.substitute !== null) {
      substitute = change.substitute
        .split(' ')
        .filter((w) => w !== '')
        .join(' ');
      if (substitute.length < 1 || substitute.length > 80) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Name what to use instead' });
      }
    }
    const next = [
      ...stored.filter((s) => s.ingredientId !== ingredientId),
      ...('clear' in change ? [] : [{ ingredientId, substitute }]),
    ];

    if (entry.onList) {
      // The servings the list holds amounts for; an entry from before D61 is at its own.
      const servings = entry.listServings ?? entry.servings;
      const before = await entryListCandidates(tx, householdId, entry, servings);
      const after = await entryListCandidates(tx, householdId, entry, servings, next);
      await applyListDiffTx(tx, householdId, before ?? [], after ?? [], { wholeLines: true });
    }

    if ('clear' in change) {
      await tx
        .delete(planEntrySwap)
        .where(
          and(
            eq(planEntrySwap.householdId, householdId),
            eq(planEntrySwap.entryId, entryId),
            eq(planEntrySwap.ingredientId, ingredientId),
          ),
        );
    } else {
      await tx
        .insert(planEntrySwap)
        .values({ householdId, entryId, ingredientId, substitute })
        .onConflictDoUpdate({
          target: [planEntrySwap.entryId, planEntrySwap.ingredientId],
          set: { substitute },
        });
    }
  });
}
