# StarRadar · Private Desk

This branch contains the application code for a single-owner reading desk. The default branch hosts a separate synthetic demo. This branch contains no library, user configuration or deployment.

Use the desktop view to read and filter headlines without losing your place. On a phone, tap a headline to open the reader. The ticker can be paused. Reduced motion follows the system preference or the setting in the desk.

- **Inbox** shows arrivals within a rolling window. The default is 48 hours. The longest option is seven days. A backfill uses the time of import for arrivals and preserves known publication and collection dates separately.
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

## UI releases

The footer beside Refresh identifies the running interface. Refresh updates the reading shelf. Reload the app to load a new build. Set the release number in `stamp_ui.py` when cutting a numbered release. After every change to a browser asset, run `python -B stamp_ui.py` followed by `python -B -m unittest`. Commit the stamped files together. The build suffix comes from the served UI files. Changes to a shelf, environment, clock or unrelated source file do not affect it.

## Controls

Arrow keys navigate. Enter opens the original in a new tab. K toggles Keep. F switches Focus. Space pauses the ticker and / filters headlines. External articles open without a referrer. Their publishers can still observe visits.
