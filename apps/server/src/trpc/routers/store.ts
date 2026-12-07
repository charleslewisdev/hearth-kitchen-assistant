import { z } from 'zod';
import { router, protectedProcedure } from '../trpc';
import * as stores from '../../repo/stores';

const name = z.string().trim().min(1).max(40);

// The stores a household shops at, in trip order (D69).
export const storeRouter = router({
  list: protectedProcedure.query(({ ctx }) => stores.listStores(ctx.householdId)),
  add: protectedProcedure
    .input(z.object({ name }))
    .mutation(({ ctx, input }) => stores.addStore(ctx.householdId, input.name)),
  rename: protectedProcedure
    .input(z.object({ id: z.string().uuid(), name }))
    .mutation(({ ctx, input }) => stores.renameStore(ctx.householdId, input.id, input.name)),
  move: protectedProcedure
    .input(z.object({ id: z.string().uuid(), direction: z.enum(['up', 'down']) }))
    .mutation(({ ctx, input }) => stores.moveStore(ctx.householdId, input.id, input.direction)),
  remove: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(({ ctx, input }) => stores.removeStore(ctx.householdId, input.id)),
});
