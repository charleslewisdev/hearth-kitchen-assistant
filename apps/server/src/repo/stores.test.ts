import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { resetDb } from '../../test/db';
import { createHousehold, liftHouseholdCap } from '../../test/factories';
import { store } from '../db/schema';
import { withHousehold } from './tenant';
import { addStore, listStores, moveStore, removeStore, renameStore } from './stores';
import { listFoods, mergeFoods, setFoodBrand, setFoodStore } from './foods';
import { addManualItem, getActiveList, setItemStore } from './shopping';

async function names(a: string) {
  return (await listStores(a)).map((s) => s.name);
}

describe('stores and brands (D69)', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('keeps stores in trip order, moves them, and refuses a second of one name', async () => {
    const a = await createHousehold();
    await addStore(a, '  Fresh   Market ');
    const big = await addStore(a, 'Big Box');
    await addStore(a, 'Corner Shop');
    expect(await names(a)).toEqual(['Fresh Market', 'Big Box', 'Corner Shop']);
    await moveStore(a, big.id, 'up');
    expect(await names(a)).toEqual(['Big Box', 'Fresh Market', 'Corner Shop']);
    // At the top already: nothing moves.
    await moveStore(a, big.id, 'up');
    await moveStore(a, big.id, 'down');
    await moveStore(a, big.id, 'down');
    expect(await names(a)).toEqual(['Fresh Market', 'Corner Shop', 'Big Box']);
    await moveStore(a, big.id, 'down');
    expect(await names(a)).toEqual(['Fresh Market', 'Corner Shop', 'Big Box']);
    await expect(addStore(a, 'big box')).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(renameStore(a, big.id, 'FRESH MARKET')).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    await renameStore(a, big.id, 'Warehouse');
    expect(await names(a)).toEqual(['Fresh Market', 'Corner Shop', 'Warehouse']);
    await expect(addStore(a, '   ')).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('puts a line at its own store, else its food’s, and shows the brand', async () => {
    const a = await createHousehold();
    const fresh = await addStore(a, 'Fresh Market');
    const big = await addStore(a, 'Big Box');
    const butter = await addManualItem(a, 'butter');
    const foodId = butter.foodId!;
    await setFoodStore(a, foodId, fresh.id);
    await setFoodBrand(a, foodId, '  Kerry  ', true);
    let line = (await getActiveList(a)).items[0]!;
    expect(line).toMatchObject({
      storeId: fresh.id,
      ownStoreId: null,
      preferredBrand: 'Kerry',
      brandOnly: true,
    });
    expect((await getActiveList(a)).stores.map((s) => s.name)).toEqual(['Fresh Market', 'Big Box']);
    // This line at the other store; back to following its food.
    await setItemStore(a, butter.id, big.id);
    line = (await getActiveList(a)).items[0]!;
    expect(line).toMatchObject({ storeId: big.id, ownStoreId: big.id });
    await setItemStore(a, butter.id, null);
    expect((await getActiveList(a)).items[0]!.storeId).toBe(fresh.id);

    // No brand, no "brand only".
    await setFoodBrand(a, foodId, null, true);
    expect((await listFoods(a)).find((f) => f.id === foodId)).toMatchObject({
      preferredBrand: null,
      brandOnly: false,
      usualStoreId: fresh.id,
    });
  });

  it('sends a deleted store’s foods and lines to any store', async () => {
    const a = await createHousehold();
    const fresh = await addStore(a, 'Fresh Market');
    const item = await addManualItem(a, 'butter');
    await setFoodStore(a, item.foodId!, fresh.id);
    await setItemStore(a, item.id, fresh.id);
    expect(await removeStore(a, fresh.id)).toBe(true);
    const line = (await getActiveList(a)).items[0]!;
    expect(line).toMatchObject({ storeId: null, ownStoreId: null });
    expect((await listFoods(a))[0]!.usualStoreId).toBeNull();
    expect(await removeStore(a, fresh.id)).toBe(false);
  });

  it('carries a store and brand over to a merged food that had none', async () => {
    const a = await createHousehold();
    const fresh = await addStore(a, 'Fresh Market');
    const salted = await addManualItem(a, 'salted butter');
    const plain = await addManualItem(a, 'butter');
    await setFoodStore(a, salted.foodId!, fresh.id);
    await setFoodBrand(a, salted.foodId!, 'Kerry', false);
    await mergeFoods(a, salted.foodId!, plain.foodId!);
    expect((await listFoods(a)).find((f) => f.id === plain.foodId)).toMatchObject({
      usualStoreId: fresh.id,
      preferredBrand: 'Kerry',
    });
  });

  it('keeps a brand within 60 characters, a blank one as none, and the kept food’s own on a merge', async () => {
    const a = await createHousehold();
    const butter = await addManualItem(a, 'butter');
    const salted = await addManualItem(a, 'salted butter');
    await expect(setFoodBrand(a, butter.foodId!, 'x'.repeat(61), false)).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
    await setFoodBrand(a, butter.foodId!, '   ', true);
    expect((await listFoods(a)).find((f) => f.id === butter.foodId)).toMatchObject({
      preferredBrand: null,
      brandOnly: false,
    });
    await setFoodBrand(a, butter.foodId!, 'Lurpak', false);
    await setFoodBrand(a, salted.foodId!, 'Kerry', true);
    await mergeFoods(a, salted.foodId!, butter.foodId!);
    expect((await listFoods(a)).find((f) => f.id === butter.foodId)).toMatchObject({
      preferredBrand: 'Lurpak',
      brandOnly: false,
    });
  });

  it('takes moves from two phones at once without a deadlock', async () => {
    const a = await createHousehold();
    const one = await addStore(a, 'One');
    await addStore(a, 'Two');
    const three = await addStore(a, 'Three');
    for (let round = 0; round < 5; round++) {
      await Promise.all([moveStore(a, one.id, 'down'), moveStore(a, three.id, 'up')]);
    }
    expect(await listStores(a)).toHaveLength(3);
  });

  it('keeps households apart', async () => {
    await liftHouseholdCap();
    const a = await createHousehold();
    const b = await createHousehold();
    const theirs = await addStore(a, 'Fresh Market');
    // B may have a store of the same name.
    await addStore(b, 'Fresh Market');
    const item = await addManualItem(b, 'butter');
    // A food or a line never points at another household's store.
    await expect(setFoodStore(b, item.foodId!, theirs.id)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(setItemStore(b, item.id, theirs.id)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(renameStore(b, theirs.id, 'Mine')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(moveStore(b, theirs.id, 'up')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await removeStore(b, theirs.id)).toBe(false);
    expect(await names(a)).toEqual(['Fresh Market']);
    expect(
      await withHousehold(b, (tx) => tx.select().from(store).where(eq(store.householdId, a))),
    ).toEqual([]);
    await expect(
      withHousehold(b, (tx) => tx.insert(store).values({ householdId: a, name: 'Sneaky' })),
    ).rejects.toThrow();
    // A's line can't be moved by B.
    const mine = await addManualItem(a, 'milk');
    const bStore = (await listStores(b))[0]!;
    expect(await setItemStore(b, mine.id, bStore.id)).toBe(false);
  });
});
