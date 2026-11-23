# Backup and restore

Status: **implemented** (`POST /api/backup`, `src/server/backup.ts`,
`src/server/backup.test.ts`). Restore is manual.

## What a backup contains

One new directory under the app data directory:

```
<dataDir>/backups/keizbot-<UTC timestamp with ms>-<6 random chars>/
  keizbot.db      consistent snapshot of the live SQLite database
  workspaces/     copy of every bot, team and organization workspace
```

`<dataDir>` is the path shown in Settings (on macOS release builds usually
`~/Library/Application Support/bot.keiz.app`). `keizbot.db` is produced with
`VACUUM INTO`, so it is a readable database at one point in time, including
committed WAL content, not a copy of a file mid-write.

The snapshot contains the whole app state: agents, teams, channels, messages,
tasks, runs, schedules and settings. Settings include provider API keys, which
are encrypted with the local key material; treat a backup as a secret and do not
commit it, email it or upload it. The directory is created `0700` and the
database `0600` where the platform supports it. `workspaces/` can also contain
files the agents read or wrote, plus uploaded attachments.

Not included: nothing is uploaded, pruned, compressed or overwritten. Each call
creates a new directory; the server never deletes old backups. Database size is
normally small, but `workspaces/` can be large, so backups are only as cheap as
the workspace contents.

## Creating a backup

Settings → Backup → **Create backup**. The button is a single action; no path is
typed and the server ignores request content. A second click while one is
running is refused with `409` instead of writing into the first directory. A
failed copy removes the partial directory and returns an error; nothing outside
`<dataDir>/backups/` is touched.

From a shell, with the app's session cookie, the same route can be called with:

```bash
curl -X POST http://localhost:43117/api/backup \
  -H "Origin: http://localhost:43117" \
  -H 'Cookie: keizbot_session=<session>'
```

That is optional; the UI button is the supported path.

## Restoring (manual)

Restore does not happen inside the app. It replaces the live data directory, so
close the app first.

1. **Quit keizbot completely.** Closing the window only hides it to the tray;
   use the tray menu → **Quit**, and confirm no `keizbot` server process remains.
2. **Keep the current data as a fallback.** Move `<dataDir>` somewhere safe
   instead of deleting it, for example:
   ```bash
   mv "$HOME/Library/Application Support/bot.keiz.app" \
      "$HOME/Library/Application Support/bot.keiz.app.before-restore"
   ```
3. **Create a new data directory** and copy the backup into place:
   ```bash
   mkdir -p "$HOME/Library/Application Support/bot.keiz.app"
   cp "…/backups/keizbot-<stamp>-<rand>/keizbot.db" \
      "$HOME/Library/Application Support/bot.keiz.app/keizbot.db"
   cp -R "…/backups/keizbot-<stamp>-<rand>/workspaces" \
      "$HOME/Library/Application Support/bot.keiz.app/workspaces"
   ```
   If the backup has no `workspaces/` directory, skip the second copy.
4. **Start keizbot.** It opens on the restored database. The first start runs the
   normal additive schema checks, so an older snapshot is upgraded in place.
5. **Verify** that agents, channels and the newest messages are present. Runs that
   were active when the backup was taken are marked failed by the normal restart
   recovery; that is expected.

Paths differ on Linux and Windows; use the data directory shown in Settings.
`KEIZBOT_DATA_DIR` overrides it for a development or test instance. To restore
next to an existing installation, set `KEIZBOT_DATA_DIR` to a separate folder and
copy the snapshot there instead of replacing the default one.

### Rollback

The restore itself is the rollback: keep the `.before-restore` directory until
the restored instance has been checked. To undo, quit the app and move the old
directory back. There is no automated rollback command, and the app never
overwrites a backup.
