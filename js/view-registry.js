"use strict";

// view-registry.js — lazy-loading cache for the authenticated-only view
// modules.
//
// The initial page load only needs views-auth.js (login, MFA, password-reset,
// splash). The 4K-line views-main.js and 1.9K-line views-secondary.js are
// ~2/3 of the whole bundle and nothing shown pre-login references them.
// Vite's dynamic import() support means pulling them out of the initial
// bundle takes just these three async imports.
//
// Pattern:
//   - loadAll() in data.js calls preloadAuthenticatedViews() early in the
//     login flow (right after the session check). The await resolves both
//     chunks in parallel.
//   - render() in main.js calls getView('viewX')() instead of the static
//     imports it used to use. getView() reads from the in-module cache
//     populated by preload — synchronous lookup, zero per-render cost.
//
// If render() ever runs with the modules not yet loaded (e.g. a bug in the
// auth sequence), getView falls back to an "unknown view" placeholder that
// surfaces a visible error rather than a silent crash.

import { e, div } from "./utils.js";

let mainMod = null;
let secondaryMod = null;
let loadPromise = null;
let loadFailed = false;

/**
 * Kick off dynamic import of the two authenticated-view chunks. Idempotent —
 * subsequent calls return the already-resolved promise.
 */
const _load = () =>
  Promise.all([
    import("./views-main.js").then((m) => {
      mainMod = m;
    }),
    import("./views-secondary.js").then((m) => {
      secondaryMod = m;
    }),
  ]);

/**
 * A chunk that 404s after a deploy (the browser still runs an older app-*.js
 * whose chunk hashes no longer exist on the server) can never load — the only
 * fix is a full reload to pick up the new index.html. Guarded so a genuinely
 * broken deploy can't put the page into a reload loop (once per 60s).
 */
export function reloadForNewVersion(reason) {
  try {
    const k = "mm-chunk-reload";
    const last = +(sessionStorage.getItem(k) || 0);
    if (Date.now() - last < 60000) return false;
    sessionStorage.setItem(k, String(Date.now()));
  } catch (_) {
    /* no storage — still try once */
  }
  console.warn("reloading to pick up the new app version:", reason);
  location.reload();
  return true;
}

export function preloadAuthenticatedViews() {
  if (loadPromise) return loadPromise;
  loadPromise = _load()
    // One quiet retry for a flaky network…
    .catch(() => new Promise((r) => setTimeout(r, 1500)).then(_load))
    .catch((err) => {
      // …then assume a stale build and reload once to get the new one.
      loadPromise = null;
      if (!reloadForNewVersion(err && err.message)) loadFailed = true;
      throw err;
    });
  return loadPromise;
}

/** True once both authenticated-view chunks have resolved. */
export function viewsReady() {
  return mainMod !== null && secondaryMod !== null;
}

/**
 * Look up a view function by name from the loaded chunks. Returns a placeholder
 * renderer if the modules haven't finished loading yet, so render() can stay
 * synchronous without crashing during the brief window between kick-off and
 * resolution.
 */
export function getView(name) {
  if (mainMod && name in mainMod) return mainMod[name];
  if (secondaryMod && name in secondaryMod) return secondaryMod[name];
  // Fallback: visible marker so a mis-wired call doesn't just vanish.
  // Shown only for the moment between login and the chunks arriving; data.js
  // re-renders as soon as they resolve. Developer detail goes to the console.
  return () => {
    console.debug(`view "${name}" not loaded yet (preloadAuthenticatedViews pending)`);
    if (loadFailed)
      return div("card view-loading", [
        e(
          "div",
          { class: "view-loading-txt" },
          "לא הצלחנו לטעון את המסך. בדקו את החיבור ונסו שוב."
        ),
        e("button", { class: "btn-sm btn-sm-blue", onclick: () => location.reload() }, "רענון"),
      ]);
    return div("card view-loading", [
      e("div", { class: "view-loading-spin", "aria-hidden": "true" }),
      e("div", { class: "view-loading-txt" }, "טוען…"),
    ]);
  };
}
