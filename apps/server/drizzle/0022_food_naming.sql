CREATE TABLE IF NOT EXISTS "food_merge_dismissal" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" text NOT NULL,
	"from_food_id" uuid NOT NULL,
	"into_food_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "household_brand" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" text NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "food_merge_dismissal" ADD CONSTRAINT "food_merge_dismissal_household_id_organization_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "food_merge_dismissal" ADD CONSTRAINT "food_merge_dismissal_from_food_id_food_id_fk" FOREIGN KEY ("from_food_id") REFERENCES "public"."food"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "food_merge_dismissal" ADD CONSTRAINT "food_merge_dismissal_into_food_id_food_id_fk" FOREIGN KEY ("into_food_id") REFERENCES "public"."food"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "household_brand" ADD CONSTRAINT "household_brand_household_id_organization_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "food_merge_dismissal_pair_idx" ON "food_merge_dismissal" USING btree ("household_id","from_food_id","into_food_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "household_brand_name_idx" ON "household_brand" USING btree ("household_id","normalized_name");--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON household_brand TO hearth_app;
--> statement-breakpoint
ALTER TABLE household_brand ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE household_brand FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY household_brand_household_isolation ON household_brand
  USING (household_id = current_setting('app.current_household', true))
  WITH CHECK (household_id = current_setting('app.current_household', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON food_merge_dismissal TO hearth_app;
--> statement-breakpoint
ALTER TABLE food_merge_dismissal ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE food_merge_dismissal FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY food_merge_dismissal_household_isolation ON food_merge_dismissal
  USING (household_id = current_setting('app.current_household', true))
  WITH CHECK (household_id = current_setting('app.current_household', true));
