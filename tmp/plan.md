# Implementation Plan: AI RAG Chat initiative (modules: ai-core ✓ → rag-chat)

> Session-scoped artifacts live in `tmp/` (per user decision) — this plan, `tmp/todo.md`,
> and the specs (`tmp/CAPABILITY-MAP.md`, `tmp/SPEC-ai-core.md`). Not committed.

## Overview

Extract the parts of the AI stack that survive the agent-loop removal into a reusable
module: a single-shot completion entry point, the quota/idempotency gates pulled out of
`AiService`, and a slimmed `OpenRouterClient` with no tool-calling. Consumed later by
`rag-chat` and `analyze-single-shot`.

## Architecture Decisions

- **New `AiCompletion` class** (`src/features/ai/ai-completion.ts`), DI over the existing
  `AI_CLIENT` port — callers never touch the client directly.
- **Gates as importable functions** (`ai.gates.ts`) taking `db` + args, not instance
  methods — `AiService` keeps working by delegating to them (behavior identical,
  `ai-quota.test.ts` stays green without edits).
- **Slim the client's request/response only, not the port types.** `AiToolDef`/
  `AiToolCall`/`AiMessage.toolCalls` stay until `agent-removal` because `ReactLoop` and
  the scripted test clients still typecheck against them. The client just stops
  sending/parsing tools.
- **Scripted fake clients for all tests** — no real OpenRouter calls (repo pattern).

## Task List

### Phase 1: Completion + Gates (vertical slices)

- [X] Task 1: `AiCompletion.once()` — new service wrapping `AI_CLIENT` streaming call
- [X] Task 2: Extract gates → `src/features/ai/ai.gates.ts`, rewire `AiService`
- [X] Task 3: Slim `OpenRouterClient` — no `tools` in request, no `tool_calls` parsing; update adapter test fixtures

### Checkpoint: ai-core complete — DONE (commit 11de41c5f0, suite 359 green)

---

## Phase: rag-chat (spec: tmp/SPEC-rag-chat.md)

### Task List

- [X] Task 1: Schema + project-scoped entry repo — `ai_thread_entries.project_id` column + migration; project-scoped `insertEntry/listEntries/findEntry/setDecision/clearThread` in `ai.repository.ts` (dmp_* functions untouched until agent-removal)
- [X] Task 2: `FilesService.retrieveProject(claims, projectId, query, fileIds?)` — cross-file chunks, lazy re-embed per file (reuse `retrieve` internals), cosine sort, topK; extend `tests/integration/rag.test.ts`
- [X] Task 3: Contracts — `done` event + `sources` + `project_id`; keep superseded proposals queryable (stop deleting their chunks in `insertWithChunks`)
- [X] Task 4: `rag-chat.service` + `POST /projects/:id/ai/chat` — gates → user entry → history(10) → retrieveProject → `<context>` blocks → `AiCompletion.once("rag_chat")` → assistant entry → charge → snapshot replay; `rag_chat` system prompt
- [X] Task 5: `GET /projects/:id/ai/sources` — ทุก purpose รวม archived, `chunk_count > 0`
- [X] Task 6: thread GET / PUT decision / DELETE ที่ `/projects/:id/ai/thread` — ผูก (user, project)
- [X] Task 7: `tests/integration/rag-chat.test.ts` full matrix + checkpoint เต็ม

### Checkpoint: foundation (Tasks 1-3)
- [X] typecheck/lint green, rag.test.ts ผ่าน

### Checkpoint: rag-chat complete
- [X] `pnpm test` เต็มสีเขียว
- [X] Review กับ human ก่อน `analyze-single-shot`

## Risks and Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| Slimming the client degrades live `ReactLoop` actions (model gets no tools) until `agent-removal` lands | Low — dev-only system, all loop tests use scripted clients | Accept interim degradation; `agent-removal` is next-ish in build order |
| `AiToolDef` in port still needed by loop types → can't delete yet | Low | Explicitly deferred to `agent-removal`; client just ignores tools |
| `ai-adapter.test.ts` fixtures include tool_call accumulation cases | Low | Task 3 rewrites those fixtures to delta/finish-only |

## Open Questions

- None.

## rag-chat risks (module 2)

| Risk | Impact | Mitigation |
|------|--------|------------|
| Interim: เก่า/ใหม่ coexist — route `/dmps/:scope/ai/*` ยังรับ chat | Low | ไม่แตะ AiService ใน phase นี้; ตัดพร้อม agent-removal |
| retrieveProject re-embed หลายไฟล์ครั้งแรก → ช้า | Low | คง lazy per-file เดิม; ไม่ batch cross-file จนเจอปัญหาจริง |
| หยุดลบ chunks ตอน supersede → storage โต | Low | ยอมรับ (ยังไม่ deploy); ทบทวนตอน deploy จริง |

Task order: 1 → 2 → 3 → 4 → (5, 6) → 7
