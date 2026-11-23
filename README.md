# keizbot

A local-first desktop workspace for a crew of AI bots.

Every bot gets an SVG identity, a role, reusable skills, its own sandboxed
workspace, terminal and file tools, a task board and a live state. Models run
through **NEAR AI** (or any OpenAI-compatible endpoint). Sign-in uses **NEAR
wallets (NEP-413)** or **passkeys (WebAuthn PRF)**.

Built with **Tauri 2 · Next.js 16 · Mastra · SQLite**. No hosted backend: the
Tauri shell supervises a bundled Next.js Node server, and everything — agents,
tools, keys, task state — stays on the machine.

## What it does

- **Starts empty** — a new database has no demo agents. Create the first agent
  from the empty roster. `KEIZBOT_SEED_DEMO=1` opts into the demo crew for local
  development. Existing agents are never removed by changing that flag.
- **Bot roster** — each bot has a deterministic SVG avatar, role, instructions,
  model, skills and permission model.
- **Organizations and teams** — multiple local organizations, each with teams,
  a lead, members, team chat, a shared task board and per-agent or shared team
  workspaces. Team messages route to the lead by default; `@Agent` targets a
  member and several mentions route to the lead. Agents can hand work to a
  teammate once per run. Deleting an agent keeps shared team history while
  removing its personal workspace and direct chat.
- **Bot wizard** — six steps: identity, brain, instructions, skills, guardrails,
  review. Describe a teammate and **Draft with AI** fills the name, role,
  instructions, tools and skills; review every section before creating it. With
  no model key a local heuristic draft keeps the flow working. Skills are
  reusable playbooks injected into the system prompt.
- **Terminal + files** — opencode-style tools: `read_file`, `write_file`,
  `edit_file`, `list_dir`, `glob`, `grep`, `run_command`. The operator Shell
  streams stdout/stderr and can stop a running command; agent commands stream
  into their tool cards, including approved commands. Paths are jailed to the
  bot workspace; symlink escapes are rejected.
- **Human approval gate** — per-agent execution settings: allow actions on/off
  and require approval on/off. Reads and task-board updates run free; writes and
  commands queue for approval in `approve` mode, are blocked in `read_only`, and
  run immediately in `auto` mode.
- **Task board per bot** — the bot can create and update tasks with tools, and
  you can change statuses from the UI. A global board aggregates every bot.
- **State overview** — live status, activity, autonomy, model, tools, skills,
  run history and pending approvals.
- **Context compaction** — history is budgeted in tokens per provider, not cut at
  a fixed message count. Turns that no longer fit are replaced by a short
  extract in the system prompt, the model is told to ask rather than guess, and
  the Context meter shows the same budget the model receives.
- **Agent mailbox** — `send_mail` / `read_mail` add an addressed inbox per bot,
  separate from handoff. Receipts are real: queued on write, delivered when the
  recipient's run starts, read when the message is opened. The Mail tab shows
  inbox and sent with unread badges. Sending follows the agent's autonomy: blocked
  when read-only, an approval card in approve mode, immediate in auto. An opt-in
  switch lets incoming mail wake an idle agent, bounded so a wake cannot chain.
- **Attachments** — drop or pick up to five files (10 MB each) in the composer.
  They land under `uploads/` inside the bot workspace and the run receives their
  paths, so the agent reads them instead of guessing.
- **Search** — the sidebar search filters agents and, from two characters, offers
  a message search across every agent with snippets and a jump back to the bot.
- **Provider switcher** — change provider, model and base URL from the
  conversation header. It applies to the next run and leaves the workspace,
  transcript and queue untouched.
- **NEAR-native auth** — passkey signup derives a NEAR implicit account and
  wraps the ed25519 seed with the authenticator PRF output; wallet login proves
  ownership with a NEP-413 signed message.
- **Background runs** — start a run, then switch bots, reload, minimize or close
  the window to the tray. The sidecar keeps working; the next visit replays what
  you missed. Follow-up messages queue per bot and start automatically. Pause a
  queue, reorder it, remove items, or resume it from the Queue tab.
