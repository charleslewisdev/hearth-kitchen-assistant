import { router } from '../trpc';
import { allergenRouter } from './allergen';
import { cookLogRouter } from './cook-log';
import { foodRouter } from './food';
import { householdRouter } from './household';
import { importRouter } from './import';
import { planRouter } from './plan';
import { recipeRouter } from './recipe';
import { recipeFileRouter } from './recipe-file';
import { shoppingRouter } from './shopping';
import { storeRouter } from './store';
import { tagRouter } from './tag';

export const appRouter = router({
  allergen: allergenRouter,
  cookLog: cookLogRouter,
  food: foodRouter,
  household: householdRouter,
  import: importRouter,
  plan: planRouter,
  recipe: recipeRouter,
  recipeFile: recipeFileRouter,
  shoppingList: shoppingRouter,
  store: storeRouter,
  tag: tagRouter,
});
export type AppRouter = typeof appRouter;
