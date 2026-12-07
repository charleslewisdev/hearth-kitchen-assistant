import {
  pgTable,
  uuid,
  text,
  integer,
  numeric,
  timestamp,
  primaryKey,
  index,
  uniqueIndex,
  pgEnum,
  boolean,
  date,
  smallint,
  check,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { RECIPE_TYPES, TAG_COLORS } from '@hearth/shared';
import { organization, user } from './auth-schema';

export * from './auth-schema';

export const recipeType = pgEnum('recipe_type', RECIPE_TYPES);
export const scalingMode = pgEnum('scaling_mode', ['linear', 'fixed', 'sublinear', 'manual']);

const household = () =>
  text('household_id')
    .notNull()
    .references(() => organization.id, { onDelete: 'cascade' });

export const food = pgTable(
  'food',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: household(),
    name: text('name').notNull(),
    normalizedName: text('normalized_name').notNull(),
    department: text('department'),
    // The household keeps it in stock (D65): Build shopping list leaves it off.
    alwaysHave: boolean('always_have').notNull().default(false),
    // Running low: the next Build shopping list adds it once and clears this.
    needNext: boolean('need_next').notNull().default(false),
    // How the store sells it (D77): a head of garlic holds about 10 cloves, so `buy_unit` 'head',
    // `buy_unit_size` 10, `buy_unit_of` 'clove'. A null `buy_unit_of` counts whole ones (a dozen
    // eggs is 12). The list stores recipe units and shows buy units.
    buyUnit: text('buy_unit'),
    buyUnitSize: numeric('buy_unit_size'),
    buyUnitOf: text('buy_unit_of'),
    // Where the household usually buys it (D69); the list groups by store. Deleting the store
    // clears it here. Only ever one of the food's own household's stores (repo/stores.ts).
    usualStoreId: uuid('usual_store_id').references((): AnyPgColumn => store.id, {
      onDelete: 'set null',
    }),
    // The brand the household prefers, shown on the list; `brand_only` says no other will do
    // (a brand chosen for allergy safety), so no sale suggests another (D69).
    preferredBrand: text('preferred_brand'),
    brandOnly: boolean('brand_only').notNull().default(false),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => ({
    byHouseholdNorm: index('food_household_norm_idx').on(t.householdId, t.normalizedName),
    buyUnitWhole: check(
      'food_buy_unit_whole',
      sql`(${t.buyUnit} is null and ${t.buyUnitSize} is null and ${t.buyUnitOf} is null) or (${t.buyUnit} is not null and ${t.buyUnitSize} > 0)`,
    ),
  }),
);

export const recipe = pgTable(
  'recipe',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: household(),
    title: text('title').notNull(),
    slug: text('slug').notNull(),
    description: text('description'),
    servings: integer('servings').notNull().default(1),
    // The high end when the recipe serves a range ("Serves 4-6"); `servings` is the low end and
    // the base the scaler scales from (D53).
    servingsHigh: integer('servings_high'),
    prepMinutes: integer('prep_minutes'),
    cookMinutes: integer('cook_minutes'),
    sourceUrl: text('source_url'),
    sourceName: text('source_name'),
    // The recipe's types (`RECIPE_TYPES`). The column keeps its first name, from when the only
    // types were meals.
    mealTypes: recipeType('meal_types').array().notNull().default([]),
    // The photo shown on the card and at the top of the recipe: one of its own `recipe_file` rows.
    coverFileId: uuid('cover_file_id').references((): AnyPgColumn => recipeFile.id, {
      onDelete: 'set null',
    }),
    // The household's verdict, 1 to 5, set by hand. The cook log's own ratings sit beside it on
    // the recipe screen as a trend; they are not averaged into this.
    rating: smallint('rating'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => ({
    ratingRange: check('recipe_rating_range', sql`${t.rating} between 1 and 5`),
    servingsHighAbove: check(
      'recipe_servings_high_above_servings',
      sql`${t.servingsHigh} is null or ${t.servingsHigh} > ${t.servings}`,
    ),
  }),
);

// A photo in the recipe's gallery, or what an import was read from: a page photo or the PDF.
export const recipeFileKind = pgEnum('recipe_file_kind', ['photo', 'source_page', 'source_pdf']);

/**
 * A file that belongs to a recipe. The bytes live on disk under `DATA_DIR/files/<household>/`,
 * named by this row's id (`files.ts`); this row is what says they exist and who may see them.
 * An image has a `full` copy and a `thumb`; a PDF has only `full`.
 */
export const recipeFile = pgTable(
  'recipe_file',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: household(),
    recipeId: uuid('recipe_id')
      .notNull()
      .references((): AnyPgColumn => recipe.id, { onDelete: 'cascade' }),
    kind: recipeFileKind('kind').notNull(),
    contentType: text('content_type').notNull(),
    width: integer('width'),
    height: integer('height'),
    bytes: integer('bytes').notNull(),
    // Order within its kind: source pages in reading order, photos oldest first.
    position: integer('position').notNull().default(0),
    createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
    // A photo taken for one cook-log entry. It stays in the recipe's gallery if the entry goes.
    cookLogId: uuid('cook_log_id').references((): AnyPgColumn => cookLogEntry.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    byRecipe: index('recipe_file_recipe_idx').on(t.recipeId, t.kind, t.position),
    byCookLog: index('recipe_file_cook_log_idx').on(t.cookLogId),
  }),
);

/**
 * One time a recipe was cooked, logged by hand: when, by whom, how many it fed, how it went.
 * `cooked_on` is the household's calendar day, with no zone, like a plan entry's date.
 */
export const cookLogEntry = pgTable(
  'cook_log_entry',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: household(),
    recipeId: uuid('recipe_id')
      .notNull()
      .references((): AnyPgColumn => recipe.id, { onDelete: 'cascade' }),
    cookedOn: date('cooked_on', { mode: 'string' }).notNull(),
    loggedBy: text('logged_by').references(() => user.id, { onDelete: 'set null' }),
    servings: integer('servings'),
    rating: smallint('rating'),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    byRecipe: index('cook_log_entry_recipe_idx').on(t.recipeId, t.cookedOn),
    ratingRange: check('cook_log_entry_rating_range', sql`${t.rating} between 1 and 5`),
    servingsPositive: check('cook_log_entry_servings_positive', sql`${t.servings} > 0`),
  }),
);

