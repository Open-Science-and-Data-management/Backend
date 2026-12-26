# SPEC: analyze-single-shot — analyze-proposal โดยไม่ผ่าน React loop

## Goal
เปลี่ยน `POST /projects/:id/ai/analyze-proposal` จาก agentic React loop (tools 6 รอบ) เป็น **single-shot completion** เพียงครั้งเดียว: ยัด proposal เต็มเป็น context → โมเดลตอบเป็น JSON draft maDMP ทั้งก้อน → parse → เขียน draft ตาม write path เดิมทุกอย่าง

## Non-goals
- ไม่แตะ rag-chat (โมดูลก่อนหน้า)
- ไม่ลบ ReactLoop/AiTools — เป็นหน้าที่ของ `agent-removal` (โมดูลถัดไป)
- ไม่แตะ write path: DRAFT_KEYS gate, auto-create/auto-delete DMP, `draft + draftRevision+1 + title`, `plan_archived` ช่วงแข่ง, `proposal_file_id` set

## Behavior (ห้ามเปลี่ยนจากเดิม)
| จุด | พฤติกรรมเดิมที่ต้องคง |
|---|---|
| Idempotency | header `idempotency-key` บังคับ; key scope `analyze-proposal`; snapshot replay ได้ events เดิม |
| Authz | `assertVisible(claims, project_id)`; file ต้อง purpose=`proposal` ใน project นั้น ไม่งั้น 404 `file_not_found` |
| Empty text | chunks 0 ตัว → 422 `proposal_unreadable` |
| DMP | `dmp_id` ให้มา → ต้อง own + live; ไม่ให้ → auto-create ตาม `projectPlanMode`; โมเดลล้มโดยไม่มี draft → ลบ DMP ที่เพิ่งสร้าง |
| Quota | `quotaGate` ก่อนเรียกโมเดล (429 `quota_exceeded`), `quotaHint` event ต้น stream, `chargeQuota` ตอนจบ |
| SSE | `status` → (`hint`?) → `delta*` → `proposal{proposal}` → `done{dmp_id, usage}` หรือ `error` |
| Thread | event entry ลง dmp thread เดิม (analyze ยังเป็น dmp-scoped ไม่ใช่ project) |

## New behavior
1. **Token cap**: proposal text (chunks ต่อกัน ตามลำดับ) ยาวเกิน **100,000 ตัวอักษร** → 422 `proposal_too_long` (กัน prompt ล้น; cap ตรง CAPABILITY-MAP)
2. เรียก `AiCompletion.once` (`action: "analyze_proposal"`) พร้อม:
   - `context` = proposal เต็ม (ผูก `## ส่วนที่ N: <heading>`)
   - `history` = [] (ไม่มีประวัติ — วิเคราะห์จากเอกสารอย่างเดียว)
   - `userMessage` = `direction` (จาก body, optional) หรือ default prompt เดิม
   - `onDelta` → emit `delta`
3. Parse จากข้อความรวม (ย้าย `parseProposal` จาก react-loop.ts มาที่ `proposal-draft.ts` — module ใหม่ที่ `agent-removal` จะไม่ต้องอาละวน) → ผูก DRAFT_KEYS → `proposal` event → write path เดิม
4. โมเดลคืน JSON แตก → error `ai_provider_error` "คืนร่างแผนที่ใช้เขียน draft ไม่ได้" เหมือนเดิม (auto-delete ถ้าสร้างเอง)
5. `finish_reason` ที่ไม่ใช่ `stop`/`length` → `ai_provider_error`

## Files
| ไฟล์ | การเปลี่ยน |
|---|---|
| `src/features/ai/proposal-draft.ts` | NEW — `parseProposal` + `draftWritable` ย้ายมารวม (single source, react-loop จะ import จากที่นี่จนกว่าจะโดนลบ) |
| `src/features/ai/ai.service.ts` | `analyze()` ใช้ AiCompletion ตรง ๆ; ตัด loop/ctx; emit เองทั้ง stream |
| `src/features/ai/react-loop.ts` | ลบ `parseProposal` local → import จาก proposal-draft.ts |
| `src/features/ai/prompts/prompts.yaml` | เขียน `analyze_proposal` system ใหม่ให้เหมาะ single-shot: ตอบ JSON object เดียว ไม่มี prose, ห้าม tools |
| `src/shared/contracts/ai.ts` | — (input schema เดิมใช้ได้) |

## Tests (tests/integration/ai-analyze-shot.test.ts NEW — ScriptedClient, ไม่แตะเน็ต)
1. Happy path: proposal chunks จริง → `delta*` → `proposal` → `done{dmp_id}`; DMP ถูกเขียน draft + revision+1 + title; event entry ลง thread
2. Auto-create: ไม่ส่ง `dmp_id` → สร้าง DMP; โมเดลคืนขยะ (ไม่ parse ได้) → error + **DMP โดนลบ**
3. 422 `proposal_too_long` (>100k chars); 422 `proposal_unreadable` (ไม่มี chunks)
4. Replay: key เดิม → snapshot events เดิม, โมเดลไม่ถูกเรียกซ้ำ, ไม่ charge ซ้ำ
5. Quota หมด → 429
6. file ผิด purpose / นอก project → 404

## Acceptance
- [ ] เคส 1-6 ผ่าน; `ai-quota.test.ts`, `ai-loop.test.ts` เดิมยังผ่าน (analyze เปลี่ยนพฤติกรรมภายนอกไม่ได้)
- [ ] typecheck/lint สีเขียว, ไม่มี comment ใน .ts
- [ ] `parseProposal`/`draftWritable` มีที่เดียว (proposal-draft.ts)
