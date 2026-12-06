CREATE TABLE IF NOT EXISTS "shopping_list_item_source" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" text NOT NULL,
	"item_id" uuid NOT NULL,
	"recipe_id" uuid NOT NULL,
	"quantity" numeric,
	"unit" text
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "shopping_list_item_source" ADD CONSTRAINT "shopping_list_item_source_household_id_organization_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "shopping_list_item_source" ADD CONSTRAINT "shopping_list_item_source_item_id_shopping_list_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."shopping_list_item"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "shopping_list_item_source" ADD CONSTRAINT "shopping_list_item_source_recipe_id_recipe_id_fk" FOREIGN KEY ("recipe_id") REFERENCES "public"."recipe"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shopping_list_item_source_item_idx" ON "shopping_list_item_source" USING btree ("item_id");--> statement-breakpoint
-- Tenant isolation (D31), as for every household_id table.
GRANT SELECT, INSERT, UPDATE, DELETE ON shopping_list_item_source TO hearth_app;
--> statement-breakpoint
ALTER TABLE shopping_list_item_source ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE shopping_list_item_source FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY shopping_list_item_source_household_isolation ON shopping_list_item_source
  USING (household_id = current_setting('app.current_household', true))
  WITH CHECK (household_id = current_setting('app.current_household', true));
