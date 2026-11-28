# Run reliability

What happens when the model provider fails, stalls, or reports token usage.
Aimed at the operator and at whoever touches the run manager next.

Versions: Mastra `1.81.0`, Vercel AI SDK types consumed through Mastra, Next.js
`16.4.6`. No provider SDK is imported directly.

## Bounds on one run

| Bound | Value | Where |
| --- | --- | --- |
| Model steps | 16 | `src/server/runs/manager.ts` (`maxSteps`) |
| Wall clock | 15 minutes, or `KEIZBOT_RUN_TIMEOUT_MS` clamped to 10s–2h | `src/server/runs/limits.ts` |
| Assistant text kept | 200,000 chars, then truncated | `manager.ts` |
| One tool call | 600,000 ms hard cap in the schema; `run_command` defaults to 120,000 ms | `src/server/tools/index.ts`, `fs.ts` |
| Concurrent runs | 4 across all bots | `manager.ts` |

A timeout is reported as **failed**, not **cancelled**, and the run error says
the run stopped and how to raise the limit. The deadline is cleared on finalize,
so a finished run cannot abort the next one. An operator stop still reports
`cancelled`.

## Provider errors

`src/server/mastra/provider.ts` classifies the error and decides whether a retry
is safe.

| Kind | Retry | Operator message |
| --- | --- | --- |
| `rate_limit` (429, `resource_exhausted`) | yes, honours `Retry-After` | "rate limiting … try again" |
| `overloaded` (529, "overloaded") | yes | temporary problem |
| `server` (5xx) | yes | temporary problem |
| `network` (ECONNRESET, fetch failed, DNS) | yes | could not reach the provider |
| `timeout` | yes | provider did not respond in time |
| `context_overflow` (400/413, `context_length_exceeded`) | no | start a new chat or use a larger window |
| `auth` (401/403, bad key) | no | check the API key |
| `model_not_found` (404) | no | check the model id |
| `aborted` | no | run cancelled |

Backoff is 500 ms × 2^(attempt−1) plus up to 25% jitter, capped at 30 seconds,
and `Retry-After` wins. Three attempts total.

## Why retries stop at the first chunk

`streamWithRetry` (`src/server/mastra/retry.ts`) retries only when **nothing has
been yielded yet**. After the first text delta, a retry would duplicate text in
the transcript. After a tool call, it could repeat a write that the approval gate
already allowed. A failure after output starts ends the run and is shown to the
operator instead.

That also means the retry wrapper does not hide a failure that arrives as an
`error` chunk mid-stream; the run records it.

## Token accounting

The run manager reads usage from Mastra's `finish` / `step-finish` chunks
(`readUsage` in `src/server/mastra/agent.ts`), keeps the largest cumulative
total, and stores it on the run row:

- `runs.provider`, `runs.model_id`
- `runs.input_tokens`, `runs.output_tokens`, `runs.total_tokens`

The same object rides on the terminal `done` SSE event (`usage`), and `Run.usage`
exposes it through the runs API. Existing databases get the columns through the
same `ensureColumn` migration path; no backfill is needed because old rows have
no usage.

**Cost is deliberately not stored.** keizbot has no offline price table, and
hosted model pricing is not in the repo. A guessed cost would be worse than none.
Tokens plus `provider` and `model_id` are enough to price a run later against a
table the operator trusts.

## Not covered

- No retry after partial output (by design, see above).
- No per-request timeout below the whole-run deadline. The provider client's own
  timeout, if any, is not configured here.
- No live-provider eval: the tests for this layer are deterministic unit tests.
  A model-dependent eval needs a funded key and a small dataset; it is not in the
  repo.
- Approval cards and mail wakes are bounded elsewhere (see `docs/openbot-port.md`).
