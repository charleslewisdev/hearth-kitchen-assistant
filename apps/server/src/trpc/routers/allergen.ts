import { z } from 'zod';
import { router, protectedProcedure } from '../trpc';
import * as allergens from '../../repo/allergens';

const level = z.enum(['avoid', 'check']);
const wordLevel = z.enum(['avoid', 'check', 'ignore']);

// Allergens the household watches for in every meal (D66), and where a recipe has them.
export const allergenRouter = router({
  list: protectedProcedure.query(({ ctx }) => allergens.listAllergens(ctx.householdId)),
  add: protectedProcedure
    .input(
      z.union([
        z.object({ key: z.string().min(1).max(40), level }),
        z.object({ label: z.string().trim().min(1).max(40), level }),
      ]),
    )
    .mutation(({ ctx, input }) => allergens.addAllergen(ctx.householdId, input)),
  setLevel: protectedProcedure
    .input(z.object({ id: z.string().uuid(), level }))
    .mutation(({ ctx, input }) =>
      allergens.setAllergenLevel(ctx.householdId, input.id, input.level),
    ),
  remove: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(({ ctx, input }) => allergens.removeAllergen(ctx.householdId, input.id)),
  addWord: protectedProcedure
    .input(
      z.object({
        allergenId: z.string().uuid(),
        word: z.string().trim().min(1).max(60),
        level: wordLevel.nullable().default(null),
      }),
    )
    .mutation(({ ctx, input }) =>
      allergens.addAllergenWord(ctx.householdId, input.allergenId, input.word, input.level),
    ),
  // One word's own level (corn syrup avoid, baking powder ignore), or null for the allergen's.
  setWordLevel: protectedProcedure
    .input(z.object({ id: z.string().uuid(), level: wordLevel.nullable() }))
    .mutation(({ ctx, input }) =>
      allergens.setAllergenWordLevel(ctx.householdId, input.id, input.level),
    ),
  removeWord: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(({ ctx, input }) => allergens.removeAllergenWord(ctx.householdId, input.id)),
  // Each line of a recipe with the allergens found in it, for the recipe screen to mark.
  forRecipe: protectedProcedure
    .input(z.object({ recipeId: z.string().uuid() }))
    .query(({ ctx, input }) => allergens.recipeAllergens(ctx.householdId, input.recipeId)),
  // The foods in a recipe that name an allergen, and whose labels are already read (D80).
  labelFoods: protectedProcedure
    .input(z.object({ recipeId: z.string().uuid() }))
    .query(({ ctx, input }) => allergens.labelFoods(ctx.householdId, input.recipeId)),
  // "Read the label": remember, or forget, to check this food's label for this allergen.
  setLabelCheck: protectedProcedure
    .input(z.object({ foodId: z.string().uuid(), allergenId: z.string().uuid(), on: z.boolean() }))
    .mutation(({ ctx, input }) =>
      allergens.setLabelCheck(ctx.householdId, input.foodId, input.allergenId, input.on),
    ),
  // Recipes with no allergen at either level: all "Pick another recipe" offers.
  allergenFreeRecipes: protectedProcedure.query(({ ctx }) =>
    allergens.allergenFreeRecipes(ctx.householdId),
  ),
});
