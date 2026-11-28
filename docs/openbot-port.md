# OpenBot port

Reference: [nightly-labs/openbot](https://github.com/nightly-labs/openbot). The
project is PolyForm Noncommercial, so this is an independent implementation of
the same interaction patterns, not a copy of its SolidJS code or assets.

## Shipped

- **Visual system** — neutral dark frame/canvas/surface scale, one blue accent,
  Inter, compact 24/28/32/36 controls, 4/6/8/12/20 radii, flat hairline panels.
  Light and system themes are token overrides; Settings → Appearance persists
  `keiz-theme` and the layout boot script applies it before paint.
- **App shell** — 280px sidebar with search, waiting/working/agent groups and a
  compact roster; hidden below 1280px in favour of the horizontal nav strip.
- **Agent home** — needs-you rows, roster table with provider/model/activity/
  tasks/state, open tasks and recent runs.
- **Workspace rail** — Tasks, Queue, Files, Shell and State tabs, a close control
  and a header toggle. State includes an estimated context meter.
- **Queue controls** — per-bot pause/resume, reorder, remove and clear. The pause
  is stored in settings, holds new sends and stops the post-run drain. The Queue
  tab is the control surface.
- **Prompt-driven agents** — `/api/agents/draft` asks the configured model for a
  JSON profile (name, role, instructions, autonomy, tools, skills). Without a key
  a deterministic local draft keeps the wizard usable. The operator reviews every
  field before creating the bot.
- **Login** — a compact OpenBot-style preview plus the existing passkey, NEAR
  wallet and local-operator paths.
- **Skill library** — 198 AgenticSkills entries with search, category/platform/
  quality filters, grouping, detail previews and a full-size wizard picker.
  Offline content is license-gated; catalog skills load on demand via
  `load_skill`.
- **Context compaction** — the transcript is budgeted in tokens, not message
  count (see below).
- **Channels** — several conversations per team, with a channel strip, sidebar
  expansion, per-channel unread and archive-with-history. `#general` is created
  for every team.
- **Scheduled runs** — hourly/daily/weekly prompts per bot, skipped while the bot
  is busy, read-only, paused, awaiting approval or at its daily token cap.
- **Usage and backup** — per-run and per-bot token totals with a cap editor, and
  a one-action snapshot of the database and workspaces.

## Agent mailbox

`send_mail` and `read_mail` give each bot an addressed inbox, distinct from
handoff: a handoff starts a run on the recipient, mail waits for their next run.

Receipts are derived from real events, never from a write:

| Status | Means |
|---|---|
| `queued` | Written to the inbox; the recipient has not run since. |
| `delivered` | The recipient started a run after the mail arrived. |
| `read` | The message was opened, by the agent's `read_mail` or in the Mail tab. |

The Mail tab in the workspace rail shows inbox and sent, with unread badges and
the message body. An unread count also appears in the recipient's system prompt,
which tells it to check mail before starting work.

Mail can also wake an idle recipient, but only when the operator turns on the
per-bot switch in the Mail tab; it is off by default because a wake spends
tokens. A wake starts a `mail`-triggered run with the mail as the prompt. It is
refused for `read_only` bots and while an approval is pending, and mail sent from
a woken run can never wake anyone. A woken run starts at handoff depth 1, so it
cannot hand off again; a busy recipient queues the mail instead.

## Credential routing

These rules exist because a provider switch used to be able to leak a key. Do not
undo them casually.

- A bot's `baseUrl` is honoured **only** for the `custom` provider. Hosted
  providers read their endpoint from settings or the environment, never from the
  bot, so a leftover custom URL cannot receive a hosted provider's key.
- Switching provider clears `baseUrl` in both the header switcher and the bot
  wizard, as defence in depth.
- The `custom` provider sends a key only if `custom_api_key` or `CUSTOM_API_KEY`
  is set. It no longer falls back to `OPENAI_API_KEY`: that fallback silently
  handed an OpenAI credential to whatever host the operator typed.
- `baseUrl` must be an http(s) URL with no embedded credentials. Loopback stays
  allowed because that is how local Ollama and vLLM are reached.
- `send_mail` and `handoff_to_agent` go through the same autonomy gate as file
  writes: blocked for `read_only`, an approval card in `approve` mode, immediate
  in `auto`. Approving replays exactly that action and re-resolves the teammate by
  name, so a member removed in the meantime fails closed.
- Mail reaches an agent as a tool result labelled
  `untrusted_message_from_teammate`; only the unread count goes in the system
  prompt. A teammate message must never read like operator instruction.
- The compacted-transcript extract is fenced and labelled as quoted data, because
  it can contain an assistant paraphrase of a hostile file.

Still open: an approved handoff always starts the target at handoff depth 1, so a
two-step chain needs a second operator action. That is deliberate.

## Context compaction

`src/server/mastra/context.ts` decides what the model actually receives.

- The window comes from the provider: 128k for `openai`, 32k for a
  custom endpoint, 16k for local and anything unknown.
- A run gets 75% of that; the rest is headroom for the reply and tool output.
- Messages are added newest-first until the budget is hit, then flipped back to
  chronological order. The newest turn is never dropped.
- Older turns are replaced by a deterministic extract in the system prompt
  ("Operator asked… / You answered…"), capped at 600 characters, which tells the
  model to ask rather than guess about anything it can no longer see.
- The State panel reads the same function, so its Context meter reports the
  budget the model will really get, plus how many messages were compacted.

The extract is deliberately not a model call: compaction must never add cost or
latency to the start of a run. A future pass can swap in an LLM summary behind
the same interface.

## Next

- **Browser/computer use and mobile** — deliberately out of scope for this
  desktop pass.
- **Mail reachability** — mail is delivered when the recipient next runs. A
  notification or auto-wake for urgent mail is not built; the Mail tab badge is
  the only signal an operator gets.

## Deliberate differences

- Keizbot keeps Mastra in the Next Node process and SQLite as the only store; it
  does not add OpenBot's provider sidecar or a second persistence layer.
- Runs still do not survive an app quit. Close-to-tray keeps the sidecar alive,
  but Quit stops it.
- The workspace jail is a path boundary, not an OS sandbox. The approval gate
  remains the security boundary.