export const recipeIngredient = pgTable(
  'recipe_ingredient',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: household(),
    recipeId: uuid('recipe_id')
      .notNull()
      .references(() => recipe.id, { onDelete: 'cascade' }),
    foodId: uuid('food_id').references(() => food.id, { onDelete: 'restrict' }),
    position: integer('position').notNull(),
    quantity: numeric('quantity'),
    // The high end when the amount is a range: the 3 of "2-3 cloves garlic", with `quantity` the
    // 2 (D53). Null for a single amount, and never set without a low end.
    quantityHigh: numeric('quantity_high'),
    unit: text('unit'),
    // The same amount in the other system when the recipe prints one: the 360 g of "3 cups
    // (360g) flour" (`measure-system.ts`). The cook picks which system to read in.
    altQuantity: numeric('alt_quantity'),
    altUnit: text('alt_unit'),
    note: text('note'),
    rawText: text('raw_text').notNull(),
    scalingModeValue: scalingMode('scaling_mode').notNull().default('linear'),
    // The household's own recipe this line is made from ("1 pizza dough" → the dough recipe). The
    // shopping list adds that recipe's ingredients in its place. Deleting the linked recipe leaves
    // the line as plain text. The repo only ever resolves a link inside the line's own household.
    linkedRecipeId: uuid('linked_recipe_id').references(() => recipe.id, { onDelete: 'set null' }),
  },
  (t) => ({
    // For the SET NULL when a linked recipe is deleted, and for "Used in" on the linked recipe.
    byLinkedRecipe: index('recipe_ingredient_linked_recipe_idx').on(t.linkedRecipeId),
    quantityHighAbove: check(
      'recipe_ingredient_quantity_high_above_quantity',
      sql`${t.quantityHigh} is null or (${t.quantity} is not null and ${t.quantityHigh} > ${t.quantity})`,
    ),
  }),
);

