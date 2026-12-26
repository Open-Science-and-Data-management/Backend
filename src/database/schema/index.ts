import { relations, sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
  type PgColumn,
} from "drizzle-orm/pg-core";

export const userRoleEnum = pgEnum("user_role", ["admin", "chief", "committee", "researcher"]);
export const accountTypeEnum = pgEnum("account_type", ["institutional", "citizen"]);
export const planModeEnum = pgEnum("plan_mode", ["institutional", "independent"]);
export const dmpStatusEnum = pgEnum("dmp_status", ["draft", "pending", "approved"]);
export const versionStatusEnum = pgEnum("version_status", [
  "draft",
  "pending",
  "approved",
  "rejected",
]);
export const taskStatusEnum = pgEnum("task_status", ["todo", "in_progress", "done", "cancelled"]);
export const priorityEnum = pgEnum("priority", ["low", "medium", "high"]);
export const lifecycleStageEnum = pgEnum("lifecycle_stage", [
  "collect",
  "process",
  "analyse",
  "preserve",
  "share",
]);
export const generatedByEnum = pgEnum("generated_by", ["ai", "user"]);
export const evidenceTypeEnum = pgEnum("evidence_type", ["none", "file", "url", "rdm_deposit"]);
export const fileTypeEnum = pgEnum("file_type", ["docx", "pdf", "other"]);
export const filePurposeEnum = pgEnum("file_purpose", ["proposal", "task_deliverable", "evidence"]);
export const notificationTypeEnum = pgEnum("notification_type", [
  "dmp_submitted",
  "dmp_approved",
  "dmp_finalized",
  "tasks_generated",
  "tasks_cancelled",
  "proposal_superseded",
  "review_requested",
  "dmp_returned",
  "rdm_sync_failed",
]);

export const rdmSyncStatusEnum = pgEnum("rdm_sync_status", ["queued", "sending", "synced", "failed"]);
export const threadEntryKindEnum = pgEnum("ai_thread_entry_kind", ["user", "event", "assistant"]);
export const aiDecisionEnum = pgEnum("ai_decision", ["accepted", "rejected", "stale"]);
export const cancelReasonEnum = pgEnum("cancel_reason", ["manual", "output_removed"]);