- **Skill library** — 198 curated AgenticSkills entries with search, category,
  platform and quality filters, grouped results and a detail view. Installed
  skills load on demand through the `load_skill` tool, so large playbooks do not
  consume the prompt until the agent needs them. Redistributable licenses ship
  offline; the rest remain source-only.
- **Compact workspace rail** — Tasks, Queue, Files, Shell and State tabs with a
  close control. Reopen it from the app header.
- **Context menus** — right-click agents, messages, tool calls, approvals, tasks,
  queues, files, terminal output, state rows and skills. Text fields get a custom
  edit menu; blank space gets a small app menu. Destructive file/agent actions
  use the in-app confirmation dialogs.
- **Light, dark or system** — the Settings → Appearance switch persists locally;
  the boot script applies the theme before paint.
- **Offline demo mode** — with no model key the deterministic provider still
  exercises the file and task tools, so the UI is demoable immediately.

See [`docs/analysis.md`](docs/analysis.md) for the Grok Bot / gawkbot / opencode
feature comparison and what was deliberately left out.

## Design

The UI follows **OpenBot**'s compact desktop system: neutral graphite surfaces,
one blue accent (`#007cf7`), Inter, 24/28/32/36 controls, 4/6/8/12/20 radii,
flat hairline panels, a 280px sidebar and a 328px workspace rail. Dark is the
default; light and system are available in Settings → Appearance. Avatars are
the only other saturated element.

The OpenBot port scope and the remaining channels/handoff work are tracked in
[`docs/openbot-port.md`](docs/openbot-port.md). The next features, with acceptance
criteria and owners, are in [`docs/roadmap.md`](docs/roadmap.md).

The installed **`design-taste-frontend`** skill
(`.agents/skills/design-taste-frontend`) supplies the type, motion and copy
rules. It is a landing-page skill; its photo and one-section-per-screen rules are
deliberately not applied to the desktop console.

## Quick start

Requires Node 22.5+ (Node 24 recommended) and pnpm 11.

```bash
pnpm install
cp .env.example .env
pnpm dev
```

Open <http://localhost:43117> and press **Continue as local operator**, or create
a passkey.

Run the desktop shell:

```bash
pnpm tauri:dev
```

Build a packaged app:

```bash
pnpm tauri:build   # full build + DMG when Finder scripting is available
pnpm tauri:app     # app-only build; headless-safe
```

`tauri:build` / `tauri:app` run `next build`, copy the standalone server + a
Node runtime into `src-tauri/resources/server`, bundle the `.app`, then restore
the pnpm symlink graph into the bundle. The full command also creates a `.dmg`
when Finder scripting is available. The app is large (~200 MB) because it ships Node. On a headless/CI
machine where Finder scripting is unavailable, use
`pnpm tauri build --bundles app` to skip DMG creation.

## Models

Set keys in **Settings** (stored AES-256-GCM in local SQLite) or in `.env`.

| Provider | Base URL | Notes |
|---|---|---|
| NEAR AI | `https://cloud-api.near.ai/v1` | Default. Model ids keep the `nearai/` prefix. Prefer the `deepseek-ai/…` TEE-served variant. |
| OpenAI | `https://api.openai.com/v1` | Any OpenAI-compatible gateway works. |
| Custom | per-bot | Ollama, vLLM, LiteLLM, OpenRouter. |
| Offline | — | Deterministic local provider for demos/tests. |

If a key is missing the bot falls back to the offline provider instead of
failing the run.

## Architecture

```
Tauri 2 shell (Rust)                 Node sidecar (one process)
├─ window + tray + lifecycle ────► Next.js standalone on :43117
├─ close-to-tray                     ├─ App Router UI
├─ background.json poller            ├─ RunManager (detached runs, queue)
└─ native notifications              ├─ SSE replay: /api/runs/:id/events
                                     ├─ Mastra Agent per bot + tools
                                     ├─ SQLite (node:sqlite, WAL)
                                     └─ NEAR AI / OpenAI-compatible calls
```

Why the Next server is not a static export:

- Mastra and API keys need a Node process; static export deletes route handlers.
- WebAuthn needs an http(s) secure origin. `tauri://localhost` is not one, so the
  window loads `http://localhost:43117` and the RP ID stays `localhost`.