export const recipeStep = pgTable('recipe_step', {
  id: uuid('id').primaryKey().defaultRandom(),
  householdId: household(),
  recipeId: uuid('recipe_id')
    .notNull()
    .references(() => recipe.id, { onDelete: 'cascade' }),
  position: integer('position').notNull(),
  text: text('text').notNull(),
});

// A tag chip's colour, by name (`TAG_COLORS`). Null means the colour derived from the tag's name.
export const tagColor = pgEnum('tag_color', TAG_COLORS);

export const tag = pgTable(
  'tag',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: household(),
    name: text('name').notNull(),
    normalizedName: text('normalized_name').notNull(),
    color: tagColor('color'),
  },
  (t) => ({ byHouseholdNorm: index('tag_household_norm_idx').on(t.householdId, t.normalizedName) }),
);

export const recipeTags = pgTable(
  'recipe_tags',
  {
    householdId: household(),
    recipeId: uuid('recipe_id')
      .notNull()
      .references(() => recipe.id, { onDelete: 'cascade' }),
    tagId: uuid('tag_id')
      .notNull()
      .references(() => tag.id, { onDelete: 'cascade' }),
  },
  (t) => ({ pk: primaryKey({ columns: [t.recipeId, t.tagId] }) }),
);

export const itemSource = pgEnum('item_source', ['recipe', 'manual']);

export const shoppingList = pgTable('shopping_list', {
  id: uuid('id').primaryKey().defaultRandom(),
  householdId: household(),
  name: text('name').notNull().default('Shopping list'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const shoppingListItem = pgTable(
  'shopping_list_item',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: household(),
    listId: uuid('list_id')
      .notNull()
      .references(() => shoppingList.id, { onDelete: 'cascade' }),
    foodId: uuid('food_id').references(() => food.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    quantity: numeric('quantity'),
    unit: text('unit'),
    note: text('note'),
    department: text('department'),
    checked: boolean('checked').notNull().default(false),
    source: itemSource('source').notNull(),
    sourceRecipeId: uuid('source_recipe_id').references(() => recipe.id, { onDelete: 'set null' }),
    // A store picked for this line, over its food's usual one (D69); null follows the food.
    storeId: uuid('store_id').references((): AnyPgColumn => store.id, { onDelete: 'set null' }),
    position: integer('position').notNull().default(0),
  },
  (t) => ({ byList: index('shopping_list_item_list_idx').on(t.listId, t.position) }),
);

// A store the household shops at (D69), in the order its trips go: the list groups by store in
// this order, then by department.
export const store = pgTable(
  'store',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: household(),
    name: text('name').notNull(),
    position: integer('position').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    oneEach: uniqueIndex('store_name_idx').on(t.householdId, sql`lower(${t.name})`),
    nameLength: check('store_name_length', sql`char_length(${t.name}) between 1 and 40`),
  }),
);

// How a household reacts to an allergen (D66): `avoid` any amount, or `check` larger amounts.
export const allergenLevel = pgEnum('allergen_level', ['avoid', 'check']);
// A word's own level, outranking its allergen's: `ignore` for a trace the household doesn't mind.
export const allergenWordLevel = pgEnum('allergen_word_level', ['avoid', 'check', 'ignore']);

// An allergen the household watches for in every meal (D66). `allergen_key` names one Hearth
// knows (`ALLERGENS` in packages/shared); null for one the household defines by its own words.
export const householdAllergen = pgTable(
  'household_allergen',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: household(),
    allergenKey: text('allergen_key'),
    label: text('label').notNull(),
    level: allergenLevel('level').notNull().default('avoid'),
  },
  (t) => ({
    oneEach: uniqueIndex('household_allergen_label_idx').on(t.householdId, sql`lower(${t.label})`),
  }),
);

