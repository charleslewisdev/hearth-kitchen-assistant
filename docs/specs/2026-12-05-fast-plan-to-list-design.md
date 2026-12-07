# Fast plan to list

Hearth's first job is to make a grocery run quick: pick recipes, get a list you can trust, check it, shop. The target is under three hours from "we need groceries" to groceries put away, store trip included. This spec covers the planning and list work that gets there. Money tracking, ads and receipts are in [Frugal tracking](2026-12-05-frugal-tracking-design.md).

It comes from a real week's shop on 2026-12-05, planned and listed in Hearth. Most of the lines Build shopping list produced were removed by hand: staples the household always has, the same food under two names, and amounts in recipe units such as "16 cloves garlic". The owner's decisions from the triage that followed are recorded as D63 to D71, D76 and D77.

## Principles

These apply to every section below and to later work.

- **Automatic, or one tap.** Anything Hearth can work out deterministically, it does. Anything it can't settle becomes one small decision for the cook, never a form.
- **Detail on request.** Extra detail is folded away by default and opens with one tap (D63). A merged list line hides which recipes need it. A step hides the amounts of the ingredients it names.
- **Warn, never block.** Hearth points out a risk and offers ways forward. The cook decides (D66).
- **Pluggable.** Hearth is open source. Where a household or region differs (stores, ads, receipts, allergens), the variation lives in data or a small adapter that a user can add, not in a fork (D64).

## Conventions for every section

- **Tenancy.** Every table this spec adds carries `household_id`, is reached only through `withHousehold()`, and has row-level security with a policy and a `hearth_app` grant. Each gets a cross-household test, such as a food pointing at another household's store.
- **Today.** "Today" is the household's calendar day as the client sees it, the same zone-free date as `plan_date`.
- **Offline.** New settings (always have, stores, slots, allergens, options) are online only. A write that can be replayed offline (D59) is idempotent.
- **Patterns.** Every pattern run over recipe or list text stays linear and has a timed hostile-input test.

## Things you always have

A food can be marked **always have** (D65). Build shopping list skips those foods. The list shows them folded at the bottom as "Assumed on hand (14)".

- `food.always_have` is set from the list line's menu ("We always have this") or the food's page.
- In the fold, **Need it this time** adds the food to the current list now, as one buy unit or with no amount.
- **Running low**, on the list and the recipe screen, sets `food.need_next`. The next build adds the food and clears the flag in the same transaction, even when the build adds no meals. When the food is already on the list and unchecked, the flag clears without a second line.
- A starter set (salt, pepper, cooking oil) is offered at first build, never applied silently. Water needs no mark: the list never adds it.

Counted restock levels (keep 2 to 3 of something) build on this and live in the inventory work of the frugal spec.

## One line per food, in store units

The list should hold one line for each thing you buy, in the unit you buy it in (D77).

**Food identity.** D58 already merges a food's amounts within one unit family. The duplicates came from food identity, not the merge: "pasture-raised eggs" and "eggs, medium" became two foods, and a branded "unsalted butter" a third butter. Food naming moves descriptors and brand words into the line's note, so these map to `eggs` and `butter`. The rule is driven by a word list with tests both ways: these collapse, and foods such as "egg whites", "cream cheese" and "sweet potato" stay distinct. When two foods in one household still look alike, Hearth suggests merging them with the merge D48 already provides. A dismissed suggestion isn't shown again for that pair.

**Store units.** A food can carry a buy unit and how many recipe units fit in it: garlic by the head (about 10 cloves), parsley by the bunch, eggs by the dozen.

- List amounts stay stored in recipe units, so D58 merging, D61 updates and D54 edits work as they do.
- The buy unit applies only to what's shown, after summing across recipes: 4 cloves plus 4 cloves shows as 1 head, not 2.
- A range rounds up from its high end.
- An amount whose unit can't convert to the buy unit shows in its recipe unit.

