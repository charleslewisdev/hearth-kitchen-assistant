import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { MAX_LIST_AMOUNT_LENGTH, parseListAmount } from '@hearth/shared';
import { router, protectedProcedure } from '../trpc';
import * as shopping from '../../repo/shopping';
import { setNeedNext } from '../../repo/foods';

export const shoppingRouter = router({
  get: protectedProcedure.query(({ ctx }) => shopping.getActiveList(ctx.householdId)),
  addRecipe: protectedProcedure
    .input(z.object({ recipeId: z.string().uuid(), servings: z.number().int().positive() }))
    .mutation(({ ctx, input }) =>
      shopping.addRecipeToList(ctx.householdId, input.recipeId, input.servings),
    ),
  addItem: protectedProcedure
    .input(z.object({ text: z.string().min(1) }))
    .mutation(({ ctx, input }) => shopping.addManualItem(ctx.householdId, input.text)),
  updateItem: protectedProcedure
    .input(
      z.object({
        itemId: z.string().uuid(),
        name: z.string().min(1).optional(),
        quantity: z.number().nullable().optional(),
        unit: z.string().nullable().optional(),
        department: z.string().nullable().optional(),
        position: z.number().int().optional(),
      }),
    )
    .mutation(({ ctx, input }) => {
      const { itemId, ...patch } = input;
      return shopping.updateItem(ctx.householdId, itemId, patch);
    }),
  // Change one item's amount in place from what the cook typed (D54). `seen` is the amount the
  // edit started from; the repo refuses the edit with CONFLICT if the item no longer has it.
  setAmount: protectedProcedure
    .input(
      z.object({
        itemId: z.string().uuid(),
        // Room for surrounding spaces; the parser takes MAX_LIST_AMOUNT_LENGTH once trimmed.
        text: z.string().max(MAX_LIST_AMOUNT_LENGTH * 2),
        seen: z.object({
          quantity: z.number().finite().nullable(),
          unit: z.string().max(MAX_LIST_AMOUNT_LENGTH).nullable(),
        }),
      }),
    )
    .mutation(({ ctx, input }) => {
      const amount = parseListAmount(input.text);
      // The text stays out of the message (D38).
      if (!amount) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Not an amount' });
      return shopping.setItemAmount(ctx.householdId, input.itemId, amount, input.seen);
    }),
  toggleChecked: protectedProcedure
    .input(z.object({ itemId: z.string().uuid(), checked: z.boolean() }))
    .mutation(({ ctx, input }) =>
      shopping.setChecked(ctx.householdId, input.itemId, input.checked),
    ),
  // Buy this line at one of the household's stores, or null to follow its food (D69).
  setStore: protectedProcedure
    .input(z.object({ itemId: z.string().uuid(), storeId: z.string().uuid().nullable() }))
    .mutation(({ ctx, input }) =>
      shopping.setItemStore(ctx.householdId, input.itemId, input.storeId),
    ),
  removeItem: protectedProcedure
    .input(z.object({ itemId: z.string().uuid() }))
    .mutation(({ ctx, input }) => shopping.removeItem(ctx.householdId, input.itemId)),
  // "Need it this time": an always-have food onto the current list (D65).
  addFood: protectedProcedure
    .input(z.object({ foodId: z.string().uuid() }))
    .mutation(({ ctx, input }) => shopping.addFoodToList(ctx.householdId, input.foodId)),
  // "We always have this" from a line's menu: mark the food and take its open lines off (D65).
  markAlwaysHave: protectedProcedure
    .input(z.object({ foodId: z.string().uuid(), itemId: z.string().uuid() }))
    .mutation(({ ctx, input }) =>
      shopping.markAlwaysHave(ctx.householdId, input.foodId, input.itemId),
    ),
  // Running low (D65), here rather than on the food router so a tap made offline in the store is
  // queued with the list's other changes.
  setRunningLow: protectedProcedure
    .input(z.object({ foodId: z.string().uuid(), runningLow: z.boolean() }))
    .mutation(({ ctx, input }) => setNeedNext(ctx.householdId, input.foodId, input.runningLow)),
  clearChecked: protectedProcedure.mutation(({ ctx }) => shopping.clearChecked(ctx.householdId)),
});
