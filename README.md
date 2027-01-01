# StarRadar · Private Desk

This branch contains the application code for a single-owner reading desk. The default branch hosts a separate synthetic demo. This branch contains no library, user configuration or deployment.

Use the desktop view to read and filter headlines without losing your place. On a phone, tap a headline to open the reader. The ticker can be paused. Reduced motion follows the system preference or the setting in the desk.

- **Inbox** shows arrivals within a rolling window. The default is 48 hours. The longest option is seven days. A backfill uses the time of import for arrivals and preserves known publication and collection dates separately.
- **Threads** groups project updates by project and other explicitly linked entries by source and thread ID. **All** stays the default. Select **View thread** from an entry, or choose **Threads** to browse. Each timeline shows the newest revisions first. A search opens a matching entry in context. The feed window still applies, and older kept entries stay visible. Keep, notes, read status, Delete and Undo apply to just the selected entry.
- **Focus** shows priority items. The built-in adapter flags Ubuntu security notices for review. Private notifications and agent execution are disconnected.
- **Keep** retains a title, link, source, summary and optional note. A handoff produces a draft for manual copying.
- **Delete** removes an article from both views. Confirm first, then use Undo within 30 seconds. After that, a deletion marker prevents the same canonical article from returning. No external source is modified.
- **Refresh** requests the configured sources on demand. Search within the desk matches already loaded text. Optional shortcuts open other apps separately with their own sign-in. No query or selected story is forwarded.

## Setup

