-- The buy units Hearth suggests for well-known foods (D77, DEFAULT_BUY_UNITS in
-- packages/shared/src/buy-unit.ts), onto foods created before buy units existed. Only foods with no
-- buy unit of their own; new foods get theirs when they are created.
UPDATE "food" SET "buy_unit" = 'head', "buy_unit_size" = 10, "buy_unit_of" = 'clove'
  WHERE "buy_unit" IS NULL AND "normalized_name" = 'garlic';--> statement-breakpoint
UPDATE "food" SET "buy_unit" = 'dozen', "buy_unit_size" = 12, "buy_unit_of" = NULL
  WHERE "buy_unit" IS NULL AND "normalized_name" = 'egg';--> statement-breakpoint
UPDATE "food" SET "buy_unit" = 'bunch', "buy_unit_size" = 1, "buy_unit_of" = 'cup'
  WHERE "buy_unit" IS NULL AND "normalized_name" IN ('parsley', 'fresh parsley', 'cilantro', 'fresh cilantro');--> statement-breakpoint
UPDATE "food" SET "buy_unit" = 'package', "buy_unit_size" = 2, "buy_unit_of" = 'cup'
  WHERE "buy_unit" IS NULL AND "normalized_name" IN ('butter', 'unsalted butter');
