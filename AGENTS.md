# keizbot

Local-first desktop app for a crew of AI bots. Tauri 2 shell + Next.js 16 UI +
Mastra agents + SQLite. NEAR AI (or any OpenAI-compatible endpoint). NEAR wallet
(NEP-413) and passkey (WebAuthn PRF) sign-in. No hosted backend.

## Runtime model (read first)

- **The Next.js server is the app.** Tauri only supervises it. In dev the window
  loads `http://localhost:43117`; in a release build Rust spawns
  `resources/server/node server.js` and waits for the port before opening the window.
- **Never switch to `output: 'export'`.** That deletes route handlers, so Mastra,
  keys and tools disappear. WebAuthn also needs an http(s) origin, not
  `tauri://localhost`.
- **Agent tools are Node code, not Tauri commands.** Mastra runs in the Node
  process and cannot call Tauri IPC. `src-tauri/` is window + sidecar lifecycle
  only.
- One SQLite file via `node:sqlite` (`DatabaseSync`, WAL). No Mongo/Redis/Docker.
  `db()` is a `globalThis` singleton so Next HMR does not open a new handle.

## Commands

```bash
pnpm install
pnpm dev                 # Next dev on :43117 (no desktop window)
pnpm tauri:dev           # desktop window + Next dev server
pnpm build               # next build -> .next/standalone
pnpm package:server      # copy standalone + this Node binary into src-tauri/resources/server
pnpm tauri:build         # build + package + bundle + patch app resources
pnpm tauri:app           # app-only build (headless-safe)
pnpm typecheck
pnpm test
pnpm test -- src/server/tools/paths.test.ts   # one file
pnpm test -- -t "rejects .."                  # one test
pnpm db:reset            # dev only
pnpm mock:model          # mock OpenAI-compatible endpoint on :43999
pnpm skills:sync         # refresh the AgenticSkills catalog + offline seed
pnpm skills:check        # validate catalog, licenses and seed files
```

- Stop `pnpm dev` before `pnpm build`; both write `.next/`.
- `pnpm tauri:build` is ~200 MB because it ships a Node runtime. `pnpm tauri dev`
  does not need `package:server`.
- pnpm 11 blocks lifecycle scripts. `pnpm-workspace.yaml` allowlists
  `esbuild` and `secp256k1`; if installs start failing, check that file first.

## Background runs

- **`src/server/runs/manager.ts` is the only executor.** Routes start a run and
  subscribe; they never own the agent loop. Keep one `RunManager` per Node
  process (`globalThis`). Do not add a second worker/process that owns runs unless
  the entire executor moves there — the in-memory active map and live bus must be
  shared by the chat, SSE, cancel and approval routes.
- **`run_events` is append-only and written before the bus broadcast.** The bus is
  live fan-out only; replay reads SQLite. Closing an SSE response unsubscribes and
  must never cancel the run. Reconnect with `?after=<seq>` or `Last-Event-ID`.
- **Organizations are local data partitions.** `organizations` contain `teams`; each bot has one `org_id` and one primary `team_id`. The active organization is stored in `settings.active_org_id`. All bot/team lists must filter by it. Organizations are not multi-user tenants.
- **New databases start empty.** `ensureSeed()` marks a fresh database initialized without creating demo agents. `KEIZBOT_SEED_DEMO=1` is the only opt-in for Keiz/Patch/Scout. Existing databases and existing agents are never changed by this policy.
- **Approval is a per-agent setting.** The UI exposes `Allow actions` and `Require approval`; they map to the existing `autonomy` values `read_only`, `approve` and `auto`. Approval covers writes and shell commands, not reads or task-board updates. Do not add a second approval source of truth.
- **Teams own collaboration.** `teams` have a lead, members, a per-agent or shared workspace, team tasks (`tasks.team_id`), and one or more channels. Every team message, run, queued item and approval carries both `team_id` and `channel_id`; history and queues are scoped to one channel, and an omitted channel means that team's `#general`. Never query a team's messages without a channel. A channel may override the team lead. Team chat routes to the channel lead by default; `@Agent` targets a member and several mentions route to the lead. Automatic handoffs use `handoff_to_agent`, one per run, staying in the requesting channel, with the depth carried through queued messages. Channels are archived, never hard-deleted, and a team keeps at least one active channel.
- **Team approvals are team-scoped.** Team approvals join `approvals.run_id` to `runs.team_id`; do not show a member's direct-chat approvals on the team page. Approval and recovery system messages use the run's `team_id`.
- **Deleting an agent keeps shared history.** Agent rows become tombstones (`bots.deleted_at`), direct chat data and the personal workspace are removed, while team messages, team runs and team tasks stay. Never hard-delete a bot row while team history references it.
- **Workflows use resolved workspace roots.** `workspaceRootForBot()` returns the per-agent root or the shared team root. Tool and file APIs must resolve the root server-side; never accept a team id or root from model input.
- **Queues are scoped.** Direct and team messages share a bot's queue capacity but clear/stop operations are scoped: stopping a direct run clears only direct queue rows, stopping a team run clears only that team's rows, and a drain retry preserves `team_id` and `handoff_depth`. The bot Queue tab clears direct items only.
- **Team deletion is lifecycle-aware.** `DELETE /api/teams/:id` cancels active team runs, waits for finalization, clears team approvals/queue/messages/runs/tasks, and leaves the team workspace files alone. Agents become unassigned.
- **One active run per bot; extra messages queue.** `bot_message_queue` is
  ordered by `position`, max 10 per bot. A `done` run drains the queue after
  ~80ms. A `waiting_approval` or `failed` run pauses it. Stop cancels the run
  and clears that bot's queue. Sending to a bot while it is waiting for approval
  is a 409.
