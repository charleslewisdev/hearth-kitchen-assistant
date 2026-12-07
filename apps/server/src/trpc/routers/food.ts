import { z } from 'zod';
import { router, protectedProcedure } from '../trpc';
import { BUY_UNITS, CANONICAL_UNITS, DEPARTMENTS, MAX_BRAND_WORDS } from '@hearth/shared';
import {
  answerStarterStaples,
  deleteAllUnusedFoods,
  dismissMergeSuggestion,
  mergeSuggestions,
  deleteUnusedFood,
  listFoods,
  mergeFoods,
  renameFood,
  searchFoods,
  setAlwaysHave,
  setFoodBrand,
  setFoodStore,
  setBuyUnit,
  setFoodDepartment,
  starterStaplesOffer,
} from '../../repo/foods';
import { MAX_SEARCH_LENGTH } from './recipe';
import { addBrand, listBrands, removeBrand } from '../../repo/brands';

export const foodRouter = router({
  /**
   * Prefix suggestions for the Library's `contains {ingredient}` token.
   *
   * Its whole job is turning what a cook is typing into one of the household's canonical foods,
   * which is what makes the ingredient filter match the food row rather than a spelling. The
   * Foods screen has its own procedures below; this one stays a prefix lookup.
   *
   * `q` is required and non-empty, because a suggestion list for an empty box is the pantry.
   * The length cap is the recipe search box's own, since that box is what feeds this.
   */
  list: protectedProcedure
    .input(z.object({ q: z.string().min(1).max(MAX_SEARCH_LENGTH) }))
    .query(({ ctx, input }) => searchFoods(ctx.householdId, input.q)),

  // The Foods screen: every food with its usage, and the four ways to tidy one (D48).
  all: protectedProcedure.query(({ ctx }) => listFoods(ctx.householdId)),
  rename: protectedProcedure
    .input(z.object({ id: z.string().uuid(), name: z.string().trim().min(1).max(100) }))
    .mutation(({ ctx, input }) => renameFood(ctx.householdId, input.id, input.name)),
  setDepartment: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        department: z.enum(DEPARTMENTS as [string, ...string[]]).nullable(),
      }),
    )
    .mutation(({ ctx, input }) => setFoodDepartment(ctx.householdId, input.id, input.department)),
  merge: protectedProcedure
    .input(z.object({ fromId: z.string().uuid(), intoId: z.string().uuid() }))
    .mutation(({ ctx, input }) => mergeFoods(ctx.householdId, input.fromId, input.intoId)),
  remove: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(({ ctx, input }) => deleteUnusedFood(ctx.householdId, input.id)),
  removeUnused: protectedProcedure.mutation(({ ctx }) => deleteAllUnusedFoods(ctx.householdId)),

  // Things you always have (D65). Running low is on the list router, to be queued offline.
  setAlwaysHave: protectedProcedure
    .input(z.object({ id: z.string().uuid(), alwaysHave: z.boolean() }))
    .mutation(({ ctx, input }) => setAlwaysHave(ctx.householdId, input.id, input.alwaysHave)),
  // Where a food is usually bought, or null for any store (D69).
  setStore: protectedProcedure
    .input(z.object({ id: z.string().uuid(), storeId: z.string().uuid().nullable() }))
    .mutation(({ ctx, input }) => setFoodStore(ctx.householdId, input.id, input.storeId)),
  // The brand preferred, or null; brand only: no other will do (D69).
  setBrand: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        brand: z.string().trim().max(60).nullable(),
        brandOnly: z.boolean(),
      }),
    )
    .mutation(({ ctx, input }) =>
      setFoodBrand(ctx.householdId, input.id, input.brand, input.brandOnly),
    ),
  // How the store sells a food (D77), or null to show recipe units.
  setBuyUnit: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        buyUnit: z
          .object({
            unit: z.enum(BUY_UNITS as [string, ...string[]]),
            size: z.number().positive().max(10_000),
            of: z.enum(CANONICAL_UNITS).nullable(),
          })
          // "A jar holds 3 jars" says nothing the list could show.
          .refine((b) => b.of !== b.unit, { message: 'A buy unit cannot be measured in itself' })
          .nullable(),
      }),
    )
    .mutation(({ ctx, input }) => setBuyUnit(ctx.householdId, input.id, input.buyUnit)),
  // Foods that look like one food (D78), and "not the same" for a pair.
  mergeSuggestions: protectedProcedure.query(({ ctx }) => mergeSuggestions(ctx.householdId)),
  dismissMerge: protectedProcedure
    .input(z.object({ fromId: z.string().uuid(), intoId: z.string().uuid() }))
    .mutation(({ ctx, input }) =>
      dismissMergeSuggestion(ctx.householdId, input.fromId, input.intoId),
    ),
  // The household's own brand names, taken off the front of food names (D78).
  brands: protectedProcedure.query(({ ctx }) => listBrands(ctx.householdId)),
  addBrand: protectedProcedure
    .input(
      z.object({
        name: z
          .string()
          .trim()
          .min(1)
          .max(60)
          // Longer brands could never match the front of a food name.
          .refine((n) => n.split(' ').filter((w) => w !== '').length <= MAX_BRAND_WORDS, {
            message: 'A brand is at most three words',
          }),
      }),
    )
    .mutation(({ ctx, input }) => addBrand(ctx.householdId, input.name)),
  removeBrand: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(({ ctx, input }) => removeBrand(ctx.householdId, input.id)),
  // The starter set offered at the first Build shopping list, and the cook's answer to it.
  starterStaples: protectedProcedure.query(({ ctx }) => starterStaplesOffer(ctx.householdId)),
  answerStarterStaples: protectedProcedure
    .input(z.object({ foodIds: z.array(z.string().uuid()).max(50) }))
    .mutation(({ ctx, input }) => answerStarterStaples(ctx.householdId, input.foodIds)),
});
