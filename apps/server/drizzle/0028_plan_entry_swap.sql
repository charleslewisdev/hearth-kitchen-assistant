CREATE TABLE IF NOT EXISTS "plan_entry_swap" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" text NOT NULL,
	"entry_id" uuid NOT NULL,
	"ingredient_id" uuid NOT NULL,
	"substitute" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plan_entry_swap_substitute_length" CHECK ("plan_entry_swap"."substitute" is null or char_length("plan_entry_swap"."substitute") between 1 and 80)
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "plan_entry_swap" ADD CONSTRAINT "plan_entry_swap_household_id_organization_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "plan_entry_swap" ADD CONSTRAINT "plan_entry_swap_entry_id_meal_plan_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."meal_plan_entry"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "plan_entry_swap" ADD CONSTRAINT "plan_entry_swap_ingredient_id_recipe_ingredient_id_fk" FOREIGN KEY ("ingredient_id") REFERENCES "public"."recipe_ingredient"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "plan_entry_swap_idx" ON "plan_entry_swap" USING btree ("entry_id","ingredient_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "plan_entry_swap_ingredient_idx" ON "plan_entry_swap" USING btree ("ingredient_id");--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON plan_entry_swap TO hearth_app;
--> statement-breakpoint
ALTER TABLE plan_entry_swap ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE plan_entry_swap FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY plan_entry_swap_household_isolation ON plan_entry_swap
  USING (household_id = current_setting('app.current_household', true))
  WITH CHECK (household_id = current_setting('app.current_household', true));
