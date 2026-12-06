ALTER TABLE "food" ADD COLUMN "always_have" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "food" ADD COLUMN "need_next" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "household_settings" ADD COLUMN "starter_staples_offered_at" timestamp;