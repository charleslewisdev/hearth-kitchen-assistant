CREATE TABLE IF NOT EXISTS "food_label_check" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" text NOT NULL,
	"food_id" uuid NOT NULL,
	"allergen_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "food_label_check" ADD CONSTRAINT "food_label_check_household_id_organization_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "food_label_check" ADD CONSTRAINT "food_label_check_food_id_food_id_fk" FOREIGN KEY ("food_id") REFERENCES "public"."food"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "food_label_check" ADD CONSTRAINT "food_label_check_allergen_id_household_allergen_id_fk" FOREIGN KEY ("allergen_id") REFERENCES "public"."household_allergen"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "food_label_check_idx" ON "food_label_check" USING btree ("food_id","allergen_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "food_label_check_allergen_idx" ON "food_label_check" USING btree ("allergen_id");--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON food_label_check TO hearth_app;
--> statement-breakpoint
ALTER TABLE food_label_check ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE food_label_check FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY food_label_check_household_isolation ON food_label_check
  USING (household_id = current_setting('app.current_household', true))
  WITH CHECK (household_id = current_setting('app.current_household', true));