export const users = pgTable("users", {
  userId: uuid("user_id").primaryKey().defaultRandom(),
  username: varchar("username", { length: 30 }).unique().notNull(),
  email: varchar("email", { length: 254 }).notNull(),
  title: varchar("title", { length: 32 }),
  name: varchar("name", { length: 200 }).notNull(),
  surname: varchar("surname", { length: 200 }).notNull(),
  role: userRoleEnum("role").notNull().default("researcher"),
  accountType: accountTypeEnum("account_type"),
  phone: varchar("phone", { length: 32 }),
  orcid: varchar("orcid", { length: 19 }),
  affiliation: jsonb("affiliation"),
  address: text("address"),
  aiTokenLimit: integer("ai_token_limit").notNull().default(0),
  aiTokenUsed: integer("ai_token_used").notNull().default(0),
  quotaResetsAt: timestamp("quota_resets_at", { withTimezone: true }),
  disabledAt: timestamp("disabled_at", { withTimezone: true }),
  mustChangePassword: boolean("must_change_password").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [

  uniqueIndex("users_email_normalized_uq").on(sql`lower(btrim(${t.email}))`),
]);

export const credentials = pgTable("credentials", {
  username: varchar("username", { length: 30 })
    .primaryKey()
    .references(() => users.username, { onDelete: "cascade" }),
  passwordHash: text("password_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const refreshTokens = pgTable("refresh_tokens", {
  tokenId: uuid("token_id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.userId, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull(),
  familyId: uuid("family_id").notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  replacedBy: uuid("replaced_by"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("refresh_tokens_user_idx").on(t.userId),
  unique("refresh_tokens_hash_uq").on(t.tokenHash),
]);

export const fileRecords = pgTable("file_records", {
  fileId: uuid("file_id").primaryKey().defaultRandom(),
  projectId: uuid("project_id"),
  uploadedBy: uuid("uploaded_by")
    .notNull()
    .references(() => users.userId),
  filename: varchar("filename", { length: 255 }).notNull(),
  fileType: fileTypeEnum("file_type").notNull(),
  purpose: filePurposeEnum("purpose").notNull(),
  byteSize: integer("byte_size"),
  mimeType: varchar("mime_type", { length: 127 }),
  docxExtractedText: text("docx_extracted_text"),
  storagePath: text("storage_path").notNull(),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  supersededAt: timestamp("superseded_at", { withTimezone: true }),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("file_records_project_idx").on(t.projectId),
]);

export const projects = pgTable("projects", {
  projectId: uuid("project_id").primaryKey().defaultRandom(),
  projectName: varchar("project_name", { length: 255 }).notNull(),
  description: text("description"),
  proposalFileId: uuid("proposal_file_id").references(() => fileRecords.fileId, {
    onDelete: "set null",
  }),
  planMode: planModeEnum("plan_mode").notNull().default("institutional"),
  status: varchar("status", { length: 16 }).notNull().default("draft"),
  createdBy: uuid("created_by")
    .notNull()
    .references(() => users.userId),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const projectMembers = pgTable(
  "project_members",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.projectId, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.userId, { onDelete: "cascade" }),
    projectRole: userRoleEnum("project_role").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.userId] })],
);

const draftKeys = [
  "dmp_id", "project_id", "title", "description", "language",
  "alternate_identifier", "begin_date", "end_date", "ethical_issues_exist",
  "ethical_issues_description", "ethical_issues_report",
  "indigenous_considerations", "contributor", "cost", "dataset", "schema_version",
] as const;
export const DRAFT_KEYS: readonly string[] = draftKeys;

const draftObjectKeysCheck = (col: PgColumn, name: string) =>

  check(name, sql`jsonb_typeof(${col}) = 'object' and not jsonb_path_exists(${col}, '$.keyvalue() ? (!(@.key == $ks))', ${sql.raw(`'{"ks":[${draftKeys.map((k) => `"${k}"`).join(",")}]}'::jsonb`)}, true)`);

export const FIELD_CHANGE_KEYS = ["path", "label", "from", "to"] as const;

const fieldChangeArrayCheck = (col: PgColumn, name: string) =>
  check(name, sql`${col} is null or (jsonb_typeof(${col}) = 'array' and not jsonb_path_exists(${col}, '$[*] ? (@.type() != "object" || !exists(@.path) || !exists(@.label) || !exists(@.from) || !exists(@.to) || @.path.type() != "string" || @.label.type() != "string" || @.from.type() != "string" || @.to.type() != "string")', '{}', true))`);

export const APPROVER_KEYS = ["user_id", "name", "position", "mbox"] as const;

export const dmps = pgTable("dmps", {
  dmpId: uuid("dmp_id").primaryKey().defaultRandom(),
  projectId: uuid("project_id").references(() => projects.projectId, { onDelete: "restrict" }),
  createdBy: uuid("created_by")
    .notNull()
    .references(() => users.userId),
  title: varchar("title", { length: 500 }).notNull(),
  status: dmpStatusEnum("status").notNull().default("draft"),
  planMode: planModeEnum("plan_mode"),
  draft: jsonb("draft").notNull(),
  draftRevision: integer("draft_revision").notNull().default(0),
  activeVersion: integer("active_version"),
  tasksGenerated: boolean("tasks_generated").notNull().default(false),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  restoredFrom: integer("restored_from"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("dmps_project_idx").on(t.projectId),

  draftObjectKeysCheck(t.draft, "dmps_draft_object_keys"),
]);

export const dmpVersions = pgTable(
  "dmp_versions",
  {
    versionId: uuid("version_id").primaryKey().defaultRandom(),
    dmpId: uuid("dmp_id")
      .notNull()
      .references(() => dmps.dmpId, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    status: versionStatusEnum("status").notNull().default("draft"),
    snapshot: jsonb("snapshot").notNull(),
    changes: jsonb("changes"),
    editType: varchar("edit_type", { length: 8 }),
    minorEdits: jsonb("minor_edits"),
    carriedEdits: jsonb("carried_edits"),
    droppedEdits: jsonb("dropped_edits"),
    basedOnSnapshot: jsonb("based_on_snapshot"),
    submittedBy: uuid("submitted_by").references(() => users.userId),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    decidedBy: uuid("decided_by").references(() => users.userId),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
    decisionApprover: jsonb("decision_approver"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("dmp_versions_dmp_number_uq").on(t.dmpId, t.number),

    uniqueIndex("dmp_versions_one_pending_uq").on(t.dmpId).where(sql`status = 'pending'`),

    draftObjectKeysCheck(t.snapshot, "dmp_versions_snapshot_object_keys"),
    draftObjectKeysCheck(t.basedOnSnapshot, "dmp_versions_based_on_snapshot_object_keys"),

    fieldChangeArrayCheck(t.changes, "dmp_versions_changes_field_changes"),
    fieldChangeArrayCheck(t.minorEdits, "dmp_versions_minor_edits_field_changes"),
    fieldChangeArrayCheck(t.carriedEdits, "dmp_versions_carried_edits_field_changes"),
    fieldChangeArrayCheck(t.droppedEdits, "dmp_versions_dropped_edits_field_changes"),

    check("dmp_versions_decision_approver_keys", sql`${t.decisionApprover} is null or (jsonb_typeof(${t.decisionApprover}) = 'object' and not jsonb_path_exists(${t.decisionApprover}, '$.keyvalue() ? (!(@.key == $ks) || @.value.type() != "string")', '{"ks":["user_id","name","position","mbox"]}', true))`),
  ],
);

export const rdmSyncs = pgTable(
  "rdm_syncs",
  {
    dmpId: uuid("dmp_id")
      .primaryKey()
      .references(() => dmps.dmpId, { onDelete: "cascade" }),
    versionNumber: integer("version_number").notNull(),
    status: rdmSyncStatusEnum("status").notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    claimToken: uuid("claim_token"),
    lastError: text("last_error"),
    rdmNodeId: varchar("rdm_node_id", { length: 128 }),
    rdmUrl: text("rdm_url"),
    syncedVersion: integer("synced_version"),
    syncedAt: timestamp("synced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("rdm_syncs_due_idx").on(t.status, t.nextAttemptAt),
    check("rdm_syncs_attempts_nonnegative", sql`${t.attempts} >= 0`),
  ],
);

export const tasks = pgTable("tasks", {
  taskId: uuid("task_id").primaryKey().defaultRandom(),
  dmpId: uuid("dmp_id")
    .notNull()
    .references(() => dmps.dmpId, { onDelete: "cascade" }),
  datasetId: text("dataset_id"),
  sourceVersionId: uuid("source_version_id").references(() => dmpVersions.versionId),
  title: varchar("title", { length: 500 }).notNull(),
  details: text("details"),
  startDate: timestamp("start_date", { withTimezone: false }),
  endDate: timestamp("end_date", { withTimezone: false }),
  progressPercent: integer("progress_percent").notNull().default(0),
  checklist: jsonb("checklist").notNull().default([]),
  evidenceType: evidenceTypeEnum("evidence_type").notNull().default("none"),
  evidenceRef: text("evidence_ref"),
  evidenceLabel: text("evidence_label"),
  evidenceAttachedAt: timestamp("evidence_attached_at", { withTimezone: true }),
  lifecycleStage: lifecycleStageEnum("lifecycle_stage").notNull(),
  status: taskStatusEnum("status").notNull().default("todo"),
  priority: priorityEnum("priority").notNull().default("medium"),
  generatedBy: generatedByEnum("generated_by").notNull().default("user"),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  completedBy: uuid("completed_by").references(() => users.userId),
  cancelledFrom: taskStatusEnum("cancelled_from"),
  cancelReason: cancelReasonEnum("cancel_reason"),
  cancelledDatasetTitle: text("cancelled_dataset_title"),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("tasks_dmp_idx").on(t.dmpId),
]);

export const fileChunks = pgTable(
  "file_chunks",
  {
    chunkId: uuid("chunk_id").primaryKey().defaultRandom(),
    fileId: uuid("file_id")
      .notNull()
      .references(() => fileRecords.fileId, { onDelete: "cascade" }),
    chunkIndex: integer("chunk_index").notNull(),
    content: text("content").notNull(),
    headingPath: text("heading_path"),
    meta: jsonb("meta"),
    embedding: real("embedding").array(),
    embeddingModel: varchar("embedding_model", { length: 127 }),
  },
  (t) => [index("file_chunks_file_idx").on(t.fileId)],
);

export const notifications = pgTable("notifications", {
  notificationId: uuid("notification_id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.userId, { onDelete: "cascade" }),
  type: notificationTypeEnum("type").notNull(),
  title: varchar("title", { length: 500 }).notNull(),
  message: text("message"),
  link: text("link"),
  dmpId: uuid("dmp_id").references(() => dmps.dmpId, { onDelete: "cascade" }),
  projectId: uuid("project_id").references(() => projects.projectId, { onDelete: "cascade" }),
  readAt: timestamp("read_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("notifications_user_idx").on(t.userId, t.createdAt),
]);

export const USER_CONTENT_KEYS = [["text", "section"], ["action", "direction"]] as const;
export const ASSISTANT_CONTENT_KEYS = ["action", "text", "proposal", "stale_reason", "sources"] as const;
export const EVENT_CONTENT_KEYS = ["action", "usage", "dmp_id"] as const;

const keySet = (keys: readonly string[]) => `[${keys.map((k) => `"${k}"`).join(",")}]`;

export const aiThreadEntries = pgTable("ai_thread_entries", {
  entryId: uuid("entry_id").primaryKey().defaultRandom(),
  dmpId: uuid("dmp_id").references(() => dmps.dmpId, { onDelete: "cascade" }),
  projectId: uuid("project_id").references(() => projects.projectId, { onDelete: "cascade" }),
  ownerId: uuid("owner_id")
    .notNull()
    .references(() => users.userId, { onDelete: "cascade" }),
  kind: threadEntryKindEnum("kind").notNull(),
  content: jsonb("content").notNull(),
  tokenCount: integer("token_count").notNull().default(0),
  decision: aiDecisionEnum("decision"),
  hiddenAt: timestamp("hidden_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("ai_thread_scope_idx").on(t.dmpId, t.ownerId, t.createdAt),
  index("ai_thread_project_scope_idx").on(t.projectId, t.ownerId, t.createdAt),

  check("ai_thread_entries_content_by_kind", sql`
    jsonb_typeof(${t.content}) = 'object' and case ${t.kind}
      when 'user' then jsonb_path_exists(${t.content}, '$ ? (exists(@.keyvalue()) && !exists(@.keyvalue() ? (!(@.key == $ks1))) || exists(@.keyvalue()) && !exists(@.keyvalue() ? (!(@.key == $ks2))))', ${`'{"ks1":${keySet(USER_CONTENT_KEYS[0])},"ks2":${keySet(USER_CONTENT_KEYS[1])}}'`}, true)
      when 'assistant' then jsonb_path_exists(${t.content}, '$ ? (exists(@.action))', '{}', true) and not jsonb_path_exists(${t.content}, '$.keyvalue() ? (!(@.key == $ks))', ${`'{"ks":${keySet(ASSISTANT_CONTENT_KEYS)}}'`}, true)
      when 'event' then jsonb_path_exists(${t.content}, '$ ? (exists(@.action))', '{}', true) and not jsonb_path_exists(${t.content}, '$.keyvalue() ? (!(@.key == $ks))', ${`'{"ks":${keySet(EVENT_CONTENT_KEYS)}}'`}, true)
    end
  `),
]);

export const idempotencyKeys = pgTable("idempotency_keys", {
  keyId: uuid("key_id").primaryKey().defaultRandom(),
  key: varchar("key", { length: 255 }).notNull(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.userId, { onDelete: "cascade" }),
  action: varchar("action", { length: 127 }).notNull(),
  responseSnapshot: jsonb("response_snapshot"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  unique("idempotency_keys_key_action_uq").on(t.key, t.userId, t.action),
]);

export const reopenOffers = pgTable("reopen_offers", {
  offerId: uuid("offer_id").primaryKey().defaultRandom(),
  taskId: uuid("task_id")
    .notNull()
    .references(() => tasks.taskId, { onDelete: "cascade" }),
  dmpId: uuid("dmp_id")
    .notNull()
    .references(() => dmps.dmpId, { onDelete: "cascade" }),
  datasetId: uuid("dataset_id"),
  datasetTitle: text("dataset_title").notNull(),
  offeredTo: uuid("offered_to")
    .notNull()
    .references(() => users.userId),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  dismissedAt: timestamp("dismissed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("reopen_offers_user_idx").on(t.offeredTo),
]);

export const projectRelations = relations(projects, ({ many, one }) => ({
  members: many(projectMembers),
  dmps: many(dmps),
  proposal: one(fileRecords, {
    fields: [projects.proposalFileId],
    references: [fileRecords.fileId],
  }),
}));

export const projectMemberRelations = relations(projectMembers, ({ one }) => ({
  project: one(projects, {
    fields: [projectMembers.projectId],
    references: [projects.projectId],
  }),
  user: one(users, { fields: [projectMembers.userId], references: [users.userId] }),
}));

export const dmpRelations = relations(dmps, ({ many, one }) => ({
  versions: many(dmpVersions),
  tasks: many(tasks),
  project: one(projects, { fields: [dmps.projectId], references: [projects.projectId] }),
}));

export const dmpVersionRelations = relations(dmpVersions, ({ one, many }) => ({
  dmp: one(dmps, { fields: [dmpVersions.dmpId], references: [dmps.dmpId] }),
  tasks: many(tasks),
}));

export const taskRelations = relations(tasks, ({ one, many }) => ({
  dmp: one(dmps, { fields: [tasks.dmpId], references: [dmps.dmpId] }),
  reopenOffers: many(reopenOffers),
}));
