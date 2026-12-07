import { and, asc, count, eq, inArray, ne, sql } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import {
  normalizeFoodName,
  departmentFor,
  defaultBuyUnit,
  foodIdentity,
  STARTER_STAPLES,
  type BuyUnit,
} from '@hearth/shared';
import {
  food,
  foodMergeDismissal,
  householdSettings,
  recipeIngredient,
  shoppingListItem,
  type Food,
} from '../db/schema';
import { FOOD_NAME_TAKEN_MESSAGE } from '../messages';
import { withHousehold } from './tenant';
import { householdBrandsTx } from './brands';
import { labelChecksTx } from './allergens';
import { ownStoreTx } from './stores';
import type { Tx } from './tenant';

// Find the canonical `food` row for a raw user-entered name within a household,
// creating it if absent. Dedup is by `normalizedName` so "Tomatoes" and "tomato"
// fold to one row. Takes a `tx` (from `withHousehold`) so it composes inside the
// recipe-create transaction later. Scoped to `householdId` at the app layer;
// RLS enforces the same boundary structurally.
export async function findOrCreateFood(
  tx: Tx,
  householdId: string,
  rawFoodName: string,
): Promise<Food> {
  const normalizedName = normalizeFoodName(rawFoodName);

  const [existing] = await tx
    .select()
    .from(food)
    .where(and(eq(food.householdId, householdId), eq(food.normalizedName, normalizedName)));
  if (existing) return existing;

  const buy = defaultBuyUnit(normalizedName);
  const [created] = await tx
    .insert(food)
    .values({
      householdId,
      name: rawFoodName,
      normalizedName,
      department: departmentFor(normalizedName),
      ...buyUnitColumns(buy),
    })
    .returning();
  return created!;
}

// What the Library's search box needs to offer a `contains {ingredient}` token, and nothing more.
export interface FoodSuggestion {
  id: string;
  name: string;
  normalizedName: string;
}

// How many suggestions one keystroke may produce. A display bound rather than a page size:
// nobody scrolls an autocomplete list, so there is no second page to ask for.
export const FOOD_SUGGESTION_LIMIT = 20;

// The household's foods whose canonical name starts with `q`, for D30's `contains {ingredient}`
// autocomplete. Deliberately narrow: this is not a general food API and should not grow into one.
//
// `q` is normalized the way stored names are, so the plural a cook types ("tomatoes") finds the
// row their recipe created ("tomato"). `starts_with` rather than LIKE because the input comes
// straight from a search box, and LIKE would need `%` and `_` escaped before it meant what was
// typed.
//
// A blank query returns nothing rather than the whole pantry: there is no token to offer for
// something nobody has typed yet. Scoped to the household via `withHousehold` + an explicit
// filter (RLS enforces the same boundary).
export async function searchFoods(householdId: string, q: string): Promise<FoodSuggestion[]> {
  const prefix = normalizeFoodName(q);
  if (prefix === '') return [];

  return withHousehold(householdId, (tx) =>
    tx
      .select({ id: food.id, name: food.name, normalizedName: food.normalizedName })
      .from(food)
      .where(
        and(eq(food.householdId, householdId), sql`starts_with(${food.normalizedName}, ${prefix})`),
      )
      .orderBy(asc(food.normalizedName))
      .limit(FOOD_SUGGESTION_LIMIT),
  );
}

// ── The Foods screen ────────────────────────────────────────────────────────
//
// Where a cook tidies what the parser made: "scallions" and "green onions" become one food, and
// a food filed under Other gets a department. Merging is the tool, because a food is what the
// shopping list adds up by, so two names for one thing is two lines at the store.

export interface FoodRow {
  id: string;
  name: string;
  normalizedName: string;
  department: string | null;
  /** The household keeps it in stock; Build shopping list leaves it off (D65). */
  alwaysHave: boolean;
  /** Running low: the next Build shopping list adds it. */
  needNext: boolean;
  /** How the store sells it (D77), or null. */
  buyUnit: BuyUnit | null;
  /** How many recipe ingredient lines point at it. Zero means nothing but maybe a list item. */
  uses: number;
  /** Allergens its label is read for every time it is bought (D80). */
  labelChecks: Array<{ allergenId: string; label: string }>;
  /** Where it is usually bought, the brand preferred, and whether only that brand will do (D69). */
  usualStoreId: string | null;
  preferredBrand: string | null;
  brandOnly: boolean;
}

