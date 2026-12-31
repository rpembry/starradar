# StarRadar — Live Tech Desk

An interactive mockup of an always-on technology inbox. The desk pairs a moving headline strip and a one-third-width feed with a large reader. It targets a 1920 × 1080 display and switches to one pane at a time on narrow screens.

**Everything in the feed is fictional.** Source labels illustrate the mix of vendor releases, security advisories, community discussions and alerts. The articles and AI-style summaries are prewritten samples. The desk makes no live feed, model, notification or account requests.

## Open or install StarRadar

[Open StarRadar](https://rpembry.github.io/starradar/) in a regular Chrome window. Let the first online load finish so the offline files can be saved.

On a GNOME desktop, choose the install icon on the right of Chrome’s address bar. Alternatively, open **⋮ → Cast, save, and share → Install page as app…** and confirm **Install**. Press the Super key and search for **StarRadar** to launch it in a standalone window. You can also use the site in a normal browser tab.

For an offline check, open the desk online once, wait for the app to finish loading, then reload offline and try **Open original**. The bundled article pages work offline too. Clearing browser data or browser storage eviction can remove offline files. Keep notes on the demo free of sensitive information. Other projects on the same Pages origin share browser storage.

## Run a local copy

Download the repository, extract it and open [index.html](index.html) in a browser. Keep the files together so the article links and artwork work offline. There is no build step.

For consistent browser storage and a stable web app origin, run the following in the extracted folder with Python 3.

```sh
python3 -m http.server 39251 --bind 127.0.0.1
```

Visit [the local desk](http://127.0.0.1:39251/index.html). Stop the server with Ctrl+C. Use the hosted URL for installation. Direct file access runs the demo without a service worker.

## Try a reading session

1. Choose a row or a moving headline. Hover over the ticker to pause it, use its pause button, or enable **Reduce motion** in settings. The system motion preference also applies.
2. Select **Open original**. A separate tab shows that item's fictional source page, leaving the reader and feed position in place.
3. Switch to **Focus** to see urgent items and pending acknowledgments. Reading a notification leaves it pending until you choose **Acknowledge**. Return to **Full desk** to resume where you left off.
4. Four sample arrivals are queued at one-minute intervals. Use **Settings → Simulate arrival** to advance immediately. Choose the new-item count to bring arrivals into the inbox. Routine arrivals wait in Full desk while you focus.
5. **Keep** a story or save a note. Shorten the rolling window in settings and look in **Kept**. **Handoff** previews a summary you can copy yourself. Nothing is transmitted.

Use ↑ and ↓ to navigate, Enter to open the original, K to toggle Keep, F to switch modes and / to search. Space pauses or resumes the ticker when a control does not have focus.

## What stays on the device

The rolling window defaults to 48 hours. Changing it filters the bundled examples by age. The static sample data always ships with the mockup. Your current tab uses session storage for reading position, sample arrivals, read state and acknowledgments. **Restart demo** resets that session.

Only kept items and display preferences use persistent browser storage. A kept record includes the title, source, summary, date, sample identifier for the link and optional note. Remove it from Kept to discard the saved copy. Notes are local plain text. Clearing site data removes saved items. Different browser profiles, direct file access and the local web address can each have separate storage.

## Offline files and updates

GitHub Pages serves the static root of `main` at `/starradar/`. The service worker caches a fixed list of public app files, including the bundled fiction. It never puts notes, article query strings or unrelated requests into the offline cache. New versions wait for open desk and article windows to close. Reopen the app to use a downloaded update. Bookmarks and notes live separately from that cache.

When changing any cached file, bump `VERSION` in [sw.js](sw.js) in the same commit. Keep the worker at its existing path. Update the file list when adding or removing assets. An incomplete download fails installation and leaves the previous version available.

## Source design for a future version

The sample catalog in [stories.js](stories.js) is the boundary for future replaceable source adapters. Each adapter would provide a stable ID, source, publication time, canonical article URL, headline, summary, category and priority. Keep official vendor announcements and security bulletins distinct from Hacker News and community posts.

A Reddit adapter could cover a small allowlist such as r/selfhosted and r/programming through approved API access or permitted public search. If neither is available, leave that adapter disabled. This prototype contains no scraper, background integration or alert delivery rules.
