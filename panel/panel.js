"use strict";
const $ = s => document.querySelector(s);
const config = chrome.runtime.getManifest();
const root = config.content_scripts[0].matches[0];
const feed = $("#feed"), dialog = $("dialog"), motion = matchMedia("(prefers-reduced-motion: reduce)");
const views = [...document.querySelectorAll("[data-view]")];
const noDesk = "Open StarRadar and sign in here in Chrome. Keep that tab open while you browse.";
const unavailable = "Connection lost. Check the desk and sync again before repeating any change.";
const signIn = "Open StarRadar to verify your Google sign-in, then check again.";
let port, rev, pending, timeout, discovery = 0;
let items = [], rows = [], mode = "inbox", selected, thread, target, undo;
let rendered = 0, paused = false, frame, tickerStamp, noticeTimer, undoTimer;
let returnTo, expiresAt, manualSync = false;
const positions = new Map();
for (const i of document.querySelectorAll("[data-icon]")) i.innerHTML = icon(i.dataset.icon);
$("#version").textContent = "v" + config.version_name;

function node(tag, cls, text) {
  const el = document.createElement(tag);
  el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}
function control(el, label, graphic) {
  el.title = label;
  el.setAttribute("aria-label", label);
  el.innerHTML = icon(graphic);
}
function article(raw, sharedAt) {
  const url = new URL(raw);
  const httpShare = url.protocol === "http:" && typeof sharedAt === "string" && Number.isFinite(Date.parse(sharedAt));
  if ((!httpShare && url.protocol !== "https:") || url.port || url.username || url.password ||
      !/\.[a-z]{2,}$/i.test(url.hostname) || /\.(internal|local|localhost|test|invalid|home\.arpa)$/i.test(url.hostname))
    throw Error("Unsupported link");
  return url;
}
function normalize(row) {
  const link = article(row.url,row.sharedAt);
  const when = Date.parse(row.receivedAt);
  if (!/^[0-9a-f]{64}$/.test(row.id) || !Number.isFinite(when) ||
      ![row.source,row.title,row.summary].every(s => typeof s === "string" && s.trim()))
    throw Error("Invalid entry");
  const project = row.entryType === "project_update" && row.source === "Projects";
  const key = project ? link.pathname.match(/^\/([a-z][a-z0-9-]*)\/(?:[a-z][a-z0-9-]*\/)?$/)?.[1] :
    ["message","article"].includes(row.entryType) && typeof row.threadId === "string" &&
    /^[A-Za-z0-9_.:-]{1,96}$/.test(row.threadId) ? row.threadId : null;
  const logo = project ? "aurora" : row.source === "Hacker News" ? "hn" :
    row.category === "Security" ? "shield" : row.category === "Cloud" ? "cloud" :
    row.category === "AI" ? "orbit" : "code";
  return {...row, url:link.href, canOpen:link.origin + "/" !== root, when, logo, saved:Date.parse(row.keptAt),
    thread:key ? JSON.stringify([row.source.toLowerCase(),key]) : null};
}
function age(t) {
  const m = Math.floor((Date.now() - t)/60000);
  return m < 1 ? "now" : m < 60 ? m+"m" : m < 1440 ? Math.floor(m/60)+"h" : Math.floor(m/1440)+"d";
}
function credit(el, item, detail = false) {
  el.innerHTML = mark(item.logo);
  el.append(node("b","",item.source));
  if (item.ack || item.priority) el.append(node("em","",item.ack ? "Needs ack" : "Priority"));
  if (item.saved && !detail) el.insertAdjacentHTML("beforeend",icon("bookmark"));
  const stamp = item.publishedAt || item.receivedAt;
  const t = mode === "kept" && !thread ? item.saved : item.when;
  const time = node("time","",detail ? dateLabel(stamp.length === 10 ? stamp+"T12:00:00" : stamp) : age(t));
  if (!detail) time.dataset.when = t;
  time.title = (item.publishedAt ? "Published " : "Received ") + stamp;
  el.append(time);
}
function notify(message = "") {
  clearTimeout(noticeTimer);
  $("#notice span").textContent = message || (undo ? "Deleted from StarRadar." : "");
  $("#undo").hidden = !undo;
  $("#notice").hidden = !message && !undo;
  if (message) noticeTimer = setTimeout(() => notify(), 4500);
}
function undoFor(id) {
  clearTimeout(undoTimer);
  undo = id;
  if (id) undoTimer = setTimeout(() => undoFor(null),30000);
  notify();
}
function cancel() {
  dialog.close();
  target = null;
  $("#subject").textContent = "";
}
function locked(message) {
  discovery++;
  clearTimeout(timeout);
  const previous = port;
  port = rev = pending = selected = thread = returnTo = null;
  positions.clear();
  rendered = 0;
  expiresAt = Infinity;
  manualSync = false;
  previous?.disconnect();
  cancel();
  undoFor(null);
  items = rows = [];
  mode = "inbox";
  $("#desk").hidden = $("#period").hidden = $("#sync").hidden = $("#wide").hidden = $("#paste").hidden = true;
  $("#gate").hidden = false;
  $("#message").textContent = message;
  $("#query").value = "";
  $("#query").hidden = true;
  $("#find").setAttribute("aria-pressed",false);
  for (const el of [feed,$("#track"),$("#credit"),$("#title"),$("#summary"),...views.map(v=>v.firstElementChild)])
    el.replaceChildren();
  $("#story").hidden = true;
  $("#keep span").textContent = "Keep";
  $("#keep").removeAttribute("title");
  $("#original").removeAttribute("title");
  $("#thread").hidden = true;
  $("#heading strong").textContent = "Headlines";
  cancelAnimationFrame(frame);
  tickerStamp = null;
}
function buttons() {
  $("#keep").disabled = !!pending || !!selected?.saved;
  $("#sync").disabled = $("#trash").disabled = $("#confirm").disabled = $("#undo").disabled = !!pending;
}
function request(op = "sync", id) {
  if (pending || !port || document.hidden) return;
  pending = {op,id};
  buttons();
  timeout = setTimeout(() => locked(unavailable), 20000);
  try { port.postMessage({op,id,rev}); }
  catch { locked(unavailable); }
}
function receive(data) {
  if (!pending) return;
  clearTimeout(timeout);
  const {op,id} = pending;
  pending = null;
  if (data.error) {
    manualSync = false;
    if ([404,409,410].includes(data.error) && rev != null) {
      if (op === "undo" && data.error !== 409) undoFor(null);
      notify(data.error === 410 ? "Undo expired." : "Shelf changed. Review it before trying again.");
      rev = null;
      request();
    } else locked([401,403].includes(data.error) ? signIn : unavailable);
    return;
  }
  try {
    if (!Number.isSafeInteger(data.rev) || data.rev < 0) throw Error();
    if (data.items) {
      if (dialog.open) {
        cancel();
        notify("Shelf changed. Review the entry before deleting.");
      }
      items = data.items.map(normalize).sort((a,b) => b.when-a.when);
      rev = data.rev;
      if (op === "delete") undoFor(id);
      if (op === "undo") { undoFor(null); selectId(id); notify("Entry restored."); }
      if (op === "keep") notify("Kept beyond feed expiry.");
      $("#gate").hidden = true;
      $("#desk").hidden = $("#sync").hidden = $("#wide").hidden = $("#paste").hidden = false;
      render();
    } else if (rev !== data.rev) throw Error();
    else if (Date.now() >= expiresAt) {
      if (dialog.open) cancel();
      render();
    } else {
      for (const t of feed.querySelectorAll("[data-when]")) t.textContent = age(Number(t.dataset.when));
    }
    if (manualSync) notify("Shelf up to date.");
    manualSync = false;
    buttons();
  } catch { locked("Could not read this shelf. Check it in the full desk."); }
}