export async function listFoods(householdId: string): Promise<FoodRow[]> {
  return withHousehold(householdId, async (tx) => {
    const rows = await tx
      .select({
        id: food.id,
        name: food.name,
        normalizedName: food.normalizedName,
        department: food.department,
        alwaysHave: food.alwaysHave,
        needNext: food.needNext,
        buyUnitName: food.buyUnit,
        buyUnitSize: food.buyUnitSize,
        buyUnitOf: food.buyUnitOf,
        usualStoreId: food.usualStoreId,
        preferredBrand: food.preferredBrand,
        brandOnly: food.brandOnly,
        uses: count(recipeIngredient.id),
      })
      .from(food)
      .leftJoin(recipeIngredient, eq(recipeIngredient.foodId, food.id))
      .where(eq(food.householdId, householdId))
      .groupBy(food.id)
      .orderBy(asc(food.normalizedName), asc(food.id));
    const checks = await labelChecksTx(
      tx,
      householdId,
      rows.map((r) => r.id),
    );
    return rows.map(({ buyUnitName, buyUnitSize, buyUnitOf, ...r }) => ({
      ...r,
      buyUnit: toBuyUnit(buyUnitName, buyUnitSize, buyUnitOf),
      uses: Number(r.uses),
      labelChecks: checks.get(r.id) ?? [],
    }));
  });
}

async function ownFood(tx: Tx, householdId: string, id: string): Promise<Food> {
  const [row] = await tx
    .select()
    .from(food)
    .where(and(eq(food.householdId, householdId), eq(food.id, id)));
  if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: 'Food not found' });
  return row;
}

// A new display name. Refused when another food already normalizes to it, because two foods
// with one name is the duplicate this screen exists to remove: the cook merges instead.
export async function renameFood(householdId: string, id: string, name: string): Promise<void> {
  return withHousehold(householdId, async (tx) => {
    await ownFood(tx, householdId, id);
    const trimmed = name.trim();
    const normalizedName = normalizeFoodName(trimmed);
    if (normalizedName === '') throw new TRPCError({ code: 'BAD_REQUEST', message: 'Name a food' });
    const [clash] = await tx
      .select({ id: food.id })
      .from(food)
      .where(
        and(
          eq(food.householdId, householdId),
          eq(food.normalizedName, normalizedName),
          ne(food.id, id),
        ),
      )
      .limit(1);
    if (clash) throw new TRPCError({ code: 'CONFLICT', message: FOOD_NAME_TAKEN_MESSAGE });
    await tx
      .update(food)
      .set({ name: trimmed, normalizedName })
      .where(and(eq(food.householdId, householdId), eq(food.id, id)));
  });
}

// File a food under a department, or none. Unchecked list items for it move too, so the list
// regroups now rather than on the next build; checked ones are history and stay where they were.
export async function setFoodDepartment(
  householdId: string,
  id: string,
  department: string | null,
): Promise<void> {
  return withHousehold(householdId, async (tx) => {
    await ownFood(tx, householdId, id);
    await tx
      .update(food)
      .set({ department })
      .where(and(eq(food.householdId, householdId), eq(food.id, id)));
    await tx
      .update(shoppingListItem)
      .set({ department })
      .where(
        and(
          eq(shoppingListItem.householdId, householdId),
          eq(shoppingListItem.foodId, id),
          eq(shoppingListItem.checked, false),
        ),
      );
  });
}

