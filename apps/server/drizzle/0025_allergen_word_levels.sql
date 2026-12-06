CREATE TYPE "public"."allergen_word_level" AS ENUM('avoid', 'check', 'ignore');--> statement-breakpoint
ALTER TABLE "household_allergen_word" ADD COLUMN "level" "allergen_word_level";