import { and, eq, ne, inArray, isNull, isNotNull, asc, or, sql } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import {
  scale,
  itemMergeKey,
  mergeUnit,
  unitFactor,
  unitFamily,
  unitsInFamily,
  isNeverBought,
  parseIngredientLine,
  quantityToBuy,
  type ScalingMode,
} from '@hearth/shared';
import { normalizeFoodName, type BuyUnit, type LabelMark, type ListAmount } from '@hearth/shared';
import {
  foodLabelCheck,
  shoppingList,
  shoppingListItem,
  shoppingListItemSource,
  planEntrySwap,
  mealPlanEntry,
  recipe,
  recipeIngredient,
  food,
  type ShoppingList,
} from '../db/schema';
import { withHousehold, type Tx } from './tenant';
import { findOrCreateFood, toBuyUnit } from './foods';
import { householdBrandsTx, moveBrandToNote } from './brands';
import { labelChecksTx } from './allergens';
import { ownStoreTx, storesTx, type Store } from './stores';

export type ItemSource = 'recipe' | 'manual';

// The client-facing shape of a shopping-list item. Mirrors the row, but the
// `numeric` quantity column (a string|null in Postgres/Drizzle) is coerced to a
// number|null for ergonomic use on the client (design decision: quantities are
// numbers everywhere above the repo boundary).
export interface ShoppingItem {
  id: string;
  householdId: string;
  listId: string;
  foodId: string | null;
  name: string;
  quantity: number | null;
  unit: string | null;
  note: string | null;
  department: string | null;
  checked: boolean;
  source: ItemSource;
  sourceRecipeId: string | null;
  position: number;
  // How the store sells the food, for showing the amount in it (D77); null for none.
  buyUnit: BuyUnit | null;
  // Which recipes need how much of it, in their own units (D63); empty for a typed line.
  shares: ItemShare[];
  // The store this line is bought at: its own pick, else its food's usual store; null for any
  // (D69). `ownStoreId` is the line's own pick alone.
  storeId: string | null;
  ownStoreId: string | null;
  // The food's usual store, which the line follows while it has no pick of its own.
  foodStoreId: string | null;
  // The food's preferred brand, and whether only that brand will do.
  preferredBrand: string | null;
  brandOnly: boolean;
  // Allergens to read this food's label for, every time it is bought (D80); empty for none.
  // Filled when the list loads (`loadActiveList`); an item a mutation returns carries none, so
  // read the list again rather than trusting it.
  labelChecks: string[];
  // What a planned meal's swap says about this line (D81): "instead of cornstarch" on the
  // substitute, "pick a swap for cornstarch" on an original still to swap. Worked out when the
  // list loads, from the swaps of meals on the list; an item a mutation returns carries none.
  swapNotes: string[];
}

export interface ItemShare {
  recipeId: string;
  title: string;
  quantity: number | null;
  unit: string | null;
}

// A food named beside the list rather than on it (D65).
export interface ListFood {
  foodId: string;
  name: string;
  department: string | null;
  // Its usual store (D69), so a line added from here while offline lands in the right group.
  storeId: string | null;
}

export interface ActiveList {
  list: ShoppingList;
  items: ShoppingItem[];
  // Foods the household always has that are not waiting on the list: "Assumed on hand".
  onHand: ListFood[];
  // Foods marked Running low, which the next Build shopping list adds.
  runningLow: ListFood[];
  // Every food whose label is read for an allergen (D80), so a line added while offline can say
  // "Check label" before the server has seen it.
  labelMarks: LabelMark[];
  // The household's stores in trip order (D69); the list groups by them, "Any store" last.
  stores: Store[];
}

// Patch shape for `updateItem` — only these scalar fields are editable. Quantity
// is accepted as a number|null and stored back as the numeric column's string|null.
export interface ItemPatch {
  name?: string;
  quantity?: number | null;
  unit?: string | null;
  department?: string | null;
  position?: number;
}

// Map a raw DB row to the client shape, coercing the numeric quantity string to a
// number (or null). Single place the string<->number boundary is crossed on read.
function toItem(
  row: typeof shoppingListItem.$inferSelect,
  buyUnit: BuyUnit | null = null,
): ShoppingItem {
  return {
    id: row.id,
    householdId: row.householdId,
    listId: row.listId,
    foodId: row.foodId,
    name: row.name,
    quantity: row.quantity == null ? null : Number(row.quantity),
    unit: row.unit,
    note: row.note,
    department: row.department,
    checked: row.checked,
    source: row.source,
    sourceRecipeId: row.sourceRecipeId,
    position: row.position,
    buyUnit,
    shares: [],
    storeId: row.storeId,
    ownStoreId: row.storeId,
    foodStoreId: null,
    preferredBrand: null,
    brandOnly: false,
    labelChecks: [],
    swapNotes: [],
  };
}

// Get the household's single shopping list, creating it on first access. The MVP
// models exactly one active list per household, so we take the first existing row
// (there should only ever be one) or insert a fresh one.
async function getOrCreateList(tx: Tx, householdId: string): Promise<ShoppingList> {
  const [existing] = await tx
    .select()
    .from(shoppingList)
    .where(eq(shoppingList.householdId, householdId))
    .orderBy(asc(shoppingList.createdAt))
    .limit(1);
  if (existing) return existing;

  const [created] = await tx.insert(shoppingList).values({ householdId }).returning();
  return created!;
}

