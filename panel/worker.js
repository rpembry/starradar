"use strict";
importScripts("links.js");
// Chrome owns the panel across tab switches. No background shelf or polling.
chrome.sidePanel.setPanelBehavior({openPanelOnActionClick:true});
const root = chrome.runtime.getManifest().content_scripts[0].matches[0];
const web = ["http://*/*", "https://*/*"];
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({id:"send-page", title:"Send page to StarRadar",
    contexts:["page","action"], documentUrlPatterns:web});
  chrome.contextMenus.create({id:"send-link", title:"Send link to StarRadar",
    contexts:["link"], documentUrlPatterns:web, targetUrlPatterns:web});
});

const results = {
  created:["OK","Sent to Inbox."],
  received:["OK","Returned to Inbox."],
  existing:["✓","Already in StarRadar."],
  deleted:["—","Previously deleted. Left unchanged."],
  invalid:["!","Use a public web link without credentials or sensitive fields."],
  access:["!","Open StarRadar in this window, sign in and try again."],
  unavailable:["!","Could not confirm. Check Inbox before trying again."],
  changed:["!","Page unavailable or changed. Right-click the page to send it."]
};
async function submit(tab, url) {
  if (!safeLink(url,new URL(root).hostname)) return "invalid";
  const tabs = await chrome.tabs.query({windowId:tab.windowId, url:root+"*"});
  const desk = tabs.find(t => !t.incognito && t.url?.split("#")[0] === root);
  if (!desk) return "access";
  // activeTab is temporary. Do not substitute the new page after navigation.
  const current = await chrome.tabs.get(tab.id);
  if (!current.active || current.windowId !== tab.windowId || !current.url ||
      current.url !== tab.url || current.pendingUrl) return "changed";
  const reply = await chrome.tabs.sendMessage(desk.id, {op:"share",url}, {frameId:0});
  if (reply?.error === 401 || reply?.error === 403) return "access";
  if (reply?.error === 400 || reply?.error === 422) return "invalid";
  return ["created","received","existing","deleted"].includes(reply?.status) ? reply.status : "unavailable";
}

const clearBadge = new Map();
async function share(tab, url, stale = false) {
  if (!tab?.active || tab.incognito || !Number.isInteger(tab.id)) return;
  const status = stale || tab.pendingUrl || !tab.url ? "changed" :
    await submit(tab,url).catch(() => "unavailable");
  const [text,title] = results[status];
  // Only fixed text leaves the worker as feedback. A closed or hidden panel
  // need not be opened to send a link.
  const tabId = tab.id;
  await Promise.allSettled([
    chrome.action.setBadgeText({tabId,text}),
    chrome.action.setTitle({tabId,title:"StarRadar · "+title}),
    chrome.runtime.sendMessage({op:"share-result",windowId:tab.windowId,title,status})
  ]);
  clearTimeout(clearBadge.get(tabId));
  clearBadge.set(tabId, setTimeout(() => {
    clearBadge.delete(tabId);
    chrome.action.setBadgeText({tabId,text:""}).catch(() => {});
    chrome.action.setTitle({tabId,title:"Toggle StarRadar"}).catch(() => {});
  },8000));
}

chrome.commands.onCommand.addListener((name,tab) => {
  if (name === "send-page") share(tab,tab?.url);
});
chrome.contextMenus.onClicked.addListener((info,tab) => {
  const stale = info.pageUrl && info.pageUrl !== tab?.url;
  if (info.menuItemId === "send-page") share(tab,tab?.url,stale);
  if (info.menuItemId === "send-link") share(tab,info.linkUrl,stale);
});