// Fold `fromId` into `intoId`: every recipe line and list item pointing at the first now points
// at the second, and the first is deleted. The recipe lines keep their raw text, so nothing a
// cook typed is lost; only which food it counts as changes.
export async function mergeFoods(
  householdId: string,
  fromId: string,
  intoId: string,
): Promise<void> {
  if (fromId === intoId) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'A food cannot merge into itself' });
  }
  return withHousehold(householdId, async (tx) => {
    const from = await ownFood(tx, householdId, fromId);
    const into = await ownFood(tx, householdId, intoId);
    // Either food's marks carry over: a staple stays a staple, and running low stays on the
    // next build;
    // and a buy unit carries over when the food kept has none of its own (D77).
    const takeBuyUnit = into.buyUnit === null && from.buyUnit !== null;
    // A store and a brand carry over to a food kept without its own (D69).
    const takeStore = into.usualStoreId === null && from.usualStoreId !== null;
    const takeBrand = into.preferredBrand === null && from.preferredBrand !== null;
    if (takeStore || takeBrand) {
      await tx
        .update(food)
        .set({
          ...(takeStore ? { usualStoreId: from.usualStoreId } : {}),
          ...(takeBrand ? { preferredBrand: from.preferredBrand, brandOnly: from.brandOnly } : {}),
        })
        .where(and(eq(food.householdId, householdId), eq(food.id, intoId)));
    }
    if ((from.alwaysHave && !into.alwaysHave) || (from.needNext && !into.needNext) || takeBuyUnit) {
      await tx
        .update(food)
        .set({
          alwaysHave: from.alwaysHave || into.alwaysHave,
          needNext: from.needNext || into.needNext,
          ...(takeBuyUnit
            ? { buyUnit: from.buyUnit, buyUnitSize: from.buyUnitSize, buyUnitOf: from.buyUnitOf }
            : {}),
        })
        .where(and(eq(food.householdId, householdId), eq(food.id, intoId)));
    }
    await tx
      .update(recipeIngredient)
      .set({ foodId: intoId })
      .where(
        and(eq(recipeIngredient.householdId, householdId), eq(recipeIngredient.foodId, fromId)),
      );
    await tx
      .update(shoppingListItem)
      .set({ foodId: intoId, name: into.name, department: into.department })
      .where(
        and(eq(shoppingListItem.householdId, householdId), eq(shoppingListItem.foodId, fromId)),
      );
    // A label read for an allergen stays read on the food kept (D80).
    await tx.execute(sql`
      insert into food_label_check (household_id, food_id, allergen_id)
      select household_id, ${intoId}, allergen_id from food_label_check
      where household_id = ${householdId} and food_id = ${fromId}
      on conflict (food_id, allergen_id) do nothing
    `);
    await tx.delete(food).where(and(eq(food.householdId, householdId), eq(food.id, fromId)));
  });
}

// Delete a food no recipe uses, such as one a since-edited recipe left behind. Refused while a
// recipe line points at it (the foreign key would refuse it too). A list item that named it
// keeps its text and loses only the link.
export async function deleteUnusedFood(householdId: string, id: string): Promise<boolean> {
  return withHousehold(householdId, async (tx) => {
    await ownFood(tx, householdId, id);
    const [used] = await tx
      .select({ n: count() })
      .from(recipeIngredient)
      .where(and(eq(recipeIngredient.householdId, householdId), eq(recipeIngredient.foodId, id)));
    if (Number(used?.n ?? 0) > 0) {
      throw new TRPCError({ code: 'CONFLICT', message: 'Recipes still use this food' });
    }
    const deleted = await tx
      .delete(food)
      .where(and(eq(food.householdId, householdId), eq(food.id, id)))
      .returning({ id: food.id });
    return deleted.length > 0;
  });
}

// Every food no recipe line uses, in one go: what re-parsing or editing recipes leaves behind.
// List items that named one keep their text and lose only the link. Returns how many went.
export async function deleteAllUnusedFoods(householdId: string): Promise<number> {
  return withHousehold(householdId, async (tx) => {
    const deleted = await tx
      .delete(food)
      .where(
        and(
          eq(food.householdId, householdId),
          sql`not exists (select 1 from ${recipeIngredient} where ${recipeIngredient.foodId} = ${food.id})`,
        ),
      )
      .returning({ id: food.id });
    return deleted.length;
  });
}

