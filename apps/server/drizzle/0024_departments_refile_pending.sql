ALTER TABLE "household_settings" ADD COLUMN "departments_refile_pending" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Only households that exist now get the one-time department pass (#60); one made later starts
-- with the fixed lookup and is never re-filed.
INSERT INTO "household_settings" ("household_id") SELECT "id" FROM "organization" ON CONFLICT ("household_id") DO NOTHING;
--> statement-breakpoint
UPDATE "household_settings" SET "departments_refile_pending" = true;
