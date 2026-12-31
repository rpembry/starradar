"use strict";

// Bump the version whenever a shell file changes. Open tabs finish on their
// current version before the browser activates a successfully installed update.
const VERSION = 'v1';
const scope = self.registration.scope;
const prefix = "starradar:" + scope + ":";
const cacheName = prefix + VERSION;
const shell = new Set([
  "index.html", "original.html", "desk.css", "desk.js", "art.js", "stories.js",
  "desk.webmanifest", "radar.svg", "aurora.webp",
  "icon-192.png", "icon-512.png", "maskable-512.png"
].map(path => new URL(path, scope).href));

self.addEventListener("install", event => {
  // addAll commits the shell together. One failed request rejects this install.
  event.waitUntil(caches.open(cacheName).then(cache =>
    cache.addAll([...shell].map(url => new Request(url, {
      cache: "reload", credentials: "omit", redirect: "error"
    })))
  ));
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(key => key.startsWith(prefix) && key !== cacheName)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || request.headers.has("Range")) return;
  const url = new URL(request.url);
  // The fictional article reads its ID and date from the browser's URL.
  // Cache only its shared template, never a visitor's query parameters.
  if (request.mode === "navigate") url.search = "";
  const key = url.href === scope ? new URL("index.html", scope).href : url.href;
  if (!shell.has(key)) return;
  event.respondWith(caches.open(cacheName).then(async cache =>
    (await cache.match(key)) || fetch(request)
  ));
});
