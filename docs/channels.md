# Team channels

Status: **backend and API implemented and tested (`src/server/channels.test.ts`, 13 tests).
Desktop sidebar/composer wiring is the Frontend & UI/UX part of roadmap 2.2.**

Before this change a team had exactly one conversation: every team message was
grouped by `messages.team_id`. Now a team owns one or more named channels and
each message, run, queued item and approval belongs to exactly one of them.

## Data model

```
teams 1──n channels
channels 1──n messages        (messages.channel_id)
channels 1──n runs            (runs.channel_id)
channels 1──n bot_message_queue (bot_message_queue.channel_id)
```

`channels`:

| Column | Meaning |
|---|---|
| `id`, `team_id` | identity and owner |
| `name` | display name without `#`; unique per team, case-insensitive, max 40 chars |
| `lead_bot_id` | optional routing override; must be a current member to take effect |
| `archived` | hidden from the normal list, history retained |
| `last_read_at` | single-user read marker; drives the unread count |

A team always has at least one active channel. Archiving the last one is refused.
There is no hard delete: a channel owns runs and approvals, so `DELETE` on the
API is an archive.

## Migration

`migrateChannels()` in `src/server/db.ts` runs on every connect and is
idempotent:

1. Adds `messages.channel_id`, `runs.channel_id` and
   `bot_message_queue.channel_id` when missing, plus the channel index.
2. Creates `#general` for every team that has no channel at all.
3. Moves team rows with a null channel into the team's `#general` (or its oldest
   channel on a database that already had several).

Rows that already carry a `channel_id` are never touched, so a restart cannot
reshuffle history. New teams get `#general` at creation time
(`ensureOrgDefaults`, `createTeam`, `createOrganization`).

**Rollback:** `channel_id` columns and the `channels` table are additive. To
revert the code, leave the columns in place; the previous build ignores them.
Dropping them would lose the room grouping, so only do that on a restored backup.

## Routing

Within a channel the rules are the team rules:

- One `@Agent` mention targets that member.
- Several mentions are a roster-wide instruction and go to the channel lead.
- `targetBotId` wins when no mention names one member.
- Otherwise the channel lead replies: `channels.lead_bot_id` if it still names a
  member, else `teams.lead_bot_id`, else the first member.
- Handoffs and approved handoffs stay in the requesting run's channel.
- Mail wake has no channel, so a woken run starts in `#general`. Mail is
  team-level, not room-level.

## API

Session and origin checks are the same as the rest of `/api/teams`. A channel id
from another team is a 404, never a silent fallback.

| Method and path | Body | Result |
|---|---|---|
| `GET /api/teams/:id` | — (optional `?channelId=`) | bundle plus `channels`, `archivedChannels`, `channelId`; `messages`, `queue` and `approvals` scoped to it; opening clears unread |
| `GET /api/teams/:id/messages` | optional `?channelId=` | `{ channelId, messages }` |
| `POST /api/teams/:id/chat` | `{ message, targetBotId?, channelId? }` | starts/queues a run in that channel; 409 when archived |
| `GET /api/teams/:id/channels` | — | `{ channels, archivedChannels }` with unread counts |
| `POST /api/teams/:id/channels` | `{ name, leadBotId? }` | 201 `{ channel }`; 409 on a duplicate name |
| `PATCH /api/teams/:id/channels/:channelId` | `{ name?, leadBotId?, archived? }` | `{ channel }` |
| `DELETE /api/teams/:id/channels/:channelId` | — | archives, returns `{ channel }` |
| `POST /api/teams/:id/channels/:channelId/read` | — | clears unread, returns `{ channel }` |

Omitting `channelId` means the team's `#general`. Store calls never default to
"all channels": `listTeamMessages`, `listTeamQueue`, `addMessage`,
`createRun` and `enqueueMessage` all resolve to one room, so a forgotten argument
cannot leak another conversation into a run prompt.

## Tests

`src/server/channels.test.ts` covers: one `#general` per new team; name
normalisation and case-insensitive duplicates; message isolation; rejecting a
channel from another team; queue and run scoping; a real local run reading only
its channel history; channel-lead override and fallback; archive keeps history
and the last active channel cannot be archived; unread counts and clearing; and
the legacy migration run twice.

Not covered by tests: the HTTP handlers (auth/session plumbing is shared and
unchanged) and the desktop UI, which was not clicked through.
