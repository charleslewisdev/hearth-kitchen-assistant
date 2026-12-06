# Fast plan to list

Hearth's first job is to make a grocery run quick: pick recipes, get a list you can trust, check it, shop. The target is under three hours from "we need groceries" to groceries put away, store trip included. This spec covers the planning and list work that gets there. Money tracking, ads and receipts are in [Frugal tracking](2026-12-05-frugal-tracking-design.md).

It comes from a real week's shop on 2026-12-05, planned and listed in Hearth. The plan held 11 meals. Build shopping list produced 93 lines, and 61 of them were removed by hand: salt in five lines, spices, oils and flours the household always has, the same food under two names, and amounts in recipe units such as "16 cloves garlic". The owner's decisions from the triage that followed are recorded as D63 to D71.

## Principles

These apply to every section below and to later work.

- **Automatic, or one tap.** Anything Hearth can work out deterministically, it does. Anything it can't settle becomes one small decision for the cook, never a form.
- **Detail on request.** Extra detail is folded away by default and opens with one tap (D63). A merged list line hides which recipes need it. A step hides the amounts of the ingredients it names.
- **Warn, never block.** Hearth points out a risk and offers ways forward. The cook decides (D66).
- **Pluggable.** Hearth is open source. Where a household or region differs (stores, ads, receipts, allergens), the variation lives in data or a small adapter that a user can add, not in a fork (D64).

## Things you always have

A food can be marked **always have** (D65). Build shopping list skips those foods. The list shows them folded at the bottom as "Assumed on hand (14)", and opening the fold lists them with a **Need it this time** button on each.

- The mark is a boolean on `food`. It is set from the food's line on the list (a menu action, "We always have this") or from the food's page.
- A **Running low** action, reachable from the list and the recipe screen, sets a second boolean, `food.need_next`. The next build adds the food even though it is marked always have, then clears the flag.
- A seeded starter set (salt, pepper, cooking oil, water) is offered at first build, not applied silently.

Counted restock levels (keep 2 to 3 of something) build on this and live in the inventory work of the frugal spec.

## One line per food, in store units

The list should hold one line for each thing you buy, in the unit you buy it in.

**Merging.** D58 already merges a food's amounts within one unit family. The duplicates came from food identity, not the merge: "pasture-raised eggs" and "eggs, medium" became two foods, and "Cabot Unsalted Butter" a third butter. Food naming moves descriptors and brand words into the line's note, so these map to `eggs` and `butter`. When two foods in one household still look alike, the food page offers to merge them, once.

**Store units.** A food can carry a buy unit and how many recipe units fit in it: garlic is bought by the head (about 10 cloves), parsley by the bunch, eggs by the dozen. The list shows the buy unit, rounded up ("2 heads garlic"). A food without a buy unit keeps today's behaviour.

**Prep notes.** "Peeled and cut in half" is how to prepare a food, not what to buy. Recipe notes stay off the list line.

**Departments.** A line whose name carries a brand or size ("sharp cheddar, Tillamook block") falls back to the department of its head noun, so it lands in Dairy, not Other.

**The detail.** A merged line folds open to show where its amount comes from: "Bucatini with peas (2 cups), Tomato soup (1 cup)".

## Build from today forward

The planner keeps its calendar week view. Build shopping list adds every planned meal not yet on the list from today forward, whichever week it falls in, and says how many it added. Meals before today are skipped. This removes the second build that a Saturday dinner plus the next week needed.

## Slots the household defines

People eat around work, school and activities, so each household defines its own slots (D67). A household starts with Breakfast, Lunch, Snack and Dinner, and can rename, reorder, add or hide slots. A packed lunch or a toddler's second snack becomes a slot.

The `meal_type` enum already has `snack` and `dessert`. The new `household_meal_slot` table (name, position, hidden) replaces the enum on `meal_plan_entry`, and a migration seeds each household's slots from the values its plan uses.

## Allergens

Allergens are a safety feature, so this section is strict about one thing: Hearth warns loudly and never decides for the cook (D66).

**Two levels.** A household allergen is **avoid** (a reaction to any amount; corn syrup is an example) or **check** (a reaction only to larger amounts; cornstarch as a thickener is an example).

**Where they come from.** Household allergens apply to every meal. A plan slot can carry extra allergen tags for one meal, such as shellfish when a guest with that allergy joins (D68). Hearth doesn't track who is at the table.

**Matching.** `packages/shared` carries an allergen dictionary: each allergen maps to food names and label words ("corn syrup", "high fructose", "dextrose" for corn). It covers the common allergens plus corn to start, and a household can add words. Every pattern stays linear, with a timed hostile-input test.

**What the cook sees.** When a planned recipe matches, the slot shows a warning, and the recipe screen marks the matching lines. Each warning offers the chef's three moves:

1. **Read the label.** The list line gets a note, "check label: corn". This fits brands that differ, as corn syrup does.
2. **Swap the ingredient.** Mark the line swapped for this cook; Hearth suggests swaps from a small seeded table.
3. **Pick another recipe.** This opens the slot picker filtered to safe recipes, which shellfish often needs.

## Store and brand per food

A food can remember its usual store and a preferred brand (D69). The list groups by store, then by department, so a two-store trip reads in visiting order. A store is a row in a new `store` table. A brand preference is shown on the line ("Challenge") and used by the frugal spec's sale suggestions. A food marked **brand only** never gets a swap suggestion, which suits products chosen for allergy safety.

## Servings that fit the recipe

- Planning a batch recipe (types Sauce, Base, Drink) defaults to the recipe's own yield, not the household's size.
- An import that finds no yield asks for one on the review screen and doesn't default to 1.

## Amounts inside cook mode steps

Steps often name an ingredient without its amount. Cook mode marks each ingredient a step mentions, lightly. Tapping it shows the amount, scaled to the servings being cooked, without leaving the step. The full ingredient list stays one swipe away. Mentions are found by matching the recipe's own food names in the step text.

## Recipe options

Many recipes are one base with choices: French toast, pizza, mac and cheese with mix-ins (D70). A recipe gets option groups, such as "Mix-ins" with Pancetta, Broccoli and Black garlic, and each option carries its own ingredient lines.

- When you plan the recipe, you pick one or more options. The list adds only the chosen options' ingredients.
- With several options chosen, the base is split between them. Each option's amounts are written for the whole recipe and scale by the share it gets, so three options each get a third.
- Cook mode shows only the chosen options, with the split ("3 batches: Pancetta, Broccoli, Black garlic").
- Markdown export writes option lines under an `## Options: Mix-ins` heading. `hearth_format` stays 1, since a reader that does not know the heading keeps the lines as plain ingredients.

## Do-ahead tasks

Some cooking starts days early: thaw a turkey, dry bread for stuffing, soak beans. A recipe can carry ahead tasks with a lead time, written as fixed days or hours (D71). When the recipe is planned, the task appears on its date in the planner, and a **Today** strip at the top of Plan lists today's tasks. There are no phone notifications in this slice.

A lead time that depends on size ("1 day per 4 to 5 lb") asks for the size when the recipe is planned.

## Order of work

Ordered by what makes next week's shop shorter:

1. Things you always have, and Running low.
2. One line per food, in store units.
3. Build from today forward, and servings that fit the recipe.
4. Allergens.
5. Store and brand per food.
6. Slots the household defines.
7. Amounts inside cook mode steps.
8. Recipe options.
9. Do-ahead tasks.

Each item is one GitHub issue. The leftovers and freezer ledger ([#19](https://github.com/charleslewisdev/hearth-kitchen-assistant/issues/19)) runs alongside, as the foundation of the frugal spec.
