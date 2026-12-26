# Implementation Plan: ai-core (module 1 of 4)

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

- [ ] Task 1: `AiCompletion.once()` — new service wrapping `AI_CLIENT` streaming call
- [ ] Task 2: Extract gates → `src/features/ai/ai.gates.ts`, rewire `AiService`
- [ ] Task 3: Slim `OpenRouterClient` — no `tools` in request, no `tool_calls` parsing; update adapter test fixtures

### Checkpoint: ai-core complete
- [ ] `pnpm typecheck` && `pnpm lint` green
- [ ] `pnpm test -- tests/integration/ai-adapter.test.ts tests/integration/ai-quota.test.ts tests/unit/ai/` green
- [ ] Review with human before starting `rag-chat` spec

## Risks and Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| Slimming the client degrades live `ReactLoop` actions (model gets no tools) until `agent-removal` lands | Low — dev-only system, all loop tests use scripted clients | Accept interim degradation; `agent-removal` is next-ish in build order |
| `AiToolDef` in port still needed by loop types → can't delete yet | Low | Explicitly deferred to `agent-removal`; client just ignores tools |
| `ai-adapter.test.ts` fixtures include tool_call accumulation cases | Low | Task 3 rewrites those fixtures to delta/finish-only |

## Open Questions

- None.
