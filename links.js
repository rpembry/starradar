"use strict";
// Shared browser preflight. The authenticated server validates every submission independently.
function safeLink(raw, deskHost) {
  if (typeof raw !== "string" || raw.length > 4096 || !/^https?:\/\/[^/]/i.test(raw) ||
      /[\s\\"<>\x00-\x1f\x7f]/.test(raw)) return false;
  try {
    const url = new URL(raw);
    if (url.username || url.password || url.port || url.hostname === deskHost ||
        url.hostname.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(url.hostname) ||
        /\.(?:internal|lan|local|localhost|test|invalid|home|arpa|onion|corp|localdomain)$/.test(url.hostname) ||
        (url.hash && !/^#[a-zA-Z0-9_.:-]+$/.test(url.hash))) return false;
    const sensitive = /token|signature|password|auth|session|credential|secret|api.?key|^(?:key|code|pass|sig|pwd|jwt|access_key|sid|ticket)$/i;
    for (const key of url.searchParams.keys()) if (sensitive.test(key)) return false;
    let decoded = raw;
    for (let depth = 0; depth < 3; depth++) {
      decoded = decodeURIComponent(depth ? decoded.replace(/%(?![\da-f]{2})/gi,"%25") : decoded);
      if (/[\\\p{Cc}\p{Cf}]/u.test(decoded) || /:\/\/[^/?#\s]*@/.test(decoded) ||
          /\/\.{1,2}(?:\/|[?#]|$)/.test(decoded) ||
          /[?&;/#][^?&;/#=]*(?:token|signature|secret|password|auth|session|credential|api.?key)[^?&;/#=]*=/i.test(decoded) ||
          /\/(?:token|password|reset-password|magic-link|session|access_token)\//i.test(decoded) ||
          /[?&;/#](?:sig|key|code|pass|pwd|jwt|access_key|sid|ticket)=/i.test(decoded)) return false;
    }
    return true;
  } catch { return false; }
}