// Discover only the configured desk in this window. Never enumerate article tabs.
async function findDesk() {
  const tabs = await chrome.tabs.query({currentWindow:true, url:config.host_permissions[0]});
  return tabs.find(tab => !tab.incognito && tab.url?.split("#")[0] === root);
}
async function sync() {
  if (document.hidden || !navigator.onLine || pending) return;
  if (port) return request();
  const ticket = ++discovery;
  try {
    const tab = await findDesk();
    if (ticket !== discovery) return;
    if (!tab) return locked(noDesk);
    const channel = chrome.tabs.connect(tab.id,{name:"desk",frameId:0});
    port = channel;
    channel.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (port === channel) locked("Reconnect in the StarRadar tab. If it was already open when you added the panel, reload the tab once.");
    });
    channel.onMessage.addListener(data => { if (channel === port) receive(data); });
    request();
  } catch { if (ticket === discovery) locked(unavailable); }
}
async function openDesk(paste = false) {
  try {
    const tab = await findDesk();
    if (tab) await chrome.tabs.update(tab.id,paste ? {active:true,url:root+"#share"} : {active:true});
    else await chrome.tabs.create({url:paste ? root+"#share" : root});
  } catch { locked(unavailable); }
}
chrome.tabs.onUpdated.addListener((id,change,tab) => {
  if (!port && change.status === "complete" && tab.url === root) sync();
});
chrome.runtime.onMessage.addListener((message,sender) => {
  if (message?.op !== "share-result" || sender.id !== chrome.runtime.id || sender.tab ||
      sender.url !== chrome.runtime.getURL("worker.js")) return;
  chrome.windows.getCurrent().then(({id}) => {
    if (message.windowId !== id || document.hidden) return;
    if (message.status === "access") return locked(signIn);
    if (!port) $("#message").textContent = message.title;
    else {
      notify(message.title);
      if (["created","received","existing"].includes(message.status)) sync();
    }
  });
});
$("#home").onclick = $("#connect").onclick = () => openDesk();
$("#paste").onclick = () => openDesk(true);
$("#wide").onclick = async () => {
  // A separate window leaves the current article, panel and desk tab in place.
  if (rev == null) return openDesk();
  try { await chrome.windows.create({url:root, type:"normal", state:"fullscreen"}); }
  catch {
    await openDesk();
    notify("Use Enter full screen in the desk’s top bar.");
  }
};
$("#retry").onclick = sync;
$("#sync").onclick = () => { manualSync = true; notify("Checking the private shelf…"); sync(); };
addEventListener("offline", () => locked("Offline. Reconnect to check the private desk."));
addEventListener("online",sync);
addEventListener("pagehide", () => locked(noDesk));
addEventListener("pageshow", e => { if (e.persisted) sync(); });
document.addEventListener("visibilitychange", () => document.hidden ? locked(noDesk) : sync());
setInterval(() => { if (port) sync(); },30000);

