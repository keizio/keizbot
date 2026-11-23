# keizbot roadmap

Written after the mailbox, provider switcher, context compaction and approval-gate
work landed. Every item below names the gap it closes and how to know it is done.
Effort is relative, not calendar time.

Status: **Sprints 1 and 2 are done, including the channel sidebar and composer,
and Sprint 3 is implemented and tested.** Remaining known gaps are listed under
"Later, not now" and in `docs/sprint3.md`.

State of the backlog: `docs/openbot-port.md` lists only browser/computer use and
mobile as out of scope. This file is the plan for what comes before either.
Provider retries, the run wall-clock bound and token accounting landed as a
separate reliability pass; see `docs/run-reliability.md`.

---

## Sprint 1 — finish the loop

### 1.1 Mail that wakes an idle agent — **done**

**Gap.** `send_mail` writes to the inbox, but nothing starts a run. The recipient
sees it on its next run, which may be never. The Mail tab badge is the only
signal, and only if the operator is looking. A mailbox nobody reads is a log, not
a mailbox.

**Scope.** When mail arrives for an idle bot, start a run with the mail as the
prompt, under the same rules as handoff:

- Never wake a bot that is `read_only`.
- Never wake while an approval is pending for that bot.
- One wake per message. The woken run gets handoff depth 1, so it cannot wake
  another bot in turn. That bound already exists in `handoff_to_agent`; reuse it.
- If the bot is busy, leave the mail in the inbox. It is picked up by the queue
  drain or the next run.
- Operator control: a per-bot "wake on mail" switch, default off. Waking a bot
  spends tokens without the operator asking; it must be opt-in.

**Acceptance criteria.**
- Mail to an idle, wake-enabled `auto`/`approve` bot produces a run with
  `trigger = 'mail'` and the mail body in context.
- A `read_only` recipient is never woken.
- A recipient with a pending approval is never woken.
- Two mails in a row produce one run (the second is queued, not a second wake).
- No bot can cause a chain: a woken run cannot wake a third bot.

**Owner:** Backend & DBA (run manager + store), with QA, SEC & Devops reviewing
the loop bounds because a wake is an autonomous spend.

### 1.2 Chat attachments — **done**

**Gap.** There is no way to hand an agent a file. `messages` has no attachment
column, chat posts JSON text only, and a screenshot or log has to be pasted as
text. For a desktop console that runs a coding agent, this is the most obvious
missing input.

**Scope.**
- Drop or pick a file in the composer; it is stored under the bot workspace in
  `uploads/<messageId>/<filename>`, never outside the jail.
- The message records name, size and relative path; the prompt lists attachments
  with their paths so the agent uses `read_file` rather than guessing.
- Cap at 10 MB per file, 5 files per message. Reject executables? No: this is a
  local tool where running commands is already a feature. Do reject path traversal
  and symlinks, same as the existing path jail.
- Text preview in the transcript for small text files; a name and size chip for
  the rest.

**Acceptance criteria.**
- A dropped PNG and a dropped `.log` both reach the run, and the agent can
  `read_file` the `.log` without being told the path.
- A name like `../../etc/passwd` is rejected, not sanitised into something
  surprising.
- Over-limit files fail with a clear message and write nothing.
- Deleting a message or bot removes its uploads.

**Owner:** Backend & DBA (storage, limits, jail) and Frontend & UI/UX
(composer, drop target, transcript chips).

---

## Sprint 2 — find things, separate conversations

### 2.1 Message search — **done**

**Gap.** No search exists anywhere: not across a bot's chat, not across a team's.
With 400-message scan limits and a growing transcript, the only way back is
scrolling.

**Scope.** A local SQLite FTS5 table over message content, or a `LIKE` query if
FTS proves awkward with `node:sqlite`. Search scope: this bot, this team, all
bots. Results show the bot, role, a snippet with the match, and jump to the
message. Rebuild index on start if missing.

**Acceptance criteria.**
- Searching a term that exists in two bots returns both, labelled.
- Snippets show the match in context, not the first 80 characters.
- Deleting a bot removes its rows from results.
- Query of 1 character is rejected; a 500-character query is capped.

**Owner:** Backend & DBA.

### 2.2 Multiple channels per team — **backend done; UI pending**

**Gap.** `teams` has no channel concept and `messages.team_id` is the only
grouping, so a team has exactly one conversation. A crew working on two tracks at
once has to interleave them.