- Agent tools must live where Mastra runs. Rust cannot be called from a route
  handler, so filesystem and shell tools are Node code.

## Security model

- Every filesystem path is resolved inside `workspaces/<botId>`, then the deepest
  existing ancestor is realpath-checked to block symlink escapes.
- Shell commands run with `bash -lc`, a scrubbed environment, a timeout and
  capped output. **The workspace jail is not an OS sandbox**: `run_command`
  executes as you, so it can read anything your user can read. The approval gate
  is the boundary. Use `read_only` or `approve`, and treat `auto` as “run
  without asking”.
- Approval is enforced server-side; a client cannot approve an action by sending
  `approved: true`.
- Provider keys never enter the browser bundle, tool output or logs.
- The passkey PRF output never reaches the server. The server stores only an
  AES-256-GCM wrap of the 32-byte ed25519 seed, bound to the credential id.
- The local server binds `127.0.0.1`, checks `Origin` on mutations and uses an
  httpOnly `SameSite=Strict` session cookie.
- Local dev sign-in is controlled by `KEIZBOT_DEV_LOGIN`; set it to `0` to
  require a passkey or wallet.

This is an experimental local app, not an audit-hardened sandbox. Treat `auto`
autonomy as “run without asking”, because that is exactly what it does.

## Data

Everything lives under the data directory shown in Settings:

```
<dataDir>/
├─ keizbot.db          SQLite: bots, skills, tasks, runs, run_events, messages,
│                     approvals, bot_message_queue (ordered by position),
│                     users, passkey credentials, auth challenges, settings
│                     (including per-bot queue pause)
├─ background.json     tray/notification snapshot (written atomically)
├─ secret              generated session/settings secret (0600)
└─ workspaces/<botId>/ per-bot filesystem jail
```

`KEIZBOT_DATA_DIR` overrides the location. In a packaged build Tauri passes the
OS app-data directory.

The offline skill seed is a project build artifact at `skills/seed`, generated by
`pnpm skills:sync` and copied into the server resources by `package:server`. It is
not user data.

## Commands

```bash
pnpm dev                 # next dev on :43117
pnpm tauri:dev           # desktop window + dev server
pnpm build               # next build (standalone)
pnpm typecheck
pnpm test
pnpm test -- src/server/tools/paths.test.ts
pnpm package:server      # bundle .next/standalone + node + skill seed for Tauri
pnpm skills:sync         # refresh the AgenticSkills catalog and offline seed
pnpm skills:check        # validate catalog metadata, licenses and files
pnpm tauri:build         # full desktop build
pnpm icons               # regenerate icons from assets/icon.svg
pnpm db:reset            # dev only
```

## Reference

The auth primitives and NEAR AI / Mastra wiring are adapted from the
`../nearhackathon` KEIZ project: `apps/web/src/lib/passkey/*`,
`apps/api/src/auth/nep413.ts`, `apps/api/src/chat/mastra.provider.ts` and
`.agents/skills/near-ai-cloud`. The NestJS backend, Mongo, RBAC and org scoping
were intentionally not carried over.

## Limitations / next

- Single user, single machine. No sync and no multi-user team accounts;
  organizations are local data partitions.
- A run survives page switches, reloads, minimize and close-to-tray. It does
  **not** survive quitting the app: the Node sidecar is a child process and is
  stopped on exit. A future launch-daemon could change that.
- Closing the window hides it to the tray. Use **Quit keizbot** in the tray (or
  Cmd+Q) to stop the sidecar. Desktop notifications need OS permission, and are
  only shown while the window is hidden or unfocused.
- Non-interactive shell only (no PTY yet).
- Channels, lead/member routing and agent handoffs are not implemented yet;
  each bot currently has a direct conversation and its own queue.
- Eight catalog entries with AGPL/unclear licenses are metadata-only by design;
  all 198 appear in the library, but only redistributable content ships offline.
- No voice, browser-use or third-party app connectors.
- Wallet popups work in a browser; the packaged webview may need a browser
  fallback for some wallets. Deep-link callbacks are not implemented yet.
- Passkey support depends on the platform webview exposing WebAuthn with the PRF
  extension; the browser path is the reference.
