"use strict";
// Chrome owns the panel across tab switches. No background shelf or polling.
chrome.sidePanel.setPanelBehavior({openPanelOnActionClick:true});
