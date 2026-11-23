# Sprint 3 contract

Sprint 3 of `docs/roadmap.md`, implemented now: finish the channels UI and clear
chat, add one-click backup, add scheduled runs with a hard daily token cap, and
surface token usage. This file is the shared contract. Read it before editing.

Project root: `/Users/alan/Desktop/keizbot`. Stack: Next.js 16 App Router,
`node:sqlite`, Tauri 2. No new dependencies unless named here. Do not commit; the
work stays in the working tree.

`src/lib/types.ts` already contains `Schedule`, `ScheduleInterval`, `UsageDay`,
`BotUsage`, `UsageSummary`, `BackupResult` and `Bot.dailyTokenCap`. Use them; do
not redefine them.

---

## File ownership

Backend & DBA owns: `src/server/**`, `src/app/api/**`, `src/lib/api-schema.ts`,
`docs/backup.md`.

Frontend & UI/UX owns: `src/components/**`, `src/app/**/*.tsx` (except
`src/app/api/**`), `src/lib/client/**`, `src/app/globals.css`.

If a change is needed in the other half, write down the exact need in your result
instead of editing across the line. Do not rename existing exports.

---

## 3.1 Finish the invisible work

### A. Channels UI

Backend already ships: `GET /api/teams/:id` accepts `?channelId=` and returns
`{ channelId, channels, archivedChannels, messages, queue, approvals, ... }`;
`GET /api/teams/:id/channels` returns `{ channels, archivedChannels }` with
`unread` per channel; `POST /api/teams/:id/channels {name, leadBotId?}`;
`PATCH|DELETE /api/teams/:id/channels/:channelId` for rename, lead override and
archive (DELETE archives, never deletes). Team chat accepts `channelId` and
returns 409 for an archived channel.

Frontend work:

- `useTeamWorkspace(teamId, initialChannelId?)` reads and exposes `channelId`,
  `channels`, `archivedChannels`; `switchChannel(id)` refreshes with
  `?channelId=`; `send` includes `channelId`; `refresh` keeps the selected channel
  and never falls back to `#general` once a channel is selected.
- Team page: a channel strip under the header — `#name`, unread dot, a `+` that
  asks for a name, and a context menu per channel with rename, lead override
  (member picker) and archive. Archived channels are reachable from the same
  strip's overflow menu, with restore. Posting to an archived channel is
  prevented by the server; surface its error.
- The team page reads `?channel=` from the URL on first load and updates the URL
  on switch, so a link to a channel opens that channel.
- Sidebar (`app-shell.tsx`): each team row expands to its channels, lazy-loaded
  from `/api/teams/:id/channels`, with a dot when any channel has unread. A
  channel entry links to `/teams/:id?channel=<id>`. Direct-bot rows are unchanged.
- Accessibility: buttons have labels, `aria-current` on the active channel or
  `aria-pressed`, unread is not colour-only, focus returns after menus close.

### B. Clear chat

`DELETE /api/bots/:id/messages` already exists and clears that bot's messages.
Frontend: add a labelled control in the chat header (context menu is fine) that
opens `ConfirmDialog`, then calls it and refreshes. Wording must say the
transcript is deleted and cannot be undone; workspace files stay. Do not clear
the queue. Disable it while streaming. The confirm button is destructive.

### C. Backup

Backend:

- `POST /api/backup` with no body (origin check + session). It creates
  `dataDir()/backups/keizbot-<UTC timestamp with ms>-<6 random chars>/`, writes a
  consistent database snapshot with `VACUUM INTO`, copies `dataDir()/workspaces`
  into `.../workspaces` when it exists, and returns `BackupResult`
  (`path`, `databaseBytes`, `workspaceBytes`, `createdAt`).
- The destination is never taken from the request: no path input, no upload, no
  deletion, no pruning. A failed copy removes the partial directory it created
  and returns 500. Refuse when a previous backup is still running (in-process
  promise guard).
- Put the logic in `src/server/backup.ts` with a directly callable exported
  function so it can be tested without HTTP.
- `docs/backup.md`: what is included, where it lands, how to restore (stop app,
  replace `keizbot.db`, keep workspaces), and that restore is manual.
