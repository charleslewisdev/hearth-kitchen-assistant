CREATE TABLE IF NOT EXISTS "store" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" text NOT NULL,
	"name" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "store_name_length" CHECK (char_length("store"."name") between 1 and 40)
);
--> statement-breakpoint
ALTER TABLE "food" ADD COLUMN "usual_store_id" uuid;--> statement-breakpoint
ALTER TABLE "food" ADD COLUMN "preferred_brand" text;--> statement-breakpoint
ALTER TABLE "food" ADD COLUMN "brand_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "shopping_list_item" ADD COLUMN "store_id" uuid;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "store" ADD CONSTRAINT "store_household_id_organization_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "store_name_idx" ON "store" USING btree ("household_id",lower("name"));--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "food" ADD CONSTRAINT "food_usual_store_id_store_id_fk" FOREIGN KEY ("usual_store_id") REFERENCES "public"."store"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "shopping_list_item" ADD CONSTRAINT "shopping_list_item_store_id_store_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."store"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS food_usual_store_idx ON food (usual_store_id) WHERE usual_store_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS shopping_list_item_store_idx ON shopping_list_item (store_id) WHERE store_id IS NOT NULL;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON store TO hearth_app;
--> statement-breakpoint
ALTER TABLE store ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE store FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY store_household_isolation ON store
  USING (household_id = current_setting('app.current_household', true))
  WITH CHECK (household_id = current_setting('app.current_household', true));
