import { and, asc, eq, sql } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { store } from '../db/schema';
import { withHousehold, type Tx } from './tenant';
import { STORE_NAME_TAKEN_MESSAGE } from '../messages';

/** A store the household shops at, in its order (D69). */
export interface Store {
  id: string;
  name: string;
  position: number;
}

export async function storesTx(tx: Tx, householdId: string): Promise<Store[]> {
  return tx
    .select({ id: store.id, name: store.name, position: store.position })
    .from(store)
    .where(eq(store.householdId, householdId))
    .orderBy(asc(store.position), asc(store.createdAt), asc(store.id));
}

export async function listStores(householdId: string): Promise<Store[]> {
  return withHousehold(householdId, (tx) => storesTx(tx, householdId));
}

/**
 * NOT_FOUND unless the store is this household's: a food or a line never points elsewhere. Held
 * (key share) until the transaction ends, so a removal at the same moment waits rather than
 * turning the write that follows into a foreign-key error.
 */
export async function ownStoreTx(tx: Tx, householdId: string, id: string): Promise<void> {
  const [row] = await tx
    .select({ id: store.id })
    .from(store)
    .where(and(eq(store.householdId, householdId), eq(store.id, id)))
    .for('key share');
  if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: 'Store not found' });
}

function clean(name: string): string {
  const out = name
    .split(' ')
    .filter((w) => w !== '')
    .join(' ');
  if (out.length < 1 || out.length > 40) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'Name the store in 1 to 40 characters' });
  }
  return out;
}

function isNameTaken(err: unknown): boolean {
  const cause = (err as { cause?: { code?: string } })?.cause ?? (err as { code?: string });
  return cause?.code === '23505';
}

const NAME_TAKEN = STORE_NAME_TAKEN_MESSAGE;

// A new store, last in the order.
export async function addStore(householdId: string, name: string): Promise<Store> {
  const value = clean(name);
  try {
    return await withHousehold(householdId, async (tx) => {
      const [created] = await tx
        .insert(store)
        .values({
          householdId,
          name: value,
          position: sql`coalesce((select max(${store.position}) + 1 from ${store} where ${store.householdId} = ${householdId}), 0)`,
        })
        .returning({ id: store.id, name: store.name, position: store.position });
      return created!;
    });
  } catch (err) {
    if (isNameTaken(err)) throw new TRPCError({ code: 'CONFLICT', message: NAME_TAKEN });
    throw err;
  }
}

export async function renameStore(householdId: string, id: string, name: string): Promise<void> {
  const value = clean(name);
  try {
    await withHousehold(householdId, async (tx) => {
      await ownStoreTx(tx, householdId, id);
      await tx
        .update(store)
        .set({ name: value })
        .where(and(eq(store.householdId, householdId), eq(store.id, id)));
    });
  } catch (err) {
    if (isNameTaken(err)) throw new TRPCError({ code: 'CONFLICT', message: NAME_TAKEN });
    throw err;
  }
}

// One place earlier or later in the order; at either end, nothing moves.
export async function moveStore(
  householdId: string,
  id: string,
  direction: 'up' | 'down',
): Promise<void> {
  await withHousehold(householdId, async (tx) => {
    // Lock the household's stores first, in one order and as `no key update`: two moves at
    // once then wait for each other rather than deadlock, and a line or food being pointed at a
    // store (which holds `key share`) is not blocked.
    await tx.execute(
      sql`select id from store where household_id = ${householdId} order by id for no key update`,
    );
    const all = await storesTx(tx, householdId);
    const at = all.findIndex((s) => s.id === id);
    if (at < 0) throw new TRPCError({ code: 'NOT_FOUND', message: 'Store not found' });
    const to = direction === 'up' ? at - 1 : at + 1;
    if (at < 0 || to < 0 || to >= all.length) return;
    const order = [...all];
    [order[at], order[to]] = [order[to]!, order[at]!];
    for (const [position, s] of order.entries()) {
      await tx
        .update(store)
        .set({ position })
        .where(and(eq(store.householdId, householdId), eq(store.id, s.id)));
    }
  });
}

// Its foods and list lines go back to "Any store" (the foreign keys set them null).
export async function removeStore(householdId: string, id: string): Promise<boolean> {
  return withHousehold(householdId, async (tx) => {
    const deleted = await tx
      .delete(store)
      .where(and(eq(store.householdId, householdId), eq(store.id, id)))
      .returning({ id: store.id });
    return deleted.length > 0;
  });
}
