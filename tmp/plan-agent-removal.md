# Implementation Plan: agent-removal — ลบ React loop / tools / dmp-scoped AI surface

Spec: `tmp/SPEC-agent-removal.md` (approved) · โครงสร้างเดิม: `ai-core` → `rag-chat` → `analyze-single-shot` ลงแล้วทั้งหมด

## Architecture Decisions
- **ลบเป็นชั้นจากปลายเข้าหาแกน** (routes → loop → port types → schema) ทุก task จบด้วยสถานะ compile ผ่าน — ห้ามมี commit กลางทางที่ typecheck แดง
- **`finish_reason: "tool_calls"` ค้างใน `AiFinishReason`** — เป็นค่า wire จาก provider ไม่ใช่ capability; ตัดแล้ว adapter parse ไม่รองรับ
- **Migration destructive** — `delete from ai_thread_entries where project_id is null` + drop `dmp_id` (dev-only, อนุมัติใน spec)
- **check constraint `content_by_kind` hand-write ใน migration** — drizzle-kit ไม่ diff raw `sql` check
- **analyze thread entry ย้ายเป็น project-scoped** ใน task เดียวกับ migration เพื่อไม่มีช่วงที่ analyze เขียนคนละ scope กับ constraint ใหม่

## Task List

### Task 1: ถอด dmp-thread surface (routes + service methods + repo + tests)
**Description:** ลบ `AiDmpController` ทั้งตัว, `AiThreadController` (adopt), และ dmp methods ใน AiService: `thread/updateEntry/clear/adopt`; ลบ repo `listEntries/setDecision/clearThread/adoptThread/findEntry` (dmp); rewrite `tests/e2e/archived.test.ts` block AI (analyze บนแผน archived → `plan_archived`; project thread ยังอ่านได้); ลบ `tests/e2e/ai-thread.test.ts` (dmp thread — project thread มี integration ครอบ)
- Acceptance: `/dmps/:scope/ai*` + `/ai-thread/*` 404 ทุก route; project thread routes ยังผ่าน; compile ผ่าน (`stream()` ยังอยู่จน Task 2)
- Verify: `pnpm typecheck`; `pnpm vitest run tests/integration/ai-thread-project.test.ts tests/integration/rag-chat.test.ts tests/e2e/archived.test.ts`
- Files: `ai.controller.ts`, `ai.service.ts`, `ai.repository.ts`, `tests/e2e/archived.test.ts`, ลบ `tests/e2e/ai-thread.test.ts`
- Size: M (5 files)

### Task 2: ลบ ReactLoop + AiTools + `stream()` + dead actions + prompts
**Description:** ลบ `react-loop.ts`, `ai.tools.ts`, `actions.ts`, `AiService.stream/parseBody/assertAction/history` + `NEEDS_APPROVED_PLAN` + `chatInputSchema/genericActionInputSchema`; module เหลือ providers `[AiCompletion, RagChatService, AiService, AI_CLIENT]`, controllers `[AiController, AiProjectController]`, exports `[AiService]`; prompts.yaml ลบ 5 systems + defaultUserMessages ที่ตาย + หัวไฟล์ว่าด้วย tools; **REWORK `tests/integration/ai-quota.test.ts`** ขับผ่าน `RagChatService.chat` (ScriptedClient) — semantic quota/idempotency/charge ต้องเท่าเดิม; ลบ `tests/integration/ai-loop.test.ts`, `tests/e2e/ai-stream.test.ts`
- Acceptance: `ReactLoop|AiTools|AI_ACTIONS` ไม่มีใน src; suite เขียว
- Verify: `pnpm typecheck && pnpm lint`; `pnpm vitest run tests/integration/ai-quota.test.ts tests/integration/ai-analyze-shot.test.ts tests/integration/rag-chat.test.ts`
- Files: `react-loop.ts`(ลบ), `ai.tools.ts`(ลบ), `actions.ts`(ลบ), `ai.service.ts`, `ai.module.ts`, `prompts/prompts.yaml`, `contracts/ai.ts`, `tests/integration/ai-quota.test.ts`, ลบ `ai-loop.test.ts` + `e2e/ai-stream.test.ts`
- Size: L (9 files) — โค้ดลบเป็นหลัก

### Checkpoint A
- [ ] typecheck + lint + 3 suites ข้างบนเขียว; `git grep -n "ReactLoop\|AiTools\|AI_ACTIONS" src` ว่าง