// Load the active list plus its items in a STABLE display order: by department
// (NULLs last, so uncategorised items sink to the bottom), then position, then
// name. Grouping into department sections is a client concern; the repo only
// guarantees a deterministic order. Runs on a caller-supplied tx so it can be
// reused inside larger mutations (e.g. addRecipeToList) within one transaction.
async function loadActiveList(tx: Tx, householdId: string): Promise<ActiveList> {
  const list = await getOrCreateList(tx, householdId);

  const rows = await tx
    .select({
      item: shoppingListItem,
      buyUnit: food.buyUnit,
      buyUnitSize: food.buyUnitSize,
      buyUnitOf: food.buyUnitOf,
      normalizedName: food.normalizedName,
      usualStoreId: food.usualStoreId,
      preferredBrand: food.preferredBrand,
      brandOnly: food.brandOnly,
    })
    .from(shoppingListItem)
    .leftJoin(food, eq(food.id, shoppingListItem.foodId))
    .where(and(eq(shoppingListItem.householdId, householdId), eq(shoppingListItem.listId, list.id)))
    .orderBy(
      sql`${shoppingListItem.department} asc nulls last`,
      asc(shoppingListItem.position),
      asc(shoppingListItem.name),
    );

  const shares = await sharesTx(
    tx,
    householdId,
    rows.map((r) => r.item.id),
  );
  // Read from the food's marks each time, so a line added by hand, merged or built before the
  // mark was set says it too, and a mark removed stops saying it (D80).
  const checks = await labelChecksTx(
    tx,
    householdId,
    rows.flatMap((r) => (r.item.foodId ? [r.item.foodId] : [])),
  );
  const notes = await swapNotesTx(tx, householdId);
  const items = rows.map((r) => ({
    ...toItem(r.item, toBuyUnit(r.buyUnit, r.buyUnitSize, r.buyUnitOf)),
    shares: shares.get(r.item.id) ?? [],
    labelChecks: r.item.foodId ? (checks.get(r.item.foodId) ?? []).map((c) => c.label) : [],
    swapNotes: notes(r.item, r.normalizedName, shares.get(r.item.id) ?? []),
    storeId: r.item.storeId ?? r.usualStoreId ?? null,
    foodStoreId: r.usualStoreId ?? null,
    preferredBrand: r.preferredBrand ?? null,
    brandOnly: r.brandOnly ?? false,
  }));
  const waiting = new Set(items.filter((i) => !i.checked && i.foodId).map((i) => i.foodId));
  const marked = await tx
    .select({
      foodId: food.id,
      name: food.name,
      department: food.department,
      alwaysHave: food.alwaysHave,
      needNext: food.needNext,
      storeId: food.usualStoreId,
    })
    .from(food)
    .where(and(eq(food.householdId, householdId), or(food.alwaysHave, food.needNext)))
    .orderBy(asc(food.normalizedName), asc(food.id));
  const plain = ({ foodId, name, department, storeId }: (typeof marked)[number]): ListFood => ({
    foodId,
    name,
    department,
    storeId,
  });
  const labelled = await tx
    .selectDistinct({ foodId: food.id, normalizedName: food.normalizedName })
    .from(foodLabelCheck)
    .innerJoin(food, eq(food.id, foodLabelCheck.foodId))
    .where(eq(foodLabelCheck.householdId, householdId));
  const labelChecksByFood = await labelChecksTx(
    tx,
    householdId,
    labelled.map((f) => f.foodId),
  );
  return {
    list,
    items,
    onHand: marked.filter((f) => f.alwaysHave && !waiting.has(f.foodId)).map(plain),
    runningLow: marked.filter((f) => f.needNext).map(plain),
    stores: await storesTx(tx, householdId),
    labelMarks: labelled.map((f) => ({
      foodId: f.foodId,
      normalizedName: f.normalizedName,
      labels: (labelChecksByFood.get(f.foodId) ?? []).map((c) => c.label),
    })),
  };
}

/** How long after Build puts a meal on the list its swaps still speak for it (D81). */
const SWAP_NOTE_DAYS = 14;

/**
 * The swaps of planned meals on the list, as a function from a list line to what they say about
 * it (D81). A meal counts once built, while its day has not passed or within two weeks of the
 * build. A swap speaks only to lines that still hold a share from its recipe (D63), so a line
 * typed by hand never carries it, and an original the list could not take off says so:
 * - the substitute's line (the substitute's food) says "instead of cornstarch";
 * - an original's line (its food, or its text when it has none) says "pick a swap for
 *   cornstarch" while none is picked, or "swapped for arrowroot" when some of it is still there.
 * Read at load, so a merge, an edit or two meals sharing a line can never lose or strand a note.
 */
async function swapNotesTx(
  tx: Tx,
  householdId: string,
): Promise<
  (
    item: { foodId: string | null; name: string },
    normalized: string | null,
    shares: readonly ItemShare[],
  ) => string[]
> {
  const window = and(
    eq(mealPlanEntry.householdId, householdId),
    isNotNull(mealPlanEntry.addedToListAt),
    or(
      sql`${mealPlanEntry.planDate} >= current_date - 1`,
      sql`${mealPlanEntry.addedToListAt} >= now() - make_interval(days => ${SWAP_NOTE_DAYS}::int)`,
    ),
  );
  // Meals on the list, by recipe: a share another meal of the recipe still needs is not left over.
  const onList = await tx
    .select({ id: mealPlanEntry.id, recipeId: mealPlanEntry.recipeId })
    .from(mealPlanEntry)
    .where(window);
  const rows = await tx
    .select({
      entryId: planEntrySwap.entryId,
      ingredientId: planEntrySwap.ingredientId,
      substitute: planEntrySwap.substitute,
      rawText: recipeIngredient.rawText,
      recipeId: recipeIngredient.recipeId,
      foodId: recipeIngredient.foodId,
      foodName: food.name,
    })
    .from(planEntrySwap)
    .innerJoin(mealPlanEntry, eq(mealPlanEntry.id, planEntrySwap.entryId))
    .innerJoin(recipeIngredient, eq(recipeIngredient.id, planEntrySwap.ingredientId))
    .leftJoin(food, eq(food.id, recipeIngredient.foodId))
    .where(and(eq(planEntrySwap.householdId, householdId), window));
  const substituted = new Set(
    rows.filter((r) => r.substitute !== null).map((r) => `${r.entryId}|${r.ingredientId}`),
  );
  const swaps = rows.map((r) => ({
    // Another meal of this recipe on the list uses the original as written.
    othersNeedIt: onList.some(
      (e) =>
        e.recipeId === r.recipeId &&
        e.id !== r.entryId &&
        !substituted.has(`${e.id}|${r.ingredientId}`),
    ),
    original: r.foodName ?? r.rawText,
    rawText: r.rawText,
    recipeId: r.recipeId,
    foodId: r.foodId,
    substitute: r.substitute,
    substituteName:
      r.substitute === null
        ? null
        : normalizeFoodName(parseIngredientLine(r.substitute).foodName || r.substitute),
  }));
  return (item, normalized, shares) => {
    const out: string[] = [];
    const add = (note: string) => {
      if (!out.includes(note)) out.push(note);
    };
    for (const s of swaps) {
      if (!shares.some((share) => share.recipeId === s.recipeId)) continue;
      const isOriginal = s.foodId !== null ? item.foodId === s.foodId : item.name === s.rawText;
      if (isOriginal && s.substitute === null) add(`pick a swap for ${s.original}`);
      else if (isOriginal && !s.othersNeedIt) add(`swapped for ${s.substitute}`);
      if (s.substituteName !== null && normalized !== null && normalized === s.substituteName) {
        add(`instead of ${s.original}`);
      }
    }
    return out;
  };
}

