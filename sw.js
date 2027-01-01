"use strict";
importScripts("links.js");
// Web Share Target is a draft only. Never forward the incoming form, put a
// link in a navigation URL, or turn an OS launch into a background write.
const drafts = new Map();
async function receiveLink(request) {
  const fallback = () => Response.redirect(self.location.origin + "/#share",303);
  if (!request.body || !/^application\/x-www-form-urlencoded(?:;|$)/i.test(request.headers.get("content-type")||""))
    return fallback();
  const reader = request.body.getReader(), decoder = new TextDecoder("utf-8",{fatal:true});
  let text = "", bytes = 0;
  for (;;) {
    const {done,value} = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes>65536) { await reader.cancel(); return fallback(); }
    text += decoder.decode(value,{stream:true});
  }
  const form = new URLSearchParams(text + decoder.decode());
  const links = new Set();
  for (const [key,value] of form) {
    if (!["url","text","title"].includes(key)) return fallback();
    for (const word of value.split(/\s+/)) {
      if (/^https?:\/\//i.test(word)) links.add(word);
    }
  }
  if (links.size !== 1) return fallback();
  const [link] = links;
  if (!safeLink(link,self.location.hostname)) return fallback();
  // Each launch has its own one-use key. Restarting the worker drops drafts.
  if (drafts.size >= 16) return fallback();
  const key = crypto.randomUUID();
  drafts.set(key,{link,until:Date.now()+60000});
  setTimeout(()=>drafts.delete(key),60000);
  return Response.redirect(self.location.origin + "/#share/" + key,303);
}
self.addEventListener("message", event => {
  if (event.origin !== self.location.origin || !event.source?.url) return;
  const page = new URL(event.source.url);
  if (page.origin !== self.location.origin || page.pathname !== "/") return;
  if (event.data?.type === "forget-shares") { drafts.clear(); return; }
  if (event.data?.type !== "take-share" || !event.ports[0]) return;
  const key = event.data.key;
  const draft = drafts.get(key);
  drafts.delete(key);
  event.ports[0].postMessage(draft && Date.now()<draft.until ? draft.link : "");
});
self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.mode === "navigate" && request.method === "POST" && request.url === self.location.origin+"/share")
    event.respondWith(receiveLink(request).catch(()=>Response.redirect(self.location.origin+"/#share",303)));
});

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