**Prep notes.** "Peeled and cut in half" is how to prepare a food, not what to buy. Build stops copying `recipe_ingredient.note` onto the list line. Notes that matter for buying, such as an allergen label note, are added by their own features.

**Departments.** `departmentFor` already falls back to the longest trailing phrase, but "sharp cheddar, brand block" ends in brand and size words. The lookup drops text after a comma and brand words first, so the line lands in Dairy, not Other.

**The detail.** A merged line folds open to show where its amount comes from: "Bucatini with peas (2 cups), Tomato soup (1 cup)".

## Build from today forward

The planner keeps its calendar week view. Build shopping list adds every planned meal not yet on the list, from today forward, whichever week it falls in (D76). It says how many meals it added, and how many earlier unlisted meals it skipped. This refines D44, which built one week at a time, and removes the second build that a Saturday dinner plus the following week needed.

## Slots the household defines

People eat around work, school and activities, so each household defines its own slots (D67). A packed lunch or a school snack becomes a slot.

- Every household has Breakfast, Lunch, Snack and Dinner, seeded by the migration and on household creation. The migration also adds a Dessert slot for a household whose plan already holds dessert entries.
- A household can rename, reorder, add or hide slots. Names are unique within a household. Hiding a slot that holds meals keeps the meals: they still build and still warn, and the slot shows again while it holds any.
- Each slot can name the recipe types its picker suggests first, defaulting by name (Breakfast suggests breakfast recipes).
- A `household_meal_slot` table (name, position, hidden, suggested types) replaces the `meal_type` enum on `meal_plan_entry`. This ends D50's "the planner's slots stay on `meal_type`" and delivers D27's "household-configurable later". Drag and drop (D60), list build, and the Markdown and zip exports (D52, D62) move to the slot id in the same change.

## Allergens

Allergens are a safety feature, so this section is strict: Hearth warns loudly and never decides for the cook (D66).

**Levels.** A household allergen is **avoid** (a reaction to any amount) or **check** (a reaction to larger amounts only, such as a thickener).

**Where they're stored.** Household allergens, in `household_allergen` (allergen, level), apply to every meal. Extra allergens for one meal go on that day's slot, in `plan_slot_allergen` (date, slot, allergen, level, default avoid): shellfish for the dinner a guest with that allergy joins, and no other dinner (D68). They cover every recipe in that slot on that date, including recipes added later. Hearth doesn't track who is at the table.

**Matching.** `packages/shared` carries an allergen dictionary as a typed constant. Each allergen maps to food names and label words, such as peanut to "peanut", "groundnut" and "arachis oil". Households add words to their own allergens. Matching rules:

- It runs over each ingredient line's raw text, food name and note, so a brand word moved into the note still matches.
- Words match whole, case-insensitive, with plural, hyphen and space variants. Compound words are dictionary entries of their own, never substring hits.
- It covers linked recipes (followed through) and the chosen options of a recipe (D70), not unchosen ones.
- A missing or unreadable dictionary is an error, never "no allergens found".

Required tests: a hit at each level, a near miss that must not match, a household-added word, a chosen and an unchosen option line, a linked recipe's line, and isolation between households.

**What the cook sees.** A matching recipe shows a warning on its plan slot, and the recipe screen marks every matching line. Each warning offers the chef's three moves:

1. **Read the label.** Remembered per food, not per meal (D80): the cook marks a matching food (corn syrup) for an allergen (corn), and every shopping-list line of that food then says "Check label: corn", whichever meal or hand put it there. The list reads the mark when it loads, so it holds through builds and merges and stops once removed on the Foods page. An extra allergen on one slot (D68) will add the note for that meal's lines only.
2. **Swap the ingredient.** The line is marked swapped on that plan entry, with suggestions from a small seeded swap table. The mark is cleared when the recipe or the entry changes. The list keeps the line and changes it to the substitute, noted "instead of cornstarch (corn)"; with no substitute picked yet, the original stays, flagged "pick a swap". A meal already on the list has the original's share taken off unchecked items and the substitute added (D81).
3. **Pick another recipe.** This opens the slot picker filtered to recipes with no match at either level.