// Each line's recipe shares, summed per recipe and unit. A share a servings change took down to
// nothing is left out.
async function sharesTx(
  tx: Tx,
  householdId: string,
  itemIds: string[],
): Promise<Map<string, ItemShare[]>> {
  const byItem = new Map<string, ItemShare[]>();
  if (itemIds.length === 0) return byItem;
  const rows = await tx
    .select({
      itemId: shoppingListItemSource.itemId,
      recipeId: shoppingListItemSource.recipeId,
      title: recipe.title,
      quantity: shoppingListItemSource.quantity,
      unit: shoppingListItemSource.unit,
    })
    .from(shoppingListItemSource)
    .innerJoin(recipe, eq(recipe.id, shoppingListItemSource.recipeId))
    .where(
      and(
        eq(shoppingListItemSource.householdId, householdId),
        inArray(shoppingListItemSource.itemId, itemIds),
      ),
    )
    .orderBy(asc(recipe.title), asc(shoppingListItemSource.id));
  for (const row of rows) {
    let list = byItem.get(row.itemId);
    if (!list) byItem.set(row.itemId, (list = []));
    const same = list.find((s) => s.recipeId === row.recipeId && s.unit === row.unit);
    const quantity = row.quantity === null ? null : Number(row.quantity);
    if (!same) list.push({ recipeId: row.recipeId, title: row.title, quantity, unit: row.unit });
    else if (quantity !== null) {
      // "To taste" first and an amount later: the amount is what the recipe needs.
      same.quantity = Math.round(((same.quantity ?? 0) + quantity) * 1000) / 1000;
    }
  }
  for (const [id, list] of byItem) {
    byItem.set(
      id,
      list.filter((s) => s.quantity === null || s.quantity > 0),
    );
  }
  return byItem;
}

// The next `position` value for a new item in a list: (current max) + 1, or 0 for
// an empty list. Positions are dense-ish append order; gaps left by deletes are
// fine (order only needs to be monotonic, not contiguous).
async function nextPosition(tx: Tx, listId: string): Promise<number> {
  const [row] = await tx
    .select({ max: sql<number | null>`max(${shoppingListItem.position})` })
    .from(shoppingListItem)
    .where(eq(shoppingListItem.listId, listId));
  const max = row?.max;
  return max == null ? 0 : Number(max) + 1;
}

// ── Public API ──────────────────────────────────────────────────────────────

// Return the household's active shopping list (created on first access) plus its
// items in stable display order.
export async function getActiveList(householdId: string): Promise<ActiveList> {
  return withHousehold(householdId, (tx) => loadActiveList(tx, householdId));
}

export interface Candidate {
  foodId: string | null;
  name: string;
  quantity: number | null;
  unit: string | null;
  // No note: "peeled and cut in half" is how to prepare it, not what to buy (D77). A swap's
  // "instead of" is worked out when the list loads (D81), not written here.
  department: string | null;
  sourceRecipeId: string;
}

/** A planned meal's swap, ready to apply to its recipe line (D81). */
export interface ResolvedSwap {
  // The food to buy instead; null while no substitute is picked (the original is bought).
  food: { id: string; name: string; department: string | null; alwaysHave: boolean } | null;
}

// Add a recipe's ingredients to the active list, scaled from the recipe's own
// serving count to `servings`, aggregating where possible. A range buys its high end
// (`quantityToBuy`, D53), and from there it aggregates like any single amount.
//
// Aggregation (design decision 3, via `itemMergeKey`): a candidate merges into an
// existing RECIPE item on the same list when they share a non-null food, the same
// unit (both-null units count as equal), and both carry a real quantity — in which
// case the quantities are summed. Unmatched foods and "to taste" (null quantity)
// lines never merge and always insert a new row. Manual items are intentionally
// excluded from the merge target (a hand-added staple keeps its own row), so a
// recipe never mutates a manual item's quantity.
//
// Not-found handling: an unknown recipe id, or one owned by another household,
// isn't visible here (household filter + RLS), so we throw a clear error rather
// than silently no-op — callers treat this as a bad request.
export async function addRecipeToList(
  householdId: string,
  recipeId: string,
  servings: number,
): Promise<ActiveList> {
  return withHousehold(householdId, async (tx) => {
    await addRecipeToListTx(tx, householdId, recipeId, servings);
    return loadActiveList(tx, householdId);
  });
}

// How many links deep the list follows (pizza → dough → poolish is two), and how many linked
// recipes one add may expand in total, so a recipe that links the same sub-recipe on many lines,
// many levels down, cannot turn one add into thousands of queries. Past either, or on a link
// back to a recipe already being expanded, the line goes on the list as itself.
const MAX_LINK_DEPTH = 5;
const MAX_EXPANSIONS = 50;