- **Queue pause is server-side.** A per-bot setting `queue_paused:<botId>` holds
  new sends and stops draining. Resume drains the queue. `PATCH
  /api/bots/[id]/queue` accepts `{ paused }` and `{ order: string[] }`; reorder
  only IDs from that bot. The Queue tab is the control surface.
- **Use the DB as the approval authority at finalize.** The operator can approve
  before the model loop emits its last token. Count `listApprovals(botId, 'pending')`
  instead of trusting an in-memory counter.
- **`useBotWorkspace` closes only its local stream on unmount.** Never call
  `cancelRun` from cleanup. Replay and live events must use the same reducer/tool
  merge logic.
- **`background.json` is the Node → Rust contract**: `running`, `approvals`,
  `queued`, `notifications`. Write it atomically (`background.json.tmp` +
  rename). Never write it per token; only on state changes, approvals and terminal
  events.
- **Tauri closes to tray.** `WindowEvent::CloseRequested` hides the window and
  keeps the sidecar alive; tray **Quit** sets the quitting flag and exits;
  `RunEvent::Exit` kills the server. Minimize is native and keeps the run alive.
- **Rust polls `background.json` every 2s**, updates the tray tooltip/title, and
  shows notifications only when the window is hidden or unfocused. Notification
  ids are monotonic; on first boot skip ids that predate the process.
- **Recovery is boot-only.** `recover()` marks `running`/`queued` rows failed and
  adds a system note; `waiting_approval` remains valid because its action is in
  SQLite. Do not resume an agent loop after a process restart.
- **Runs stop on app quit.** Close-to-tray is not a daemon. Surviving a quit would
  require detaching the Node server into a launch agent; do not claim otherwise.

## Design system

- The installed skill is `.agents/skills/design-taste-frontend` (tasteskill 2.5.1).
  Read its `SKILL.md`, `references/system.md`, `motion.md` and `copy-voice.md`
  before visual changes. It is a landing-page skill: take its system, type,
  motion and copy rules, **not** its photo counts or one-section-per-screen rules.
- The visual reference is OpenBot: a neutral desktop console, not a landing
  page. Tokens live in `src/app/globals.css` (`@theme` and base classes). Dark
  frame `#0d0d0d`, canvas/sidebar `#1a1a1a`, surface `#212121`, raised
  `#242424`; **one** signal accent `#007cf7`; avatars supply the other colour.
  No warm orange ground, lime/mint gradients, glass panels or radial glows.
- Light mode is a token override on `[data-theme='light']`: canvas `#f5f5f6`,
  frame `#e8e8eb`, surface `#ffffff`, ink `#141414`, muted `#6b6b70`. The
  `keiz-theme` setting is `system | light | dark`; the boot script in
  `src/app/layout.tsx` applies it before paint. Test both themes.
- Inter Variable comes from `@fontsource-variable/inter`; mono is the system
  stack. Body 14px, chat 13.5–14px, labels 11–12px, meta 10–11px. **No
  uppercase or tracked capitals**; no text below 11px.