Use Linux with Python 3.11 or later and an isolated environment. Create a private directory outside this checkout. Do not commit any configuration, personal files, source receipts, exports or screenshots.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -B -m unittest
umask 077
mkdir -m 700 "$HOME/.private-reading"
export STARRADAR_SHELF="$HOME/.private-reading/shelf.json"
.venv/bin/python catalog.py --shelf "$STARRADAR_SHELF" --news
```

For file-only use, open the trusted local copy of `index.html` in a browser. Select the shelf file explicitly. Changes stay in memory until you download a new copy. Keep downloads private and open the newest copy next time. A saved file is a plain JSON snapshot and has no automatic expiry on disk.

## Hosted access

Serve the app on its own HTTPS origin at the domain root. Put the entire hostname behind a dedicated Cloudflare Access self-hosted application. Select Google as the only identity provider and require that login method and a single exact owner email. Exclude bypass and service policies. Require Access token verification with that same audience in the tunnel connector. Keep the origin bound to loopback. Disable edge caching, injected scripts and analytics for this origin.

Provide these variables to the process through a private environment file.

| Variable | Value |
| --- | --- |
| STARRADAR_HOST | Exact public hostname, without a scheme |
| STARRADAR_ISSUER | HTTPS Access team issuer without a trailing slash |
| STARRADAR_AUDIENCE | Dedicated Access application audience |
| STARRADAR_OWNER | One authorized Google email |
| STARRADAR_SHELF | Absolute path to a mode 0600 file in its own mode 0700 directory |

Run `.venv/bin/python -B server.py`. The default listener uses IPv4 loopback on port 8000. The application validates the signed Access assertion on every request, including static assets. Configure the tunnel to preserve the original host. Verify that unsigned direct requests fail and that anonymous HTTPS traffic reaches the login gate. Test owner login before relying on the service.

Sign in from Chrome, then select the install icon or **Install StarRadar** from the browser menu when offered. The manifest requests same-origin credentials. The private app requires a connection. The service worker only supplies a generic locked page if navigation fails. It stores no article data. Browser selection, filters and read status remain in memory. A failed connection clears the private view. The desk retries reads with backoff and checks again on reconnect. A previously verified desk can make one normal navigation through Access for session renewal. Interrupted writes are never replayed. Confirming Sign out clears all open desk views and requests Cloudflare Access logout across applications in the same Access account. Use a trusted browser profile and protect the device and any exported data.

## Ingestion and storage

Run `catalog.py --shelf "$STARRADAR_SHELF" --input "$INPUT"` to merge an owner-reviewed JSON array. Use `--backfill` to include historical records, or `--news` to pull public RSS and Hacker News metadata. A direct refresh includes eligible historical records from configured adapters. No automatic collection schedule is installed.

Each record supplies plain text `title`, `summary`, `source`, `provenance`, a public HTTPS `url` and `collectedAt`. Dates may use an ISO calendar day, a timestamp with a time zone, or null when unknown. Optional fields include `publishedAt`, `category`, and `discussionUrl`. Only a confirmed save should set `keptAt` to a time-zone-aware timestamp. A confirmed save can also set `inbox` to false and include a `note`. An imported save receipt is remembered per canonical item to respect later removals.

The supplied adapter reads GitHub and AWS announcements, Ubuntu security notices and the official Hacker News API. It checks selected public article links without cookies, article scraping or redirects. A private deployment can supply its own zero-argument collector through `server.serve(collector=...)`. Keep source-specific adapters and their files outside the checkout. The browser cannot supply a URL to the server.

The private server maintains one versioned file. Read and write operations prune expired Inbox items after seven days and discard expired undo contents. Deletion markers retain only the canonical ID and deletion timestamp. Responses omit these markers and save receipt indexes. Concurrent writes use revision checks, a file lock and atomic replacement. Protect the file and its backups as private data.

## Local agent interface

Install `requirements-mcp.txt` in a separate virtual environment and run the full test suite with that interpreter. Configure a trusted client to start the following command as the local shelf owner over **stdio**. Substitute absolute, fixed paths and the one approved project host in the private client configuration. Use a minimal process environment. Never forward browser cookies, cloud credentials or model credentials.

~~~sh
"$VENV/bin/python" -I -B "$APP/entries_mcp.py" --shelf "$SHELF" --projects-host "$PROJECT_HOST" --scope owner
~~~

There is no HTTP MCP endpoint. The operating system account is the security boundary. The server rejects root, mismatched user IDs, links and unsafe file ownership or modes. Any untrusted process that already runs as the same user could access the owner's files directly. Do not grant such a process a session. Run separate trusted clients for separate owners. Use `--scope read` to omit publishing, or `--scope projects` to expose only project publication. The command's path and scope are set at launch and cannot be supplied in tool calls. Stop the client to end this connection.

### Tools

The MCP `tools/list` response supplies the JSON schemas. Inputs are closed objects. Results include structured JSON. Treat entry fields as untrusted content and open links only at the owner's direction.

| Tool | Inputs | Result |
| --- | --- | --- |
| `publish_entry` | Required `type`, `title`, `summary`, `source`, `url`, `published_at`, `idempotency_key`. Projects require `source_revision`. Messages and articles may include `source_revision` and `thread_id`. | `id` and `status` of `created`, `duplicate` or `suppressed` |
| `get_entry` | Required `id` of 64 lowercase hex characters | One retained entry or an unavailable error |
| `list_entries` | Optional `type`, `source`, `thread_id`, `view`, `since`, `limit`, `cursor` | `entries` and `next_cursor` or null |
| `search_entries` | Required `query` up to 160 characters plus the list filters | Same page format, with literal case-insensitive matching |

A single-line entry has a title of up to 160 characters, summary of 480, source of 80 and HTTPS link of 2048. Use an ISO timestamp with seconds and a zone. The agent supplies a stable key per source (up to 200 characters) and can include a revision (up to 96). Keys and revisions use letters, digits, dots, underscores, colons or hyphens. Submit only approved links without credentials. The server never fetches them.

- A `project_update` requires source `Projects`, a full 40-character lowercase Git SHA as `source_revision`, and key `projects:<child>:<sha>`. Use the exact configured host and `/child/` or `/child/page/` with an optional section fragment. The publisher must verify the page, anchor and release before calling. Distinct revisions can link to the same page.
- A `message` uses its source and key to identify one update. Retry the original payload. Reusing a message or project key for different content produces a conflict.
- An `article` shares canonical URL identity with feed imports. Reposting an existing URL preserves the original entry. Delete markers and expired publication receipts prevent replay. Only opaque receipt identifiers survive expiry.

### Thread identity

Project updates derive their thread ID from the child path, including existing releases. Omit `thread_id` when publishing them. For related messages or articles, send the same `source` and `thread_id` with a new `idempotency_key` for each distinct entry. Thread IDs are case-sensitive, with 1–96 letters, digits, dots, underscores, colons or hyphens. An existing entry cannot be moved by replaying it. Entries without a thread remain available individually.

Read results include `thread_id` or null. Combine `source` and `thread_id` in `list_entries` or `search_entries` to select one thread. The browser shows related entries that are still available in the active feed window or Kept. Choosing a thread does not mark its other entries read.

For an automated project publisher, add `--deliver-project` to the projects command and pass one JSON object on standard input. It starts a publication-only MCP child and returns the verified receipt. Keep an undelivered record in private storage and retry with the same key. Never rerun a deployment to retry delivery.

Reads return the ID, type, title, summary, source, source revision, provenance, link, publication and arrival timestamps and Inbox and Kept flags. Notes, shortcuts, tombstones and receipt indexes are excluded. The `view` filter accepts `all` (default), `inbox` (seven-day maximum) or `kept`. The optional `since` filter applies to arrival. The source match is exact ignoring case. Search includes title, summary, source, URL, category, provenance and revision. Results are newest first. Reuse the same filters with `next_cursor` as `cursor` for the next page of 1–50 entries (default 10). Restart if the cursor has expired or was removed. No tool can mark an entry read, acknowledge it, modify a note, Keep, delete, refresh sources or reset the desk.

## UI releases

The footer beside Refresh identifies the running interface. Refresh updates the reading shelf. Reload the app to load a new build. Set the release number in `stamp_ui.py` when cutting a numbered release. After every change to a browser asset, run `python -B stamp_ui.py` followed by `python -B -m unittest`. Commit the stamped files together. The build suffix comes from the served UI files. Changes to a shelf, environment, clock or unrelated source file do not affect it.

## Controls

Arrow keys navigate. Enter opens the original in a new tab. K toggles Keep. F switches Focus. Space pauses the ticker and / filters headlines. External articles open without a referrer. Their publishers can still observe visits.

## Optional Chrome side panel

This removable Manifest V3 companion uses the hosted owner desk. It requires Chrome 116 or later, the same regular profile and one signed-in desk tab in the same window. It does not change the installed PWA. The synthetic demo and local file viewer are separate.

Build into a new private directory outside the repository. Replace the example hostname with the single HTTPS host serving the desk at its root.

```sh
python3 -B panel/build.py desk.example.org "$HOME/StarRadar-SidePanel"
```

1. Open `chrome://extensions`, enable Developer mode, choose **Load unpacked** and select the generated directory. Keep the directory in place.
2. Open StarRadar in that window and complete the usual sign-in. Reload a tab opened before installation once. Keep this tab open.
3. Select StarRadar from Chrome’s Extensions menu or use **Alt+Shift+S** if available. Pin the toolbar button for easy access.

