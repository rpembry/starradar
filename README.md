# StarRadar — Live Tech Desk

An interactive mockup of an always-on technology inbox. The desk pairs a moving headline strip and a one-third-width feed with a large reader. It targets a 1920 × 1080 display and switches to one pane at a time on narrow screens.

**Everything in the feed is fictional.** Source labels illustrate the mix of vendor releases, security advisories, community discussions and alerts. The articles and AI-style summaries are prewritten samples. The desk makes no live feed, model, notification or account requests.

## Open the desk

Download the repository, extract it and open [index.html](index.html) in a browser. Keep the files together so the article links and artwork work offline. There is no build step.

For consistent browser storage and a stable web app origin, run the following in the extracted folder with Python 3.

```sh
python3 -m http.server 39251 --bind 127.0.0.1
```

Visit [the local desk](http://127.0.0.1:39251/index.html). Stop the server with Ctrl+C. The manifest describes a standalone window. No installation is required.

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

## Source design for a future version

The sample catalog in [stories.js](stories.js) is the boundary for future replaceable source adapters. Each adapter would provide a stable ID, source, publication time, canonical article URL, headline, summary, category and priority. Keep official vendor announcements and security bulletins distinct from Hacker News and community posts.

A Reddit adapter could cover a small allowlist such as r/selfhosted and r/programming through approved API access or permitted public search. If neither is available, leave that adapter disabled. This prototype contains no scraper, background integration or alert delivery rules.
