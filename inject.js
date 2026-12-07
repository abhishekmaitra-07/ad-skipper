// Runs in the page's own JS world at document_start, before YouTube's scripts.
// It removes ad fields from the player data so the player never schedules ads.
(() => {
  'use strict';

  const EVT_REQ = '__ytas_req_7f3a';
  const EVT_RULES = '__ytas_rules_7f3a';
  const nativeParse = JSON.parse;

  // Fallbacks used until the content script sends the stored/updated rules.
  let enabled = true;
  let stripKeys = ['adPlacements', 'playerAds', 'adSlots', 'adBreakHeartbeatParams'];
  let urlPatterns = [
    '/youtubei/v1/player',
    '/youtubei/v1/next',
    '/youtubei/v1/reel/reel_item_watch'
  ];

  const strip = (o) => {
    if (!enabled || !o || typeof o !== 'object') return o;
    for (const k of stripKeys) {
      if (k in o) {
        try { delete o[k]; } catch (_) { /* ignore */ }
      }
    }
    return o;
  };
  const stripResponse = (o) => {
    strip(o);
    if (o && typeof o === 'object') strip(o.playerResponse);
    return o;
  };

  // Proxies keep the wrapped functions looking native (toString shows [native code]).
  JSON.parse = new Proxy(nativeParse, {
    apply(target, self, args) {
      return stripResponse(Reflect.apply(target, self, args));
    }
  });

  const nativeFetch = window.fetch;
  window.fetch = new Proxy(nativeFetch, {
    apply(target, self, args) {
      const pending = Reflect.apply(target, self, args);
      let url = '';
      try {
        const r = args[0];
        url = typeof r === 'string' ? r : (r && (r.url || String(r))) || '';
      } catch (_) { /* ignore */ }
      if (!enabled || !urlPatterns.some((p) => url.includes(p))) return pending;

      return pending.then(async (res) => {
        try {
          const data = nativeParse(await res.clone().text());
          stripResponse(data);
          const headers = new Headers(res.headers);
          headers.delete('content-length');
          headers.delete('content-encoding');
          const out = new Response(JSON.stringify(data), {
            status: res.status,
            statusText: res.statusText,
            headers
          });
          Object.defineProperty(out, 'url', { value: res.url });
          return out;
        } catch (_) {
          return res; // not JSON or not rewritable: pass through untouched
        }
      });
    }
  });

  // The first page load embeds the player response as a global variable.
  try {
    let value;
    Object.defineProperty(window, 'ytInitialPlayerResponse', {
      configurable: true,
      enumerable: true,
      get: () => value,
      set: (v) => { value = stripResponse(v); }
    });
  } catch (_) { /* ignore */ }

  // Rules arrive from the content script as a JSON string (data only, never code).
  const strs = (a) => (Array.isArray(a) && a.every((s) => typeof s === 'string') ? a : null);
  window.addEventListener(EVT_RULES, (e) => {
    try {
      const r = nativeParse(e.detail);
      enabled = r.enabled !== false;
      const k = strs(r.stripKeys);
      if (k) stripKeys = k;
      const u = strs(r.urlPatterns);
      if (u) urlPatterns = u;
    } catch (_) { /* ignore */ }
  });
  window.dispatchEvent(new CustomEvent(EVT_REQ));
})();