function updateMotion() {
  const stop = paused || motion.matches;
  control($("#pause"),motion.matches ? "Reduced motion. Scroll sideways." :
    paused ? "Play ticker" : "Pause ticker",stop ? "play" : "pause");
  $("#pause").disabled = motion.matches;
  $("#pause").setAttribute("aria-pressed",stop);
}
function ticker(list) {
  const belt = $("#belt"), track = $("#track");
  const stamp = JSON.stringify([rev, list.map(r => r.id)]);
  if (tickerStamp === stamp) return;
  tickerStamp = stamp;
  cancelAnimationFrame(frame);
  track.replaceChildren();
  $("#ticker").hidden = !list.length;
  if (!list.length) return;
  // Keep only a few headlines in motion, then advance through the entire view.
  let index = 0, last, offset = 0;
  function append() {
    const row = list[index++ % list.length];
    const button = node("button","",row.title);
    button.onclick = () => choose(row,true,true);
    track.append(button);
  }
  for (let i=0; i<Math.min(12,list.length); i++) append();
  function tick(now) {
    if (!paused && !motion.matches && !belt.matches(":hover,:focus-within") && belt.scrollWidth > belt.clientWidth) {
      offset += Math.min(now - (last || now),80)*.032;
      if (offset >= 1) {
        belt.scrollLeft += Math.floor(offset);
        offset %= 1;
      }
      if (belt.scrollLeft + belt.clientWidth >= belt.scrollWidth-1) {
        const start = track.firstElementChild.offsetLeft;
        const left = belt.scrollLeft;
        append();
        // Retire offscreen headlines without jumping back to the start.
        const shift = track.children[1].offsetLeft - start;
        if (left >= shift) {
          track.firstElementChild.remove();
          belt.scrollLeft = left-shift;
        }
      }
    }
    last = now;
    frame = requestAnimationFrame(tick);
  }
  belt.scrollLeft = 0;
  frame = requestAnimationFrame(tick);
}
$("#pause").onclick = () => { paused = !paused; updateMotion(); };
motion.addEventListener("change",updateMotion);

