# Todo — ai-core (module 1/4)

- [ ] Task 1: `AiCompletion.once()` service
  - Acceptance: `src/features/ai/ai-completion.ts` exists; `once({action, system, context?, userMessage, signal?})` returns `{text, usage}`; abort → throws/propagates `ai_aborted`; registered in `AiModule` providers.
  - Verify: `pnpm test -- tests/unit/ai/ai-completion.test.ts` (new, scripted client); `pnpm typecheck`
  - Files: `src/features/ai/ai-completion.ts`, `src/features/ai/ai.module.ts`, `tests/unit/ai/ai-completion.test.ts`
  - Dependencies: None
  - Size: S (3 files)

- [ ] Task 2: Extract gates → `ai.gates.ts`
  - Acceptance: `quotaGate`, `idempotencyGate`, `chargeQuota` exported as db-first functions; `AiService` delegates (no behavior change); `requireIdempotencyKey` moves along.
  - Verify: `pnpm test -- tests/integration/ai-quota.test.ts`; `pnpm typecheck`
  - Files: `src/features/ai/ai.gates.ts`, `src/features/ai/ai.service.ts`
  - Dependencies: None
  - Size: S (2 files)

- [ ] Task 3: Slim `OpenRouterClient`
  - Acceptance: request body = `{model, stream, messages}` only; `tool_calls` accumulation + `toWireTool` deleted; port types untouched; SSE delta/finish/usage/error paths unchanged.
  - Verify: `pnpm test -- tests/integration/ai-adapter.test.ts` (fixtures updated); `pnpm typecheck && pnpm lint`
  - Files: `src/shared/adapters/open-router/open-router-client.ts`, `tests/integration/ai-adapter.test.ts`
  - Dependencies: None (independent of 1–2)
  - Size: S (2 files)

## Checkpoint: ai-core complete
- [ ] All three tasks done
- [ ] `pnpm typecheck && pnpm lint && pnpm test` green
- [ ] Human review before `rag-chat` spec