// A recipe's shopping candidates at `servingsFor(its own servings)`, with every linked line
// replaced by the linked recipe's own candidates. A linked line stands for whole batches of that recipe: one batch per
// unit of a unitless quantity ("2 pizza doughs"), and one batch when the line has a unit
// ("250 g starter" is not 250 batches), scaled with the recipe it is in, so doubling Binulati
// doubles the dough. `expanding` holds the recipes on the current path; `budget` counts the
// expansions left for the whole add.
async function recipeCandidates(
  tx: Tx,
  householdId: string,
  recipeId: string,
  servingsFor: (base: number) => number,
  expanding: ReadonlySet<string>,
  budget: { left: number },
  swaps: ReadonlyMap<string, ResolvedSwap> = new Map(),
): Promise<Candidate[] | null> {
  const [recipeRow] = await tx
    .select({ id: recipe.id, servings: recipe.servings })
    .from(recipe)
    .where(and(eq(recipe.householdId, householdId), eq(recipe.id, recipeId)));
  if (!recipeRow) return null;

  const ingredients = await tx
    .select({
      id: recipeIngredient.id,
      foodId: recipeIngredient.foodId,
      quantity: recipeIngredient.quantity,
      quantityHigh: recipeIngredient.quantityHigh,
      unit: recipeIngredient.unit,
      rawText: recipeIngredient.rawText,
      scalingMode: recipeIngredient.scalingModeValue,
      linkedRecipeId: recipeIngredient.linkedRecipeId,
      foodName: food.name,
      department: food.department,
      alwaysHave: food.alwaysHave,
    })
    .from(recipeIngredient)
    .leftJoin(food, eq(recipeIngredient.foodId, food.id))
    .where(eq(recipeIngredient.recipeId, recipeRow.id))
    .orderBy(asc(recipeIngredient.position));

  const path = new Set(expanding).add(recipeRow.id);
  const servingsChange = { from: recipeRow.servings, to: servingsFor(recipeRow.servings) };
  const candidates: Candidate[] = [];
  for (const ing of ingredients) {
    // The high end of a range ("2-3 cloves" buys 3), so the list never runs short (D53).
    const quantity = quantityToBuy(
      ing.quantity == null ? null : Number(ing.quantity),
      ing.quantityHigh == null ? null : Number(ing.quantityHigh),
    );
    const mode = ing.scalingMode as ScalingMode;

    // A swap on this meal (D81): buy the substitute in the same amount. With none picked yet the
    // original is bought as it is; the list flags it when it loads. Never-bought substitutes
    // (water) and ones always on hand stay off the list, as any line would.
    const swap = swaps.get(ing.id);
    if (swap?.food) {
      if (swap.food.alwaysHave || isNeverBought(swap.food.name)) continue;
      candidates.push({
        foodId: swap.food.id,
        name: swap.food.name,
        quantity: scale({ quantity, mode }, servingsChange),
        unit: ing.unit,
        department: swap.food.department,
        sourceRecipeId: recipeRow.id,
      });
      continue;
    }

    const linked = ing.linkedRecipeId;
    if (linked !== null && !path.has(linked) && path.size <= MAX_LINK_DEPTH && budget.left > 0) {
      budget.left--;
      const perRecipe = ing.unit === null && quantity !== null ? quantity : 1;
      const batches = scale({ quantity: perRecipe, mode }, servingsChange) ?? 1;
      const expanded = await recipeCandidates(
        tx,
        householdId,
        linked,
        (base) => base * batches,
        path,
        budget,
        swaps,
      );
      if (expanded) {
        candidates.push(...expanded);
        continue;
      }
    }

    // Water is in the recipe and never on the list (`isNeverBought`). An ingredient with no
    // Food is judged by the food its line parses to.
    if (isNeverBought(ing.foodName ?? parseIngredientLine(ing.rawText).foodName)) continue;
    // The household always has it (D65): it shows under "Assumed on hand" instead.
    if (ing.alwaysHave) continue;

    candidates.push({
      foodId: ing.foodId,
      // Fall back to the raw line when the ingredient isn't mapped to a food.
      name: ing.foodName ?? ing.rawText,
      quantity: scale({ quantity, mode }, servingsChange),
      unit: ing.unit,
      department: ing.department,
      sourceRecipeId: recipeRow.id,
    });
  }
  return candidates;
}

// The body of `addRecipeToList` on a caller's transaction, so the planner's Build shopping list
// adds a week of recipes in one transaction and aggregates exactly as adding them one by one.
// Linked recipes are expanded into their ingredients, and each such item's `sourceRecipeId` is
// the recipe it came from (the dough, not the pizza).
export async function addRecipeToListTx(
  tx: Tx,
  householdId: string,
  recipeId: string,
  servings: number,
): Promise<void> {
  const candidates = await recipeListCandidates(tx, householdId, recipeId, servings);
  if (!candidates) {
    throw new TRPCError({ code: 'NOT_FOUND', message: 'Recipe not found' });
  }
  await addCandidatesTx(tx, householdId, candidates);
}

// What adding a recipe at `servings` would put on the list, linked recipes expanded; null when
// the household has no such recipe.
export async function recipeListCandidates(
  tx: Tx,
  householdId: string,
  recipeId: string,
  servings: number,
  swaps: ReadonlyMap<string, ResolvedSwap> = new Map(),
): Promise<Candidate[] | null> {
  return recipeCandidates(
    tx,
    householdId,
    recipeId,
    () => servings,
    new Set(),
    { left: MAX_EXPANSIONS },
    swaps,
  );
}

/**
 * A planned meal's swaps (D81), each with the food to buy (found or made from the typed name)
 * and the note its list line carries. `override` stands in for the stored swaps, to price a
 * change before it is saved.
 */
