DELETE FROM "ai_thread_entries" WHERE "project_id" IS NULL;--> statement-breakpoint
ALTER TABLE "ai_thread_entries" DROP CONSTRAINT "ai_thread_entries_content_by_kind";--> statement-breakpoint
ALTER TABLE "ai_thread_entries" DROP CONSTRAINT "ai_thread_entries_dmp_id_dmps_dmp_id_fk";
--> statement-breakpoint
DROP INDEX "ai_thread_scope_idx";--> statement-breakpoint
ALTER TABLE "ai_thread_entries" ALTER COLUMN "project_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_thread_entries" DROP COLUMN "dmp_id";--> statement-breakpoint
ALTER TABLE "ai_thread_entries" ADD CONSTRAINT "ai_thread_entries_content_by_kind" CHECK (
    jsonb_typeof("ai_thread_entries"."content") = 'object' and case "ai_thread_entries"."kind"
      when 'user' then jsonb_path_exists("ai_thread_entries"."content", '$ ? (exists(@.keyvalue()) && !exists(@.keyvalue() ? (!(@.key == $ks))))', '{"ks":["text"]}', true)
      when 'assistant' then jsonb_path_exists("ai_thread_entries"."content", '$ ? (exists(@.action))', '{}', true) and not jsonb_path_exists("ai_thread_entries"."content", '$.keyvalue() ? (!(@.key == $ks))', '{"ks":["action","text","stale_reason","sources"]}', true)
      when 'event' then jsonb_path_exists("ai_thread_entries"."content", '$ ? (exists(@.action))', '{}', true) and not jsonb_path_exists("ai_thread_entries"."content", '$.keyvalue() ? (!(@.key == $ks))', '{"ks":["action","usage","dmp_id"]}', true)
    end
  );