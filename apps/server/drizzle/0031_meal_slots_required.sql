ALTER TABLE "meal_plan_entry" ALTER COLUMN "slot_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "meal_plan_entry" DROP COLUMN IF EXISTS "meal";--> statement-breakpoint
DROP TYPE "public"."meal_type";