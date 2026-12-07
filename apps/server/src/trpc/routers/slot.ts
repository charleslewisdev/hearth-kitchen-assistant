import { z } from 'zod';
import { RECIPE_TYPES } from '@hearth/shared';
import { router, protectedProcedure } from '../trpc';
import * as slots from '../../repo/slots';

const name = z.string().trim().min(1).max(30);
const id = z.string().uuid();

// The meal slots a household plans by (D67): renamed, reordered, added or hidden, never deleted.
export const slotRouter = router({
  list: protectedProcedure.query(({ ctx }) => slots.listSlots(ctx.householdId)),
  add: protectedProcedure
    .input(z.object({ name }))
    .mutation(({ ctx, input }) => slots.addSlot(ctx.householdId, input.name)),
  rename: protectedProcedure
    .input(z.object({ id, name }))
    .mutation(({ ctx, input }) => slots.renameSlot(ctx.householdId, input.id, input.name)),
  move: protectedProcedure
    .input(z.object({ id, direction: z.enum(['up', 'down']) }))
    .mutation(({ ctx, input }) => slots.moveSlot(ctx.householdId, input.id, input.direction)),
  setHidden: protectedProcedure
    .input(z.object({ id, hidden: z.boolean() }))
    .mutation(({ ctx, input }) => slots.setSlotHidden(ctx.householdId, input.id, input.hidden)),
  setTypes: protectedProcedure
    .input(z.object({ id, types: z.array(z.enum(RECIPE_TYPES)).max(RECIPE_TYPES.length) }))
    .mutation(({ ctx, input }) => slots.setSlotTypes(ctx.householdId, input.id, input.types)),
});