- Controls are 24 / 28 / 32 / 36px; radii 4 / 6 / 8 / 12 / 20; flat panels and
  1px hairlines. Primary buttons are light ink on a light fill in dark mode and
  dark fill in light mode. Pills are for status only.
- Motion: 120ms in/out, 90ms press, scale .97. No card lift, scroll reveals or
  looping decoration; `prefers-reduced-motion` must disable it.
- Sidebar is 280px at `xl` (1280px); below that it becomes the horizontal nav
  strip. The workspace rail is 328px at `xl` and can be closed from its header
  or reopened from the app header.
- Copy is plain and specific: no “actually”, “quiet”, “seamless”, “their own
  hands” or other model tells. Read the current screen before rewriting a line.
- All overlays use `src/components/ui/modal.tsx` (or `ConfirmDialog`). The header
  close button, Escape, backdrop close and focus trap are mandatory. Never call
  `window.confirm`; it has no close control and cannot be styled.
- **One context-menu system.** `src/components/ui/context-menu.tsx` is mounted at
  the root. Surfaces call `useContextMenu().open(event, items)`; do not build
  one-off popovers. Text inputs/textarea get the custom edit menu, links get
  open/copy, and unhandled background gets the small app menu. Menus must clamp
  to the viewport, support arrows/Enter/Escape/submenus, close on outside
  click/scroll/resize, and restore focus. File and agent delete open
  `ConfirmDialog`; never execute a destructive action from a menu directly.
- The skill’s Chrome gate is built for marketing pages. Do not run it against
  the desktop app; use its rules as the review checklist and Playwright screenshots at
  1440, 1024 and 390 as the visual check.

## Layout

- `src/app/api/**/route.ts` — route handlers. `/api/bots/[id]/chat` starts or enqueues; `/api/bots/[id]/queue` pauses and reorders; `/api/skills/[slug]` previews catalog content; `/api/agents/draft` drafts a profile from a prompt; `/api/runs/[id]/events` is the SSE replay.
- `src/server/mastra/` — per-bot `Agent`, model resolution, system prompt, stream
  mapping, offline provider.
- `src/server/agents/draft.ts` — prompt-to-agent profile draft; model call with a
  deterministic heuristic fallback when no key is set.
- `src/server/skills/` — catalog resolution, seed reader and `load_skill` document
  reader. `src/lib/skills/` holds generated metadata, search/filter logic and types.
- `skills/seed/` — generated offline SKILL.md tree from `pnpm skills:sync`;
  `skills/ATTRIBUTION.md` records author/license notices.
- `src/server/runs/` — detached `RunManager`, append-only `run_events`, publish
  helper, and the `background.json` writer.
- `src/server/tools/` — path jail (`paths.ts`), fs/exec (`fs.ts`), Mastra tool
  defs + approval gate (`index.ts`), per-run event bus (`bus.ts`).
- `src/server/auth/` — passkey RP, NEP-413 verify, wallet challenge, cookie session.
- `src/server/db.ts` / `store.ts` / `seed.ts` — schema, typed queries and the opt-in demo seed. New databases start empty.
- `src/lib/` — shared types, Zod input schemas, avatar generator, client hooks.
- `src/components/` — app shell, chat, queue, task/file/terminal/state panels,
  wizard, theme switcher, shared skill library/picker and context menu host.
- `src/app/skills/page.tsx` — searchable skill library; the wizard opens the
  same component in a full-size modal.
- `src/app/teams/` — team index and team workspace (`chat`, `tasks`, `files`,
  `members`, `activity`). `src/app/organizations/` — organization switcher.
- `src/server/store.ts` — organizations, teams, team tasks and team messages.
- `src/components/teams/team-dialog.tsx` — create/edit teams.
- `src-tauri/` — Rust shell, `tauri.conf.json`, capabilities.
- `scripts/package-server.mjs` — standalone + Node bundling; **strips `.env`,
  `.keizbot`, `src`** because Next's tracer copies them into standalone.

## Non-negotiables

- **Path jail every fs path.** `resolveInside(root, rel)` rejects traversal,
  absolute escapes, NUL bytes, and symlinks whose realpath leaves the workspace.
  Model-supplied paths are hostile. Never call `fs` with raw model input.
- **Approval is server-side.** Reads run free. In `approve` mode, writes/commands
  create an `approvals` row, emit an SSE event, and return
  `{ requiresApproval: true }` **without executing**. `read_only` blocks them;
  `auto` executes. Writes to flip a client boolean are not approval.
