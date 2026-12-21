CREATE TABLE "ai_audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"operation_type" text NOT NULL,
	"match_id" text,
	"status" text NOT NULL,
	"duration_ms" integer DEFAULT 0 NOT NULL,
	"fallback_used" boolean DEFAULT false NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "balls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" text NOT NULL,
	"seq" integer NOT NULL,
	"innings" integer NOT NULL,
	"over_number" integer NOT NULL,
	"ball_in_over" integer NOT NULL,
	"batter" text NOT NULL,
	"bowler" text NOT NULL,
	"runs_bat" integer DEFAULT 0 NOT NULL,
	"extras" integer DEFAULT 0 NOT NULL,
	"total_runs" integer DEFAULT 0 NOT NULL,
	"extra_type" text DEFAULT 'none' NOT NULL,
	"is_legal" boolean DEFAULT true NOT NULL,
	"is_wicket" boolean DEFAULT false NOT NULL,
	"wicket_type" text DEFAULT 'none' NOT NULL,
	"dismissed_player" text,
	"commentary_status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chat_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"match_id" text NOT NULL,
	"text" text NOT NULL,
	"moderation_status" text DEFAULT 'approved' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commentary" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" text NOT NULL,
	"ball_seq" integer NOT NULL,
	"text" text NOT NULL,
	"source" text DEFAULT 'llm' NOT NULL,
	"status" text DEFAULT 'completed' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "event_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_type" text NOT NULL,
	"match_id" text NOT NULL,
	"aggregate_seq" integer NOT NULL,
	"payload" jsonb NOT NULL,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "innings_summaries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" text NOT NULL,
	"innings" integer NOT NULL,
	"batting_team" text NOT NULL,
	"total_runs" integer NOT NULL,
	"wickets" integer NOT NULL,
	"overs" text NOT NULL,
	"summary_text" text NOT NULL,
	"highlights" jsonb NOT NULL,
	"batting_stats" jsonb NOT NULL,
	"bowling_stats" jsonb NOT NULL,
	"source" text DEFAULT 'llm' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "match_state" (
	"match_id" text PRIMARY KEY NOT NULL,
	"innings" integer DEFAULT 1 NOT NULL,
	"total_runs" integer DEFAULT 0 NOT NULL,
	"wickets" integer DEFAULT 0 NOT NULL,
	"legal_balls" integer DEFAULT 0 NOT NULL,
	"current_run_rate" double precision DEFAULT 0 NOT NULL,
	"target" integer,
	"striker" text NOT NULL,
	"non_striker" text NOT NULL,
	"current_bowler" text NOT NULL,
	"partnership" jsonb NOT NULL,
	"engine_state" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "matches" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"format" text DEFAULT 'T20' NOT NULL,
	"status" text DEFAULT 'live' NOT NULL,
	"current_innings" integer DEFAULT 1 NOT NULL,
	"current_over" integer DEFAULT 0 NOT NULL,
	"current_legal_ball" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "prediction_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" text NOT NULL,
	"innings" integer NOT NULL,
	"over_number" integer NOT NULL,
	"actual_runs" integer NOT NULL,
	"actual_bucket" text NOT NULL,
	"scored_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "predictions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"match_id" text NOT NULL,
	"innings" integer NOT NULL,
	"over_number" integer NOT NULL,
	"bucket" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"points" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"scored_at" timestamp with time zone,
	CONSTRAINT "predictions_bucket_check" CHECK ("predictions"."bucket" IN ('0-5', '6-10', '11+'))
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" text DEFAULT 'fan' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_role_check" CHECK ("users"."role" IN ('fan', 'admin'))
);
--> statement-breakpoint
ALTER TABLE "balls" ADD CONSTRAINT "balls_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commentary" ADD CONSTRAINT "commentary_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "innings_summaries" ADD CONSTRAINT "innings_summaries_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_state" ADD CONSTRAINT "match_state_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prediction_results" ADD CONSTRAINT "prediction_results_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "predictions" ADD CONSTRAINT "predictions_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_audit_logs_op_created_idx" ON "ai_audit_logs" USING btree ("operation_type","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "balls_match_seq_unique_idx" ON "balls" USING btree ("match_id","seq");--> statement-breakpoint
CREATE INDEX "balls_match_seq_idx" ON "balls" USING btree ("match_id","seq");--> statement-breakpoint
CREATE INDEX "balls_match_innings_over_idx" ON "balls" USING btree ("match_id","innings","over_number");--> statement-breakpoint
CREATE INDEX "chat_messages_match_created_idx" ON "chat_messages" USING btree ("match_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "commentary_match_ball_seq_unique_idx" ON "commentary" USING btree ("match_id","ball_seq");--> statement-breakpoint
CREATE INDEX "event_outbox_unprocessed_idx" ON "event_outbox" USING btree ("published_at","created_at");--> statement-breakpoint
CREATE INDEX "event_outbox_match_seq_idx" ON "event_outbox" USING btree ("match_id","aggregate_seq");--> statement-breakpoint
CREATE UNIQUE INDEX "innings_summaries_match_innings_unique_idx" ON "innings_summaries" USING btree ("match_id","innings");--> statement-breakpoint
CREATE UNIQUE INDEX "prediction_results_match_innings_over_unique_idx" ON "prediction_results" USING btree ("match_id","innings","over_number");--> statement-breakpoint
CREATE UNIQUE INDEX "predictions_user_match_innings_over_unique_idx" ON "predictions" USING btree ("user_id","match_id","innings","over_number");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_unique_idx" ON "users" USING btree ("email");