- Test in `src/server/backup.test.ts` using a temporary `KEIZBOT_DATA_DIR`:
  snapshot opens with `DatabaseSync`, contains `bots`, workspaces copied, second
  call creates a second directory, no partial dir on failure.

Frontend: Settings gains a "Backup" section with one button, a busy state, the
returned path shown in a copyable `code` span, and the error in `role="alert"`.
No automatic download, no path typed by the operator.

---

## 3.2 Scheduled runs and the daily token cap

### Schema

New table in `src/server/db.ts` `SCHEMA`:

```sql
CREATE TABLE IF NOT EXISTS schedules (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  channel_id TEXT,
  prompt TEXT NOT NULL,
  interval TEXT NOT NULL DEFAULT 'daily',
  hour INTEGER NOT NULL DEFAULT 9,
  minute INTEGER NOT NULL DEFAULT 0,
  weekday INTEGER NOT NULL DEFAULT 1,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_run_at TEXT,
  next_run_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (bot_id) REFERENCES bots(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS schedules_due ON schedules(enabled, next_run_at);
```

`ensureColumn(db, 'bots', 'daily_token_cap', 'daily_token_cap INTEGER NOT NULL DEFAULT 0')`.
`botFromRow` returns `dailyTokenCap` as a number. `updateBot` accepts and writes
it. Foreign keys are on; deleting a bot deletes its schedules.

### Intervals and next-run rule

- `hourly`: at minute `minute` of every hour.
- `daily`: at `hour:minute` local time every day.
- `weekly`: at `hour:minute` local time on `weekday` (0 = Sunday).
- `next_run_at` is computed in the server's local timezone and stored as an ISO
  UTC string. On creation and on every patch of the timing fields it is the next
  slot strictly after now.
- When a due schedule fires, `next_run_at` is advanced to the next slot after
  **now**, not after the old slot. A slot more than five minutes stale is
  consumed without a run, so a restart cannot replay a missed report. At most one
  run per tick per schedule, and a restart cannot cause a burst.

### Ticker

- One module-level ticker in `src/server/schedules.ts`, started lazily from
  `getRunManager()` (or the first schedules API call) behind a `globalThis`
  guard so dev reloads do not multiply it. Tick every 30 s. Never start when
  `NODE_ENV === 'test'`.
- For each due, enabled schedule whose bot is not deleted:
  1. Advance `next_run_at` first, so a failure cannot hot-loop.
  2. Skip — without a run — when any of: bot autonomy is `read_only`; bot already
     has an active run; bot has a pending approval; the queue is paused for that
     bot; `daily_token_cap > 0` and today's tokens for that bot are at or over it.
  3. Otherwise start `startRun(bot, prompt, 'schedule', teamId, 1, [], channelId)`.
     Depth 1, like mail wake: an unattended run cannot hand off, so a schedule
     cannot move spend onto teammates whose caps the operator never set.
     Resolve the channel from the bot's current team at fire time; a stored
     channel that no longer belongs to the team falls back to the team's default
     channel. A bot with no team passes null.
- Set `last_run_at` only when a run actually starts.
- The ticker must never start a run in a test, and the tick function must be
  exported as a pure callable (`runDueSchedules(now)`) so tests can drive it
  without timers.