// A word the household adds to one of its allergens ("dextrose" to corn).
export const householdAllergenWord = pgTable(
  'household_allergen_word',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: household(),
    allergenId: uuid('allergen_id')
      .notNull()
      .references(() => householdAllergen.id, { onDelete: 'cascade' }),
    word: text('word').notNull(),
    // Null: the allergen's own level.
    level: allergenWordLevel('level'),
  },
  (t) => ({
    oneEach: uniqueIndex('household_allergen_word_idx').on(t.allergenId, t.word),
  }),
);

// "Read the label" (D80): this food is checked for this allergen on the label every time it is
// bought, so every shopping-list line of it says "Check label: corn". Remembered per food, since
// the risk is in the product (a brand's corn syrup), not in the dish.
export const foodLabelCheck = pgTable(
  'food_label_check',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: household(),
    foodId: uuid('food_id')
      .notNull()
      .references(() => food.id, { onDelete: 'cascade' }),
    allergenId: uuid('allergen_id')
      .notNull()
      .references(() => householdAllergen.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    oneEach: uniqueIndex('food_label_check_idx').on(t.foodId, t.allergenId),
    byAllergen: index('food_label_check_allergen_idx').on(t.allergenId),
  }),
);

// A brand name a household buys, beyond the ones Hearth ships (`BRANDS`, D78): taken off the
// front of a food's name into the note, so "Acme Farms milk" is milk.
export const householdBrand = pgTable(
  'household_brand',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: household(),
    name: text('name').notNull(),
    normalizedName: text('normalized_name').notNull(),
  },
  (t) => ({
    oneEach: uniqueIndex('household_brand_name_idx').on(t.householdId, t.normalizedName),
  }),
);

// A merge suggestion the cook said no to (D78): these two foods look alike but are not the same,
// so Hearth does not suggest folding `from` into `into` again. Goes with either food.
export const foodMergeDismissal = pgTable(
  'food_merge_dismissal',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: household(),
    fromFoodId: uuid('from_food_id')
      .notNull()
      .references(() => food.id, { onDelete: 'cascade' }),
    intoFoodId: uuid('into_food_id')
      .notNull()
      .references(() => food.id, { onDelete: 'cascade' }),
  },
  (t) => ({
    onePair: uniqueIndex('food_merge_dismissal_pair_idx').on(
      t.householdId,
      t.fromFoodId,
      t.intoFoodId,
    ),
  }),
);

// One recipe's share of a list line (D63, D77): what a recipe add or Build shopping list put on it,
// in the recipe line's own unit. A line merged from several recipes has one row per add; a servings
// change that takes some off records a negative row, so the shares sum per recipe and unit. Rows go
// with their line, and with their recipe.
export const shoppingListItemSource = pgTable(
  'shopping_list_item_source',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: household(),
    itemId: uuid('item_id')
      .notNull()
      .references(() => shoppingListItem.id, { onDelete: 'cascade' }),
    recipeId: uuid('recipe_id')
      .notNull()
      .references(() => recipe.id, { onDelete: 'cascade' }),
    quantity: numeric('quantity'),
    unit: text('unit'),
  },
  (t) => ({ byItem: index('shopping_list_item_source_item_idx').on(t.itemId) }),
);

// One recipe planned for one meal on one day (D44). A slot may hold several entries.
// A meal slot the household plans by (D67), in its order down a day. Every household starts with
// Breakfast, Lunch, Snack and Dinner. A slot is hidden, never deleted, so a meal planned in it is
// never lost; a hidden slot still shows on a day that holds a meal. `suggested_types` are the
// recipe types its picker offers first.
export const householdMealSlot = pgTable(
  'household_meal_slot',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: household(),
    name: text('name').notNull(),
    position: integer('position').notNull().default(0),
    hidden: boolean('hidden').notNull().default(false),
    suggestedTypes: recipeType('suggested_types').array().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    oneEach: uniqueIndex('household_meal_slot_name_idx').on(t.householdId, sql`lower(${t.name})`),
    nameLength: check(
      'household_meal_slot_name_length',
      sql`char_length(${t.name}) between 1 and 30`,
    ),
  }),
);

