"use strict";
const $ = selector => document.querySelector(selector);
const all = selector => [...document.querySelectorAll(selector)];
const keys = {prefs:"starradar.preferences.v1", kept:"starradar.kept.v1", session:"starradar.desk.v1"};
const load = (key, fallback) => {
  try { return JSON.parse((key === keys.session ? sessionStorage : localStorage).getItem(key)) ?? fallback; }
  catch { return fallback; }
};
let toastTimer;
function toast(message) {
  clearTimeout(toastTimer);
  $("#toast").textContent = message;
  toastTimer = setTimeout(() => $("#toast").textContent = "", 3700);
}
function store(key, value) {
  try {
    (key === keys.session ? sessionStorage : localStorage).setItem(key, JSON.stringify(value));
    return true;
  } catch {
    toast("Browser storage unavailable. Changes only last while this page is open.");
    return false;
  }
}
const prefs = load(keys.prefs, {expiry:48, reduced:false, paused:false});
let kept = load(keys.kept, {});
const view = () => ({tab:"all", id:null, top:0, article:0, query:"", source:"", searching:false});
function fresh() {
  return {start:Date.now(), mode:"full", full:view(), focus:view(), read:["a1", "panels", "diff", "stencil", "keyboard", "robot", "maps"], ack:[], queue:[], added:[], next:0};
}
let state = load(keys.session, fresh());
const save = () => store(keys.session, state);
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
const fixtures = [...stories,...incoming];
let live = [], rows = [], active, tickerKey, noteFor;
function currentFeed() {
  const cutoff = Date.now() - prefs.expiry * 3600000;
  const base = stories.map(s => ({...s, when:state.start - s.age * 60000}));
  const updates = state.added.map(entry => ({...incoming[entry.index], when:entry.when}));
  return [...updates,...base].filter(s => s.when > cutoff);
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
  save();
}
function flag(story) {
  if (confirmed(story)) return '<span class="flag done">Acknowledged</span>';
  if (waiting(story)) return '<span class="flag red">Ack required</span>';
  if (story.urgent) return '<span class="flag red">Urgent</span>';
  return "";
}
function orderedKept() {
  return fixtures.filter(item => kept[item.id]).map(item => {
    const record = kept[item.id];
    return {...item, title:record.title, source:record.source, summary:record.summary,
      when:Number(record.when), savedAt:record.savedAt};
  }).sort((a,b) => b.savedAt-a.savedAt);
}
function matches(story) {
  const v = here();
  return (!v.source || v.source === story.source) &&
    [story.title,story.source,story.category].join(" ").toLowerCase().includes(v.query.trim().toLowerCase());
}
function renderList() {
  const v = here();
  const base = (focusMode() ? live.filter(priority) : live).filter(matches);
  const tabs = focusMode() ? [
    ["all","Priority",base], ["ack","Needs ack",base.filter(waiting)], ["urgent","Urgent",base.filter(s => s.urgent)]
  ] : [
    ["all","All",base], ["unread","Unread",base.filter(s => !seen(s) || s.id===v.id)],
    ["alerts","Alerts",base.filter(alertItem)], ["kept","Kept",orderedKept().filter(matches)]
  ];
  rows = tabs.find(tab => tab[0] === v.tab)[2];
  active = rows.find(item => item.id === v.id) || rows[0];
  if (v.id !== active?.id) { v.article = 0; v.top = 0; }
  v.id = active?.id ?? null;
  const inView = !small.matches || document.body.classList.contains("reading");
  if (active && inView && !seen(active) && state.markedUnread !== active.id) state.read.push(active.id);
  $("#tabs").innerHTML = tabs.map(([key,name,list]) => {
    const count = key === "unread" ? list.filter(s => !seen(s)).length : list.length;
    return `<button data-tab="${key}" aria-pressed="${key===v.tab}">${key==="kept"?icon("bookmark"):""}${name}${key==="unread" || (focusMode() && key==="ack") ? `<span>${count}</span>` : ""}</button>`;
  }).join("");
  $("#heading").textContent = focusMode() ? "Focus" : "Inbox";
  $("#finder").hidden = !v.searching;
  $("#query").value = v.query;
  $("#filter").setAttribute("aria-pressed", Boolean(v.source));
  $("#filter").title = v.source ? "Showing " + v.source : "Filter sources";
  $("#full").setAttribute("aria-pressed", !focusMode());
  $("#focus").setAttribute("aria-pressed", focusMode());
  feed.innerHTML = rows.map(s => `<button class="row ${seen(s)?"read":""}" aria-current="${v.id === s.id}" data-id="${s.id}">
    <span class="dot" aria-label="${seen(s)?"Read":"Unread"}"></span>
    ${mark(s.icon)}
    <span class="rowCopy">
      <span class="rowTop"><span class="source">${escapeText(s.source)}</span>
        ${flag(s)}${kept[s.id]?icon("bookmark"):""}
        <time data-when="${s.when}">${age(s.when)}</time>
      </span>
      <span class="headline">${escapeText(s.title)}</span>
    </span>
  </button>`).join("") || `<div class="empty">${icon(v.tab==="kept"?"bookmark":"check")}<h3>${v.source || v.query ? "No matches" : v.tab==="kept"?"No kept stories":v.tab==="unread"?"All caught up":"Nothing pending"}</h3>
    <p>${v.source || v.query ? '<button class="secondary" id="clear">Clear filters</button>' : v.tab==="kept"?"Choose Keep in the reader to save a story beyond the feed window.":"New items will appear here."}</p></div>`;
  feed.scrollTop = v.top;
  $("#window").textContent = (prefs.expiry===168 ? "7d" : prefs.expiry+"h")+" window";
}
function showStory() {
  const s = active;
  if (!s) {
    document.body.classList.remove("reading");
    reader.innerHTML = `<div class="empty"><img src="radar.svg" width="58" alt=""><h2>${here().tab==="kept" ? "Your reading shelf" : "No selection"}</h2>
      <p>${here().tab==="kept" ? "Kept stories and notes stay in this browser until you remove them." : "Choose another view or restart the sample feed in settings."}</p>
      <button id="return" class="secondary">Back to inbox</button></div>`;
    return;
  }
  const saved = kept[s.id];
  const at = rows.indexOf(s);
  reader.innerHTML = `<article>
    <div class="storyTop">
      <button id="back" class="ghost" aria-label="Back to inbox">${icon("back")}</button>
      ${mark(s.icon)}
      <div class="credit"><strong>${escapeText(s.source)}</strong><span class="sep">·</span>
        <time>${dateLabel(s.when)} <span>at ${timeLabel(s.when)}</span></time></div>
      <span class="category">${escapeText(s.category)}</span>
      <div class="paging">
        <span>${at+1} <em>/</em> ${rows.length}</span>
        <button class="ghost" aria-label="Previous item" title="Previous item (↑)" id="prev" ${at===0?"disabled":""}>${icon("prev")}</button>
        <button class="ghost" aria-label="Next item" title="Next item (↓)" id="next" ${at===rows.length-1?"disabled":""}>${icon("next")}</button>
      </div>
    </div>
    <h1>${escapeText(s.title)}</h1>
    ${artwork(s)}
    <div class="brief">
      <div class="caption">${icon("spark")} AI summary ${flag(s)}</div>
      <p>${escapeText(s.summary)}</p>
    </div>
    <div class="actions">
      ${waiting(s)?`<button class="primary" id="ack">${icon("check")}Acknowledge</button>`:""}
      <a class="${waiting(s)?"secondary":"primary"}" id="open" href="original.html?story=${encodeURIComponent(s.id)}&amp;date=${s.when}" target="_blank" rel="noopener noreferrer" title="Open fictional source in a new tab (Enter)">Open original ${icon("open")}</a>
      <button class="secondary" id="keep" aria-pressed="${!!saved}" title="Keep title, source, summary and note beyond feed expiry (K)">${icon("bookmark")}${saved?"Kept":"Keep"}</button>
      <button class="plain" id="note">${icon("note")}${saved?.note?"Edit note":"Add note"}</button>
      ${saved?`<button class="plain" id="export" title="Preview a knowledge base handoff">${icon("send")}Handoff</button>`:""}
      <button class="ghost" id="toggleRead" aria-label="Mark as ${seen(s)?"unread":"read"}" title="Mark as ${seen(s)?"unread":"read"}">${icon(seen(s)?"unread":"check")}</button>
    </div>
    ${saved?.note ? `<div class="savedNote"><b>My note</b><p>${escapeText(saved.note)}</p></div>` : ""}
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
function renderTicker() {
  const items = focusMode() ? live.filter(priority) : live;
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
  const extra = Math.ceil($("#belt").clientWidth / group.offsetWidth) - 1;
  const repeats = run(true).repeat(Math.max(0,extra));
  group.insertAdjacentHTML("beforeend",repeats);
  track.insertAdjacentHTML("beforeend",`<div aria-hidden="true">${run(true)}${repeats}</div>`);
  const width = track.firstElementChild.offsetWidth;
  track.style.setProperty("--speed", Math.max(15,width/44)+"s");
  track.style.animation = "";
  motionState();
}
function arrivals() {
  const queued = state.queue.map(item => incoming[item.index]);
  const visible = focusMode() ? queued.filter(priority) : queued;
  const urgent = visible.filter(priority).length;
  $("#arrivals").hidden = !visible.length;
  $("#arrivals").innerHTML = icon("up") + visible.length + " new" + (urgent ? " · "+urgent+" priority" : "");
  $("#arrivals").title = focusMode() ? "Show incoming priority items" : "Show incoming items";
  const ackCount = [...live,...queued].filter(waiting).length;
  $("#pending").innerHTML = icon(ackCount ? "bell" : "check") + (ackCount ? ackCount+" awaiting ack" : "All acknowledged");
  $("#pending").classList.toggle("hot", !!ackCount);
  $("#pending").disabled = !ackCount;
  $("#simulate").disabled = state.next >= incoming.length;
  $("#simulate").textContent = $("#simulate").disabled ? "All samples received" : "Simulate arrival";
}
function update() {
  live = currentFeed();
  renderList();
  showStory();
  renderTicker();
  arrivals();
  save();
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
function selectTab(tab) {
  Object.assign(here(), {tab, id:null, top:0, article:0});
  document.body.classList.remove("reading");
  update();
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
function enqueue() {
  if (state.next >= incoming.length) return;
  state.queue.push({index:state.next++, when:Date.now()});
  arrivals();
  save();
}
function receive(priorityOnly) {
  const batch = state.queue.filter(item => !priorityOnly || priority(incoming[item.index]));
  state.queue = state.queue.filter(item => !batch.includes(item));
  state.added = [...batch,...state.added].sort((a,b) => b.when-a.when || b.index-a.index);
}
function saveItem(item, note="") {
  const {title,source,summary,id,when} = item;
  kept[id] = {id,title,source,summary,when,note,savedAt:Date.now()};
  const persisted = store(keys.kept, kept);
  snapshot();
  update();
  if (persisted) toast("Kept on this device beyond feed expiry.");
}
function discard() {
  delete kept[active.id];
  const persisted = store(keys.kept, kept);
  snapshot();
  update();
  if (persisted) toast("Removed from Kept.");
}
function toggleKeep() {
  if (!active) return;
  if (!kept[active.id]) saveItem(active);
  else if (kept[active.id].note) $("#remove").showModal();
  else discard();
}
function settings() {
  $("#expiry").value = prefs.expiry;
  $("#preferences").showModal();
}
function togglePause() {
  if ($("#pause").disabled) return;
  prefs.paused = !prefs.paused;
  store(keys.prefs, prefs);
  motionState();
}

all("[data-icon]").forEach(el => el.outerHTML = icon(el.dataset.icon));
all(".close").forEach(el => el.onclick = () => el.closest("dialog").close());
$("#full").onclick = () => changeMode("full");
$("#focus").onclick = () => changeMode("focus");
$("#pause").onclick = togglePause;
$("#settings").onclick = $("#window").onclick = settings;
$("#pending").onclick = () => {
  if (!focusMode()) snapshot();
  receive(true);
  state.mode = "focus";
  state.focus = view();
  selectTab("ack");
};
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
  store(keys.prefs, prefs);
  update();
};
$("#reduced").onchange = event => {
  prefs.reduced = event.target.checked;
  store(keys.prefs, prefs);
  motionState();
};
motion.addEventListener("change", motionState);
$("#simulate").onclick = () => {
  enqueue();
  $("#preferences").close();
  toast(focusMode() && !priority(incoming[state.next-1]) ? "New sample waiting in Full desk." : "New sample waiting in the inbox.");
};
$("#arrivals").onclick = () => {
  snapshot();
  receive(focusMode());
  state[state.mode] = {...view(), id:here().id, article:here().article};
  document.body.classList.remove("reading");
  update();
};
$("#reset").onclick = () => {
  state = fresh();
  $("#preferences").close();
  document.body.classList.remove("reading");
  update();
  toast("Sample feed restarted. Kept stories are unchanged.");
};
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
  here().top = 0;
  update();
};
$("#filter").onclick = () => {
  const names = new Set([...(focusMode()?live.filter(priority):live),...(!focusMode()?orderedKept():[])].map(s=>s.source));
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
  switch (button.id) {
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
      toast("Acknowledged in this demo.");
      break;
    case "toggleRead": {
      const id = active.id;
      if (seen(active)) state.read = state.read.filter(key => key!==id);
      else state.read.push(id);
      state.markedUnread = seen(active) ? null : id;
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
    case "note":
      noteFor = active;
      $("#noteText").value = kept[active.id]?.note || "";
      $("#noteStory").textContent = active.title;
      $("#noteTitle").textContent = $("#noteText").value ? "Edit note" : "Add note";
      $("#saveNote").textContent = kept[active.id] ? "Save note" : "Keep with note";
      $("#notes").showModal();
      $("#noteText").focus();
      break;
    case "export":
      $("#draft").value = [active.title, active.source+" · "+dateLabel(active.when),active.summary,kept[active.id].note].filter(Boolean).join("\n\n");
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
$("#saveNote").onclick = () => {
  $("#notes").close();
  saveItem(noteFor,$("#noteText").value.trim());
};
$("#confirmRemove").onclick = () => {
  $("#remove").close();
  discard();
};
document.addEventListener("keydown", e => {
  if ($("dialog[open]") || e.ctrlKey || e.metaKey || e.altKey) return;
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
addEventListener("pagehide",snapshot);
addEventListener("storage", event => {
  if (event.key === keys.kept) {
    snapshot();
    kept = load(keys.kept,{});
    update();
  }
});
function tick() {
  clock();
  if (state.next < incoming.length && Date.now()-state.start >= (state.next+1)*60000) enqueue();
  const cutoff = Date.now()-prefs.expiry*3600000;
  if (!$("dialog[open]") && (live.some(s => s.when<=cutoff) || state.queue.some(s => s.when<=cutoff))) {
    snapshot();
    state.queue = state.queue.filter(s => s.when>cutoff);
    update();
  }
}
update();
motionState();
tick();
setInterval(tick, 5000);