// Mark a food as one the household always has, or not (D65). Throws NOT_FOUND for a food that is
// not the household's.
export async function setAlwaysHave(
  householdId: string,
  id: string,
  alwaysHave: boolean,
): Promise<void> {
  return withHousehold(householdId, async (tx) => {
    await ownFood(tx, householdId, id);
    await tx
      .update(food)
      .set({ alwaysHave })
      .where(and(eq(food.householdId, householdId), eq(food.id, id)));
  });
}

// Running low (D65): the next Build shopping list adds the food once and clears the mark.
export async function setNeedNext(
  householdId: string,
  id: string,
  needNext: boolean,
): Promise<void> {
  return withHousehold(householdId, async (tx) => {
    await ownFood(tx, householdId, id);
    await tx
      .update(food)
      .set({ needNext })
      .where(and(eq(food.householdId, householdId), eq(food.id, id)));
  });
}

export interface StarterStaplesOffer {
  /** Whether the household has been asked already, whatever it answered. */
  offered: boolean;
  /** The household's foods from the starter set that are not marked yet, by name. */
  foods: Array<{ id: string; name: string }>;
}

// What to offer at the first Build shopping list: the starter staples this household's recipes
// already use. Nothing is marked here; the cook answers through `answerStarterStaples`.
export async function starterStaplesOffer(householdId: string): Promise<StarterStaplesOffer> {
  return withHousehold(householdId, async (tx) => {
    const [settings] = await tx
      .select({ at: householdSettings.starterStaplesOfferedAt })
      .from(householdSettings)
      .where(eq(householdSettings.householdId, householdId));
    const foods = await tx
      .select({ id: food.id, name: food.name })
      .from(food)
      .where(
        and(
          eq(food.householdId, householdId),
          eq(food.alwaysHave, false),
          inArray(food.normalizedName, [...STARTER_STAPLES]),
        ),
      )
      .orderBy(asc(food.normalizedName), asc(food.id));
    return { offered: settings?.at != null, foods };
  });
}

// The cook's answer to the starter offer: mark the foods they kept ticked (none when they said
// no), and record that the offer was made so it is not made again. Ids outside the starter set,
// or another household's, are ignored.
export async function answerStarterStaples(householdId: string, foodIds: string[]): Promise<void> {
  return withHousehold(householdId, async (tx) => {
    if (foodIds.length > 0) {
      await tx
        .update(food)
        .set({ alwaysHave: true })
        .where(
          and(
            eq(food.householdId, householdId),
            inArray(food.id, foodIds),
            inArray(food.normalizedName, [...STARTER_STAPLES]),
          ),
        );
    }
    await tx
      .insert(householdSettings)
      .values({ householdId, starterStaplesOfferedAt: sql`now()` })
      .onConflictDoUpdate({
        target: householdSettings.householdId,
        set: { starterStaplesOfferedAt: sql`now()` },
      });
  });
}

// The three buy-unit columns for a buy unit, all null for none, as the check constraint wants.
export function buyUnitColumns(buy: BuyUnit | null) {
  return {
    buyUnit: buy?.unit ?? null,
    buyUnitSize: buy ? String(buy.size) : null,
    buyUnitOf: buy?.of ?? null,
  };
}

// A buy unit from its columns; null unless the unit and a size are both there.
export function toBuyUnit(
  unit: string | null,
  size: string | null,
  of: string | null,
): BuyUnit | null {
  return unit === null || size === null ? null : { unit, size: Number(size), of };
}

// Set how the store sells a food, or clear it with null (D77).
export async function setBuyUnit(
  householdId: string,
  id: string,
  buy: BuyUnit | null,
): Promise<void> {
  return withHousehold(householdId, async (tx) => {
    await ownFood(tx, householdId, id);
    await tx
      .update(food)
      .set(buyUnitColumns(buy))
      .where(and(eq(food.householdId, householdId), eq(food.id, id)));
  });
}

export interface MergeSuggestion {
  from: { id: string; name: string; uses: number };
  into: { id: string; name: string; uses: number };
}

