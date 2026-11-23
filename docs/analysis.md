# Feature analysis: Grok Bot → keizbot

Sources: the public `nickvasilescu/grokbot-clone` and
`najmuzzaman-mohammad/gawkbot` READMEs (both describe xAI's Grok Bot), plus the
opencode tool model. This is a product comparison, not a compatibility claim.

## What Grok Bot actually ships

| Capability | What it means | keizbot |
|---|---|---|
| Bot roster | name, avatar, role, instructions, model/effort, skills, memories; one primary contact | **yes** — bot record + wizard + generated SVG avatar |
| Own computer | shell, files, browser, desktop, live view, takeover, artifact library | **partial** — per-bot workspace + shell/file tools + activity stream; no VM/browser/desktop |
| Connected apps | OAuth integrations; reads auto, writes require approval | **not yet** — approval gate exists, connectors do not |
| Teamwork | delegation, subagents, group chats, @mentions | **not yet** — per-bot runs only |
| Routines | cron, event triggers, proactive check-ins | **not yet** |
| Memory | durable facts + history compaction | **partial** — SQLite message history; no vector recall |
| Voice | realtime calls into the same runtime | **no** |
| Approval gate | risky writes wait for a human | **yes** — server-side, per action |
| Task/state visibility | plan, tool calls, blockers, run status | **yes** — task board + state tab + SSE |

## What gawkbot / grokbot-clone add

- Local-first storage, your own model keys, "on your machine" defaults.
- One sandbox directory and tool allowlist per bot.
- Adoption of existing coding agents/CLIs.
- Avatar pickers and per-bot model badges.
- Cost/token/run accounting.
- Routines with run transcripts.

keizbot adopts the local-first posture, per-bot workspace/tool allowlist, avatar
identity and approval gate. It deliberately drops cloud VMs, app connectors,
routines, voice and cost accounting for the first version.

## opencode parity (terminal + files)

keizbot's tool vocabulary mirrors opencode's coding loop:

| Tool | Behaviour |
|---|---|
| `read_file` | UTF-8, size-capped, workspace-jailed |
| `write_file` | create/overwrite, approval-gated |
| `edit_file` | exact single replace, approval-gated |
| `list_dir` / `glob` / `grep` | inspection without shell |
| `run_command` | `bash -lc`, scrubbed env, timeout, output cap, approval-gated |
| `create_task` / `update_task` / `list_tasks` | visible plan/state |

Differences: no LSP, no interactive PTY, no snapshot/undo yet. The workspace jail
is **not** an OS sandbox; shell commands run as the user, which is why approval
mode is the default.

## Design decisions kept from `../nearhackathon`

- NEP-413 Borsh `[tag 2^31+413][message][nonce:32][recipient][Option<callback>]`.
- Passkey PRF → HKDF(credentialId) → AES-GCM wrap a 32-byte ed25519 seed.
- The PRF output never reaches the server; the server stores only the wrap.
- NEAR AI as an OpenAI-compatible endpoint with the `nearai/` model prefix.
- Mastra `Agent` with per-bot tools and a streamed tool loop.

Dropped: NestJS, Mongo, RBAC, org scoping, BullMQ, Redis. keizbot is a
single-user desktop app with SQLite and Next route handlers.