export async function entrySwapsTx(
  tx: Tx,
  householdId: string,
  entryId: string,
  override?: ReadonlyArray<{ ingredientId: string; substitute: string | null }>,
): Promise<Map<string, ResolvedSwap>> {
  const stored =
    override ??
    (await tx
      .select({ ingredientId: planEntrySwap.ingredientId, substitute: planEntrySwap.substitute })
      .from(planEntrySwap)
      .where(and(eq(planEntrySwap.householdId, householdId), eq(planEntrySwap.entryId, entryId))));
  const out = new Map<string, ResolvedSwap>();
  for (const swap of stored) {
    if (swap.substitute === null) {
      out.set(swap.ingredientId, { food: null });
      continue;
    }
    const parsed = parseIngredientLine(swap.substitute).foodName || swap.substitute;
    const row = await findOrCreateFood(tx, householdId, parsed);
    out.set(swap.ingredientId, {
      food: { id: row.id, name: row.name, department: row.department, alwaysHave: row.alwaysHave },
    });
  }
  return out;
}

/** A planned meal's list candidates at `servings`, its swaps applied (D81). */
export async function entryListCandidates(
  tx: Tx,
  householdId: string,
  entry: { id: string; recipeId: string },
  servings: number,
  override?: ReadonlyArray<{ ingredientId: string; substitute: string | null }>,
): Promise<Candidate[] | null> {
  const swaps = await entrySwapsTx(tx, householdId, entry.id, override);
  return recipeListCandidates(tx, householdId, entry.recipeId, servings, swaps);
}

// Put candidates on the active list, each merged into a matching item or added as its own row.
export async function addCandidatesTx(
  tx: Tx,
  householdId: string,
  candidates: Candidate[],
): Promise<void> {
  const list = await getOrCreateList(tx, householdId);
  let position = await nextPosition(tx, list.id);

  for (const candidate of candidates) {
    const key = itemMergeKey({
      foodId: candidate.foodId,
      unit: candidate.unit,
      quantity: candidate.quantity,
    });

    if (key !== null) {
      // key non-null guarantees foodId and quantity are non-null.
      const [existing] = await tx
        .select()
        .from(shoppingListItem)
        .where(
          and(
            eq(shoppingListItem.householdId, householdId),
            eq(shoppingListItem.listId, list.id),
            eq(shoppingListItem.source, 'recipe'),
            // Never top up an item that's already checked off — a re-add of a
            // food whose only prior row is "done" must surface as a fresh,
            // active (unchecked) row, not silently vanish into the Done group.
            eq(shoppingListItem.checked, false),
            eq(shoppingListItem.foodId, candidate.foodId!),
            // both-null units are equal; a named unit matches exactly.
            candidate.unit == null
              ? isNull(shoppingListItem.unit)
              : eq(shoppingListItem.unit, candidate.unit),
            isNotNull(shoppingListItem.quantity),
          ),
        )
        .limit(1);

      // Added in the database rather than read-add-write, so an amount edited on another phone
      // in the meantime is added to, not overwritten.
      if (
        existing &&
        (await addToAmount(tx, householdId, existing.id, {
          quantity: candidate.quantity!,
          unit: candidate.unit,
        }))
      ) {
        await recordShareTx(tx, householdId, existing.id, candidate);
        continue;
      }
      const mergedInto = await mergeInFamily(tx, householdId, list.id, candidate);
      if (mergedInto !== null) {
        await recordShareTx(tx, householdId, mergedInto, candidate);
        continue;
      }
    }

    const [inserted] = await tx
      .insert(shoppingListItem)
      .values({
        householdId,
        listId: list.id,
        foodId: candidate.foodId,
        name: candidate.name,
        quantity: candidate.quantity == null ? null : String(candidate.quantity),
        unit: candidate.unit,
        note: null,
        department: candidate.department,
        checked: false,
        source: 'recipe',
        sourceRecipeId: candidate.sourceRecipeId,
        position: position++,
      })
      .returning({ id: shoppingListItem.id });
    await recordShareTx(tx, householdId, inserted!.id, candidate);
  }
}

// Note which recipe put how much on a line (D63), in the recipe line's unit. A negative amount
// records a servings change that took some off.
async function recordShareTx(
  tx: Tx,
  householdId: string,
  itemId: string,
  share: { sourceRecipeId: string; quantity: number | null; unit: string | null },
): Promise<void> {
  await tx.insert(shoppingListItemSource).values({
    householdId,
    itemId,
    recipeId: share.sourceRecipeId,
    quantity: share.quantity === null ? null : String(share.quantity),
    unit: share.unit,
  });
}