"I've checked" collapses a warning on that plan entry. It returns when the recipe, the entry or the allergens change.

## Store and brand per food

A food can remember its usual store and a preferred brand (D69). This lifts D17's deferral of store layouts and reopens [#16](https://github.com/charleslewisdev/hearth-kitchen-assistant/issues/16), since a second store is routine.

- A store is a row in a `store` table, ordered by position. The list groups by store in that order, then by department. Foods with no store come last, under "Any store".
- Deleting a store clears it from its foods.
- A hand-added line can pick its store.
- A brand preference shows on the line and feeds the frugal spec's sale suggestions. A food marked **brand only** never gets a swap suggestion, which suits products chosen for allergy safety.

## Servings an import asks for

An import that finds no yield flags it already. Instead of prefilling 1, the review screen leaves servings empty and asks for a number before saving. A page with no yield otherwise comes in as "Serves 1", and planning it for four scales every amount by four. The planner already starts a meal at the recipe's own yield.

## Amounts inside cook mode steps

Steps often name an ingredient without its amount. Cook mode marks each ingredient a step mentions, lightly. Tapping it shows the amount without leaving the step. The full ingredient list stays one swipe away.

- Mentions match the recipe's own food names as whole words, longest name first, so "olive oil" wins over "oil" and "salt" never matches inside "unsalted".
- The amount uses the same scaling as the rest of cook mode: servings, ranges (D53) and an option's share (D70).

## Recipe options

Many recipes are one base with choices: French toast, pizza, mac and cheese with mix-ins (D70). A recipe gets option groups, such as "Mix-ins" with three choices, and each option carries its own ingredient lines.

- When you plan the recipe, you pick zero or more options. Zero means the base alone. The list adds only the chosen options' lines, and they merge with base lines of the same food as D58 does.
- With several options chosen, the base splits evenly between them. Each option's amounts are written for the whole recipe and scale by its share, so three options each get a third. Lines keep their D12 scaling mode, so a `fixed` line stays fixed.
- Changing options after a build goes through D61's offer to update the list.
- Cook mode shows only the chosen options, with the split ("3 batches: Pancetta, Broccoli, Black garlic").
- Markdown export writes option lines inside `## Ingredients` with a marker that names the group and option. Today's reader files any unknown `##` heading under notes, so a separate heading would lose the lines. With the marker, an older Hearth keeps them as plain ingredients (all of them reach its list), and `hearth_format` stays 1. The exact marker is settled in the issue, with a round-trip test.

## Do-ahead tasks

Some cooking starts days early: thaw a roast, dry bread for stuffing, soak beans. A recipe can carry ahead tasks with a lead time in whole days or in hours (D71).

- A planned recipe puts each task on its plan date minus the lead time. A **Today** strip at the top of Plan lists today's tasks, and tasks whose date has passed show there as overdue.
- A lead time that depends on size ("1 day per 4 to 5 lb") asks for the size when the recipe is planned, and rounds up to whole days. Skipped, the task shows on the plan date with "check the lead time".
- Moving or deleting the planned recipe moves or removes its tasks.
- There are no phone notifications in this slice.

## Order of work

Ordered by what makes the next shop shorter:

1. Things you always have, and Running low.
2. One line per food, in store units.
3. Build from today forward, and servings an import asks for.
4. Allergens.
5. Store and brand per food.
6. Slots the household defines.
7. Amounts inside cook mode steps.
8. Recipe options.
9. Do-ahead tasks.

Each item is one GitHub issue. The leftovers and freezer ledger ([#19](https://github.com/charleslewisdev/hearth-kitchen-assistant/issues/19)) runs alongside, as the foundation of the frugal spec.
