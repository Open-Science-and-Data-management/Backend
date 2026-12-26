# Spec: ai-core — single-shot AI completion layer

> Module of CAPABILITY-MAP.md (same directory). Session-scoped, this dev session only.

## Objective

Extract the pieces of the current AI stack that outlive the agent loop into one reusable
module, so `rag-chat` and `analyze-single-shot` can both be thin consumers. Success =
a slimmed `OpenRouterClient` with no tool-calling, one single-shot completion entry point,
and the quota/idempotency gates callable from any future AI endpoint without going through
`AiService.stream`.

Users of this module: the other two AI modules' endpoints (indirectly, developers).
End users never touch it directly.

## Tech Stack

- NestJS 12 DI (`@Injectable`, symbol tokens like `AI_CLIENT`)
- TypeScript 5 (Node >= 24, ESM), `type: module`
- Drizzle ORM 0.45 / PostgreSQL
- Zod 3 contracts in `src/shared/contracts/`
- Vitest 3, Supertest for e2e
- Provider: OpenRouter `POST {base}/chat/completions`, SSE streaming

## Commands

```
Lint:      pnpm lint
Typecheck: pnpm typecheck
Tests:     pnpm test            (vitest run, whole repo)
Narrow:    pnpm test -- tests/integration/ai-adapter.test.ts
Dev:       pnpm dev             (tsx --env-file=.env src/main.ts)
```

## Project Structure (files this module owns or touches)

```
src/shared/adapters/open-router/open-router-client.ts  → slim: remove tools/tool_call parsing
src/shared/ports/ai-client.ts                          → remove AiToolDef/AiToolCall from wire types (or keep port minimal)
src/features/ai/ai-completion.ts                       → NEW: single-shot completion (system+context+message → text+usage)
src/features/ai/ai.gates.ts                            → NEW: quotaGate / idempotencyGate / chargeQuota extracted from AiService
src/shared/contracts/envelope.ts                       → unchanged (AiSseEvent reused)
tests/integration/ai-adapter.test.ts                   → update: drop tool_call fixtures
tests/integration/ai-quota.test.ts                     → keep green (ScriptedClient fixtures lose tool paths)
```

## Code Style

Follow existing repo conventions exactly:

```typescript
@Injectable()
export class AiCompletion {
  constructor(@Inject(AI_CLIENT) private readonly client: AiClient) {}

  async once(params: CompletionParams): Promise<CompletionResult> {
    let text = "";
    for await (const c of this.client.complete({ action: params.action, messages: buildMessages(params), signal: params.signal })) {
      if (c.type === "delta") text += c.text;
      else if (c.type === "finish") usage = c.usage;
    }
    return { text, usage };
  }
}
```

- Named function exports in repo modules; classes only for DI services
- Thai error messages in `ApiError`s, English codes
- Wire types snake_case (provider), domain types camelCase

## Testing Strategy

- Level: integration (vitest) for the client's SSE parsing and error mapping — reuse the
  scripted fake-client pattern already in `tests/integration/` (never hit real OpenRouter).
- Unit-level assertions for gates: quota 429 shape, idempotency snapshot replay.
- Coverage expectation: new module files fully covered by the tests named above; no
  whole-suite run during the module, full suite once at `agent-removal`.

## Boundaries

- Always: `pnpm typecheck` + `pnpm lint` green after the module's edits; keep
  `ai-quota.test.ts` and `ai-adapter.test.ts` passing (updating fixtures is in scope).
- Ask first: changing the `AiClient` port shape beyond removing tools; adding deps;
  schema changes (none expected in this module).
- Never: real network calls in tests; keeping tool_call branches "just in case";
  logging or persisting `OPENROUTER_KEY`.

## Success Criteria

1. `OpenRouterClient.complete` sends `{model, stream, messages}` only — no `tools`/
   `tool_choice`; SSE parser handles delta/finish/usage/error chunks and `[DONE]`.
2. `AiCompletion.once()` returns `{ text, usage }` from one streaming call; abort
   propagates as `ai_aborted`.
3. `quotaGate` (429 `quota_exceeded` + resets_at), `idempotencyGate` (snapshot replay),
   `chargeQuota` extracted from `AiService` into importable helpers, behavior identical.
4. `pnpm typecheck`, `pnpm lint`, and the two named test files pass.
5. No new file exports anything unused by rag-chat/analyze-single-shot plans (no speculative API).

## Open Questions

- None blocking. (Naming: `AiCompletion` vs keeping methods on `AiService` — default
  new class `AiCompletion`; revisit if rag-chat spec wants otherwise.)
