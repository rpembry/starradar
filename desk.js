"use strict";
const $ = selector => document.querySelector(selector);
const all = selector => [...document.querySelectorAll(selector)];
let toastTimer;
function toast(message) {
  clearTimeout(toastTimer);
  $("#toast").textContent = message;
  toastTimer = setTimeout(() => $("#toast").textContent = "", 3700);
}
const prefs = {expiry:48, reduced:false, paused:false};
let kept = Object.create(null);
const view = () => ({tab:"all", id:null, top:0, article:0, query:"", source:"", searching:false});
function fresh() {
  return {mode:"full", full:view(), focus:view(), read:[], ack:[]};
}
let state = fresh();
const here = () => state[state.mode];
const focusMode = () => state.mode === "focus";
const seen = story => state.read.includes(story.id);
const confirmed = story => state.ack.includes(story.id);
const waiting = story => story.ack && !confirmed(story);
const priority = story => waiting(story) || (story.urgent && !confirmed(story));
const alertItem = story => story.urgent || story.ack;
const feed = $("#feed");
const reader = $("#reader");
const motion = matchMedia("(prefers-reduced-motion: reduce)");
const small = matchMedia("(max-width: 800px)");
let catalog = [];
let live = [], rows = [], threads = [], active, tickerKey, noteFor, editTarget;
let rendered = 0;
function rememberEdit() {
  editTarget = {id: active.id, revision: documentData.revision};
}
function currentFeed() {
  const cutoff = Date.now() - prefs.expiry * 3600000;
  return catalog.filter(item => item.inbox && item.when > cutoff);
}
function age(when) {
  const mins = Math.floor((Date.now() - when) / 60000);
  return mins < 1 ? "now" : mins < 60 ? mins+"m" : mins < 1440 ? Math.floor(mins/60)+"h" : Math.floor(mins/1440)+"d";
}
function clock() {
  const now = new Date();
  $("#clock").innerHTML = `<span>${now.toLocaleDateString("en-US",{weekday:"short",month:"short",day:"numeric"})}</span> ${timeLabel(now)}`;
  all("[data-when]").forEach(el => el.textContent = age(Number(el.dataset.when)));
}
function snapshot() {
  here().top = feed.scrollTop;
  here().article = reader.scrollTop;
}
function flag(story) {
  if (confirmed(story)) return '<span class="flag done">Acknowledged</span>';
  if (waiting(story)) return '<span class="flag red">Ack required</span>';
  if (story.urgent) return '<span class="flag red">Priority</span>';
  return "";
}
function orderedKept() {
  return catalog.filter(item => kept[item.id]).sort((a,b) => b.savedAt-a.savedAt);
}
function matches(story) {
  const v = here();
  if (v.source && v.source !== story.source) return false;
  const query = v.query.trim().toLowerCase();
  return !query || [story.title,story.source,story.category,story.provenance,story.summary,story.sourceRevision,story.entryType,story.threadId]
    .some(field => field && field.toLowerCase().includes(query));
}
const threaded = () => here().tab === "threads";
const threadDate = s => s.publishedAt ? Date.parse(s.publishedAt) : s.when;
const threadKey = s => JSON.stringify([s.source.toLowerCase(),s.threadId]);
function groupThreads() {
  // Include older saves for context, without retaining anything past its ordinary lifetime.
  const groups = new Map();
  const members = live.filter(s => s.threadId);
  const included = new Set(members.map(s => s.id));
  for (const s of Object.values(kept)) if (s.threadId && !included.has(s.id)) members.push(s);
  members.sort((a,b) => threadDate(b)-threadDate(a) || b.when-a.when);
  for (const s of members) {
    const key = threadKey(s);
    if (!groups.has(key)) {
      let label = s.threadId;
      if (s.entryType === "project_update") {
        const divider = s.title.lastIndexOf(" · ");
        label = divider > 0 ? s.title.slice(0,divider) : s.threadId.replaceAll("-"," ").replace(/^./, c => c.toUpperCase());
      }
      groups.set(key,{key,label,head:s,items:[]});
    }
    groups.get(key).items.push(s);
  }
  // Find a matching revision, then show it in the context of the whole thread.
  const found = [];
  for (const group of groups.values()) {
    group.match = group.items.find(matches);
    if (group.match) found.push(group);
  }
  return found;
}
const selectedGroup = () => active && threads.find(group => group.key === threadKey(active));
const feedRows = () => threaded() ? threads : rows;
const entryCount = n => n === 1 ? "1 entry" : n+" entries";
function renderList() {
  const v = here();
  const base = (focusMode() ? live.filter(priority) : live).filter(matches);
  const groups = focusMode() ? [] : groupThreads();
  const tabs = focusMode() ? [
    ["all","Priority",base], ["ack","Needs ack",base.filter(waiting)], ["urgent","Advisories",base.filter(s => s.urgent)]
  ] : [
    ["all","All",base], ["unread","Unread",base.filter(s => !seen(s) || s.id===v.id)],
    ["alerts","Priority",base.filter(alertItem)], ["threads","Threads",groups], ["kept","Kept",orderedKept().filter(matches)]
  ];
  const prior = active;
  threads = threaded() ? groups : [];
  rows = threaded() ? threads.flatMap(group => group.items) : tabs.find(tab => tab[0] === v.tab)[2];
  active = rows.find(item => item.id === v.id);
  if (!active && threaded() && prior?.id === v.id && prior.threadId) {
    active = threads.find(group => group.key === threadKey(prior))?.match;
  }
  active ??= threads[0]?.match || rows[0];
  if (v.id !== active?.id) { v.article = 0; v.top = 0; }
  v.id = active?.id ?? null;
  const inView = !small.matches || document.body.classList.contains("reading");
  if (active && inView && !seen(active) && state.markedUnread !== active.id) state.read.push(active.id);
  $("#tabs").innerHTML = tabs.map(([key,name,list]) => {
    const count = key === "unread" ? list.filter(s => !seen(s)).length : list.length;
    return `<button data-tab="${key}" aria-pressed="${key===v.tab}">${key==="kept"?icon("bookmark"):""}${name}${key==="all" || key==="unread" || key==="threads" || key==="kept" || (focusMode() && key==="ack") ? `<span>${count}</span>` : ""}</button>`;
  }).join("");
  $("#heading").textContent = focusMode() ? "Focus" : "Inbox";
  $("#finder").hidden = !v.searching;
  $("#query").value = v.query;
  $("#filter").setAttribute("aria-pressed", Boolean(v.source));
  $("#filter").title = v.source ? "Showing " + v.source : "Filter sources";
  $("#full").setAttribute("aria-pressed", !focusMode());
  $("#focus").setAttribute("aria-pressed", focusMode());
  const list = feedRows();
  const selected = threaded() ? selectedGroup() : active;
  rendered = Math.min(list.length, Math.max(60, list.indexOf(selected)+30, Math.ceil(v.top / 60)+35));
  feed.innerHTML = listMarkup(list.slice(0,rendered)) || emptyList(v);
  feed.scrollTop = v.top;
  $("#window").textContent = (prefs.expiry===168 ? "7d" : prefs.expiry+"h")+" window";
}
function threadRow(group) {
  const {head,match,items,label} = group;
  const unread = items.filter(s => !seen(s)).length;
  const current = group.key === threadKey(active);
  return `<button class="row threadRow ${unread?"":"read"}" aria-current="${current}" data-id="${match.id}">
    <span class="dot" aria-hidden="true"></span>${mark(head.icon)}
    <span class="rowCopy">
      <span class="rowTop"><span class="source">${escapeText(head.source)}</span>
        <time data-when="${threadDate(head)}">${age(threadDate(head))}</time>
      </span>
      <span class="headline">${escapeText(label)}</span>
      <span class="excerpt">${escapeText(match.entryType==="project_update"?match.summary:match.title)}</span>
      <span class="threadMeta">${icon("thread")}${entryCount(items.length)}${unread?`<b>${unread} unread</b>`:""}</span>
    </span>
  </button>`;
}
function listMarkup(subset) {
  if (threaded()) return subset.map(threadRow).join("");
  const v = here();
  return subset.map(s => `<button class="row ${seen(s)?"read":""}" aria-current="${v.id === s.id}" data-id="${s.id}">
    <span class="dot" aria-label="${seen(s)?"Read":"Unread"}"></span>
    ${mark(s.icon)}
    <span class="rowCopy">
      <span class="rowTop"><span class="source">${escapeText(s.source)}</span>
        ${flag(s)}${kept[s.id]?icon("bookmark"):""}
        <time data-when="${s.when}">${age(s.when)}</time>
      </span>
      <span class="headline">${escapeText(s.title)}</span>
    </span>
  </button>`).join("");
}
feed.addEventListener("scroll",()=>{
  const list = feedRows();
  if (rendered >= list.length || feed.scrollHeight-feed.clientHeight-feed.scrollTop>900) return;
  feed.insertAdjacentHTML("beforeend",listMarkup(list.slice(rendered,rendered+60)));
  rendered=Math.min(rendered+60,list.length);
});
function emptyList(v) {
  if (threaded() && !v.query && !v.source) return `<div class="empty">${icon("thread")}<h3>No threads yet</h3>
    <p>Project updates and entries that share a thread will appear here. Keep an entry to see it after the feed window closes.</p></div>`;
  return `<div class="empty">${icon(v.tab==="kept"?"bookmark":"check")}<h3>${v.source || v.query ? "No matches" : v.tab==="kept"?"No kept stories":v.tab==="unread"?"All caught up":"Nothing pending"}</h3>
    <p>${v.source || v.query ? '<button class="secondary" id="clear">Clear filters</button>' : v.tab==="kept"?"Choose Keep in the reader to save a story beyond the feed window." : focusMode() ? "No priority items in this window. Private notifications are disconnected." : "Refresh your sources or choose a longer window."}</p></div>`;
}
function revisionCredit(revision) {
  if (!revision) return "";
  const label = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(revision) ? revision.slice(0,8) : revision;
  return ` · Revision <code title="${escapeText(revision)}">${escapeText(label)}</code>`;
}
function timeline(group) {
  if (!group || group.items.length < 2) return "";
  return `<section class="timeline" aria-label="Thread entries">
    <h3>In this thread <span>Newest first</span></h3>
    ${group.items.map(s => `<button data-entry="${s.id}" aria-current="${s===active}" class="${seen(s)?"read":""}">
      <span class="timelineText">
        <strong>${escapeText(s.title)}</strong>
        ${s===active?"":`<span class="excerpt">${escapeText(s.summary)}</span>`}
      </span>
      ${kept[s.id]?icon("bookmark"):""}
      <time>${dateLabel(threadDate(s))} · ${timeLabel(threadDate(s))}</time>
      ${seen(s)?"":'<span class="unreadTag">Unread</span>'}
    </button>`).join("")}
  </section>`;
}
function showStory() {
  const s = active;
  if (!s) {
    document.body.classList.remove("reading");
    reader.innerHTML = `<div class="empty"><img src="radar.svg" width="58" alt=""><h2>${here().tab==="kept" ? "Your reading shelf" : "No selection"}</h2>
      <p>${here().tab==="kept" ? "Keep a story to retain it beyond the rolling window." : "Choose another view or change the rolling window in settings."}</p>
      <button id="return" class="secondary">Back to inbox</button></div>`;
    return;
  }
  const group = selectedGroup();
  const saved = kept[s.id];
  const at = rows.indexOf(s);
  const project = s.entryType === "project_update";
  const message = s.entryType === "message";
  const caption = s.category === "Link" ? "Shared link" : project ? "Project update" : message ? "Message" : "Summary";
  const action = s.url.startsWith("http:") ? "Open HTTP link" : project ? "Open update" : message ? "Open link" : "Open original";
  reader.innerHTML = `<article>
    <div class="storyTop">
      <button id="back" class="ghost" aria-label="Back to inbox">${icon("back")}</button>
      ${mark(s.icon)}
      <div class="credit"><strong>${escapeText(s.source)}</strong><span class="sep">·</span>
        <time>${dateCredit(s)}</time></div>
      ${s.category === caption ? "" : `<span class="category">${escapeText(s.category)}</span>`}
      <div class="paging">
        <span>${at+1} <em>/</em> ${rows.length}</span>
        <button class="ghost" aria-label="Previous item" title="Previous item (↑)" id="prev" ${at===0?"disabled":""}>${icon("prev")}</button>
        <button class="ghost" aria-label="Next item" title="Next item (↓)" id="next" ${at===rows.length-1?"disabled":""}>${icon("next")}</button>
      </div>
    </div>
    ${group?`<div class="threadTitle">${icon("thread")}<strong>${escapeText(group.label)}</strong><span>${entryCount(group.items.length)}</span></div>`:""}
    <h1>${escapeText(s.title)}</h1>
    ${group?"":artwork(s)}
    <div class="brief">
      <div class="caption">${icon(project ? "aurora" : message ? "radio" : "spark")} ${caption} ${flag(s)}</div>
      <p>${escapeText(s.summary)}</p>
      <div class="byline">${escapeText(s.provenance)}${revisionCredit(s.sourceRevision)} · ${s.inbox ? (s.collectedAt ? "Collected "+calendarDate(s.collectedAt) : "Collection date unknown") : "Saved "+dateLabel(s.savedAt)}${s.discussionUrl ? ' · <a href="'+escapeText(s.discussionUrl)+'" target="_blank" rel="noopener noreferrer">Discussion ↗</a>' : ""}</div>
    </div>
    <div class="actions">
      ${waiting(s)?`<button class="primary" id="ack">${icon("check")}Acknowledge</button>`:""}
      <a class="${waiting(s)?"secondary":"primary"}" id="open" href="${escapeText(s.url)}" target="_blank" rel="noopener noreferrer" title="Open source in a new tab (Enter)">${action} ${icon("open")}</a>
      <button class="secondary" id="keep" aria-pressed="${!!saved}" title="Keep title, source, summary and note beyond feed expiry (K)">${icon("bookmark")}${saved?"Kept":"Keep"}</button>
      <button class="plain" id="note">${icon("note")}${saved?.note?"Edit note":"Add note"}</button>
      ${saved?`<button class="plain" id="export" title="Preview a knowledge base handoff">${icon("send")}Handoff</button>`:""}
      ${!group && !focusMode() && s.threadId?`<button class="secondary" id="openThread">${icon("thread")}View thread</button>`:""}
      <button class="ghost" id="delete" title="Delete from StarRadar" aria-label="Delete from StarRadar">${icon("trash")}</button>
      <button class="ghost" id="toggleRead" aria-label="Mark as ${seen(s)?"unread":"read"}" title="Mark as ${seen(s)?"unread":"read"}">${icon(seen(s)?"unread":"check")}</button>
    </div>
    ${saved?.note ? `<div class="savedNote"><b>My note</b><p>${escapeText(saved.note)}</p></div>` : ""}
    ${timeline(group)}
  </article>`;
  reader.scrollTop = here().article;
}
function motionState() {
  const reduced = prefs.reduced || motion.matches;
  document.body.classList.toggle("reduced", reduced);
  $("#reduced").checked = reduced;
  $("#reduced").disabled = motion.matches;
  $("#reduceHint").textContent = motion.matches ? "Your system preference has stopped motion. Scroll the headlines sideways." : "Scroll the ticker sideways when motion is reduced. System motion preferences also apply.";
  $("#pause").setAttribute("aria-pressed", prefs.paused || reduced);
  $("#pause").disabled = reduced;
  $("#pause").title = reduced ? "Reduced motion enabled" : prefs.paused ? "Resume ticker (Space)" : "Pause ticker (Space)";
  $("#pause").setAttribute("aria-label", $("#pause").title);
  $("#pause").innerHTML = icon(prefs.paused || reduced ? "play" : "pause");
  $("#track").classList.toggle("paused", prefs.paused);
  $("#belt").scrollLeft = 0;
}
let tickerOffset = 0;
$("#track").addEventListener("animationiteration",()=>{
  const size = (focusMode() ? live.filter(priority) : live).length;
  if (size<=24) return;
  tickerOffset = tickerOffset+24<size ? tickerOffset+24 : 0;
  renderTicker();
});
function renderTicker() {
  const pool = focusMode() ? live.filter(priority) : live;
  if (tickerOffset >= pool.length) tickerOffset = 0;
  const items = pool.slice(tickerOffset, tickerOffset+24);
  const key = items.map(item => item.id).join("|");
  if (key === tickerKey) return;
  tickerKey = key;
  const track = $("#track");
  if (!items.length) {
    track.innerHTML = "<span>No new headlines</span>";
    track.style.animation = "none";
    return;
  }
  // Two equal runs allow a seamless loop. Only the original is keyboard navigable.
  const run = clone => items.map(s => `<button data-id="${s.id}" ${clone?'tabindex="-1" aria-hidden="true"':""}>${escapeText(s.title)}</button>`).join("");
  track.style.animation = "none";
  track.innerHTML = `<div>${run(false)}</div>`;
  const group = track.firstElementChild;
  const extra = Math.ceil($("#belt").clientWidth / Math.max(1,group.offsetWidth)) - 1;
  const repeats = run(true).repeat(Math.max(0,extra));
  group.insertAdjacentHTML("beforeend",repeats);
  track.insertAdjacentHTML("beforeend",`<div aria-hidden="true">${run(true)}${repeats}</div>`);
  const width = track.firstElementChild.offsetWidth;
  track.style.setProperty("--speed", Math.max(15,width/44)+"s");
  track.style.animation = "";
  motionState();
}
function update() {
  live = currentFeed();
  renderList();
  showStory();
  renderTicker();
}
function choose(id, reveal=false) {
  if (!rows.some(s => s.id === id)) return;
  snapshot();
  state.markedUnread = null;
  here().id = id;
  here().article = 0;
  document.body.classList.add("reading");
  update();
  if (reveal) $('.row[aria-current="true"]')?.scrollIntoView({block:"nearest"});
  snapshot();
}
function changeMode(mode) {
  snapshot();
  state.mode = mode;
  document.body.classList.remove("reading");
  update();
}
function selectTab(tab, selectedId=null) {
  const v = here();
  snapshot();
  if (tab==="threads" && !threaded()) {
    v.previous = {tab:v.tab, id:v.id, top:v.top, article:v.article, source:v.source, query:v.query};
  }
  const restore = threaded() && v.previous?.tab===tab && v.previous.query===v.query && v.previous.source===v.source;
  Object.assign(v, restore ? v.previous : {tab, id:selectedId, top:0, article:0});
  if (tab!=="threads") delete v.previous;
  document.body.classList.toggle("reading", !!selectedId);
  update();
  if (selectedId) $('.row[aria-current="true"]')?.scrollIntoView({block:"nearest"});
}
function inbox() {
  state.mode = "full";
  state.full = view();
  document.body.classList.remove("reading");
  update();
}
function navigate(step) {
  const target = rows[rows.indexOf(active)+step];
  if (target) choose(target.id, true);
}
function saveItem(item, note="") {
  changeKeep(item.id, true, note);
}
function discard() {
  if (active) changeKeep(active.id, false, "");
}
function toggleKeep() {
  if (!active) return;
  if (!kept[active.id]) saveItem(active);
  else if (kept[active.id].note || !active.inbox) { rememberEdit(); $("#remove").showModal(); }
  else discard();
}
function settings() {
  $("#expiry").value = prefs.expiry;
  $("#preferences").showModal();
}
function togglePause() {
  if ($("#pause").disabled) return;
  prefs.paused = !prefs.paused;
  motionState();
}

