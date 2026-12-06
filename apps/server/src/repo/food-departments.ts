import { and, eq, isNull } from 'drizzle-orm';
import { departmentFor } from '@hearth/shared';
import { db } from '../db/client';
import { organization } from '../db/auth-schema';
import { food, householdSettings, shoppingListItem } from '../db/schema';
import { withHousehold } from './tenant';

/**
 * File the foods a household had under Other before the department lookup learned to read past a
 * comma and package words (#60): "sharp cheddar, store brand block" was Other and is Dairy. Their
 * unchecked list lines move with them, since a line keeps its own copy of the department.
 *
 * Once per household, at start: the pass is recorded in `household_settings`, so a food the cook
 * files under Other afterwards is never moved again. Only foods with no department are touched,
 * and only when the lookup now finds one. D38: a count, never a name.
 */
export async function backfillFoodDepartments(): Promise<number> {
  const households = await db.select({ id: organization.id }).from(organization);
  let filed = 0;
  for (const household of households) {
    filed += await withHousehold(household.id, async (tx) => {
      const [settings] = await tx
        .select({ at: householdSettings.departmentsRefiledAt })
        .from(householdSettings)
        .where(eq(householdSettings.householdId, household.id));
      if (settings?.at != null) return 0;

      const unfiled = await tx
        .select({ id: food.id, name: food.name })
        .from(food)
        .where(and(eq(food.householdId, household.id), isNull(food.department)));
      let count = 0;
      for (const row of unfiled) {
        const department = departmentFor(row.name);
        if (department === null) continue;
        await tx
          .update(food)
          .set({ department })
          .where(and(eq(food.id, row.id), isNull(food.department)));
        await tx
          .update(shoppingListItem)
          .set({ department })
          .where(
            and(
              eq(shoppingListItem.householdId, household.id),
              eq(shoppingListItem.foodId, row.id),
              eq(shoppingListItem.checked, false),
              isNull(shoppingListItem.department),
            ),
          );
        count += 1;
      }
      await tx
        .insert(householdSettings)
        .values({ householdId: household.id, departmentsRefiledAt: new Date() })
        .onConflictDoUpdate({
          target: householdSettings.householdId,
          set: { departmentsRefiledAt: new Date() },
        });
      return count;
    });
  }
  return filed;
}
