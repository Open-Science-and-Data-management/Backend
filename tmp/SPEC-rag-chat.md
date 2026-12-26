# Spec: rag-chat — NotebookLM-style project-scoped document chat

> Module of `tmp/CAPABILITY-MAP.md`. Depends on `ai-core` (committed: `AiCompletion`, `ai.gates`, slim client).
> Session-scoped artifact — this dev session only.

## Objective

แชทกับ "เอกสารของโปรเจกต์" แบบ NotebookLM: user เปิดแชทในบริบทของ project, ระบบ RAG จาก
chunks ของไฟล์ทุก purpose (proposal / task_deliverable / evidence), ตอบด้วย SSE stream พร้อม
แนบ sources ที่ใช้จริงใน `done` event ผู้แชทได้ = ทุกคนที่ `projectsService.assertVisible`
ผ่าน (member researcher รวมเจ้าของ, chief, committee) — admin ยัง block เหมือนเดิม

Success มองเห็นได้: researcher ยิง `POST /projects/:id/ai/chat` → ได้ delta stream + `done.sources`;
chief ใช้ endpoint เดียวกันได้; ไม่มี route `/dmps/:scope/ai/*` ใหม่ถูกเพิ่ม

## Commands

```
Lint:      pnpm lint
Typecheck: pnpm typecheck
Focused:   pnpm vitest run tests/integration/rag-chat.test.ts tests/integration/rag.test.ts
Full:      pnpm test
```

## Project Structure

```
src/features/ai/ai.controller.ts        → +AiProjectController (SSE ใช้ plumbing เดิม)
src/features/ai/rag-chat.service.ts     → NEW: orchestrator (gates → retrieve → AiCompletion.once → thread entries)
src/features/files/files.service.ts     → +retrieveProject(claims, projectId, query, fileIds?)  (retrieval อยู่ฝั่งไฟล์)
src/features/ai/ai.repository.ts        → +project-scoped entry functions (project_id column ใหม่)
src/database/schema/index.ts            → ai_thread_entries + project_id (คู่กับ dmp_id เดิม)
src/database/migrations/                → migration ใหม่ (db:generate)
src/features/ai/prompts/prompts.yaml    → +rag_chat system prompt (ตอบจาก context เท่านั้น, อ้าง heading ไทย)
src/shared/contracts/envelope.ts        → done event + sources?: [{file_id, filename, heading_path, score}]
tests/integration/rag-chat.test.ts      → NEW: e2e-ish ผ่าน HTTP supertest (scripted client + ฐานจริง)
```

## Contract (the module's public interface)

| Endpoint | พฤติกรรม |
|---|---|
| `POST /projects/:projectId/ai/chat` | header `Idempotency-Key` บังคับ; body `{ message, file_ids? }` (ไม่ส่ง/[] = ทุก source); SSE: `status` → `delta`* → `done{entry_id, usage, sources}` |
| `GET /projects/:projectId/ai/sources` | ไฟล์ที่ query ได้: ทุก purpose, รวม archived, `chunk_count > 0`; `{object:"list", data:[{file_id, filename, purpose, uploaded_at, chunk_count}]} |
| `GET /projects/:projectId/ai/thread` | entry ของ (user, project) — `before`/`limit` เหมือนเดิม |
| `PUT /projects/:projectId/ai/thread/:entryId` | decision accepted/rejected/stale |
| `DELETE /projects/:projectId/ai/thread` | clearThread ของ (user, project) |

Flow ภายใน `rag-chat.service`: `requireIdempotencyKey` → `assertVisible` →
`idempotencyGate` (replay ได้) → `quotaGate` → เก็บ user entry → history 10 ข้อความ →
`retrieveProject` → `<context>` blocks (file + heading ต่อ chunk) → `AiCompletion.once("chat")`
→ เก็บ assistant entry → `chargeQuota` → `setIdempotencySnapshot` → `done`

## Code Style

Repo conventions เดิม (ดู `ai-core` commit): DI class + private db-first helpers แยกเป็น
function; Zod contract ทุก request body; error ผ่าน `ApiError` รหัสอังกฤษ/ข้อความไทย

```typescript
const sources = scored.slice(0, rag.topK).map((s) => ({
  file_id: s.fileId, filename: s.filename, heading_path: s.headingPath, score: round2(s.score),
}));
```

## Testing Strategy

- `tests/integration/rag-chat.test.ts` (supertest + Postgres จริง + scripted `AI_CLIENT`):
  authz (researcher-member ✓, chief ✓, admin 403, non-member researcher 403), file_ids
  filter, ไม่มี file_ids → ทุก source, idempotency replay, quota 429, sources endpoint
  (archived มี chunk → โชว์), decision/clear ผูก (user, project)
- Retrieval: ขยาย `tests/integration/rag.test.ts` สำหรับ `retrieveProject` (score จัดอันดับ
  ข้ามไฟล์, topK cap)
- ระดับอื่นไม่เพิ่ม — ไม่ mock DB, ไม่ยิง OpenRouter/embedding จริง (scripted + local model)

## Boundaries

- Always: typecheck + lint หลังแก้; ทุก endpoint ผ่าน assertVisible ก่อนอ่าน DB ใด ๆ;
  entry/quota/idempotency เขียนในลำดับเดิมของ AiService.stream (behavior parity)
- Ask first: เปลี่ยน `aiSseEventSchema` นอก done.sources; แก้ chunk pipeline;
  ลด/เพิ่ม dep ใหม่
- Never: ยิง OpenRouter จริงใน test; เขียน `dmp_id` ใน flow ใหม่; tool-calling กลับมา;
  log message ผู้ใช้

## Success Criteria

1. `POST /projects/:id/ai/chat` stream ได้จริง: delta หลาย event, done มี sources ที่
   score มาจาก chunks จริงของ project (ไม่ใช่ hardcode)
2. `file_ids` ที่มีใน project → retrieve เฉพาะไฟล์นั้น; `file_ids` นอก project → 404 `file_not_found`
3. Authz matrix ครบ: member-researcher/chief/committee 200, non-member researcher 403,
   admin 403, ทุก endpoint รวม sources/thread
4. Replay: request ซ้ำ (key เดิม, มี snapshot) คืน events ชุดเดิม **ไม่ chargeQuota ซ้ำ**
5. Thread ผูก (user, project): user อีกคนมองไม่เห็น entry, chief มี thread ของตัวเอง
6. Superseded proposal เก่า **ยัง query ได้**: เลิกลบ chunks ตอน supersede (แก้
   `insertWithChunks`) — และ sources endpoint โชว์มัน
7. `pnpm test` เต็มสีเขียว, lint/typecheck เงียบ

## Open Questions

- `done` event ควรแถม `project_id` ไหม (คู่กับ entry_id) เพื่อให้ client ผูก thread ได้ทันที?
  → default: ใส่ (ชื่อ field `project_id`, mirror `dmp_id` เดิม)
- Score ปัดทศนิยมกี่ตำแหน่ง? → default: 4 ตำแหน่ง