// Take `quantity` of a food in `unit` off the active list's unchecked recipe items: the item in
// that unit first, then any in the same family (#12, D61). An item brought to zero is removed.
// Checked items are bought and never taken from, so whatever cannot be taken is left alone.
export async function subtractFromListTx(
  tx: Tx,
  householdId: string,
  {
    foodId,
    quantity,
    unit,
    recipeId,
  }: { foodId: string; quantity: number; unit: string | null; recipeId: string },
): Promise<void> {
  const list = await getOrCreateList(tx, householdId);
  const family = unitFamily(unit);
  const rows = await tx
    .select({
      id: shoppingListItem.id,
      quantity: shoppingListItem.quantity,
      unit: shoppingListItem.unit,
    })
    .from(shoppingListItem)
    .where(
      and(
        eq(shoppingListItem.householdId, householdId),
        eq(shoppingListItem.listId, list.id),
        eq(shoppingListItem.source, 'recipe'),
        eq(shoppingListItem.checked, false),
        eq(shoppingListItem.foodId, foodId),
        isNotNull(shoppingListItem.quantity),
        unit === null
          ? isNull(shoppingListItem.unit)
          : family === null
            ? eq(shoppingListItem.unit, unit)
            : inArray(shoppingListItem.unit, unitsInFamily(family)),
      ),
    )
    .orderBy(asc(shoppingListItem.position))
    .for('update');
  // The same unit first, so a cup comes off the cup row before a tbsp row is converted.
  rows.sort((x, y) => Number(x.unit !== unit) - Number(y.unit !== unit));

  let left = quantity; // in `unit`
  for (const row of rows) {
    if (left <= 0) break;
    const toRow = row.unit === unit ? 1 : unitFactor(unit!, row.unit!);
    if (toRow === null) continue;
    const have = Number(row.quantity);
    const take = Math.min(have, left * toRow);
    const rest = Math.round((have - take) * 1000) / 1000;
    const where = and(
      eq(shoppingListItem.householdId, householdId),
      eq(shoppingListItem.id, row.id),
    );
    if (rest <= 0) await tx.delete(shoppingListItem).where(where);
    else {
      await tx
        .update(shoppingListItem)
        .set({ quantity: String(rest) })
        .where(where);
      // In the recipe's own unit, the one its share was added in, so the two net out even when
      // the line has since merged into another unit (a tbsp recipe on a cup line).
      await recordShareTx(tx, householdId, row.id, {
        sourceRecipeId: recipeId,
        quantity: -Math.round((take / toRow) * 1000) / 1000,
        unit,
      });
    }
    left -= take / toRow;
  }
}

// Merge a candidate into an unchecked recipe item of the same food whose unit is in the same
// family (#17, D13): "4 tbsp flour" and "1 cup flour" become "1.25 cup flour". The item is kept in
// `mergeUnit`'s choice, so its own amount is converted too, in the same statement and only while
// it still has the unit it was read with. Volume never meets weight, and a count unit has no
// family, so those stay separate rows. Returns the item merged into, or null.
async function mergeInFamily(
  tx: Tx,
  householdId: string,
  listId: string,
  candidate: Candidate,
): Promise<string | null> {
  const family = unitFamily(candidate.unit);
  if (family === null || candidate.foodId === null || candidate.quantity === null) return null;
  const [existing] = await tx
    .select({ id: shoppingListItem.id, unit: shoppingListItem.unit })
    .from(shoppingListItem)
    .where(
      and(
        eq(shoppingListItem.householdId, householdId),
        eq(shoppingListItem.listId, listId),
        eq(shoppingListItem.source, 'recipe'),
        eq(shoppingListItem.checked, false),
        eq(shoppingListItem.foodId, candidate.foodId),
        inArray(shoppingListItem.unit, unitsInFamily(family)),
        isNotNull(shoppingListItem.quantity),
      ),
    )
    .orderBy(asc(shoppingListItem.position))
    .limit(1);
  if (!existing?.unit) return null;

  const target = mergeUnit(existing.unit, candidate.unit!);
  const existingFactor = target === null ? null : unitFactor(existing.unit, target);
  const adding = target === null ? null : unitFactor(candidate.unit!, target);
  if (target === null || existingFactor === null || adding === null) return null;

  const updated = await tx
    .update(shoppingListItem)
    .set({
      quantity: sql`round(${shoppingListItem.quantity} * ${String(existingFactor)}::numeric + ${String(candidate.quantity * adding)}::numeric, 3)`,
      unit: target,
    })
    .where(
      and(
        eq(shoppingListItem.householdId, householdId),
        eq(shoppingListItem.id, existing.id),
        eq(shoppingListItem.checked, false),
        eq(shoppingListItem.unit, existing.unit),
        isNotNull(shoppingListItem.quantity),
      ),
    )
    .returning({ id: shoppingListItem.id });
  return updated[0]?.id ?? null;
}

// Add `quantity` to an item's amount in one statement, re-rounded to 3 dp the way `scale()`
// rounds, so floating-point noise (0.1 + 0.2) never reaches the client. Only while the item is
// still unchecked with an amount in `unit`, which another phone may have changed since it was
// read; returns whether it added.
async function addToAmount(
  tx: Tx,
  householdId: string,
  itemId: string,
  { quantity, unit }: { quantity: number; unit: string | null },
): Promise<boolean> {
  const updated = await tx
    .update(shoppingListItem)
    .set({ quantity: sql`round(${shoppingListItem.quantity} + ${String(quantity)}::numeric, 3)` })
    .where(
      and(
        eq(shoppingListItem.householdId, householdId),
        eq(shoppingListItem.id, itemId),
        eq(shoppingListItem.checked, false),
        unit == null ? isNull(shoppingListItem.unit) : eq(shoppingListItem.unit, unit),
        isNotNull(shoppingListItem.quantity),
      ),
    )
    .returning({ id: shoppingListItem.id });
  return updated.length > 0;
}

// Whether the active list already holds an unchecked line for the food.
async function waitingOnList(tx: Tx, householdId: string, listId: string, foodId: string) {
  const [row] = await tx
    .select({ id: shoppingListItem.id })
    .from(shoppingListItem)
    .where(
      and(
        eq(shoppingListItem.householdId, householdId),
        eq(shoppingListItem.listId, listId),
        eq(shoppingListItem.foodId, foodId),
        eq(shoppingListItem.checked, false),
      ),
    )
    .limit(1);
  return row !== undefined;
}

// Put a food on the list as its own line with no amount, unless an unchecked line for it is
// there already. Returns whether it added one.
async function addFoodLineTx(
  tx: Tx,
  householdId: string,
  row: { id: string; name: string; department: string | null },
): Promise<boolean> {
  const list = await getOrCreateList(tx, householdId);
  if (await waitingOnList(tx, householdId, list.id, row.id)) return false;
  await tx.insert(shoppingListItem).values({
    householdId,
    listId: list.id,
    foodId: row.id,
    name: row.name,
    quantity: null,
    unit: null,
    note: null,
    department: row.department,
    checked: false,
    source: 'manual',
    sourceRecipeId: null,
    position: await nextPosition(tx, list.id),
  });
  return true;
}

