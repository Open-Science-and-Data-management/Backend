ALTER TABLE "ai_thread_entries" ADD COLUMN "project_id" uuid;--> statement-breakpoint
ALTER TABLE "ai_thread_entries" ADD CONSTRAINT "ai_thread_entries_project_id_projects_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_thread_project_scope_idx" ON "ai_thread_entries" USING btree ("project_id","owner_id","created_at");--> statement-breakpoint
ALTER TABLE "ai_thread_entries" DROP CONSTRAINT "ai_thread_entries_content_by_kind";
ALTER TABLE "ai_thread_entries" ADD CONSTRAINT "ai_thread_entries_content_by_kind" CHECK (
  jsonb_typeof("content") = 'object' and case "kind"
    when 'user' then jsonb_path_exists("content", '$ ? (exists(@.keyvalue()) && !exists(@.keyvalue() ? (!(@.key == $ks1))) || exists(@.keyvalue()) && !exists(@.keyvalue() ? (!(@.key == $ks2))))', '{"ks1":["text","section"],"ks2":["action","direction"]}', true)
    when 'assistant' then jsonb_path_exists("content", '$ ? (exists(@.action))', '{}', true) and not jsonb_path_exists("content", '$.keyvalue() ? (!(@.key == $ks))', '{"ks":["action","text","proposal","stale_reason","sources"]}', true)
    when 'event' then jsonb_path_exists("content", '$ ? (exists(@.action))', '{}', true) and not jsonb_path_exists("content", '$.keyvalue() ? (!(@.key == $ks))', '{"ks":["action","usage","dmp_id"]}', true)
  end
);
