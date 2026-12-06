import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { resetDb } from '../../test/db';
import { createHousehold, liftHouseholdCap } from '../../test/factories';
import { food, householdSettings, shoppingListItem } from '../db/schema';
import { withHousehold } from './tenant';
import { listFoods, setFoodDepartment } from './foods';
import { addManualItem, getActiveList, setChecked, updateItem } from './shopping';
import { backfillFoodDepartments } from './food-departments';

// A household as migration 0024 finds it: existing before the fix, so marked for the pass.
async function markPending(householdId: string) {
  await withHousehold(householdId, (tx) =>
    tx
      .insert(householdSettings)
      .values({ householdId, departmentsRefilePending: true })
      .onConflictDoUpdate({
        target: householdSettings.householdId,
        set: { departmentsRefilePending: true },
      }),
  );
}

// A food, and its list lines, as the older lookup left them: under Other.
async function unfileAll(householdId: string) {
  await withHousehold(householdId, async (tx) => {
    await tx.update(food).set({ department: null }).where(eq(food.householdId, householdId));
    await tx
      .update(shoppingListItem)
      .set({ department: null })
      .where(eq(shoppingListItem.householdId, householdId));
  });
}

describe('backfillFoodDepartments (#60)', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('files foods the lookup can now place, with their open list lines, once', async () => {
    const a = await createHousehold();
    const open = await addManualItem(a, 'sharp cheddar, store brand block');
    const bought = await addManualItem(a, 'sharp cheddar');
    const own = await addManualItem(a, '1 lb sharp cheddar');
    await addManualItem(a, 'mystery spice blend');
    await unfileAll(a);
    await setChecked(a, bought.id, true);
    await updateItem(a, own.id, { department: 'Frozen' });
    await markPending(a);

    expect(await backfillFoodDepartments()).toBe(1);
    const foods = await listFoods(a);
    expect(foods.find((f) => f.name === 'sharp cheddar')?.department).toBe('Dairy');
    expect(foods.find((f) => f.name.startsWith('mystery'))?.department).toBeNull();
    const items = (await getActiveList(a)).items;
    expect(items.find((i) => i.id === open.id)?.department).toBe('Dairy');
    // A bought line, and one the cook filed on the list, are left as they are.
    expect(items.find((i) => i.id === bought.id)?.department).toBeNull();
    expect(items.find((i) => i.id === own.id)?.department).toBe('Frozen');

    // Filed under Other afterwards: stays there, since the pass has run.
    const cheddar = foods.find((f) => f.name === 'sharp cheddar')!;
    await setFoodDepartment(a, cheddar.id, null);
    expect(await backfillFoodDepartments()).toBe(0);
    expect((await listFoods(a)).find((f) => f.id === cheddar.id)?.department).toBeNull();
  });

  it('never touches a household made after the fix', async () => {
    const a = await createHousehold();
    await addManualItem(a, 'sharp cheddar');
    await unfileAll(a);
    expect(await backfillFoodDepartments()).toBe(0);
    expect((await listFoods(a))[0]?.department).toBeNull();
  });

  it('runs for each marked household on its own', async () => {
    await liftHouseholdCap();
    const a = await createHousehold();
    const b = await createHousehold();
    await addManualItem(a, 'butter');
    await addManualItem(b, 'yogurt');
    await unfileAll(a);
    await unfileAll(b);
    await markPending(b);
    expect(await backfillFoodDepartments()).toBe(1);
    expect((await listFoods(a))[0]?.department).toBeNull();
    expect((await listFoods(b))[0]?.department).toBe('Dairy');
  });
});
