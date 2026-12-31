"use strict";
// The fallback contains no shelf, account or cached authenticated responses.
const disconnected = nonce => `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark"><title>StarRadar · Reconnecting</title>
<main><h1>StarRadar</h1><p id="status">Your private desk is locked. Reconnecting automatically…</p>
<a href="./">Try again</a></main>
<script nonce="${nonce}">
let timer, delay = 1000, checking = false, stopped = false;
async function retry(){
  if (checking || stopped || document.hidden || !navigator.onLine) return;
  checking = true;
  clearTimeout(timer);
  try {
    const result = await fetch("./api/v1/revision", {
      headers:{"X-Requested-With":"XMLHttpRequest", Accept:"application/json"},
      cache:"no-store", redirect:"manual", credentials:"same-origin", signal:AbortSignal.timeout(15000)
    });
    if (result.ok && result.headers.get("content-type")?.startsWith("application/json")) {
      stopped = true;
      location.replace("./");
      return;
    }
    if (result.status===401 || result.status===403 || result.type==="opaqueredirect") {
      stopped = true;
      document.querySelector("#status").textContent = "Sign in again to open your private desk.";
      return;
    }
  } catch {} finally { checking = false; }
  timer = setTimeout(retry,delay);
  delay = Math.min(30000,delay*2);
}
addEventListener("online",retry);
document.addEventListener("visibilitychange",retry);
timer=setTimeout(retry,delay);
</script></html>`;
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.mode!=="navigate" || req.method!=="GET") return;
  const url = new URL(req.url);
  if (url.origin!==self.location.origin || !["/","/index.html"].includes(url.pathname)) return;
  event.respondWith((async()=>{
    try {
      const response = await fetch(req);
      if (response.status < 500) return response;
    } catch {}
    const nonce = crypto.randomUUID();
    return new Response(disconnected(nonce),{status:503, headers:{
      "Content-Type":"text/html; charset=utf-8","Cache-Control":"private, no-store",
      "Referrer-Policy":"no-referrer",
      "Content-Security-Policy":`default-src 'none'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'`
    }});
  })());
});
