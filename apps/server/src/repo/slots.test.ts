import { describe, it, expect, beforeEach } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { resetDb } from '../../test/db';
import { createHousehold, db, liftHouseholdCap, slotOf } from '../../test/factories';
import { householdMealSlot } from '../db/schema';
import { withHousehold } from './tenant';
import { createRecipe } from './recipes';
import { addEntry, buildListFromToday, getWeek, updateEntry } from './plan';
import { getActiveList } from './shopping';
import { addSlot, listSlots, moveSlot, renameSlot, setSlotHidden, setSlotTypes } from './slots';

const WED = '2026-09-23';

async function names(a: string) {
  return (await listSlots(a)).map((s) => (s.hidden ? `(${s.name})` : s.name));
}

describe('meal slots the household defines (D67)', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('starts every household with Breakfast, Lunch, Snack and Dinner, each suggesting its type', async () => {
    const a = await createHousehold();
    const slots = await listSlots(a);
    expect(slots.map((s) => [s.name, s.suggestedTypes])).toEqual([
      ['Breakfast', ['breakfast']],
      ['Lunch', ['lunch']],
      ['Snack', ['snack']],
      ['Dinner', ['dinner']],
    ]);
    // Asked again, still four: the defaults are made once.
    expect(await listSlots(a)).toHaveLength(4);
  });

  it('adds, renames, reorders and hides slots, and refuses a second of one name', async () => {
    const a = await createHousehold();
    const packed = await addSlot(a, '  Packed   lunch ');
    expect(packed).toMatchObject({ name: 'Packed lunch', suggestedTypes: [] });
    const dessert = await addSlot(a, 'Dessert');
    expect(dessert.suggestedTypes).toEqual(['dessert']);
    await moveSlot(a, packed.id, 'up');
    await moveSlot(a, packed.id, 'up');
    expect(await names(a)).toEqual([
      'Breakfast',
      'Lunch',
      'Packed lunch',
      'Snack',
      'Dinner',
      'Dessert',
    ]);
    await expect(addSlot(a, 'snack')).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(renameSlot(a, packed.id, 'DINNER')).rejects.toMatchObject({ code: 'CONFLICT' });
    await renameSlot(a, packed.id, 'School lunch');
    await setSlotHidden(a, await slotOf(a, 'snack'), true);
    expect(await names(a)).toEqual([
      'Breakfast',
      'Lunch',
      'School lunch',
      '(Snack)',
      'Dinner',
      'Dessert',
    ]);
    await setSlotTypes(a, packed.id, ['lunch', 'snack', 'lunch']);
    expect((await listSlots(a)).find((s) => s.id === packed.id)!.suggestedTypes).toEqual([
      'lunch',
      'snack',
    ]);
    await expect(addSlot(a, '   ')).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('keeps at least one slot shown', async () => {
    const a = await createHousehold();
    const slots = await listSlots(a);
    for (const s of slots.slice(0, 3)) await setSlotHidden(a, s.id, true);
    await expect(setSlotHidden(a, slots[3]!.id, true)).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
  });

  it('keeps meals in a hidden slot: they show, move and build', async () => {
    const a = await createHousehold();
    const soup = await createRecipe(a, {
      title: 'Soup',
      servings: 2,
      ingredientLines: ['1 cup rice'],
    });
    const snack = await slotOf(a, 'snack');
    const entry = await addEntry(a, { date: WED, slotId: snack, recipeId: soup.id, servings: 2 });
    await setSlotHidden(a, snack, true);
    const week = await getWeek(a, WED);
    expect(week.entries.map((e) => e.slotId)).toEqual([snack]);
    expect(week.slots.find((s) => s.id === snack)!.hidden).toBe(true);
    await buildListFromToday(a, '2026-09-20');
    expect((await getActiveList(a)).items.map((i) => i.name)).toEqual(['rice']);
    const dinner = await slotOf(a, 'dinner');
    expect((await updateEntry(a, entry.id, { slotId: dinner }))!.slotId).toBe(dinner);
  });

  it('takes moves and hides from two phones at once without a deadlock or every slot hidden', async () => {
    const a = await createHousehold();
    const [b, l, s, d] = await listSlots(a);
    for (let round = 0; round < 5; round++) {
      await Promise.all([moveSlot(a, b!.id, 'down'), moveSlot(a, d!.id, 'up')]);
    }
    expect(await listSlots(a)).toHaveLength(4);
    await setSlotHidden(a, b!.id, true);
    await setSlotHidden(a, s!.id, true);
    // Lunch and Dinner are the last two shown: hiding both at once leaves one.
    const results = await Promise.allSettled([
      setSlotHidden(a, l!.id, true),
      setSlotHidden(a, d!.id, true),
    ]);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect((await listSlots(a)).filter((x) => !x.hidden)).toHaveLength(1);
  });

  it('lets a household with slots and planned meals be deleted', async () => {
    const a = await createHousehold();
    const soup = await createRecipe(a, { title: 'Soup', servings: 2 });
    await addEntry(a, {
      date: WED,
      slotId: await slotOf(a, 'dinner'),
      recipeId: soup.id,
      servings: 2,
    });
    await db.execute(sql`delete from organization where id = ${a}`);
    const left = await db.execute(
      sql`select count(*)::int as n from household_meal_slot where household_id = ${a}`,
    );
    expect(left.rows[0]).toEqual({ n: 0 });
  });

  it('keeps households apart', async () => {
    await liftHouseholdCap();
    const a = await createHousehold();
    const b = await createHousehold();
    const theirs = await slotOf(a, 'dinner');
    const soup = await createRecipe(b, { title: 'Soup', servings: 2 });
    // B can't plan into A's slot, or move a meal there, or change A's slots.
    await expect(
      addEntry(b, { date: WED, slotId: theirs, recipeId: soup.id, servings: 2 }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const mine = await addEntry(b, {
      date: WED,
      slotId: await slotOf(b, 'dinner'),
      recipeId: soup.id,
      servings: 2,
    });
    await expect(updateEntry(b, mine.id, { slotId: theirs })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(renameSlot(b, theirs, 'Mine')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(setSlotHidden(b, theirs, true)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(moveSlot(b, theirs, 'up')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(setSlotTypes(b, theirs, [])).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(
      await withHousehold(b, (tx) =>
        tx.select().from(householdMealSlot).where(eq(householdMealSlot.householdId, a)),
      ),
    ).toEqual([]);
    await expect(
      withHousehold(b, (tx) =>
        tx.insert(householdMealSlot).values({ householdId: a, name: 'Sneaky' }),
      ),
    ).rejects.toThrow();
    expect(await names(a)).toEqual(['Breakfast', 'Lunch', 'Snack', 'Dinner']);
  });
});
