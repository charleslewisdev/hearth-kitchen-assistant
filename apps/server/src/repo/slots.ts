import { and, asc, eq, sql } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { RECIPE_TYPES, type RecipeType } from '@hearth/shared';
import { householdMealSlot } from '../db/schema';
import { withHousehold, type Tx } from './tenant';
import { SLOT_NAME_TAKEN_MESSAGE } from '../messages';

/** A meal slot the household plans by (D67), in its order down a day. */
export interface MealSlot {
  id: string;
  name: string;
  position: number;
  hidden: boolean;
  suggestedTypes: RecipeType[];
}

/** What every household starts with, each suggesting recipes of its own type first. */
export const DEFAULT_SLOTS: ReadonlyArray<{ name: string; types: RecipeType[] }> = [
  { name: 'Breakfast', types: ['breakfast'] },
  { name: 'Lunch', types: ['lunch'] },
  { name: 'Snack', types: ['snack'] },
  { name: 'Dinner', types: ['dinner'] },
];

// A new slot suggests the recipe type of its name, when it has one ("Dessert" suggests desserts).
function typesFor(name: string): RecipeType[] {
  const lower = name.toLowerCase();
  return (RECIPE_TYPES as readonly string[]).includes(lower) ? [lower as RecipeType] : [];
}

async function readSlotsTx(tx: Tx, householdId: string): Promise<MealSlot[]> {
  return tx
    .select({
      id: householdMealSlot.id,
      name: householdMealSlot.name,
      position: householdMealSlot.position,
      hidden: householdMealSlot.hidden,
      suggestedTypes: householdMealSlot.suggestedTypes,
    })
    .from(householdMealSlot)
    .where(eq(householdMealSlot.householdId, householdId))
    .orderBy(
      asc(householdMealSlot.position),
      asc(householdMealSlot.createdAt),
      asc(householdMealSlot.id),
    );
}

/**
 * The household's slots, hidden ones included. A household that has none yet (made after the
 * migration) gets the four defaults here, on its first look; two first looks at once insert them
 * once, the name index turning the second away.
 */
export async function slotsTx(tx: Tx, householdId: string): Promise<MealSlot[]> {
  const found = await readSlotsTx(tx, householdId);
  if (found.length > 0) return found;
  await tx
    .insert(householdMealSlot)
    .values(
      DEFAULT_SLOTS.map((s, position) => ({
        householdId,
        name: s.name,
        position,
        suggestedTypes: s.types,
      })),
    )
    .onConflictDoNothing();
  return readSlotsTx(tx, householdId);
}

export async function listSlots(householdId: string): Promise<MealSlot[]> {
  return withHousehold(householdId, (tx) => slotsTx(tx, householdId));
}

/**
 * Lock every slot of the household, in one order, before a change that reads them all (a move,
 * a hide). Taken first and as `no key update`, so it neither deadlocks with another such change
 * nor blocks a meal being planned into a slot (which holds `key share`).
 */
async function lockSlotsTx(tx: Tx, householdId: string): Promise<void> {
  await tx.execute(
    sql`select id from household_meal_slot where household_id = ${householdId} order by id for no key update`,
  );
}

/** NOT_FOUND unless the slot is this household's: a planned meal never points elsewhere. */
export async function ownSlotTx(tx: Tx, householdId: string, id: string): Promise<void> {
  const [row] = await tx
    .select({ id: householdMealSlot.id })
    .from(householdMealSlot)
    .where(and(eq(householdMealSlot.householdId, householdId), eq(householdMealSlot.id, id)))
    .for('key share');
  if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: 'Meal slot not found' });
}

function clean(name: string): string {
  const out = name
    .split(' ')
    .filter((w) => w !== '')
    .join(' ');
  if (out.length < 1 || out.length > 30) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'Name the slot in 1 to 30 characters' });
  }
  return out;
}

function isNameTaken(err: unknown): boolean {
  const cause = (err as { cause?: { code?: string } })?.cause ?? (err as { code?: string });
  return cause?.code === '23505';
}