function selectId(id) { selected = items.find(item => item.id === id); }
function showStory() {
  $("#story").hidden = !selected;
  $("#period").hidden = mode === "kept" || !!thread;
  $("#heading strong").textContent = thread ? "Thread" : mode === "kept" ? "Saved entries" : "Headlines";
  $("#thread").hidden = !thread && !selected?.thread;
  $("#thread span").textContent = thread ? "Back to list" : "View thread";
  for (const el of [$("#title"),$("#summary"),$("#credit")]) el.replaceChildren();
  if (!selected) return;
  credit($("#credit"),selected,true);
  $("#title").textContent = selected.title;
  $("#summary").textContent = selected.summary;
  $("#copy").scrollTop = 0;
  $("#keep span").textContent = selected.saved ? "Kept" : "Keep";
  $("#original").disabled = !selected.canOpen;
  $("#original").title = selected.canOpen ? new URL(selected.url).hostname : "Desk links are preview only";
  $("#keep").title = selected.saved ? "Already on your shelf" : "Keep beyond feed expiry";
  buttons();
}
function choose(item, open, reveal = false) {
  if (open && item.canOpen) chrome.tabs.create({url:article(item.url,item.sharedAt).href}).catch(() => notify("Could not open that article."));
  else if (open) notify("Desk links are preview only.");
  selected = item;
  showStory();
  feed.querySelector("[aria-current]")?.removeAttribute("aria-current");
  if (reveal) while (rendered <= rows.indexOf(item) && rendered < rows.length) appendRows();
  const row = feed.querySelector('[data-id="'+item.id+'"]');
  row?.setAttribute("aria-current","true");
  if (reveal) row?.scrollIntoView({block:"nearest"});
}
function appendRows() {
  const next = rows.slice(rendered,rendered+60);
  for (const item of next) {
    const box = node("div","row");
    box.dataset.id = item.id;
    if (item === selected) box.setAttribute("aria-current","true");
    const link = node("button","open");
    link.title = item.canOpen ? "Open in a new tab · " + new URL(item.url).hostname : "Preview desk entry";
    const info = node("span","meta");
    credit(info,item);
    link.append(info,node("span","headline",item.title));
    link.onclick = () => choose(item,true);
    const preview = node("button","preview");
    control(preview,"Preview · " + item.title,"next");
    preview.onclick = () => choose(item,false);
    box.append(link,preview);
    feed.append(box);
  }
  rendered += next.length;
}
function render(reset = false) {
  const top = reset ? 0 : feed.scrollTop;
  const old = reset ? 0 : rendered;
  // When arrivals prepend rows, keep the top visible headline in place.
  const edge = feed.getBoundingClientRect().top;
  const anchor = top && [...feed.children].find(el => el.getBoundingClientRect().bottom > edge);
  const anchorOffset = anchor && anchor.getBoundingClientRect().top - edge;
  const duration = Number($("#window").value)*3600000;
  const cutoff = Date.now() - duration;
  const inbox = items.filter(i => i.inbox && i.when > cutoff);
  expiresAt = inbox.length ? inbox.at(-1).when + duration : Infinity;
  const kept = items.filter(i => i.saved).sort((a,b) => b.saved-a.saved);
  const groups = {inbox,focus:inbox.filter(i => i.priority || i.ack),kept};
  for (const v of views) {
    v.setAttribute("aria-pressed",v.dataset.view === mode && !thread);
    v.firstElementChild.textContent = groups[v.dataset.view].length;
  }
  const query = $("#query").value.trim().toLowerCase();
  const pool = thread ? items.filter(i => i.thread === thread && (i.saved || (i.inbox && i.when > cutoff)))
    .sort((a,b) => (Date.parse(b.publishedAt)||b.when)-(Date.parse(a.publishedAt)||a.when)) : groups[mode];
  rows = pool.filter(i => !query || [i.title,i.source,i.summary,i.category].some(s => s?.toLowerCase().includes(query)));
  selected = rows.find(i => i.id === selected?.id) || rows[0];
  showStory();
  ticker(rows);
  rendered = 0;
  feed.replaceChildren();
  if (rows.length) {
    const index = anchor ? rows.findIndex(i => i.id === anchor.dataset.id) : -1;
    const needed = Math.max(old,index+20);
    do { appendRows(); } while (rendered < Math.min(needed,rows.length));
    feed.scrollTop = index < 0 ? top :
      feed.scrollTop + feed.children[index].getBoundingClientRect().top - feed.getBoundingClientRect().top - anchorOffset;
  } else feed.append(node("p","",query ? "No matching entries." : thread ? "No other entries in this thread." :
    mode === "kept" ? "Keep an entry to save it here." : mode === "focus" ? "No priority entries in this window." : "No entries in this window."));
}
feed.onscroll = () => {
  if (feed.scrollHeight-feed.clientHeight-feed.scrollTop < 500 && rendered < rows.length) appendRows();
};
function position() {
  return {query:$("#query").value, searching:!$("#query").hidden, top:feed.scrollTop, id:selected?.id, rendered};
}
function restore(view) {
  $("#query").value = view?.query || "";
  $("#query").hidden = !view?.searching;
  $("#find").setAttribute("aria-pressed",!!view?.searching);
  selectId(view?.id);
  rendered = view?.rendered || 0;
  render();
  feed.scrollTop = view?.top || 0;
}
$("#thread").onclick = () => {
  if (!thread) {
    returnTo = position();
    thread = selected.thread;
    $("#query").value = "";
    render(true);
  } else {
    thread = null;
    restore(returnTo);
    returnTo = null;
  }
};
for (const v of views) v.onclick = () => {
  positions.set(mode, returnTo || position());
  thread = returnTo = null;
  mode = v.dataset.view;
  restore(positions.get(mode));
};
$("#window").onchange = () => render(true);
$("#find").onclick = () => {
  const input = $("#query");
  input.hidden = !input.hidden;
  $("#find").setAttribute("aria-pressed",!input.hidden);
  if (!input.hidden) input.focus();
  else { input.value = ""; render(true); }
};
$("#query").oninput = () => render(true);
$("#original").onclick = () => choose(selected,true);
$("#keep").onclick = () => request("keep",selected.id);
$("#trash").onclick = () => {
  target = {id:selected.id,rev};
  $("#subject").textContent = selected.title;
  dialog.showModal();
};
$("#cancel").onclick = cancel;
dialog.oncancel = cancel;
$("#confirm").onclick = () => {
  const current = target;
  cancel();
  if (current?.rev === rev && current.id === selected?.id) request("delete",current.id);
};
$("#undo").onclick = () => { if (undo) request("undo",undo); };
updateMotion();
sync();