- **Approved actions re-execute from the stored row.** `POST /api/approvals/:id`
  loads the tool name + args from SQLite, re-checks status, and calls
  `executeApprovedAction`. Never trust args from the approval request body.
- **Bash runs with `safeEnv()`**, `cwd` = workspace, timeout capped at 10 min,
  output capped at 200 KB. Do not pass provider keys into child processes. The
  workspace jail is not an OS sandbox: shell commands run as the user, so the
  approval gate is the real boundary. Never enable `auto` by default.
- **Terminal and agent command output stream.** `/api/bots/:id/terminal/stream`
  returns NDJSON `start/stdout/stderr/exit`; the operator Shell tab renders it
  live and can stop the command. Agent `run_command` emits `tool-output` run
  events (stdout/stderr), and approved commands expose a streaming approval
  route so the tool card updates while it runs. Aborts kill the process group;
  keep output caps in both the server and reducers.
- **Keys are server-only.** Never `NEXT_PUBLIC_*`, never in SSE payloads, logs,
  tool results or the client bundle. `settings` returns booleans only.
- **Passkey PRF stays in the browser.** `stripPrf` removes
  `clientExtensionResults`; `assertNoPrf` rejects any request containing a `prf`
  key. The PRF output unwraps the NEAR seed.
- **RP ID is `localhost`.** The window must load `http://localhost:<port>`.
  `127.0.0.1` is not a valid RP ID; changing RP ID/origin invalidates every
  credential. Keep `WEBAUTHN_ORIGINS` in sync with the port.
- **`verifyNep413` verifies the signature only.** Named wallet accounts are valid.
  The implicit-account check (`accountId === hex(pubkey)`) lives in
  `assertImplicitKey` and applies only to passkey signup.
- **One Mastra `Agent` per run.** Tools are built by `createBotTools({bot, runId})`
  and close over the bot id; never accept a bot id from model input.
- **Mastra imports are subpaths**: `@mastra/core/agent` and `@mastra/core/tools`.
  The package root exports only `Mastra`. A model is
  `{ id: 'nearai/<model>', url, apiKey }`; the first segment is stripped before
  the provider call, so keep the `nearai/` prefix.
- **We own message persistence, not Mastra Memory.** There is no memory store and
  no duplicate thread table. If you add Memory, migrate deliberately; two stores
  will drift.
- **Mastra stream chunks move between minors.** `mapChunk` handles wrapped and
  unwrapped `text-delta` / `tool-call` / `tool-result`. Keep the client parser in
  `use-bot.ts` and the server union in `src/lib/types.ts` in sync.
- **Catalog skills are on demand.** Imported skills store `source_slug` and
  `mode='on_demand'` in `bot_skills`; custom skills are inline. The prompt lists
  imported skills by name only. `load_skill` reads the bot's installed skill and
  the seed by slug; never accept a bot id or arbitrary path from model input.
- **Skill content is license-gated.** `skills:sync` ships only redistributable
  licenses; unclear/AGPL entries stay metadata-only. Include the author, license
  and source URL in the UI, and keep `ATTRIBUTION.md` in the package.
- **SSE events are a closed union**: `meta`, `text`, `tool` (call|result),
  `approval`, `task`, `state`, `error`, `done`. Add a field to both ends plus the
  reducer.
- **Status unions are closed**: bot `draft|idle|running|waiting_approval|paused|error`,
  task `pending|in_progress|blocked|done|cancelled`, run
  `queued|running|waiting_approval|done|failed|cancelled`.
- **A persisted pending tool call stays `pending_approval` after approval.** The
  UI hides the buttons when the approval is no longer in the pending list
  (`resolved` prop). Do not re-enable them; the route returns 409.
- **Avatars are generated SVG from `avatarSeed`.** Store seeds, not markup. Never
  `dangerouslySetInnerHTML` model output.
- The local server binds `127.0.0.1` (`next dev` is started with `-H 127.0.0.1`),
  checks `Origin` on mutations and uses an httpOnly `SameSite=Strict` session
  cookie. Keep it that way; any local process can reach the port.
- **One live sidecar.** Release Rust spawns the bundled Node server, searches
  `<resource_dir>/resources/server` and `<resource_dir>/server`, waits for the
  port, and kills the child on exit. Do not hardcode one layout; Tauri preserves
  the configured source path.
- **Next standalone tracing copies `.env` and repo files.** `package:server`
  removes them. Do not delete that cleanup; it would ship secrets.