async function guardName<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (isNameTaken(err))
      throw new TRPCError({ code: 'CONFLICT', message: SLOT_NAME_TAKEN_MESSAGE });
    throw err;
  }
}

// A new slot, last down the day, suggesting recipes of its name's type when it names one.
export async function addSlot(householdId: string, name: string): Promise<MealSlot> {
  const value = clean(name);
  return guardName(() =>
    withHousehold(householdId, async (tx) => {
      await slotsTx(tx, householdId);
      const [created] = await tx
        .insert(householdMealSlot)
        .values({
          householdId,
          name: value,
          suggestedTypes: typesFor(value),
          position: sql`coalesce((select max(${householdMealSlot.position}) + 1 from ${householdMealSlot} where ${householdMealSlot.householdId} = ${householdId}), 0)`,
        })
        .returning();
      return {
        id: created!.id,
        name: created!.name,
        position: created!.position,
        hidden: created!.hidden,
        suggestedTypes: created!.suggestedTypes,
      };
    }),
  );
}

export async function renameSlot(householdId: string, id: string, name: string): Promise<void> {
  const value = clean(name);
  await guardName(() =>
    withHousehold(householdId, async (tx) => {
      await ownSlotTx(tx, householdId, id);
      await tx
        .update(householdMealSlot)
        .set({ name: value })
        .where(and(eq(householdMealSlot.householdId, householdId), eq(householdMealSlot.id, id)));
    }),
  );
}

// One place earlier or later down the day; at either end, nothing moves.
export async function moveSlot(
  householdId: string,
  id: string,
  direction: 'up' | 'down',
): Promise<void> {
  await withHousehold(householdId, async (tx) => {
    await lockSlotsTx(tx, householdId);
    const all = await readSlotsTx(tx, householdId);
    const at = all.findIndex((s) => s.id === id);
    if (at < 0) throw new TRPCError({ code: 'NOT_FOUND', message: 'Meal slot not found' });
    const to = direction === 'up' ? at - 1 : at + 1;
    if (at < 0 || to < 0 || to >= all.length) return;
    const order = [...all];
    [order[at], order[to]] = [order[to]!, order[at]!];
    for (const [position, s] of order.entries()) {
      await tx
        .update(householdMealSlot)
        .set({ position })
        .where(and(eq(householdMealSlot.householdId, householdId), eq(householdMealSlot.id, s.id)));
    }
  });
}

// Hide a slot the household doesn't use, or show it again. Its planned meals stay (D67).
export async function setSlotHidden(
  householdId: string,
  id: string,
  hidden: boolean,
): Promise<void> {
  await withHousehold(householdId, async (tx) => {
    // Locked first, so two phones hiding the last two shown slots at once can't both pass.
    await lockSlotsTx(tx, householdId);
    const all = await readSlotsTx(tx, householdId);
    if (!all.some((s) => s.id === id)) {
      throw new TRPCError({ code: 'NOT_FOUND', message: 'Meal slot not found' });
    }
    if (hidden) {
      // At least one slot stays shown, so the plan always has somewhere to put a meal.
      const shown = all.filter((s) => !s.hidden && s.id !== id);
      if (shown.length === 0) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Keep at least one slot shown' });
      }
    }
    await tx
      .update(householdMealSlot)
      .set({ hidden })
      .where(and(eq(householdMealSlot.householdId, householdId), eq(householdMealSlot.id, id)));
  });
}

// The recipe types a slot's picker offers first.
export async function setSlotTypes(
  householdId: string,
  id: string,
  types: readonly RecipeType[],
): Promise<void> {
  await withHousehold(householdId, async (tx) => {
    await ownSlotTx(tx, householdId, id);
    await tx
      .update(householdMealSlot)
      .set({ suggestedTypes: [...new Set(types)] })
      .where(and(eq(householdMealSlot.householdId, householdId), eq(householdMealSlot.id, id)));
  });
}