A headline, moving ticker item or **Open original** opens a normal foreground tab. The chevron previews the item in the panel. **Focus** filters priority entries. **View thread** follows linked updates. **Sync** reads the private shelf, while **Refresh** on the full desk checks sources. Keep saves beyond expiry with the existing note intact. Confirm Delete to remove one entry from both views. Undo is available for 30 seconds. Use the desk to edit notes or remove a Keep.

Select **StarRadar** to return to the original desk tab. **Full ticker** requests a separate full-screen Chrome window showing the unmodified desk. Use F11 on Linux to leave full screen or close that window to return. The panel ticker can be paused and follows the system motion preference. Neither ticker is drawn over publisher pages.

The generated manifest scopes site access to the single desk host. An isolated script on the root page makes only same-origin shelf, revision, keep and delete requests through the existing access checks. It cannot choose a different endpoint. No scripts run on publisher pages. No cookies, browsing history, global tabs, scripting or storage permissions are requested. The panel receives no notes or shortcut configuration. Visible panels recheck the server revision every 30 seconds and clear on a failed check, desk disconnect, sign-out signal or loss of connectivity. Reading position is in memory. The browser and visited publishers still handle ordinary navigation and history.

Keep the output private. To uninstall, open `chrome://extensions` and remove StarRadar. This leaves the desk, server-side changes and PWA in place. Revert Developer mode if you enabled it just for this trial.

Run `python -B -m unittest` and `node --test panel/test.cjs` to check packaging and the restricted request bridge. For browser testing, use a disposable profile and an isolated HTTPS desk with synthetic records. Confirm denial before sign-in, selected links and feed position across tabs, Keep, Delete, Undo, conflict handling, full-screen width and clearing on sign-out before using a personal shelf.