async function ownFoodRow(tx: Tx, householdId: string, foodId: string) {
  const [row] = await tx
    .select({ id: food.id, name: food.name, department: food.department })
    .from(food)
    .where(and(eq(food.householdId, householdId), eq(food.id, foodId)));
  if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: 'Food not found' });
  return row;
}

// "Need it this time" (D65): an always-have food goes on the current list now, as a line with no
// amount. Adding one already waiting on the list changes nothing.
export async function addFoodToList(householdId: string, foodId: string): Promise<ActiveList> {
  return withHousehold(householdId, async (tx) => {
    await addFoodLineTx(tx, householdId, await ownFoodRow(tx, householdId, foodId));
    return loadActiveList(tx, householdId);
  });
}

// "We always have this", from a list line's menu (D65): mark the food and take the line tapped off
// the list, with every other unchecked line a recipe put there for it, which is what the cook would
// otherwise do by hand. Lines typed by hand elsewhere on the list, and bought lines, stay.
export async function markAlwaysHave(
  householdId: string,
  foodId: string,
  itemId: string,
): Promise<ActiveList> {
  return withHousehold(householdId, async (tx) => {
    await ownFoodRow(tx, householdId, foodId);
    await tx
      .update(food)
      .set({ alwaysHave: true })
      .where(and(eq(food.householdId, householdId), eq(food.id, foodId)));
    await tx
      .delete(shoppingListItem)
      .where(
        and(
          eq(shoppingListItem.householdId, householdId),
          eq(shoppingListItem.foodId, foodId),
          eq(shoppingListItem.checked, false),
          or(eq(shoppingListItem.source, 'recipe'), eq(shoppingListItem.id, itemId)),
        ),
      );
    return loadActiveList(tx, householdId);
  });
}

// The Running low step of Build shopping list (D65), on the build's transaction: each marked food
// goes on the list once, unless it is waiting there already, and its mark clears either way. The
// rows lock, so two builds at once add each food once. Returns how many lines it added.
export async function addRunningLowTx(tx: Tx, householdId: string): Promise<number> {
  const marked = await tx
    .select({ id: food.id, name: food.name, department: food.department })
    .from(food)
    .where(and(eq(food.householdId, householdId), eq(food.needNext, true)))
    .orderBy(asc(food.normalizedName), asc(food.id))
    // Not FOR UPDATE: a list line this same build inserted holds KEY SHARE on its food through the
    // foreign key, and two builds each holding one would deadlock waiting on the other.
    .for('no key update');
  let added = 0;
  for (const row of marked) {
    if (await addFoodLineTx(tx, householdId, row)) added++;
  }
  if (marked.length > 0) {
    await tx
      .update(food)
      .set({ needNext: false })
      .where(
        and(
          eq(food.householdId, householdId),
          inArray(
            food.id,
            marked.map((m) => m.id),
          ),
        ),
      );
  }
  return added;
}

// Add a single hand-typed staple to the active list. The line is parsed for a
// leading quantity/unit; the food name (if any) is resolved to a `food` row so the
// item inherits a department. Manual items are NEVER aggregated — a hand-added
// staple always becomes its own row (see addRecipeToList for the recipe path).
export async function addManualItem(householdId: string, text: string): Promise<ShoppingItem> {
  return withHousehold(householdId, async (tx) => {
    const parsed = moveBrandToNote(
      parseIngredientLine(text),
      await householdBrandsTx(tx, householdId),
    );
    // "2-3 limes" typed onto the list is 3, as a recipe's range would be (D53).
    const toBuy = quantityToBuy(parsed.quantity, parsed.quantityHigh ?? null);
    const foodRow =
      parsed.foodName === '' ? null : await findOrCreateFood(tx, householdId, parsed.foodName);

    const list = await getOrCreateList(tx, householdId);
    const position = await nextPosition(tx, list.id);

    const [created] = await tx
      .insert(shoppingListItem)
      .values({
        householdId,
        listId: list.id,
        foodId: foodRow?.id ?? null,
        name: parsed.foodName || text,
        quantity: toBuy == null ? null : String(toBuy),
        unit: parsed.unit,
        note: parsed.note,
        department: foodRow?.department ?? null,
        checked: false,
        source: 'manual',
        sourceRecipeId: null,
        position,
      })
      .returning();

    return toItem(created!);
  });
}

// Update the editable scalar fields of one item, household-scoped. Only whitelisted
// fields are touched; quantity crosses the number->string boundary here. Returns the
// updated item, or null when no item with `itemId` belongs to the household.
export async function updateItem(
  householdId: string,
  itemId: string,
  patch: ItemPatch,
): Promise<ShoppingItem | null> {
  return withHousehold(householdId, async (tx) => {
    const set: Partial<typeof shoppingListItem.$inferInsert> = {};
    if (patch.name !== undefined) set.name = patch.name;
    if (patch.quantity !== undefined) {
      set.quantity = patch.quantity == null ? null : String(patch.quantity);
    }
    if (patch.unit !== undefined) set.unit = patch.unit;
    if (patch.department !== undefined) set.department = patch.department;
    if (patch.position !== undefined) set.position = patch.position;

    // Nothing to change: return the current row (scoped) unchanged.
    if (Object.keys(set).length === 0) {
      const [row] = await tx
        .select()
        .from(shoppingListItem)
        .where(and(eq(shoppingListItem.householdId, householdId), eq(shoppingListItem.id, itemId)));
      return row ? toItem(row) : null;
    }

    const [updated] = await tx
      .update(shoppingListItem)
      .set(set)
      .where(and(eq(shoppingListItem.householdId, householdId), eq(shoppingListItem.id, itemId)))
      .returning();

    return updated ? toItem(updated) : null;
  });
}

const sameAmount = (row: { quantity: string | null; unit: string | null }, amount: ListAmount) =>
  (row.quantity == null ? null : Number(row.quantity)) === amount.quantity &&
  row.unit === amount.unit;