**Scope.** A `channels` table (id, team_id, name, lead override, archived). Team
messages gain `channel_id`, defaulting to a `#general` created on migration. The
run prompt names the channel. Sidebar lists channels per team; unread per channel.

**Acceptance criteria.**
- Existing team messages survive the migration into `#general`.
- A message posted in `#design` is invisible in `#general`.
- The lead routing and `@mention` behaviour is unchanged within a channel.
- Archiving a channel hides it without deleting history.

**Owner:** Backend & DBA (schema + migration), Frontend & UI/UX (sidebar,
composer, unread), Technical Writer (migration note).

**Backend delivered.** `channels` table, `channel_id` on messages, runs and the
queue, an idempotent migration into `#general`, channel-scoped history/queue/
approval queries, channel lead override, unread marker, archive-only deletion,
the `/api/teams/:id/channels` routes, and channel-aware run prompts and handoffs.
See `docs/channels.md` for the model, the API contract and the rollback.
Acceptance is tested at store and run-manager level in
`src/server/channels.test.ts`; the sidebar and composer are not wired yet, so the
desktop app still opens `#general` on every team.

---

## Sprint 3 — make it trustworthy when nobody is watching

The console now has everything needed to *drive* a bot. It still has nothing that
lets a bot work on its own schedule, and no way to see what it costs. That is the
next real step, in two halves.

### 3.1 Finish the shipped-but-invisible work — **done**

- **Channels UI.** Team page channel strip with unread, create, rename, lead
  override, archive and restore; the sidebar expands each team to its channels;
  the composer and history follow the selected room; `?channel=` links work.
- **Clear chat.** A labelled, confirmed control in the chat header calls the
  existing delete route. Files, tasks and the queue are untouched, and it is
  disabled mid-run.
- **Backup.** One action writes a consistent `VACUUM INTO` snapshot plus the
  workspaces under `dataDir()/backups/keizbot-<stamp>/`. The destination is
  server-generated; no upload, prune or delete. Restore is manual and documented
  in `docs/backup.md`.

**Owner:** Frontend & UI/UX (channels, clear chat) and Backend & DBA (backup).

### 3.2 Scheduled runs — **done**

Hourly, daily or weekly prompts per bot, in its team channel. One ticker; a due
schedule starts `trigger = 'schedule'`. It skips — never queues — when the bot is
busy, `read_only`, paused, has an approval pending, or is at its daily token cap.
A slot more than five minutes stale is consumed without a run, so opening the app
after a long gap cannot fire yesterday's report.

The daily token cap is per bot, opt-in (`0` = off), enforced when a scheduled run
starts and again as its usage arrives, where the run is stopped and marked failed
with a clear reason. Chat and handoff runs are never blocked by the cap; their
tokens still count towards the day. A scheduled run starts at handoff depth 1, so
it cannot delegate to a teammate whose cap the operator never set.

**Owner:** Backend & DBA (scheduler, cap), Frontend (schedule panel and cap
display), QA, SEC & Devops (loop and spend review).

### 3.3 Usage you can see — **done, tokens only**

Per-run tokens in Recent runs, a per-bot Today block (tokens, cap, runs) and an
org-wide seven-day list, all from the stored run usage. A validated cap editor
sits in the same panel.

Currency cost is deliberately not shown: no trustworthy price table ships, and a
guessed number is worse than none. Operator-entered prices remain a possible
later addition, not a shipped feature.

**Owner:** Backend & DBA (aggregate query), Frontend & UI/UX (panel).

**Pass/fail:** if scheduled runs cannot be held under a hard daily cap and
stopped cleanly, 3.2 does not ship. The rest can.

---

## Later, not now

- **Per-organization scoping of routes.** Today "signed in" is the only boundary:
  any session can read any bot by id. Consistent with a single-user desktop app,
  and not remotely reachable with `SameSite=Strict`, but it is the thing to fix
  first if this ever runs multi-user.
- **OS-level sandbox.** The workspace jail is a path boundary, not isolation. The
  approval gate remains the security boundary. A real sandbox is a different
  project (separate process, seccomp/AppContainer), not a sprint item.
- **Browser/computer use and mobile.** Still out of scope for the desktop pass.

---

## Sequencing rationale

Mail wake is first because it completes a feature that is already half-useful and
is small: the bounds already exist for handoff. Attachments is second because it
is the highest-value missing input and needs no new concept, only a storage path
inside the existing jail.

Search before channels: channels touch the schema and every message query, so it
is the riskier migration and should not share a sprint with another schema change.
Search can also be dropped without blocking anything else.
