ALTER TABLE "matches" ADD COLUMN IF NOT EXISTS "data_source" text DEFAULT 'SIMULATOR' NOT NULL;--> statement-breakpoint
ALTER TABLE "matches" ADD COLUMN IF NOT EXISTS "provider_name" text;--> statement-breakpoint
ALTER TABLE "matches" ADD COLUMN IF NOT EXISTS "provider_match_id" text;--> statement-breakpoint
ALTER TABLE "matches" ADD COLUMN IF NOT EXISTS "provider_attribution" text;--> statement-breakpoint
ALTER TABLE "matches" ADD COLUMN IF NOT EXISTS "provider_attribution_url" text;--> statement-breakpoint
ALTER TABLE "matches" ADD COLUMN IF NOT EXISTS "has_ball_by_ball" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "matches" ADD COLUMN IF NOT EXISTS "last_synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "matches" ADD COLUMN IF NOT EXISTS "snapshot_hash" text;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "matches_provider_match_unique_idx" ON "matches" USING btree ("provider_name","provider_match_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "matches_data_source_idx" ON "matches" USING btree ("data_source","status");