// `plan_date` is the household's calendar day, with no zone. `added_to_list_at` is set when
// Build shopping list adds the entry, so a second build adds only what is new. `list_servings` is
// the serving count the list holds amounts for; while it differs from `servings`, the planner
// offers to update the list (#12, D61).
export const mealPlanEntry = pgTable(
  'meal_plan_entry',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: household(),
    planDate: date('plan_date', { mode: 'string' }).notNull(),
    // The household's own meal slot (D67): Dinner, a packed lunch, a school snack.
    slotId: uuid('slot_id')
      .notNull()
      .references((): AnyPgColumn => householdMealSlot.id, { onDelete: 'restrict' }),
    recipeId: uuid('recipe_id')
      .notNull()
      .references(() => recipe.id, { onDelete: 'cascade' }),
    servings: integer('servings').notNull(),
    addedToListAt: timestamp('added_to_list_at', { withTimezone: true }),
    listServings: integer('list_servings'),
    // "I've checked" on this meal's allergen warning: the key of the warning the cook saw. The
    // warning folds while the current key matches, and opens again once the recipe, the day,
    // the meal or the allergens found change the key (D66, `allergenKey` in repo/plan.ts).
    allergensCheckedKey: text('allergens_checked_key'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    byHouseholdDate: index('meal_plan_entry_household_date_idx').on(t.householdId, t.planDate),
    servingsPositive: check('meal_plan_entry_servings_positive', sql`${t.servings} > 0`),
    listServingsPositive: check(
      'meal_plan_entry_list_servings_positive',
      sql`${t.listServings} is null or ${t.listServings} > 0`,
    ),
  }),
);

// "Swap the ingredient" (D81): on this planned meal, this recipe line is made with something
// else. `substitute` is what the cook chose, as typed; null means the line is marked for a swap
// not yet picked, so the list keeps the original flagged "pick a swap". A recipe edit recreates
// its lines, which clears the swap with them; another recipe in the meal's place clears it too.
export const planEntrySwap = pgTable(
  'plan_entry_swap',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: household(),
    entryId: uuid('entry_id')
      .notNull()
      .references(() => mealPlanEntry.id, { onDelete: 'cascade' }),
    ingredientId: uuid('ingredient_id')
      .notNull()
      .references(() => recipeIngredient.id, { onDelete: 'cascade' }),
    substitute: text('substitute'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    oneEach: uniqueIndex('plan_entry_swap_idx').on(t.entryId, t.ingredientId),
    byIngredient: index('plan_entry_swap_ingredient_idx').on(t.ingredientId),
    substituteLength: check(
      'plan_entry_swap_substitute_length',
      sql`${t.substitute} is null or char_length(${t.substitute}) between 1 and 80`,
    ),
  }),
);

// Per-household preferences Hearth owns (D45). A table of its own rather than columns on Better
// Auth's `organization`, whose shape belongs to the auth library. No row means the defaults.
export const householdSettings = pgTable(
  'household_settings',
  {
    householdId: text('household_id')
      .primaryKey()
      .references(() => organization.id, { onDelete: 'cascade' }),
    // 0 is Sunday, as Date.getUTCDay() numbers days.
    weekStart: smallint('week_start').notNull().default(0),
    // When the starter set of always-have foods was offered, accepted or not; null until then.
    starterStaplesOfferedAt: timestamp('starter_staples_offered_at'),
    // A household that existed before the department lookup was fixed (#60), whose foods under
    // Other are looked up again once at start, then cleared. Never set for a new household.
    departmentsRefilePending: boolean('departments_refile_pending').notNull().default(false),
  },
  (t) => ({
    weekStartRange: check(
      'household_settings_week_start_range',
      sql`${t.weekStart} between 0 and 6`,
    ),
  }),
);