all("[data-icon]").forEach(el => el.outerHTML = icon(el.dataset.icon));
all(".close").forEach(el => el.onclick = () => el.closest("dialog").close());
$("#full").onclick = () => changeMode("full");
$("#focus").onclick = () => changeMode("focus");
$("#pause").onclick = togglePause;
$("#settings").onclick = $("#window").onclick = settings;
$("#screen").onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch { toast("Use the browser’s full screen command."); }
};
document.onfullscreenchange = () => {
  const expanded = !!document.fullscreenElement;
  $("#screen").title = expanded ? "Exit full screen" : "Enter full screen";
  $("#screen").setAttribute("aria-label", $("#screen").title);
  $("#screen").innerHTML = icon(expanded ? "shrink" : "expand");
};
$("#expiry").onchange = event => {
  snapshot();
  prefs.expiry = Number(event.target.value);
  update();
};
$("#reduced").onchange = event => {
  prefs.reduced = event.target.checked;
  motionState();
};
motion.addEventListener("change", motionState);
$("#search").onclick = () => {
  here().searching = true;
  $("#finder").hidden = false;
  $("#query").focus();
};
$("#closeSearch").onclick = () => {
  Object.assign(here(), {query:"",searching:false});
  update();
};
$("#query").oninput = event => {
  here().query = event.target.value;
  if (threaded()) here().id = null;
  here().top = 0;
  update();
};
$("#filter").onclick = () => {
  const pool = focusMode() ? live.filter(priority) : [...live,...orderedKept()];
  const names = new Set(pool.filter(s => !threaded() || s.threadId).map(s=>s.source));
  if (here().source) names.add(here().source);
  $("#sourceList").innerHTML = ["", ...names].map(name =>
    `<button data-source="${escapeText(name)}" aria-pressed="${here().source === name}">${escapeText(name||"All sources")}${here().source===name?icon("check"):""}</button>`
  ).join("");
  $("#sources").showModal();
};
$("#sourceList").onclick = e => {
  const btn = e.target.closest("button");
  if (!btn) return;
  Object.assign(here(), {source:btn.dataset.source,top:0});
  $("#sources").close();
  update();
};
$("#tabs").onclick = e => {
  const tab = e.target.closest("[data-tab]");
  if (tab) selectTab(tab.dataset.tab);
};
$("#belt").onclick = e => {
  const btn = e.target.closest("[data-id]");
  if (!btn) return;
  if (!rows.some(s => s.id === btn.dataset.id)) {
    Object.assign(here(), view(), {id:btn.dataset.id});
    update();
  }
  choose(btn.dataset.id,true);
};
feed.onclick = e => {
  if (e.target.id === "clear") {
    Object.assign(here(), {source:"",query:"",searching:false});
    update();
  }
  const el = e.target.closest(".row");
  if (el) choose(el.dataset.id);
};
reader.onclick = e => {
  const button = e.target.closest("button");
  if (!button) return;
  if (button.dataset.entry) {
    choose(button.dataset.entry,true);
    $("#reader h1").setAttribute("tabindex","-1");
    $("#reader h1").focus({preventScroll:true});
    return;
  }
  switch (button.id) {
    case "openThread": selectTab("threads",active.id); break;
    case "back": document.body.classList.remove("reading"); break;
    case "return": inbox(); break;
    case "prev": navigate(-1); break;
    case "next": navigate(1); break;
    case "keep": toggleKeep(); break;
    case "ack":
      if (!waiting(active)) break;
      snapshot();
      state.ack.push(active.id);
      update();
      toast("Acknowledged for this session.");
      break;
    case "toggleRead": {
      const id = active.id;
      if (seen(active)) state.read = state.read.filter(key => key!==id);
      else state.read.push(id);
      state.markedUnread = seen(active) ? null : id;
      if (threaded()) {
        snapshot();
        update();
        toast(seen(active)?"Marked as read.":"Marked as unread.");
        break;
      }
      const current = $('.row[aria-current="true"]');
      current.classList.toggle("read",seen(active));
      current.querySelector(".dot").setAttribute("aria-label", seen(active)?"Read":"Unread");
      const badge = $('[data-tab="unread"] span');
      if (badge) badge.textContent = live.filter(s => !seen(s) && matches(s)).length;
      snapshot();
      showStory();
      toast(seen(active)?"Marked as read.":"Marked as unread.");
      break;
    }
    case "delete":
      rememberEdit();
      $("#deleteStory").textContent = active.title;
      $("#deleteDialog").showModal();
      break;
    case "note":
      rememberEdit();
      noteFor = active;
      $("#noteText").value = kept[active.id]?.note || "";
      $("#noteStory").textContent = active.title;
      $("#noteTitle").textContent = $("#noteText").value ? "Edit note" : "Add note";
      $("#saveNote").textContent = kept[active.id] ? "Save note" : "Keep with note";
      $("#notes").showModal();
      $("#noteText").focus();
      break;
    case "export":
      $("#draft").value = [active.title, active.source,active.url,active.summary,kept[active.id].note].filter(Boolean).join("\n\n");
      $("#copy").textContent = "Copy draft";
      $("#handoff").showModal();
      break;
  }
};
$("#copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText($("#draft").value);
    $("#copy").textContent = "Copied";
  } catch {
    $("#draft").select();
    $("#copy").textContent = "Press Ctrl+C to copy";
  }
};
async function submitEdit(kind) {
  if (!editTarget || !unlocked) return;
  const dialog = $("dialog[open]");
  if (busy || editTarget.revision !== documentData.revision) {
    editWarning(busy ? "The shelf is refreshing. Try again shortly." : "The shelf changed. Copy any draft, close this dialog and reopen the story.");
    return;
  }
  const id = editTarget.id;
  const ok = kind === "delete" ? await changeDelete(id,true) :
    await changeKeep(id, kind==="note",kind==="note" ? $("#noteText").value.trim() : "");
  if (ok) dialog?.close();
}
$("#saveNote").onclick = ()=>submitEdit("note");
$("#confirmRemove").onclick = ()=>submitEdit("remove");
$("#confirmDelete").onclick = ()=>submitEdit("delete");
all("dialog").forEach(dialog=>dialog.addEventListener("close",()=>{
  dialog.querySelector(".warning")?.remove();
  if (["deleteDialog","remove","notes"].includes(dialog.id)) {
    editTarget = noteFor = null;
    $("#noteText").value = $("#noteStory").textContent = $("#deleteStory").textContent = "";
  }
  if (dialog.id==="handoff") $("#draft").value="";
}));
document.addEventListener("keydown", e => {
  if (!unlocked || document.body.classList.contains("locked") || $("dialog[open]") || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target === $("#query")) {
    if (e.key === "Escape") $("#closeSearch").click();
    return;
  }
  if (["Enter"," "].includes(e.key) && e.target.closest("button,a")) return;
  switch (e.key.toLowerCase()) {
    case "arrowup": navigate(-1); break;
    case "arrowdown": navigate(1); break;
    case "f": changeMode(focusMode()?"full":"focus"); break;
    case "k": toggleKeep(); break;
    case " ": togglePause(); break;
    case "/": $("#search").click(); break;
    case "enter":
      if (small.matches && !document.body.classList.contains("reading") && active) choose(active.id);
      else $("#open")?.click();
      break;
    case "escape": document.body.classList.remove("reading"); break;
    default: return;
  }
  e.preventDefault();
});
function tick() {
  if (!unlocked || document.body.classList.contains("locked")) return;
  clock();
  const cutoff = Date.now()-prefs.expiry*3600000;
  if (!$("dialog[open]") && live.some(s => s.when <= cutoff)) {
    snapshot();
    update();
  }
}
motionState();
setInterval(tick, 5000);