- Cap applies to **unattended** runs: a scheduled run is refused when the cap is
  reached, and a running scheduled run is stopped at the first usage report that
  puts today's total at or over the cap. Record it as `failed` with the error
  `Daily token cap reached. Raise the cap or wait until tomorrow.` Clear the bot
  back to idle. Chat and handoff runs are not stopped by the cap; their tokens
  still count towards today's total. Do not enforce the cap for `daily_token_cap
  === 0`.

### API

All under session auth; mutations also `forbiddenOrigin`; a bot outside the
active organization is 404 (same rule as message search).

- `GET /api/bots/:id/schedules` → `{ schedules: Schedule[] }`, soonest first.
- `POST /api/bots/:id/schedules`
  body `{ prompt: 1–4000 chars, interval, hour?, minute?, weekday?, channelId? }`
  → 201 `{ schedule }`. Max 10 per bot → 409. `channelId` must belong to the
  bot's team → 400. A direct bot (no team) ignores `channelId`.
- `PATCH /api/schedules/:id` body any of `{ enabled, prompt, interval, hour,
  minute, weekday }` → `{ schedule }`. Recompute `next_run_at` when timing
  changes. 404 for an unknown id.
- `DELETE /api/schedules/:id` → `{ ok: true }`. Deletes the schedule only; past
  runs and messages stay.
- `GET /api/usage?days=7` (clamp 1–30, default 7) → `UsageSummary`. Local-day
  buckets, sums of `total_tokens` grouped by day for runs started in the window,
  input/output split, run count. `bots` lists every non-deleted bot in the active
  org with today's tokens, cap and `capped`. Runs without usage count as 0.
- `PATCH /api/bots/:id` accepts `dailyTokenCap` (integer 0–100_000_000).

### Type/validation

`src/lib/api-schema.ts` `updateBotSchema` gains
`dailyTokenCap: z.number().int().min(0).max(100_000_000).optional()`.
Schedule bodies get their own zod schemas in the route files (or exported from
`api-schema.ts`) with the bounds above.

### Schedule UI

Right-rail gains a `Auto` tab (`CalendarClock` icon, tooltip "Scheduled runs"),
component `src/components/schedule-panel.tsx`:

- List: interval label (`Hourly at :05`, `Daily 09:00`, `Mon 09:00`), prompt
  excerpt, next run in local time, a toggle for `enabled`, delete with confirm.
- Create: prompt textarea, interval select, hour/minute (and weekday for weekly)
  inputs, optional channel select for team bots. Show the server's next-run time
  after save, not a client guess.
- Show the bot's daily cap and today's usage at the top, with a link/hint to the
  State tab to change it. When capped, say scheduled runs are paused until
  tomorrow in plain words.
- Empty state explains that scheduled runs only start while the bot is idle and
  never wake a read-only bot.
- New tab must fit the 328 px rail: icon + short label, `aria-label` full text.

### Usage UI

`StatePanel`: a `Today` block — tokens used, cap or "no cap", runs today, and the
last 7 days as compact rows (`Mon 23 · 12,340`). Recent run rows show their own
`totalTokens` when present. Cap editor: a number input (0 = no cap) with Save,
calling `PATCH /api/bots/:id`; invalid input never sends. Use `text-muted` for
meta text, not `text-dim`, and keep the 11 px floor.

---

## Acceptance criteria

1. `pnpm typecheck` clean, `pnpm test` all green, `pnpm build` exits 0.
2. Channels: two channels in one team do not see each other's messages; switching
   changes history, approval list and composer target; unread clears for the
   opened channel only; an archived channel cannot be posted to; a link with
   `?channel=` opens that channel; the sidebar shows unread and restores the
   channel on reload.
3. Clear chat empties the bot's transcript after confirmation, leaves files and
   queue alone, and cannot run mid-stream.
4. Backup produces one new directory containing a readable `keizbot.db` and the
   workspaces; no request field can change the destination; a second call does
   not overwrite the first.
5. Schedules: a due daily schedule starts exactly one run with
   `trigger = 'schedule'` in the right channel; a busy / read-only / pending
   approval / paused / capped bot is skipped and its slot is consumed, not
   replayed; restart produces no catch-up burst; delete removes the schedule only.
6. Cap: a scheduled run at the cap does not start; a scheduled run that crosses
   the cap mid-stream is stopped, marked failed with the exact message, and the
   bot returns to idle; a chat run is never blocked; cap 0 never blocks.
7. Usage totals match the sum of run tokens for the local day and are scoped to
   the active organization.
8. No secrets in responses; backup contains the database, which holds wrapped
   credentials by design — do not add it to git, do not upload it.

## Verification commands

```
pnpm typecheck
pnpm test
pnpm build
```

Report exactly what ran, the counts, and anything not exercised (no Tauri click
through is expected). Do not run `pnpm dev` or `tauri:dev`; other work may hold
the port. Do not commit.