// What an import was read by: OCR of photos, a PDF's text layer, or OCR of a scanned PDF.
export const importReading = pgEnum('import_reading', ['photo_ocr', 'pdf_text', 'pdf_ocr']);
// A draft field's confidence, as the importer reports it (`Confidence` in @hearth/enrichment).
export const draftConfidence = pgEnum('draft_confidence', ['high', 'low']);

/**
 * What the importer made of a photo or PDF, kept as it was before the cook edited anything, so
 * a bad import can be studied beside the recipe the cook saved without reading the files again.
 * Written by the import itself; `recipe_id` and `saved_at` are set when the cook saves, and stay
 * null for an import the cook abandoned. Nothing in the app reads these yet (`repo/import-drafts.ts`).
 */
export const importDraft = pgTable(
  'import_draft',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: household(),
    recipeId: uuid('recipe_id').references((): AnyPgColumn => recipe.id, { onDelete: 'set null' }),
    createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
    reading: importReading('reading').notNull(),
    // The text the parser was given, OCR's or the text layer's. Provenance, like `raw_text`: it
    // is what the parser can be run over again.
    sourceText: text('source_text').notNull(),
    title: text('title').notNull(),
    titleConfidence: draftConfidence('title_confidence').notNull(),
    // The line the title was taken from, before it was tidied and title-cased.
    titleRaw: text('title_raw'),
    servings: integer('servings').notNull(),
    // The high end of a servings range the parser read ("Serves 4-6"), as on `recipe`.
    servingsHigh: integer('servings_high'),
    servingsConfidence: draftConfidence('servings_confidence').notNull(),
    servingsRaw: text('servings_raw'),
    ingredientsConfidence: draftConfidence('ingredients_confidence').notNull(),
    stepsConfidence: draftConfidence('steps_confidence').notNull(),
    description: text('description'),
    prepMinutes: integer('prep_minutes'),
    cookMinutes: integer('cook_minutes'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    // When the cook saved a recipe from it. Stays set if that recipe is deleted later, so a
    // draft that was saved is never mistaken for an abandoned one.
    savedAt: timestamp('saved_at', { withTimezone: true }),
  },
  (t) => ({
    byHousehold: index('import_draft_household_idx').on(t.householdId, t.createdAt),
    byRecipe: index('import_draft_recipe_idx').on(t.recipeId),
    servingsHighAbove: check(
      'import_draft_servings_high_above_servings',
      sql`${t.servingsHigh} is null or ${t.servingsHigh} > ${t.servings}`,
    ),
  }),
);

export const importDraftIngredient = pgTable(
  'import_draft_ingredient',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: household(),
    draftId: uuid('draft_id')
      .notNull()
      .references(() => importDraft.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    text: text('text').notNull(),
    // The importer guessed this line's amount from a garbled OCR fraction (`amountsToCheck`).
    amountToCheck: boolean('amount_to_check').notNull().default(false),
  },
  (t) => ({ byDraft: index('import_draft_ingredient_draft_idx').on(t.draftId, t.position) }),
);

export const importDraftStep = pgTable(
  'import_draft_step',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    householdId: household(),
    draftId: uuid('draft_id')
      .notNull()
      .references(() => importDraft.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    text: text('text').notNull(),
  },
  (t) => ({ byDraft: index('import_draft_step_draft_idx').on(t.draftId, t.position) }),
);

export type Recipe = typeof recipe.$inferSelect;
export type NewRecipe = typeof recipe.$inferInsert;
export type Food = typeof food.$inferSelect;
export type RecipeIngredient = typeof recipeIngredient.$inferSelect;
export type RecipeStep = typeof recipeStep.$inferSelect;
export type RecipeFile = typeof recipeFile.$inferSelect;
export type ShoppingList = typeof shoppingList.$inferSelect;
export type ShoppingListItem = typeof shoppingListItem.$inferSelect;
export type MealPlanEntry = typeof mealPlanEntry.$inferSelect;
