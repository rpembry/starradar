"use strict";
(() => {
  // Only the desk tab makes authenticated requests. This isolated script never
  // accesses the page DOM, article tabs, cookies or page-provided messages.
  const root = chrome.runtime.getManifest().content_scripts[0].matches[0];
  const onDesk = () => location.origin + location.pathname === root && !location.search;
  const identity = /^[0-9a-f]{64}$/;
  const revision = n => Number.isSafeInteger(n) && n >= 0;
  if (!onDesk()) return;

  async function api(route, body) {
    const headers = {"X-Requested-With":"XMLHttpRequest", Accept:"application/json"};
    if (body) headers["Content-Type"] = "application/json";
    const response = await fetch(root + "api/v1/" + route, {
      credentials:"same-origin", mode:"same-origin", cache:"no-store", redirect:"manual",
      method: body ? "POST" : "GET", headers, body:body && JSON.stringify(body),
      signal:AbortSignal.timeout(12000)
    });
    if (!response.ok) throw response.status || 401;
    if (!response.headers.get("Content-Type")?.startsWith("application/json")) throw 401;
    const doc = await response.json();
    if (!revision(doc.revision)) throw 502;
    return doc;
  }

  async function handle({op,id,rev}) {
    if (!onDesk()) throw 403;
    if (op === "sync" && revision(rev) && (await api("revision")).revision === rev)
      return {rev};
    let doc;
    if (op === "sync") doc = await api("shelf");
    else {
      if (!revision(rev) || typeof id !== "string" || !identity.test(id)) throw 400;
      const args = {id, revision:rev};
      if (op === "keep") {
        // The API replaces the note on save. Preserve it here, within this origin.
        const latest = await api("shelf");
        const row = latest.items.find(item => item.id === id);
        if (latest.revision !== rev || !row || row.keptAt) throw 409;
        doc = await api("keep", {...args, kept:true, note:row.note ?? ""});
      } else if (op === "delete" || op === "undo") {
        doc = await api("delete", {...args, deleted:op === "delete"});
      } else throw 400;
    }
    if (doc.version !== 1 || !Array.isArray(doc.items)) throw 502;
    // Never send notes, account details or destination shortcuts to the panel.
    const items = doc.items.map(({id,title,summary,source,url,category,entryType,priority,
      ack,inbox,receivedAt,keptAt,publishedAt,threadId,sharedAt}) => ({id,title,summary,source,url,category,
      entryType,priority,ack,inbox,receivedAt,keptAt,publishedAt,threadId,sharedAt}));
    return {rev:doc.revision, items};
  }

  // Only the packaged worker can submit a URL. This channel cannot select an
  // endpoint, change the shelf in other ways or read any entry's contents.
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || sender.tab || sender.url !== chrome.runtime.getURL("worker.js")
        || message?.op !== "share" || !onDesk()) return;
    const {url} = message;
    if (typeof url !== "string" || url.length > 4096 || !/^https?:\/\//.test(url)) {
      reply({error:400});
      return;
    }
    api("share", {url}).then(({id,status}) => {
      if (typeof id !== "string" || !identity.test(id) ||
          !["created","existing","received","deleted"].includes(status)) throw 502;
      reply({status});
    }).catch(error => reply({error:Number.isInteger(error) ? error : 503}));
    return true;
  });

  chrome.runtime.onConnect.addListener(port => {
    if (port.name !== "desk" || port.sender?.id !== chrome.runtime.id ||
        port.sender.url !== chrome.runtime.getURL("panel.html") || !onDesk()) {
      port.disconnect();
      return;
    }
    const locks = new BroadcastChannel("desk-lock");
    const stop = () => {
      locks.close();
      removeEventListener("pagehide", stop);
      removeEventListener("offline", stop);
      port.disconnect();
    };
    locks.onmessage = stop;
    addEventListener("pagehide", stop);
    addEventListener("offline", stop);
    port.onDisconnect.addListener(stop);
    port.onMessage.addListener(async msg => {
      let result;
      try { result = await handle(msg); }
      catch (error) { result = {error:Number.isInteger(error) ? error : 503}; }
      try { port.postMessage(result); } catch { stop(); }
    });
  });
})();