- **Tauri dereferences resource symlinks.** pnpm's dependency graph needs those
  links. `package:server` rewrites absolute links to relative, and
  `scripts/patch-app-resources.mjs` restores the server tree into the `.app` with
  `rsync -a` after bundling. Always use `pnpm tauri:app` or `pnpm tauri:build`
  (which runs the patch), not raw `tauri build`; otherwise Mastra imports fail
  with missing `@mastra/schema-compat` / `@ai-sdk/provider` exports.
- **pnpm breaks Next's tracer for some transitive deps.** The packaged server
  exited with `Cannot find module '@swc/helpers/_/_interop_require_default'`;
  `package:server` copies missing modules from the sibling of Next's real
  `.pnpm` path. If a release build dies with `MODULE_NOT_FOUND`, add the module
  to the `ensureModule` list, repackage, and retest the server binary directly.
- **Migrations are schema-only `CREATE TABLE IF NOT EXISTS` in `db.ts`.** No
  migration framework yet. Adding a column means updating `SCHEMA` *and* the
  `ensureColumn` guarded `ALTER TABLE` path for existing local DBs
  (`bot_message_queue.position` is the current example).

## Auth recap

- Passkey signup: seed -> ed25519 implicit account -> WebAuthn registration with
  PRF -> HKDF(credentialId) -> AES-GCM wrap the seed -> NEP-413 proof -> server
  stores credential + wrapped seed. Never the PRF.
- Passkey login: discoverable credential + PRF -> server verifies assertion and
  returns the wrapped seed -> client unwraps locally.
- Wallet login: server issues a 32-byte nonce + message + exact recipient; client
  signs NEP-413; server checks Borsh/sha256/ed25519, claims the nonce once, then
  sets the cookie.
- Local dev login is gated by `KEIZBOT_DEV_LOGIN` and creates `local.keizbot`.

## Testing

- Vitest (`src/**/*.test.ts`) with the `@` alias. Current coverage: path jail
  (traversal, absolute, NUL, symlink escape), NEP-413 vectors/tampering, wallet
  challenges, the approval gate, the background run manager (detached run,
  event replay, queue drain, pause/resume, reorder, cancel, recovery), skill
  search/filter/grouping, catalog resolution and `load_skill` document loading.
  55 tests (including empty-first-run seeding, opt-in demo seeding, organization
  seeding/switching, team membership,
  team tasks/messages, shared workspace resolution, queued handoff depth,
  queue scoping, team lead repair, team-scoped approvals, tombstone deletion,
  active-org team access, streaming command output and abort cleanup, single
  claim per approval, refusal while an approval is pending, and closing a run
  after its last approval is decided).
- `src/server/runs/manager.test.ts` must pass before changing run lifetime, the
  event log or queue semantics.
- Modal checks: the workspace sheet and both delete dialogs must close via the
  X, Escape and backdrop, and no native `confirm` event may fire.
- Route handlers are not unit-tested; exercise them with the dev server + curl
  (dev login, `/api/bots`, `/api/bots/:id/chat`, `/api/bots/:id/queue`,
  `/api/agents/draft`, `/api/bots/:id/terminal`).
- Skill checks: `pnpm skills:check`; visual checks for the wizard picker and
  `/skills` at 1440, 1024 and 390 in both themes.
- Team checks: create/switch organizations, create/edit teams, move members,
  team chat routing, team tasks and shared files at 1440/1024/390.
- Context-menu checks: right-click every surface at 1440/1024/390; verify edge
  clamping, submenu arrows, Escape/outside/scroll close, focus return, text
  copy/paste, and that the underlying action/navigation does not fire.
  Close the workspace sheet and delete dialogs via X, Escape and backdrop; no
  native `confirm` may fire.
- For a real Mastra loop without a key: `pnpm mock:model`, create a bot with
  provider `custom`, base URL `http://127.0.0.1:43999/v1`, then send a message.
  The mock calls `write_file`, which should queue an approval and write nothing
  until you approve it.
- Never let tests touch a real provider key or the real app-data dir. Use
  `KEIZBOT_DATA_DIR` and the offline provider.

## Reference

`../nearhackathon` is the source for the auth/AI primitives
(`apps/web/src/lib/passkey/*`, `apps/api/src/auth/nep413.ts`,
`apps/api/src/chat/mastra.provider.ts`, `.agents/skills/near-ai-cloud`). Copy the
primitives, not the NestJS/Mongo/RBAC structure.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
