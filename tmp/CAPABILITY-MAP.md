# Capability Map: AI RAG Chat (ตัด agent loop)

Session-scoped (lives in /tmp, this dev session only — not committed to repo).

Settled decisions (from grilling rounds 1–3):

- Actions remaining: `chat` + `analyze-proposal` (single-shot). Everything else (`suggest`, `regenerate-field`, `generate-tasks`, `checklist`) dies with the agent loop.
- Endpoint: project-scoped — `POST /projects/:id/ai/chat`; hard cut of `/dmps/:scope/ai/*` (no compat).
- Sources: ALL file purposes (proposal, task_deliverable, evidence); no param = query all; `file_ids` filters. Selector includes archived/superseded files that still have chunks.
- Auth: `projectsService.assertVisible` (member researcher, chief, committee; admin still blocked). Replaces researcher-only gate.
- Response: SSE stream + `sources` list (file_id, filename, heading_path, score) attached to `done` event.
- Keep quota gate + chargeQuota + Idempotency-Key snapshot replay.
- Thread: bound to (user, project); GET thread / PUT decision / DELETE clear; `adopt` dies; old dmp-scoped threads NOT migrated; history = last 10 messages.
- analyze-proposal: single-shot, FULL proposal text into prompt; token cap ~100k chars → 422; write path unchanged (DRAFT_KEYS gate, auto-create/delete DMP, draft + revision+1).
- Hard cut cleanup: delete ReactLoop, AiTools, parseProposal, dead action prompts, tool-calling branch in OpenRouterClient, ai-loop tests. No feature flags.
- DB schema may change freely (system not deployed): thread entries FK `dmp_id` → `project_id`.

| Module id | Responsibility | Depends on |
|---|---|---|
| `ai-core` | Single-shot completion via slimmed `OpenRouterClient` (no tools/tool_calls), shared gates (quota, idempotency, chargeQuota), SSE plumbing | — |
| `rag-chat` | `POST /projects/:id/ai/chat` (multi-source RAG, `file_ids` filter, `sources` in `done`), `GET /projects/:id/ai/sources`, thread GET/decision/clear bound to (user, project), assertVisible authz | ai-core, files/RAG infra |
| `analyze-single-shot` | `POST /projects/:id/ai/analyze-proposal` — full text + 100k cap → 422, write path unchanged | ai-core |
| `agent-removal` | Delete ReactLoop, AiTools, parseProposal, dead actions/prompts/tests, `/dmps/:scope/ai/*` routes, schema migration `dmp_id`→`project_id` | rag-chat, analyze-single-shot |

Build order: `ai-core` → `rag-chat` → `analyze-single-shot` → `agent-removal`

Assumptions (approved):
1. Keep NestJS + Express SSE + Drizzle + PostgreSQL + Zod — only the AI core changes.
2. Existing RAG infra reused (chunksOfFile, TransformersEmbedding, cosine retrieval).
3. OpenRouter remains the sole provider via `OpenRouterClient`.
4. DB schema free to change; quota stays per-user-per-month.
5. `chief` passes assertVisible (only admin + non-member researcher are blocked today).
6. Zero backward-compat requirements (no real consumers yet).
