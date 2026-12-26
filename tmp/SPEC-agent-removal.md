# SPEC: agent-removal — ลบ React loop, tools, dead actions และ dmp-scoped AI surface

## Goal
ระบบเหลือ 2 ความสามารถ: `POST /ai/analyze-proposal` (single-shot) และ NotebookLM-style RAG chat ใต้ `/projects/:id/ai/*` — ลบทุกอย่างที่รองรับ React loop / tools / dmp-scoped actions ออกให้หมด (โค้ด, routes, schema, prompts, tests) โดยพฤติกรรมของสอง action ที่เหลือไม่เปลี่ยน

## สิ่งที่ลบ (จารึกไว้ก่อนลืม)
| กลุ่ม | รายการ |
|---|---|
| Loop + tools | `react-loop.ts` ทั้งไฟล์, `ai.tools.ts` ทั้งไฟล์ (read_proposal / search_proposal / read_draft / read_domain_profiles), `actions.ts` (`AI_ACTIONS`) |
| Dead actions | `chat`, `suggest`, `regenerate-field`, `generate-tasks`, `checklist` — รวม `chatInputSchema` / `genericActionInputSchema` / `NEEDS_APPROVED_PLAN` / `quotaHint` เฉพาะที่ dmp flow ใช้ |
| Routes | `AiDmpController` ทั้งตัว (`POST /dmps/:scope/ai/:action`, `GET|PUT|POST /dmps/:scope/ai-thread*`), `AiThreadController` (`POST /ai-thread/adopt`) |
| AiService | `stream()`, `thread()`, `updateEntry()`, `clear()` (dmp-scoped), `adopt()`, `findOwnedDmp()`, `assertAction()`, `parseBody()`, `history()` |
| Repo (dmp) | `insertEntry`(dmp), `listEntries`, `setDecision`, `clearThread`, `adoptThread`, `findEntry` — เหลือเฉพาะ `*Project` variants + idempotency + quota |
| Port types | `AiToolCall`, `AiToolDef`, `tools` param ใน `AiCompleteParams`, `toolCalls` ใน assistant message, role `"tool"`; **คง `finish_reason: "tool_calls"` ไว้** (เป็นค่าจาก provider ตาม wire format แม้เราไม่ส่ง tools) |
| SSE contract | event `"tool"` ออกจาก `aiSseEventSchema`; `done` คง `entry_id / dmp_id / project_id / usage / sources` (rag ยังใช้ entry_id, analyze ยังใช้ dmp_id) |
| Content keys | `USER_CONTENT_KEYS` → `["text"]` เดียว (ตัด `section`, `action/direction`); `ASSISTANT_CONTENT_KEYS` ตัด `"proposal"`; `EVENT_CONTENT_KEYS` คงเดิม |
| Module | providers ไม่มี `AiTools`/`ReactLoop`; controllers เหลือ `AiController` + `AiProjectController`; exports เหลือ `[AiService]` |
| Prompts | systems `chat / suggest / regenerate-field / generate-tasks / checklist` + defaultUserMessages ของมัน + หัวไฟล์ที่อธิบาย tools/6-round loop |
| Mock client | ลบ branch จำลอง tool round เหลือ delta → assistant_message → finish เท่านั้น |

## สิ่งที่แปลง (ไม่ใช่ลบ)
1. **Thread entry ของ analyze → project-scoped**: terminal ของ `analyze()` เขียน `insertEntryProject({projectId: input.project_id, kind: "event", content: {action: "analyze-proposal", dmp_id, usage}})` — ประตูเดียวที่เหลือของ dmp_id คือใน content + done event
2. **Schema migration** (ยังไม่ deploy — ตัดสินใจแบบ destructive ได้):
   ```sql
   delete from ai_thread_entries where project_id is null;
   drop index ai_thread_scope_idx;
   alter table ai_thread_entries alter column project_id set not null;
   alter table ai_thread_entries drop column dmp_id;
   ```
   + drop/recreate check `ai_thread_entries_content_by_kind` ด้วย key set ใหม่ (drizzle-kit ไม่ diff raw sql check — hand-write ใน migration เดียวกัน)
3. **`scripts/seed-ai.ts`**: cheat sheet ปลายทางเหลือ 2 action (`/ai/analyze-proposal`, `/projects/:id/ai/chat`) + models keys (`analyze_proposal`, `rag_chat`)
4. **AiService constructor**: ถอด `ReactLoop` และ injection ที่ตาย; `analyze()` ต่อจากนี้ใช้ `AiCompletion` + repos อย่างเดียว

## Non-goals
- ไม่แตะพฤติกรรม analyze (write path, gates, quota, idempotency, SSE order) และ rag-chat ทุกประการ
- ไม่แตะ `FilesService.captionImages` (vision ผ่าน `AI_CLIENT` ยังอยู่) และ `OpenRouterClient` wire format
- ไม่แตะ `docs/` — surface เปลี่ยนเยอะแต่ docs มีคนดูแลต่างหาก
- ไม่แตะ quota/idempotency infra (ตาราง, gates)

## Tests
| ไฟล์ | การกระทำ |
|---|---|
| `tests/integration/ai-loop.test.ts` | DELETE |
| `tests/e2e/ai-stream.test.ts` | DELETE (SSE wire format ยังถูก cover จริงผ่าน HTTP ใน `ai-analyze-shot` + `rag-chat` integration — e2e นี้เหลือแต่ dmp loop flow) |
| `tests/e2e/ai-thread.test.ts` | DELETE (project thread มี `ai-thread-project.test` ครอบ) |
| `tests/integration/ai-quota.test.ts` | REWRITE — ขับด้วย `RagChatService.chat` (ScriptedClient) แทน `AiService.stream(unscoped chat)`; semantic quota+idempotency ต้องเหมือนเดิม |
| `tests/unit/ai/mock-client.test.ts` | REWRITE — ไม่มี tool round |
| `tests/integration/ai-adapter.test.ts` | ลบ fixture `toolCalls`/`tools` ที่เหลือ (~6 จุด) |
| `tests/unit/contracts/contracts.test.ts` | ลบ case event `"tool"` |
| `tests/e2e/archived.test.ts` | REWRITE block "refuses AI runs": `POST /ai/analyze-proposal` โดยส่ง `dmp_id` ของแผน archived → `plan_archived` ก่อนสตรีม; thread ยังอ่านได้ → `GET /projects/:id/ai/thread` 200 |
| `tests/integration/ai-analyze-shot.test.ts` | assert thread entry ผ่าน `listEntriesProject` (project-scoped แล้ว) |
| `scripts/seed-ai.ts` | ข้อความ cheat sheet |

## Acceptance
- [ ] `grep -r "ReactLoop\|AiTools\|AI_ACTIONS\|adoptThread\|toolCalls\|AiToolDef\|\"tool\"" src tests scripts` → 0 hit (ยกเว้น finish_reason `"tool_calls"` ใน port/adapter)
- [ ] Routes เหลือ: `/ai/quota`, `/ai/analyze-proposal`, `/projects/:id/ai/{chat,sources,thread,thread/:entry_id,thread/clear}` — เท่านั้น
- [ ] Migration รันสำเร็จ (ข้อมูลเก่า dmp-scoped ถูกลบได้ — dev only), `pnpm db:generate` ไม่มี drift ตามมา
- [ ] Full suite เขียว, typecheck/lint เขียว, ไม่มี comment ใน .ts
