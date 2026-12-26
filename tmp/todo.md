# Todo — ai-core (module 1/4)

# Phase: agent-removal (module 4/4)

- [X] Task 1: ถอด dmp-thread surface (routes + service + repo + tests) — plan-agent-removal.md
- [X] Task 2: ลบ ReactLoop/AiTools/stream/dead actions/prompts + rework ai-quota
- [X] Checkpoint A
- [X] Task 3: ลบ tool types (port + clients + contracts)
- [X] Task 4: Migration (drop dmp_id, project_id NOT NULL) + analyze → project thread
- [X] Task 5: seed cheat sheet + final sweep
- [X] Checkpoint B: full suite + commit

- [X] Task 1: `AiCompletion.once()` service
  - Acceptance: `src/features/ai/ai-completion.ts` exists; `once({action, system, context?, userMessage, signal?})` returns `{text, usage}`; abort → throws/propagates `ai_aborted`; registered in `AiModule` providers.
  - Verify: `pnpm test -- tests/unit/ai/ai-completion.test.ts` (new, scripted client); `pnpm typecheck`
  - Files: `src/features/ai/ai-completion.ts`, `src/features/ai/ai.module.ts`, `tests/unit/ai/ai-completion.test.ts`
  - Dependencies: None
  - Size: S (3 files)

- [X] Task 2: Extract gates → `ai.gates.ts`
  - Acceptance: `quotaGate`, `idempotencyGate`, `chargeQuota` exported as db-first functions; `AiService` delegates (no behavior change); `requireIdempotencyKey` moves along.
  - Verify: `pnpm test -- tests/integration/ai-quota.test.ts`; `pnpm typecheck`
  - Files: `src/features/ai/ai.gates.ts`, `src/features/ai/ai.service.ts`
  - Dependencies: None
  - Size: S (2 files)

- [X] Task 3: Slim `OpenRouterClient`
  - Acceptance: request body = `{model, stream, messages}` only; `tool_calls` accumulation + `toWireTool` deleted; port types untouched; SSE delta/finish/usage/error paths unchanged.
  - Verify: `pnpm test -- tests/integration/ai-adapter.test.ts` (fixtures updated); `pnpm typecheck && pnpm lint`
  - Files: `src/shared/adapters/open-router/open-router-client.ts`, `tests/integration/ai-adapter.test.ts`
  - Dependencies: None (independent of 1–2)
  - Size: S (2 files)

## Checkpoint: ai-core complete
- [X] All three tasks done
- [X] `pnpm typecheck && pnpm lint && pnpm test` green
- [X] Human review before `rag-chat` spec

# Phase: rag-chat

- [X] Task 1: Schema + project-scoped entry repo
  - Acceptance: `ai_thread_entries` มี `project_id` (uuid, nullable) + migration; repo มี `insertEntry/listEntries/findEntry/setDecision/clearThread` รุ่น project (ชื่อ suffixed ไม่ทับ dmp เดิม)
  - Verify: `pnpm db:generate` + migration รันผ่าน; `pnpm typecheck`
  - Files: `src/database/schema/index.ts`, `src/database/migrations/*`, `src/features/ai/ai.repository.ts`
  - Dependencies: None
  - Size: M (3 files)

- [X] Task 2: `FilesService.retrieveProject`
  - Acceptance: retrieve ข้ามไฟล์ (fileIds filter, ทั้ง project เมื่อไม่ส่ง), lazy re-embed ต่อไฟล์, cosine sort, topK cap; คืน fileId/filename พ่วง
  - Verify: ขยาย `tests/integration/rag.test.ts` ผ่าน
  - Files: `src/features/files/files.service.ts`, `tests/integration/rag.test.ts`
  - Dependencies: None (ใช้ schema เดิม)
  - Size: S (2 files)

- [X] Task 3: Contracts + keep superseded chunks
  - Acceptance: `done` schema มี `sources?` + `project_id?`; `insertWithChunks` ไม่ลบ chunks ของ proposal โดน supersede
  - Verify: `pnpm typecheck` + files-parse test ยังผ่าน
  - Files: `src/shared/contracts/envelope.ts`, `src/features/files/files.repository.ts`
  - Dependencies: None
  - Size: S (2 files)

- [X] Task 4: RagChatService + POST chat endpoint
  - Acceptance: flow ครบ (idem replay → assertVisible → quota → entry → history → retrieve → context blocks → once("rag_chat") → entries → charge → snapshot); SSE delta* + done{entry_id, project_id, usage, sources}; `rag_chat` prompt ใน prompts.yaml
  - Verify: เคส chat ใน `tests/integration/rag-chat.test.ts` ผ่าน (supertest + scripted client)
  - Files: `src/features/ai/rag-chat.service.ts` (new), `src/features/ai/ai.controller.ts`, `src/features/ai/prompts/prompts.yaml`, `tests/integration/rag-chat.test.ts` (new)
  - Dependencies: Tasks 1-3
  - Size: M (4 files)

- [X] Task 5: GET sources endpoint
  - Acceptance: ลิสต์ไฟล์ทุก purpose รวม archived, chunk_count > 0, ผูก project; ผ่าน assertVisible
  - Verify: เคส sources ใน rag-chat.test.ts ผ่าน (DONE)
  - Files: `src/features/files/files.repository.ts`, `src/features/ai/ai.controller.ts` (หรือ files.controller), `tests/integration/rag-chat.test.ts`
  - Dependencies: Task 4 (controller scaffold)
  - Size: S (3 files)

- [X] Task 6: Project-scoped thread endpoints
  - Acceptance: GET (before/limit), PUT decision, DELETE clear — ผูก (user, project); user อื่นมองไม่เห็น
  - Verify: เคส thread ใน rag-chat.test.ts ผ่าน
  - Files: `src/features/ai/ai.controller.ts`, `tests/integration/rag-chat.test.ts`
  - Dependencies: Task 4
  - Size: S (2 files)

- [X] Task 7: Full matrix + checkpoint
  - Acceptance: authz matrix (member ✓ chief ✓ committee ✓ admin 403 non-member 403), replay ไม่ charge ซ้ำ, quota 429, file_ids นอก project → 404
  - Verify: `pnpm test` เต็ม + `pnpm lint && pnpm typecheck`
  - Files: `tests/integration/rag-chat.test.ts`
  - Dependencies: Tasks 4-6
  - Size: S (1 file)

## Checkpoint: rag-chat complete
- [X] `pnpm test` เต็มสีเขียว (370→372 tests) + review ก่อน analyze-single-shot
