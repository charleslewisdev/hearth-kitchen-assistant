import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { resetDb } from '../../test/db';
import { createHousehold, liftHouseholdCap } from '../../test/factories';
import { food } from '../db/schema';
import { withHousehold } from './tenant';
import { listFoods, setFoodDepartment } from './foods';
import { addManualItem, getActiveList } from './shopping';
import { backfillFoodDepartments } from './food-departments';

// Foods as the older lookup left them: under Other.
async function unfiledFood(householdId: string, name: string, normalizedName: string) {
  await withHousehold(householdId, (tx) =>
    tx.insert(food).values({ householdId, name, normalizedName, department: null }),
  );
}

describe('backfillFoodDepartments (#60)', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('files foods the lookup can now place, with their unchecked list lines, once', async () => {
    const a = await createHousehold();
    await unfiledFood(a, 'sharp cheddar, store brand block', 'sharp cheddar, store brand block');
    await unfiledFood(a, 'mystery spice blend', 'mystery spice blend');
    const line = await addManualItem(a, 'sharp cheddar, store brand block');
    await withHousehold(a, (tx) => tx.update(food).set({ department: null }));

    // The comma food, and the plain cheddar the typed staple made.
    expect(await backfillFoodDepartments()).toBe(2);
    const foods = await listFoods(a);
    expect(foods.filter((f) => f.name.startsWith('sharp')).map((f) => f.department)).toEqual([
      'Dairy',
      'Dairy',
    ]);
    expect(foods.find((f) => f.name.startsWith('mystery'))?.department).toBeNull();
    expect((await getActiveList(a)).items.find((i) => i.id === line.id)?.department).toBe('Dairy');

    // A food the cook files under Other afterwards stays there: the pass runs once.
    const cheddar = foods.find((f) => f.name.startsWith('sharp'))!;
    await setFoodDepartment(a, cheddar.id, null);
    expect(await backfillFoodDepartments()).toBe(0);
    expect((await listFoods(a)).find((f) => f.id === cheddar.id)?.department).toBeNull();
  });

  it('runs for each household on its own', async () => {
    await liftHouseholdCap();
    const a = await createHousehold();
    const b = await createHousehold();
    await unfiledFood(a, 'butter, or oil', 'butter, or oil');
    await unfiledFood(b, 'yogurt, strawberry', 'yogurt, strawberry');
    expect(await backfillFoodDepartments()).toBe(2);
    const [bFood] = await withHousehold(b, (tx) =>
      tx.select().from(food).where(eq(food.householdId, b)),
    );
    expect(bFood?.department).toBe('Dairy');
  });
});
