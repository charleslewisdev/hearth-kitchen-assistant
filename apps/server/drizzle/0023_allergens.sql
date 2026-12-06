CREATE TYPE "public"."allergen_level" AS ENUM('avoid', 'check');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "household_allergen" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" text NOT NULL,
	"allergen_key" text,
	"label" text NOT NULL,
	"level" "allergen_level" DEFAULT 'avoid' NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "household_allergen_word" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" text NOT NULL,
	"allergen_id" uuid NOT NULL,
	"word" text NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "household_allergen" ADD CONSTRAINT "household_allergen_household_id_organization_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "household_allergen_word" ADD CONSTRAINT "household_allergen_word_household_id_organization_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "household_allergen_word" ADD CONSTRAINT "household_allergen_word_allergen_id_household_allergen_id_fk" FOREIGN KEY ("allergen_id") REFERENCES "public"."household_allergen"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "household_allergen_label_idx" ON "household_allergen" USING btree ("household_id",lower("label"));--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "household_allergen_word_idx" ON "household_allergen_word" USING btree ("allergen_id","word");--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON household_allergen TO hearth_app;
--> statement-breakpoint
ALTER TABLE household_allergen ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE household_allergen FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY household_allergen_household_isolation ON household_allergen
  USING (household_id = current_setting('app.current_household', true))
  WITH CHECK (household_id = current_setting('app.current_household', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON household_allergen_word TO hearth_app;
--> statement-breakpoint
ALTER TABLE household_allergen_word ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE household_allergen_word FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY household_allergen_word_household_isolation ON household_allergen_word
  USING (household_id = current_setting('app.current_household', true))
  WITH CHECK (household_id = current_setting('app.current_household', true));
