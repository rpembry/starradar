"use strict";
// Never cache an authenticated response or replay a private screen offline.
self.addEventListener("fetch", event => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(fetch(event.request).catch(() => new Response(
    '<!doctype html><meta name="color-scheme" content="dark"><title>Locked</title><p>StarRadar is locked. Reconnect and reload to sign in.</p>',
    {status:503, headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}}
  )));
});