// Set one item's amount and unit to what the cook typed (parsed by the caller), D54.
//
// - `seen` is the amount the cook was looking at when they started the edit. If the item no
//   longer has it (another phone edited it, or a recipe was added onto it), the edit is refused
//   with CONFLICT rather than overwriting that change. The row is locked while it is compared.
// - Setting the amount the item already has succeeds without a change, so a resent request
//   (a dropped signal) is harmless.
// - The edit is the item's new amount: a later recipe add of the same food and unit adds to it.
// - When the UNIT changes on an unchecked recipe item and another unchecked recipe item of the
//   same food already has the new unit, the two merge, exactly as two recipe adds would: that
//   row takes the sum and the edited row is deleted. Staples and checked rows never merge, as on
//   add, and a change of amount alone never merges rows.
// Returns the item that holds the amount afterwards (the merged-into row on a merge).
export async function setItemAmount(
  householdId: string,
  itemId: string,
  amount: ListAmount,
  seen: ListAmount,
): Promise<ShoppingItem> {
  return withHousehold(householdId, async (tx) => {
    const [row] = await tx
      .select()
      .from(shoppingListItem)
      .where(and(eq(shoppingListItem.householdId, householdId), eq(shoppingListItem.id, itemId)))
      .for('update');
    if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: 'Item not found' });
    if (sameAmount(row, amount)) return toItem(row);
    if (!sameAmount(row, seen)) {
      throw new TRPCError({ code: 'CONFLICT', message: 'Item amount changed' });
    }

    const mergeable =
      amount.unit !== row.unit &&
      amount.quantity !== null &&
      row.foodId !== null &&
      row.source === 'recipe' &&
      !row.checked;
    if (mergeable) {
      const [target] = await tx
        .select({ id: shoppingListItem.id })
        .from(shoppingListItem)
        .where(
          and(
            eq(shoppingListItem.householdId, householdId),
            eq(shoppingListItem.listId, row.listId),
            ne(shoppingListItem.id, row.id),
            eq(shoppingListItem.source, 'recipe'),
            eq(shoppingListItem.checked, false),
            eq(shoppingListItem.foodId, row.foodId!),
            amount.unit == null
              ? isNull(shoppingListItem.unit)
              : eq(shoppingListItem.unit, amount.unit),
            isNotNull(shoppingListItem.quantity),
          ),
        )
        .orderBy(asc(shoppingListItem.position))
        .limit(1)
        .for('update');
      if (
        target &&
        (await addToAmount(tx, householdId, target.id, {
          quantity: amount.quantity!,
          unit: amount.unit,
        }))
      ) {
        // The merged line carries both lines' recipe shares.
        await tx
          .update(shoppingListItemSource)
          .set({ itemId: target.id })
          .where(
            and(
              eq(shoppingListItemSource.householdId, householdId),
              eq(shoppingListItemSource.itemId, row.id),
            ),
          );
        await tx
          .delete(shoppingListItem)
          .where(
            and(eq(shoppingListItem.householdId, householdId), eq(shoppingListItem.id, row.id)),
          );
        const [merged] = await tx
          .select()
          .from(shoppingListItem)
          .where(
            and(eq(shoppingListItem.householdId, householdId), eq(shoppingListItem.id, target.id)),
          );
        return toItem(merged!);
      }
    }

    const [updated] = await tx
      .update(shoppingListItem)
      .set({
        quantity: amount.quantity == null ? null : String(amount.quantity),
        unit: amount.unit,
      })
      .where(and(eq(shoppingListItem.householdId, householdId), eq(shoppingListItem.id, row.id)))
      .returning();
    return toItem(updated!);
  });
}

// Toggle an item's `checked` flag, household-scoped. Returns the updated item, or
// null when no matching item belongs to the household.
export async function setChecked(
  householdId: string,
  itemId: string,
  checked: boolean,
): Promise<ShoppingItem | null> {
  return withHousehold(householdId, async (tx) => {
    const [updated] = await tx
      .update(shoppingListItem)
      .set({ checked })
      .where(and(eq(shoppingListItem.householdId, householdId), eq(shoppingListItem.id, itemId)))
      .returning();
    return updated ? toItem(updated) : null;
  });
}

// Delete one item, household-scoped. Returns true when a row was removed, false
// otherwise (missing id or another household's item).
export async function removeItem(householdId: string, itemId: string): Promise<boolean> {
  return withHousehold(householdId, async (tx) => {
    const deleted = await tx
      .delete(shoppingListItem)
      .where(and(eq(shoppingListItem.householdId, householdId), eq(shoppingListItem.id, itemId)))
      .returning({ id: shoppingListItem.id });
    return deleted.length > 0;
  });
}

// Delete every checked item on the household's active list. Returns the number of
// items removed.
export async function clearChecked(householdId: string): Promise<number> {
  return withHousehold(householdId, async (tx) => {
    const list = await getOrCreateList(tx, householdId);
    const deleted = await tx
      .delete(shoppingListItem)
      .where(
        and(
          eq(shoppingListItem.householdId, householdId),
          eq(shoppingListItem.listId, list.id),
          eq(shoppingListItem.checked, true),
        ),
      )
      .returning({ id: shoppingListItem.id });
    return deleted.length;
  });
}

// Buy this line at a store of the household's, or null to follow its food (D69). Setting a
// value, so a change replayed from an offline phone lands the same (D59).
export async function setItemStore(
  householdId: string,
  itemId: string,
  storeId: string | null,
): Promise<boolean> {
  return withHousehold(householdId, async (tx) => {
    if (storeId !== null) await ownStoreTx(tx, householdId, storeId);
    const updated = await tx
      .update(shoppingListItem)
      .set({ storeId })
      .where(and(eq(shoppingListItem.householdId, householdId), eq(shoppingListItem.id, itemId)))
      .returning({ id: shoppingListItem.id });
    return updated.length > 0;
  });
}
