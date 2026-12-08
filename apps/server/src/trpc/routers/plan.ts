import { z } from 'zod';
import { isIsoDate } from '@hearth/shared';
import { router, protectedProcedure } from '../trpc';
import * as plan from '../../repo/plan';
import * as swaps from '../../repo/swaps';

// A calendar day as the client names it. Refined rather than a bare regex so 2026-02-30 is a 400
// here and not a 500 from Postgres.
const isoDate = z.string().max(10).refine(isIsoDate, 'Expected a YYYY-MM-DD date');
// A household's own meal slot (D67), by id; the repo checks it is this household's.
const slotId = z.string().uuid();
// The scaler's own bound would do, but nobody plans a meal for more than this many people.
const servings = z.number().int().positive().max(100);

export const planRouter = router({
  week: protectedProcedure
    .input(z.object({ date: isoDate }))
    .query(({ ctx, input }) => plan.getWeek(ctx.householdId, input.date)),
  add: protectedProcedure
    .input(z.object({ date: isoDate, slotId, recipeId: z.string().uuid(), servings }))
    .mutation(({ ctx, input }) => plan.addEntry(ctx.householdId, input)),
  update: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        date: isoDate.optional(),
        slotId: slotId.optional(),
        servings: servings.optional(),
      }),
    )
    .mutation(({ ctx, input }) => {
      const { id, ...patch } = input;
      return plan.updateEntry(ctx.householdId, id, patch);
    }),
  // "Pick another recipe": one with no allergens, in this meal's place (D66, D79).
  replaceRecipe: protectedProcedure
    .input(z.object({ id: z.string().uuid(), recipeId: z.string().uuid(), servings }))
    .mutation(({ ctx, input }) =>
      plan.replaceRecipe(ctx.householdId, input.id, input.recipeId, input.servings),
    ),
  // The lines of a meal's recipe that name an allergen, with this meal's swaps (D81).
  swapLines: protectedProcedure
    .input(z.object({ entryId: z.string().uuid() }))
    .query(({ ctx, input }) => swaps.swapLines(ctx.householdId, input.entryId)),
  // Swap a line on this meal: something else, none picked yet (null), or take the swap off.
  setSwap: protectedProcedure
    .input(
      z.object({
        entryId: z.string().uuid(),
        ingredientId: z.string().uuid(),
        change: z.union([
          z.object({ substitute: z.string().trim().min(1).max(80).nullable() }),
          z.object({ clear: z.literal(true) }),
        ]),
      }),
    )
    .mutation(({ ctx, input }) =>
      swaps.setSwap(ctx.householdId, input.entryId, input.ingredientId, input.change),
    ),
  // "I've checked" on a meal's allergen warning, with the key it was shown; null undoes it (D66).
  setAllergensChecked: protectedProcedure
    .input(z.object({ id: z.string().uuid(), key: z.string().min(1).max(64).nullable() }))
    .mutation(({ ctx, input }) => plan.setAllergensChecked(ctx.householdId, input.id, input.key)),
  remove: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(({ ctx, input }) => plan.removeEntry(ctx.householdId, input.id)),
  // After a servings change on a meal already on the list: update the list, or leave it (#12).
  syncListServings: protectedProcedure
    .input(z.object({ id: z.string().uuid(), choice: z.enum(['update', 'leave']) }))
    .mutation(({ ctx, input }) => plan.syncListServings(ctx.householdId, input.id, input.choice)),
  // Build shopping list from the client's today on, across weeks (D76).
  buildList: protectedProcedure
    .input(z.object({ today: isoDate }))
    .mutation(({ ctx, input }) => plan.buildListFromToday(ctx.householdId, input.today)),
  toBuild: protectedProcedure
    .input(z.object({ today: isoDate }))
    .query(({ ctx, input }) => plan.toBuild(ctx.householdId, input.today)),
  weekStart: protectedProcedure.query(({ ctx }) => plan.getWeekStart(ctx.householdId)),
  setWeekStart: protectedProcedure
    .input(z.object({ weekStart: z.number().int().min(0).max(6) }))
    .mutation(({ ctx, input }) => plan.setWeekStart(ctx.householdId, input.weekStart)),
});
