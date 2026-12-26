# Plan: analyze-single-shot

ทำตาม tmp/SPEC-analyze-single-shot.md · build order เดียว: spec → tasks 1-4 → checkpoint

## Task 1: proposal-draft.ts — ย้าย parseProposal/draftWritable
- NEW `src/features/ai/proposal-draft.ts`: `parseProposal` (จาก react-loop.ts:129) + `draftWritable` (จาก ai.service.ts)
- react-loop.ts import จากไฟล์ใหม่ (ลบ local), ai.service.ts เช่นกัน
- Acceptance: ไม่มี duplicate definition; typecheck/lint ผ่าน; ai-loop/ai-quota tests ยังผ่าน
- Files: 3 · Size S

## Task 2: prompt + cap ใน contracts
- prompts.yaml `analyze_proposal` (systems + default_user_messages) เขียนใหม่แบบ single-shot: "ตอบ JSON object เดียวเท่านั้น ห้ามมีข้อความอื่น" — คงโครง maDMP/DRAFT_KEYS เดิม
- `PROPOSAL_MAX_CHARS = 100_000` + error `proposal_too_long` ไว้ที่ proposal-draft.ts (export ทั้งค่าคงที่)
- Acceptance: typecheck ผ่าน; prompts.ts regenerate ตามแบบ rag-chat (key เดิม ยาวขึ้น)
- Files: 2-3 · Size S

## Task 3: analyze() เป็น single-shot
- ai.service.ts `analyze()`: ตัด `loop.run`/ctx — คง idempotency → assertVisible → file ตรวจ → chunks → DMP create/verify → quotaGate
- ใหม่: chunks concat เกิน PROPOSAL_MAX_CHARS → 422 `proposal_too_long` (ก่อน quotaGate ก็ได้ แต่หลัง 404/422 เดิม)
- `AiCompletion.once` (action `analyze_proposal`, context = chunks รูปแบบเดียวกับ rag-chat `## ส่วนที่ N`, history: [], userMessage = direction ?? default, onDelta → emit delta)
- finish_reason ผิด → ai_provider_error; parse ไม่ได้ → error flow เดิม (auto-delete DMP ที่สร้างเอง)
- emit `proposal` event ให้ emit wrapper เดิมจับ (analyzedDraft) แล้ว write path/terminal/charge/thread entry/snapshot คงเดิมทุกบรรทัด
- Acceptance: เทียบ diff แล้ว write path block ไม่ถูกแตะ; typecheck/lint ผ่าน
- Files: 1 · Size M

## Task 4: tests + checkpoint
- NEW tests/integration/ai-analyze-shot.test.ts (ScriptedClient pattern จาก ai-quota.test.ts) — เคส 1-6 ตาม SPEC
- รัน: ai-analyze-shot, ai-quota, ai-loop, rag-chat, golden-qa → แล้ว `pnpm test` เต็ม
- Acceptance: SPEC acceptance ครบ; ไม่มี comment ใน .ts
- Files: 1 · Size M

## Checkpoint: analyze-single-shot complete
- [ ] `pnpm test` เต็มสีเขียว + typecheck/lint
- [ ] review ก่อนโมดูลถัดไป (agent-removal)

## Risks
| Risk | Impact | Mitigation |
|---|---|---|
| ai-quota/ai-loop tests อิง analyze ผ่าน ScriptedClient แบบ tool_calls | High | รันทันทีหลัง Task 3; ถ้าพังปรับ expectation ของเคส analyze เป็น single-shot (tool_calls ไม่มีแล้ว) |
| prompt เปลี่ยนกระทบ golden-qa | Low | golden-qa วัด RAG retrieval ไม่ใช่ analyze — ควรไม่แตะ |
