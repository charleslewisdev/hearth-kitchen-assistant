# Frugal tracking

Once a grocery run is quick ([Fast plan to list](2026-12-05-fast-plan-to-list-design.md)), the next goal is spending less and wasting less over time. Most households cook from three sources: what's in the house, what arrives on its own (a meat box, a produce share), and what they buy. A frugal household plans around the first two, buys the rest where it's cheapest, and knows whether its spending is going up. This spec covers the data that makes that possible. Decisions are D72 to D75.

## What's in the house

Everything here builds on the leftovers and freezer ledger in [#19](https://github.com/charleslewisdev/hearth-kitchen-assistant/issues/19) (D15). Its first slice stands as decided on 2026-11-12: Mark cooked records where extra portions went, entries carry use-by dates, a Fridge & Freezer page lists them, and the planner's slot picker leads with "Use what you have".

This spec widens the ledger to **tracked foods** (D72). A tracked food is one the household chooses to count: proteins from a meat subscription, a share's produce, a few freezer staples. Every other food stays untracked, so this is still the light, opt-in pantry of D20, not stock-keeping for every jar. This supersedes the "no raw-ingredient pantry" line of the 2026-11-12 slice.

- A ledger entry is a recipe portion, a free-text meal, or an amount of a tracked food, with a place (fridge, freezer, pantry), a date added and a use-by date.
- **Restock levels.** A tracked food can carry a target count ("keep 2 to 3"). Below it, the next list build adds the food. Counts change when you cook: Mark cooked takes the recipe's tracked foods out of the ledger, so the count doesn't depend on someone remembering to adjust it.
- **Freezer rotation.** The oldest freezer entries rise to the top of the slot picker before they reach their use-by date.

### Food that arrives on its own

A **food source** is a subscription or share: a name, a rhythm (weekly, every other week), and the foods it usually brings. Logging a delivery adds ledger entries, with quick picks from the usual foods. Whether the contents are known before the box arrives doesn't change the model. Contents known early can be logged early, and planning works the same either way.

### Use it before it goes bad

"I have x, y and z about to go bad: what should I make?" is a ranked search over the household's own recipes, not a model's guess. Recipes score by how many use-soon foods they use and lose points for each ingredient that isn't in the house. The top results show in the slot picker and on the Fridge & Freezer page, with a one-tap "plan it" and a "freeze it instead" for the food.

## Prices

Answering "is store X cheaper than store Y" and "is milk going up" needs a price per product per date. This section is where the database design carries the most risk, so it explains its choices.

**Tables.**

- `product`: something you can buy. Barcode (nullable), name, brand, package size and unit, and the food it is. A product with a barcode is the same product at every store.
- `price_observation`: one price seen for one product at one store on one date. It holds the paid price, the regular price and the package size, plus where it came from: a receipt line, an ad, or by hand.

Store comparisons and price-over-time charts are queries over `price_observation`. A household adds roughly a hundred rows a week, so size isn't a concern for years.

**Risks.**

- **Unit price needs package size.** "$3.99/lb" and "$5.49 for a 32 oz tub" compare only per pound or per ounce. Receipts often omit size, so the product record has to carry it. Without a size, an observation still counts toward spending, but not toward unit-price comparisons.
- **Sale prices skew trends.** A buy-one-get-one prints as a $0.00 line plus a savings line. Storing the regular and paid prices separately keeps a sale week from making milk look cheaper than it is.
- **Identity without a barcode.** Some stores print names but no barcodes. Those match by store and name and are weaker. The UI marks comparisons that rely on them.

## Receipts

The goal is answering six questions:

1. Did we buy what the planned meals needed?
2. What did those things cost?
3. What did we buy that wasn't planned?
4. Is weekly, monthly or yearly spending going up?
5. Which store is cheaper, food by food?
6. How is one food's price moving over time?

Questions 1, 5 and 6 are per item, so receipts are read line by line (D73).

1. **Read.** A receipt photo goes through the OCR that already runs in the box.
2. **Parse.** A store receipt format, as a small config file like the ad adapters below, describes the store's line shape: barcode, short name, price, the savings lines.
3. **Match.** Each line matches a product by barcode first, then by the store's learned short-name map (D19), then by one tap from the cook. Open product data (Open Food Facts) can fill a new barcode's name. A match made once is remembered.
4. **Leave the rest.** Lines that don't match go to an "unplanned or unknown" group the cook can resolve or ignore. The receipt's store, date and total are always recorded, so spending trends (question 4) work even when matching is partial.
5. **Compare.** Matched lines are checked against the shopping list that was built for the trip, which answers questions 1 and 3.

Abbreviations change and brands get swapped, so the learned map is a cache, not a rule. A wrong match is corrected in one tap and the map updates.

## Sale ads

Ads follow D18's tiers. This section adds the shape that makes them pluggable (D74). Users can add a store without changing Hearth.

**Adapters.** A store adapter is a config file (YAML) that says where the deals are, as a JSON endpoint or page selectors, and which field is the name, the price terms and the dates. A store that needs logic gets a small code adapter instead.

**Toolkit.** The shared part that every adapter uses:

- Reads deal text: "Buy 1 Get 1 FREE", "2/$5", "$3.99/lb", "with digital coupon".
- Normalizes units and package sizes.
- Matches a deal to a food and a product.
- Flags deals that need a clipped digital coupon, since an ad price and a coupon price look the same on the page.

**Where adapters live.** The toolkit ships in Hearth. Store adapters live in a separate community repository, and each user runs the ones they choose on their own server. Store terms often forbid scraping, so that choice and its risk stay with the user. Hearth bundles no adapter for a store that objects.

**First step.** [#20](https://github.com/charleslewisdev/hearth-kitchen-assistant/issues/20) still starts by checking what structured data stores publish (the Kroger developer API is a candidate). The adapter format is designed against whatever that finds.

**Using a sale.** When a sale item matches a food in the plan or on the list but the brand differs from the food's preferred brand, Hearth shows one line during planning or list prep: "Kerry butter is 2 for $3.99. Use it instead of Challenge? Yes / No". A food marked brand only never gets one.

## Suggestions

Simple requests such as "fill the gaps in my plan" or "a chocolate dessert for a party" are mostly search over a good vocabulary. The plan is to build that first and research models before building anything with one (D75):

1. **Vocabulary.** A controlled set of recipe tags (chocolate, fruity, light, party, kid-friendly) plus a synonym map ("rich" means chocolate, "bright" means fruity), all in `packages/shared`.
2. **Deterministic suggestions** built on it: gap filling from the plan, use-soon ranking, and filters.
3. **Research, not build:** which requests the vocabulary can't serve, the smallest local model that handles the rest, and the cheapest hosted Claude model as an option for users who choose one. Core flows never depend on a model (D14).

## Order of work

1. The #19 ledger slice as decided, then tracked foods and restock levels.
2. Food sources and use-soon ranking.
3. Products and price observations, with manual entry.
4. Receipt reading, matching and the six answers.
5. #20's data check, then the adapter format and toolkit.
6. Sale suggestions in planning and list prep.
7. Suggestion vocabulary, and the model research as its own issue.
