"use strict";

// A file opened explicitly on the device and an Access-protected web origin
// are separate transports. Neither stores reading data in browser storage.
const localFile = location.protocol === "file:";
const signOuts = !localFile && "BroadcastChannel" in window ? new BroadcastChannel("desk-lock") : null;
let unlocked = false, busy = false, epoch = 0, documentData = null, dirty = false;
const libraryAction = $("#libraryAction");
const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
const base = "/api/v1/";
function calendarDate(raw) {
  return dateLabel(dateOnly.test(raw) ? raw+"T12:00:00" : raw);
}
function dateCredit(item) {
  const raw = item.publishedAt;
  if (!raw) return (item.inbox ? "Received " : "Saved ") + dateLabel(item.when);
  return "Published " + calendarDate(raw);
}
function articleLink(raw) {
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password || url.port ||
      !/\.[a-z]{2,}$/i.test(url.hostname) || /\.(internal|local|localhost|test|invalid|home\.arpa)$/i.test(url.hostname)) {
    throw new Error("Invalid article address");
  }
  return url.href;
}
function normalize(doc) {
  if (doc.version !== 1 || !Number.isSafeInteger(doc.revision) || doc.revision<0 || !Array.isArray(doc.items))
    throw new Error("Invalid shelf");
  const ids = new Set(), urls = new Set();
  return doc.items.map(row => {
    const url = articleLink(row.url);
    if (!/^[a-f0-9]{64}$/.test(row.id) || typeof row.id!=="string" || ids.has(row.id) || urls.has(url) ||
        ![row.source,row.title,row.summary,row.provenance].every(s => typeof s==="string" && s.trim()) ||
        typeof row.inbox!=="boolean" || typeof (row.note ?? "")!=="string" ||
        ![row.receivedAt].every(d=>typeof d==="string" && Number.isFinite(Date.parse(d))) ||
        ![row.keptAt,row.publishedAt,row.collectedAt].every(d=>d===null || (typeof d==="string" && Number.isFinite(Date.parse(d))))) {
      throw new Error("Invalid shelf item");
    }
    ids.add(row.id);
    urls.add(url);
    const category = typeof row.category==="string" ? row.category : "Technology";
    const key = row.source === "Hacker News" ? "hn" : category === "Security" ? "shield" :
      category === "Cloud" ? "cloud" : category === "AI" ? "orbit" : row.inbox ? "code" : "signal";
    return {id:row.id, source:row.source, title:row.title, summary:row.summary, provenance:row.provenance,
      icon:key, url, category, collectedAt:row.collectedAt, publishedAt:row.publishedAt, savedAt:Date.parse(row.keptAt),
      when:Date.parse(row.inbox ? row.receivedAt : row.keptAt || row.receivedAt),
      inbox:row.inbox, note:row.note || "", urgent:row.priority===true, ack:row.ack===true,
      discussionUrl:row.discussionUrl ? articleLink(row.discussionUrl) : null};
  }).sort((a,b)=>b.when-a.when);
}
function shortcuts(links, labels={}) {
  const list = $("#destinations");
  const direct = $("#nativeSearch");
  $("#searchName").textContent = labels.search || "AI search";
  direct.title = labels.hint || "Open the search app in a new tab";
  direct.hidden = true;
  direct.removeAttribute("href");
  list.replaceChildren();
  for (const [key, label, hint] of [
    ["search",labels.search || "AI search",labels.hint || "Open native search"],
    ["requests",labels.requests || "Requests","Open requests"],
    ["tasks","To-do list","Open inbox"],
    ["knowledge","Knowledge base","Open the collection in its own app"],
    ["agents","Agent threads","Choose an agent in the original app"]
  ]) {
    const raw = links[key];
    const safe = typeof raw === "string" && (
      /^https:\/\/(?:[a-z0-9-]+\.)+[a-z]{2,}\/[a-zA-Z0-9/_#.-]*$/.test(raw) ||
      (key === "knowledge" && /^obsidian:\/\/open\?vault=[a-zA-Z0-9%_.-]+&file=[a-zA-Z0-9%_./-]+$/.test(raw)));
    const option = document.createElement(safe ? "a" : "div");
    option.innerHTML = "<span>" + escapeText(label) + "<small>" + escapeText(safe ? hint : "Unavailable") + "</small></span>";
    if (safe) {
      option.href = raw;
      option.target = "_blank";
      option.rel = "noopener noreferrer";
      option.insertAdjacentHTML("beforeend",icon("open"));
      if (key === "search") {
        direct.href = raw;
        direct.hidden = false;
      }
    }
    list.append(option);
  }
}
$("#apps").onclick=()=>$("#shortcuts").showModal();
function displayShelf(doc) {
  const parsed = normalize(doc);
  shortcuts(doc.destinations ?? {},doc.labels ?? {});
  documentData = doc;
  catalog = parsed;
  kept = Object.fromEntries(parsed.filter(row=>Number.isFinite(row.savedAt)).map(row=>[row.id,row]));
  document.body.classList.toggle("locked", !localFile && (document.hidden || pendingCheck));
  unlocked = true;
  tickerKey = null;
  tickerOffset = 0;
  update();
  clock();
  libraryAction.innerHTML = localFile ? icon("send") + (dirty?"Save changes":"Export shelf") : icon("radio")+"Refresh";
}
// A connection failure is not a logout. Never replay an uncertain write.
let retryTimer, attempts = 0, suspended = false, checkedOnce = false;
let pendingCheck = false, verifying = false, resumeAt = null, uncertain = false;
const ajax = {"X-Requested-With":"XMLHttpRequest", Accept:"application/json"};
function checkAccess(response) {
  if (response.status===401 || response.type==="opaqueredirect") throw new Error("authentication");
  if (response.status===403) throw new Error("denied");
}
async function call(path, data) {
  const response = await fetch(base+path, {
    method:data?"POST":"GET", credentials:"same-origin", redirect:"manual", cache:"no-store", signal:AbortSignal.timeout(15000),
    headers:data ? {...ajax,"Content-Type":"application/json"} : ajax,
    body:data ? JSON.stringify(data) : undefined
  });
  checkAccess(response);
  if (response.status===410) throw new Error("expired");
  if (response.status===409) throw new Error("conflict");
  if (!response.ok || !response.headers.get("Content-Type")?.startsWith("application/json"))
    throw new Error("Unavailable");
  return response.json();
}
function stopRecovery() {
  clearTimeout(retryTimer);
  resumeAt = null;
  suspended = true;
  checkedOnce = pendingCheck = uncertain = false;
}
function manualLock(message) {
  stopRecovery();
  lock(message);
  $("#unlock").textContent = "Sign in again";
}
function interrupted(error, write=false) {
  if (suspended || localFile) return;
  const reason = error?.message;
  if (reason==="authentication" || reason==="denied") {
    const renew = checkedOnce && reason==="authentication" && !document.hidden;
    manualLock(reason==="denied" ? "Access denied. Check your Google profile." :
      "Your session needs verification. Continue with Google.");
    // One normal navigation lets Access use existing SSO. A newly loaded page
    // cannot loop because it must receive an authorized shelf before renewing.
    if (renew) location.replace("./");
    return;
  }
  if (unlocked) {
    if (!document.body.classList.contains("locked")) snapshot();
    const {tab,id,top,article} = here();
    resumeAt = {mode:state.mode, tab, id, top, article, reading:document.body.classList.contains("reading")};
  }
  uncertain ||= write;
  lock(navigator.onLine ? "Connection interrupted. Reconnecting automatically…" :
    "Offline. Your desk will reopen when the connection returns.");
  $("#unlock").textContent = "Retry now";
  clearTimeout(retryTimer);
  if (navigator.onLine && !document.hidden) {
    retryTimer = setTimeout(refresh, Math.min(30000,1000 * 2**Math.min(5,attempts++)));
  }
}
function finishRequest(ticket) {
  if (ticket!==epoch) return;
  busy = false;
  if (pendingCheck && !document.hidden && !suspended) {
    pendingCheck = false;
    queueMicrotask(refresh);
  }
}
function checkAgain() {
  if (suspended || document.hidden) return;
  if (busy) pendingCheck = true;
  else refresh();
}
function lock(message) {
  epoch++;
  pendingCheck = verifying = false;
  document.body.classList.add("locked");
  document.body.classList.remove("reading");
  unlocked = busy = dirty = false;
  documentData = active = noteFor = editTarget = tickerKey = null;
  finishUndo();
  live = []; rows = []; catalog = []; kept = Object.create(null);
  state = fresh();
  all("dialog[open]").forEach(dialog=>dialog.close());
  all("input[type=search],textarea,#pick").forEach(el=>el.value="");
  for (const part of ["#reader","#feed","#track","#tabs","#toast","#sourceList","#noteStory","#deleteStory"]) $(part).replaceChildren();
  shortcuts({});
  $("#destinations").replaceChildren();
  $("#filter").title = "Filter sources";
  $("#gateMessage").textContent = message;
  $("#unlock").hidden = false;
}
async function refresh() {
  if (localFile || suspended || busy || document.hidden) return;
  clearTimeout(retryTimer);
  busy = verifying = true;
  pendingCheck = false;
  const ticket = epoch;
  try {
    if (unlocked) {
      const info = await call("revision");
      if (ticket !== epoch || pendingCheck) return;
      if (info.revision === documentData.revision) {
        if (!document.body.classList.contains("locked")) return;
        document.body.classList.toggle("locked", document.hidden);
        feed.scrollTop = here().top;
        reader.scrollTop = here().article;
        return;
      }
    }
    const doc = await call("shelf");
    if (ticket !== epoch || pendingCheck) return;
    if (unlocked && !document.body.classList.contains("locked")) snapshot();
    if (resumeAt) {
      const {mode,reading,...position} = resumeAt;
      state.mode = mode;
      Object.assign(here(),position);
      document.body.classList.toggle("reading",reading);
    }
    displayShelf(doc);
    resumeAt = null;
    attempts = 0;
    checkedOnce = true;
    if (uncertain) toast("Reconnected. Check your last change before trying it again.");
    uncertain = false;
  } catch (error) {
    if (ticket===epoch) interrupted(error);
  } finally {
    if (ticket===epoch) verifying = false;
    finishRequest(ticket);
  }
}
async function changeKeep(id, retain, note) {
  if (!unlocked) return;
  if (busy) return editWarning("The desk is updating. Please try again shortly.");
  const ticket = epoch;
  busy = true;
  try {
    const revision = documentData.revision;
    let next;
    if (localFile) {
      next = structuredClone(documentData);
      const row = next.items.find(s=>s.id===id);
      row.keptAt = retain ? row.keptAt || new Date().toISOString() : null;
      row.note = retain ? note : "";
      if (!retain && !row.inbox) next.items = next.items.filter(s=>s.id!==id);
      next.revision++;
      dirty = true;
    } else {
      next = await call("keep",{revision,id,kept:retain,note:retain?note:""});
    }
    if (ticket !== epoch) return;
    if (!document.body.classList.contains("locked")) snapshot();
    displayShelf(next);
    toast(localFile ? "Changed in memory. Save changes to keep a local copy." : retain ? "Saved to your private shelf." : "Removed from Kept.");
    return true;
  } catch (err) {
    if (ticket !== epoch) return;
    if (err.message==="conflict") {
      editWarning("The shelf changed elsewhere. Copy any draft, close this dialog and refresh.");
    } else interrupted(err,true);
  } finally {
    finishRequest(ticket);
  }
}
function editWarning(message) {
  const box = $("dialog[open]");
  if (!box) return toast(message);
  const warning = box.querySelector(".warning") || document.createElement("p");
  warning.className = "warning";
  warning.setAttribute("role","alert");
  warning.textContent = message;
  box.append(warning);
}
let undoTimer, undoItem = null;
function finishUndo() {
  clearTimeout(undoTimer);
  undoItem = null;
  $("#undoBar").hidden = true;
}
async function changeDelete(id, deleted) {
  if (!unlocked) return;
  if (busy) return editWarning("The desk is updating. Please try again shortly.");
  const ticket = epoch;
  busy = true;
  try {
    let next;
    const previous = documentData.items.find(row=>row.id===id);
    if (localFile) {
      next = structuredClone(documentData);
      next.deleted ??= {};
      if (deleted) {
        if (!previous) return;
        next.deleted[id] = {at:new Date().toISOString()};
        next.items = next.items.filter(row=>row.id!==id);
      } else {
        if (!undoItem || undoItem.id!==id || Date.now() >= undoItem.until) return finishUndo();
        delete next.deleted[id];
        next.items.splice(undoItem.index,0,undoItem.row);
      }
      next.revision++;
      dirty = true;
    } else {
      next = await call("delete",{revision:documentData.revision,id,deleted});
    }
    if (ticket!==epoch) return;
    finishUndo();
    if (deleted) {
      state.read = state.read.filter(key=>key!==id);
      state.ack = state.ack.filter(key=>key!==id);
      undoItem={id,index:documentData.items.indexOf(previous),row:localFile?previous:null,until:Date.now()+30000};
      $("#undoBar").hidden = false;
      undoTimer = setTimeout(finishUndo,30000);
    } else toast("Restored to StarRadar.");
    if (!document.body.classList.contains("locked")) snapshot();
    displayShelf(next);
    return true;
  } catch (err) {
    if (ticket!==epoch) return;
    if (err.message==="conflict") editWarning("The shelf changed. Refresh before trying again.");
    else if (err.message==="expired") { finishUndo(); toast("The 30-second undo period ended."); }
    else interrupted(err,true);
  } finally {
    finishRequest(ticket);
  }
}
$("#undoDelete").onclick=()=>{ if (undoItem) changeDelete(undoItem.id,false); };
function downloadShelf() {
  if (!localFile || !unlocked) return;
  const blob = new Blob([JSON.stringify(documentData,null,2)], {type:"application/json"});
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "reading-shelf.json";
  link.click();
  dirty = false;
  libraryAction.innerHTML = icon("send") + "Export shelf";
  setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  toast("Check your downloads and keep the exported file private.");
}
function signOut() {
  if (localFile && dirty && !confirm("Close the shelf? Only changes in a downloaded copy will remain.")) return;
  if (!localFile) {
    if (!confirm("Sign out of Cloudflare Access? This also signs you out of other apps in this Access account.")) return;
    stopRecovery();
  }
  lock(localFile?"Choose your local shelf file to open it again.":"Signed out.");
  if (!localFile) {
    signOuts?.postMessage("lock");
    location.replace("/cdn-cgi/access/logout");
  }
}
$("#logout").onclick = $("#lockDesk").onclick = signOut;
$("#pick").onchange = async event => {
  const file = event.target.files[0];
  if (!localFile || !file) return;
  const ticket=epoch;
  try {
    const doc=JSON.parse(await file.text());
    if (ticket===epoch) displayShelf(doc);
  } catch { lock("Could not read that shelf. Select a valid version 1 JSON file."); }
  event.target.value="";
};
$("#unlock").hidden=false;
if (localFile) {
  addEventListener("beforeunload",event=>{
    if (dirty) { event.preventDefault(); event.returnValue = true; }
  });
  addEventListener("pagehide",()=>lock("Choose your shelf file to reopen it."));
  $("#kind").textContent="Local file";
  $("#gateMessage").textContent="Open your private reading shelf. The file stays on this device.";
  $("#unlock").textContent="Open shelf file";
  $("#unlock").onclick=()=>$("#pick").click();
  $("#logout").title=$("#lockDesk").textContent="Close shelf";
  $("#logout").setAttribute("aria-label","Close shelf");
  $("#privacyInfo").textContent="Local file mode. Choose Export shelf or Save changes to download a private copy. Open that copy next time. No upload or browser storage.";
  libraryAction.onclick=downloadShelf;
} else {
  $("#privacyInfo").textContent="Refresh checks configured sources on demand. Keep and notes are saved on the private server. Reading position and filters stay in memory. Sign out to clear this view.";
  $("#unlock").textContent="Retry now";
  $("#unlock").onclick=()=>suspended ? location.reload() : checkAgain();
  libraryAction.title="Check configured sources and update the private shelf";
  libraryAction.onclick=async()=>{
    if (!unlocked || libraryAction.disabled) return;
    const ticket = epoch;
    libraryAction.disabled = true;
    libraryAction.textContent = "Checking…";
    const previous = new Set(catalog.map(s=>s.id));
    try {
      const resp=await fetch(base+"refresh",{method:"POST",headers:{...ajax,"X-Desk-Refresh":"1"},
        cache:"no-store",credentials:"same-origin",redirect:"manual",signal:AbortSignal.timeout(120000)});
      if (ticket!==epoch) return;
      checkAccess(resp);
      if (resp.status===409) return toast("A refresh is already running.");
      if (resp.status===503) return toast("Sources unavailable. Showing the last saved shelf.");
      if (!resp.ok) throw new Error();
      await resp.json();
      await refresh();
      if (ticket!==epoch) return;
      const added=catalog.filter(s=>!previous.has(s.id)).length;
      toast(added ? added+" new items. Open All to see them." : "Checked sources. No new items.");
    } catch (error) {
      if (ticket===epoch) interrupted(error);
    } finally {
      libraryAction.disabled=false;
      libraryAction.innerHTML=icon("radio")+"Refresh";
    }
  };
  if (signOuts) signOuts.onmessage=()=>manualLock("Signed out in another window.");
  addEventListener("offline",()=>interrupted(null,busy && !verifying));
  addEventListener("online",checkAgain);
  addEventListener("pagehide",()=>{
    clearTimeout(retryTimer);
    if (!suspended) lock("Checking your private desk…");
  });
  addEventListener("pageshow",e=>{ if (e.persisted) checkAgain(); });
  document.addEventListener("visibilitychange",()=>{
    if (suspended) return;
    if (document.hidden) {
      clearTimeout(retryTimer);
      if (unlocked && !document.body.classList.contains("locked")) {
        snapshot();
        document.body.classList.add("locked");
        $("#gateMessage").textContent="Checking your private desk…";
      }
    } else checkAgain();
  });
  if (location.protocol === "https:" && "serviceWorker" in navigator)
    navigator.serviceWorker.register("./sw.js",{scope:"./",updateViaCache:"none"}).catch(()=>{});
  setInterval(()=>{ if (unlocked && !document.hidden && !busy) refresh(); },60000);
  refresh();
}
