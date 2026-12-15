CREATE TYPE "public"."rdm_sync_status" AS ENUM('queued', 'sending', 'synced', 'failed');--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'rdm_sync_failed';--> statement-breakpoint
CREATE TABLE "rdm_syncs" (
	"dmp_id" uuid PRIMARY KEY NOT NULL,
	"version_number" integer NOT NULL,
	"status" "rdm_sync_status" DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"claim_token" uuid,
	"last_error" text,
	"rdm_node_id" varchar(128),
	"rdm_url" text,
	"synced_version" integer,
	"synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rdm_syncs_attempts_nonnegative" CHECK ("rdm_syncs"."attempts" >= 0)
);
--> statement-breakpoint
ALTER TABLE "rdm_syncs" ADD CONSTRAINT "rdm_syncs_dmp_id_dmps_dmp_id_fk" FOREIGN KEY ("dmp_id") REFERENCES "public"."dmps"("dmp_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rdm_syncs_due_idx" ON "rdm_syncs" USING btree ("status","next_attempt_at");