// Foods that look like one food once brand, descriptors and how it was raised are set aside
// (D78), each offered for folding into the plainest of its group: the one already named as the
// group is, else the one most recipe lines use. A pair the cook said no to is not offered again.
export async function mergeSuggestions(householdId: string): Promise<MergeSuggestion[]> {
  return withHousehold(householdId, async (tx) => {
    const rows = await tx
      .select({
        id: food.id,
        name: food.name,
        normalizedName: food.normalizedName,
        uses: count(recipeIngredient.id),
      })
      .from(food)
      .leftJoin(recipeIngredient, eq(recipeIngredient.foodId, food.id))
      .where(eq(food.householdId, householdId))
      .groupBy(food.id)
      .orderBy(asc(food.normalizedName), asc(food.id));
    const brands = await householdBrandsTx(tx, householdId);
    const dismissed = new Set(
      (
        await tx
          .select({ from: foodMergeDismissal.fromFoodId, into: foodMergeDismissal.intoFoodId })
          .from(foodMergeDismissal)
          .where(eq(foodMergeDismissal.householdId, householdId))
      ).map((d) => `${d.from}:${d.into}`),
    );

    const groups = new Map<string, Array<(typeof rows)[number] & { uses: number }>>();
    for (const row of rows) {
      const key = foodIdentity(row.name, brands);
      if (key === '') continue;
      const group = groups.get(key) ?? [];
      group.push({ ...row, uses: Number(row.uses) });
      groups.set(key, group);
    }

    const suggestions: MergeSuggestion[] = [];
    for (const [key, group] of groups) {
      if (group.length < 2) continue;
      const into = [...group].sort(
        (x, y) =>
          Number(y.normalizedName === key) - Number(x.normalizedName === key) ||
          y.uses - x.uses ||
          x.name.length - y.name.length ||
          x.id.localeCompare(y.id),
      )[0]!;
      for (const from of group) {
        // Either way round: "not the same" is about the pair, whichever is plainer later.
        if (
          from.id === into.id ||
          dismissed.has(`${from.id}:${into.id}`) ||
          dismissed.has(`${into.id}:${from.id}`)
        ) {
          continue;
        }
        suggestions.push({
          from: { id: from.id, name: from.name, uses: from.uses },
          into: { id: into.id, name: into.name, uses: into.uses },
        });
      }
    }
    return suggestions;
  });
}

// "Not the same": stop suggesting that `fromId` be merged into `intoId`.
export async function dismissMergeSuggestion(
  householdId: string,
  fromId: string,
  intoId: string,
): Promise<void> {
  if (fromId === intoId) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'A food is the same as itself' });
  }
  return withHousehold(householdId, async (tx) => {
    await ownFood(tx, householdId, fromId);
    await ownFood(tx, householdId, intoId);
    await tx
      .insert(foodMergeDismissal)
      .values({ householdId, fromFoodId: fromId, intoFoodId: intoId })
      .onConflictDoNothing();
  });
}

// Where the household usually buys a food, or null for any store (D69).
export async function setFoodStore(
  householdId: string,
  id: string,
  storeId: string | null,
): Promise<void> {
  await withHousehold(householdId, async (tx) => {
    await ownFood(tx, householdId, id);
    if (storeId !== null) await ownStoreTx(tx, householdId, storeId);
    await tx
      .update(food)
      .set({ usualStoreId: storeId })
      .where(and(eq(food.householdId, householdId), eq(food.id, id)));
  });
}

// The brand the household prefers, or null for none; `brandOnly` only holds with a brand (D69).
export async function setFoodBrand(
  householdId: string,
  id: string,
  brand: string | null,
  brandOnly: boolean,
): Promise<void> {
  const value =
    brand === null
      ? null
      : brand
          .split(' ')
          .filter((w) => w !== '')
          .join(' ') || null;
  if (value !== null && value.length > 60) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'Name the brand in 60 characters or fewer',
    });
  }
  await withHousehold(householdId, async (tx) => {
    await ownFood(tx, householdId, id);
    await tx
      .update(food)
      .set({ preferredBrand: value, brandOnly: value !== null && brandOnly })
      .where(and(eq(food.householdId, householdId), eq(food.id, id)));
  });
}
