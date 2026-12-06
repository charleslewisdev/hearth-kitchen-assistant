ALTER TABLE "food" ADD COLUMN "buy_unit" text;--> statement-breakpoint
ALTER TABLE "food" ADD COLUMN "buy_unit_size" numeric;--> statement-breakpoint
ALTER TABLE "food" ADD COLUMN "buy_unit_of" text;--> statement-breakpoint
ALTER TABLE "food" ADD CONSTRAINT "food_buy_unit_whole" CHECK (("food"."buy_unit" is null and "food"."buy_unit_size" is null and "food"."buy_unit_of" is null) or ("food"."buy_unit" is not null and "food"."buy_unit_size" > 0));