### Task 3: ลบ tool types ออกจาก port + clients + contracts
**Description:** `ai-client.ts`: ลบ `AiToolCall`/`AiToolDef`, `tools` param, `toolCalls` (assistant), role `"tool"` — คง `AiFinishReason` รวม `"tool_calls"`; `OpenRouterClient.toWireMessage` ตามใหม่; `MockAiClient` ลบ tool-round branch; `envelope.ts` ลบ event `"tool"`; fixtures ที่เหลือใน `ai-adapter.test.ts` + case event `"tool"` ใน `contracts.test.ts`
- Acceptance: `git grep -n "AiToolCall\|AiToolDef\|toolCalls" src tests` ว่าง (เว้น finish_reason literal); mock กับ adapter suite เขียว
- Verify: `pnpm typecheck`; `pnpm vitest run tests/integration/ai-adapter.test.ts tests/unit/ai/mock-client.test.ts tests/unit/contracts/contracts.test.ts`
- Files: `ports/ai-client.ts`, `open-router-client.ts`, `mock-ai-client.ts`, `contracts/envelope.ts`, 2 test files
- Size: M (5 files)

### Task 4: Migration + analyze thread → project-scoped
**Description:** schema: `USER_CONTENT_KEYS = ["text"]`, `ASSISTANT_CONTENT_KEYS` ตัด `"proposal"`, drop คอลัมน์ `dmpId` + index `ai_thread_scope_idx` + `project_id` NOT NULL; hand-write migration SQL (delete rows → drop index/column → set not null → drop/recreate check `content_by_kind`); `analyze()` terminal เขียน `insertEntryProject` (`content: {action: "analyze-proposal", dmp_id, usage}`); ลบ repo `insertEntry`(dmp); `ai-analyze-shot.test.ts` assert thread ผ่าน project list
- Acceptance: migration รันผ่านและ `pnpm db:generate` ไม่มี drift; analyze เขียน project thread; rag/analyze suites เขียว
- Verify: รัน migration จริง + `pnpm vitest run tests/integration/ai-analyze-shot.test.ts tests/integration/rag-chat.test.ts tests/integration/schema.test.ts`
- Files: `database/schema/index.ts`, migration ใหม่, `ai.service.ts`, `ai.repository.ts`, `ai-analyze-shot.test.ts`
- Size: M (5 files)

### Task 5: seed cheat sheet + final sweep
**Description:** `scripts/seed-ai.ts` ข้อความ cheat sheet/models เหลือ 2 actions (`/ai/analyze-proposal`, `/projects/:id/ai/chat`, models keys `analyze_proposal`/`rag_chat`); sweep สุดท้ายตาม acceptance ของ spec (`ReactLoop|AiTools|AI_ACTIONS|adoptThread|toolCalls|AiToolDef|"tool"` = 0 hit ยกเว้น finish_reason); ลบ import ตกค้าง
- Acceptance: grep sweep ว่าง; full suite เขียว
- Verify: `pnpm typecheck && pnpm lint && pnpm test`
- Files: `scripts/seed-ai.ts` + จุดเก็บกวาดที่ grep เจอ
- Size: S

### Checkpoint B (จบโมดูล)
- [ ] Task 1-5 ครบ, full suite + typecheck + lint เขียว
- [ ] Routes สุดท้าย: `/ai/quota`, `/ai/analyze-proposal`, `/projects/:id/ai/{chat,sources,thread,thread/:entry_id,thread/clear}` เท่านั้น
- [ ] Commit + human review

## Task order: 1 → 2 → (A) → 3 → 4 → 5 → (B) — ล้วนต้องเรียง (แกน import พ่วงกัน)

## Risks and Mitigations
| Risk | Impact | Mitigation |
|---|---|---|
| ลบ `stream()` ทำ `ai-quota.test` เสียก่อน rewrite พร้อมกัน | Med | Task 2 รวม rewrite ไว้ใน commit เดียว |
| drizzle-kit ไม่ diff check constraint → drift หลัง generate | Med | hand-write SQL ใน migration เดียว + ยืนยัน `db:generate` ว่างหลังรัน |
| `seed-ai.ts` อ้าง action ที่ตายตอนรันจริง | Low | เป็นสคริปต์พิมพ์ cheat sheet เท่านั้น — Task 5 แก้ก่อน checkpoint |
| `archived.test.ts` เขียนใหม่แล้ว `plan_archived` ไม่ถูกยิง (assertLive อยู่ใน path ไหน) | Low | ตรวจ path ตอนแก้ — analyze ส่ง `dmp_id` archived ผ่าน `findOwnedDmp({live:true})` ก่อน stream แน่นอน |

## Open Questions
- None — จุดตัดสินใจทั้งหมด approve ใน SPEC แล้ว
