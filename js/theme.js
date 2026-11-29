"use strict";

// theme.js — dark / light theme.
//
// The palette lives in styles.css as CSS variables (THEME TOKENS block).
// Dark is the default; light only redefines the variables. The choice is a
// per-device preference kept in localStorage ("dark" | "light" | "auto").

const KEY = "mishmert-theme";
const mq = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: light)") : null;

/** @returns {"dark"|"light"|"auto"} */
export function getThemePref() {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "light" || v === "dark" || v === "auto") return v;
  } catch (_) {}
  return "dark";
}

function resolved(pref) {
  if (pref === "auto") return mq && mq.matches ? "light" : "dark";
  return pref;
}

export function applyTheme(pref = getThemePref()) {
  const t = resolved(pref);
  document.documentElement.dataset.theme = t;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", t === "light" ? "#EEF2F7" : "#0F172A");
}

/** @param {"dark"|"light"|"auto"} pref */
export function setThemePref(pref) {
  try {
    localStorage.setItem(KEY, pref);
  } catch (_) {}
  applyTheme(pref);
}

/** Header toggle: flips between dark and light based on what is showing now. */
export function toggleTheme() {
  setThemePref(document.documentElement.dataset.theme === "light" ? "dark" : "light");
}

if (mq && mq.addEventListener) {
  mq.addEventListener("change", () => {
    if (getThemePref() === "auto") applyTheme("auto");
  });
}

applyTheme();
