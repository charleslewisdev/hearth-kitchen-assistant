CREATE TABLE IF NOT EXISTS "household_meal_slot" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" text NOT NULL,
	"name" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"hidden" boolean DEFAULT false NOT NULL,
	"suggested_types" "recipe_type"[] DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "household_meal_slot_name_length" CHECK (char_length("household_meal_slot"."name") between 1 and 30)
);
--> statement-breakpoint
ALTER TABLE "meal_plan_entry" ADD COLUMN "slot_id" uuid;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "household_meal_slot" ADD CONSTRAINT "household_meal_slot_household_id_organization_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "household_meal_slot_name_idx" ON "household_meal_slot" USING btree ("household_id",lower("name"));--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "meal_plan_entry" ADD CONSTRAINT "meal_plan_entry_slot_id_household_meal_slot_id_fk" FOREIGN KEY ("slot_id") REFERENCES "public"."household_meal_slot"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
-- Every household plans by Breakfast, Lunch, Snack and Dinner (D67), each suggesting recipes of
-- its own type first. A household made later gets them on its first look at the plan.
INSERT INTO "household_meal_slot" ("household_id", "name", "position", "suggested_types")
SELECT "organization"."id", v."name", v."position", v."types"::"recipe_type"[]
FROM "organization"
CROSS JOIN (VALUES
  ('Breakfast', 0, '{breakfast}'),
  ('Lunch', 1, '{lunch}'),
  ('Snack', 2, '{snack}'),
  ('Dinner', 3, '{dinner}')
) AS v("name", "position", "types")
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- A Dessert slot only where the plan already holds dessert, so no planned meal is left out.
INSERT INTO "household_meal_slot" ("household_id", "name", "position", "suggested_types")
SELECT DISTINCT "household_id", 'Dessert', 4, '{dessert}'::"recipe_type"[]
FROM "meal_plan_entry" WHERE "meal" = 'dessert'
ON CONFLICT DO NOTHING;
--> statement-breakpoint
UPDATE "meal_plan_entry" AS e SET "slot_id" = s."id"
FROM "household_meal_slot" AS s
WHERE s."household_id" = e."household_id" AND lower(s."name") = e."meal"::text;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON household_meal_slot TO hearth_app;
--> statement-breakpoint
ALTER TABLE household_meal_slot ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE household_meal_slot FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY household_meal_slot_household_isolation ON household_meal_slot
  USING (household_id = current_setting('app.current_household', true))
  WITH CHECK (household_id = current_setting('app.current_household', true));
