"use strict";

// i18n.js — UI language (Hebrew default; English and Russian options).
//
// The views build Hebrew strings inline all over the code, so instead of
// threading t() through ~600 call sites this translates the rendered DOM: a
// MutationObserver on <body> rewrites Hebrew text nodes (and placeholder /
// title / aria-label) through DICT whenever the language isn't Hebrew.
// That also covers toasts and confirm dialogs that are appended outside
// render(). Order: exact match on the trimmed text → same with ׳/' normalised →
// phrase-by-phrase replacement for strings with dynamic parts ("3 משמרות").
// Anything not in the dictionary stays Hebrew. Elements under .no-tr are skipped.
//
// The choice lives in profiles.lang (per user, follows them across devices)
// and is cached in localStorage so the login screen can use it before the
// profile loads. English and Russian switch the document to dir="ltr".

import { DICT } from "./i18n-dict.js";
import { S } from "./state.js";

const KEY = "mishmert-lang";
const HEB = /[א-ת]/;
const PREFIX_LETTERS = "לבמהשוכ";

export const LANGS = ["he", "en", "ru"];
const COL = { en: 0, ru: 1 }; // column in DICT values
const valid = (l) => (LANGS.includes(l) ? l : "he");

/** @returns {"he"|"en"|"ru"} */
export function cachedLang() {
  try {
    return /** @type {any} */ (valid(localStorage.getItem(KEY)));
  } catch (_) {
    return "he";
  }
}

let current = "he";
/** @type {MutationObserver|null} */
let observer = null;
const lastSet = new WeakMap();

// Exact lookup with ׳ (geresh) / ' and ״ / " folded together.
const norm = (s) => s.replace(/'/g, "׳").replace(/"/g, "״").replace(/\s+/g, " ");
// Built per language on first use.
let EXACT = new Map();
let PHRASE_RE = /$^/;
let PHRASE_MAP = new Map();
let builtFor = "";

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function build(lang) {
  if (builtFor === lang) return;
  builtFor = lang;
  const col = COL[lang];
  EXACT = new Map();
  for (const [k, v] of Object.entries(DICT)) EXACT.set(norm(k), v[col]);
  // Phrase fallback: longest first; keys of one Hebrew letter are too ambiguous.
  const phrases = Object.keys(DICT)
    .map((k) => k.trim())
    .filter((k) => (k.match(/[\u05D0-\u05EA]/g) || []).length >= 2)
    .sort((a, b) => b.length - a.length);
  // No lookbehind (Safari 14 target): capture the preceding char instead.
  // A key ending in a lone prefix letter ("בקשה להצטרף ל") may run straight
  // into the next word, so it needs no right-hand boundary.
  PHRASE_RE = new RegExp(
    "(^|[^\\u05D0-\\u05EA])(" +
      phrases
        .map((k) => {
          const lone = new RegExp("(^|\\s)[" + PREFIX_LETTERS + "]$").test(k);
          return esc(k) + (lone ? "" : "(?![\\u05D0-\\u05EA])");
        })
        .join("|") +
      ")",
    "g"
  );
  PHRASE_MAP = new Map(phrases.map((k) => [k, DICT[k][col]]));
}

// People's names are never translated ("שני" is a name and also "Monday").
let _namesFor = null;
let _names = new Set();
function names() {
  const list = S.employees || [];
  if (list !== _namesFor) {
    _namesFor = list;
    _names = new Set();
    list.forEach((p) => {
      const n = (p.name || "").trim();
      if (!n) return;
      _names.add(n);
      n.split(/\s+/).forEach((w) => _names.add(w));
    });
  }
  return _names;
}

// Arrows point the other way once the page is left-to-right.
const flipArrows = (s) => s.replace(/[←→]/g, (c) => (c === "←" ? "→" : "←"));

/** @param {string} text */
export function translateText(text) {
  if (!text || !HEB.test(text) || current === "he") return text;
  build(current);
  // Units glued to numbers: "8 ש׳" / "8 ש'" (hours), "44 דק׳" (minutes).
  const U = current === "ru" ? ["ч", "мин"] : ["h", "min"];
  text = text
    .replace(/(\d)\s*ש['׳](?![\u05D0-\u05EA])/g, "$1 " + U[0])
    .replace(/(\d)\s*דק['׳](?![\u05D0-\u05EA])/g, "$1 " + U[1]);
  if (!HEB.test(text)) return text;
  const nm = names();
  if (nm.has(text.trim())) return text;
  const m = /^([^א-תA-Za-z0-9+]*)([\s\S]*?)([\s:·,—–\-✓✗→←…!?.)(]*)$/.exec(text);
  const lead = m ? m[1] : "";
  const core = m ? m[2] : text;
  const tail = m ? m[3] : "";
  const tTail = tail.trim();
  const withTail = tTail ? EXACT.get(norm(core + tTail)) : undefined;
  if (withTail !== undefined)
    return lead + withTail + tail.slice(tail.indexOf(tTail) + tTail.length);
  const hit = EXACT.get(norm(core)) ?? EXACT.get(norm(core.replace(/[.!?]$/, "")));
  if (hit !== undefined) return lead + hit + tail;
  PHRASE_RE.lastIndex = 0;
  // Two passes: a prefix key ("…ל") consumes the word's first letter, so the
  // rest of the word ("בוקר" in "לבוקר") is picked up on the second pass.
  // Fold ASCII ' / " used as Hebrew geresh / gershayim so "ה'" matches "ה׳".
  let out = text
    .replace(/([\u05D0-\u05EA])'/g, "$1׳")
    .replace(/([\u05D0-\u05EA])"(?=[\u05D0-\u05EA])/g, "$1״");
  for (let i = 0; i < 2 && HEB.test(out); i++) {
    PHRASE_RE.lastIndex = 0;
    out = out.replace(PHRASE_RE, (all, pre, key) =>
      nm.has(key) ? all : pre + (PHRASE_MAP.get(key) ?? key)
    );
  }
  return out;
}

const SKIP = new Set(["SCRIPT", "STYLE", "TEXTAREA", "INPUT", "svg", "SVG", "NOSCRIPT"]);
const ATTRS = ["placeholder", "title", "aria-label"];

function skipped(el) {
  for (let p = el; p && p.nodeType === 1; p = p.parentNode) {
    if (SKIP.has(p.nodeName) || p.classList?.contains("no-tr") || p.isContentEditable) return true;
  }
  return false;
}

function translateTextNode(n) {
  const v = n.nodeValue;
  if (!v || lastSet.get(n) === v) return;
  const hasArrow = /[←→]/.test(v);
  if (!HEB.test(v) && !hasArrow) return;
  if (skipped(n.parentNode)) return;
  let out = translateText(v);
  if (hasArrow) out = flipArrows(out);
  lastSet.set(n, out);
  if (out !== v) n.nodeValue = out;
}

function translateEl(el) {
  // Inputs are skipped for their *text*, but their placeholder / title still count.
  if (el.nodeType !== 1) return;
  const formField = el.nodeName === "INPUT" || el.nodeName === "TEXTAREA";
  if (formField ? skipped(el.parentNode) || el.classList.contains("no-tr") : skipped(el)) return;
  for (const a of ATTRS) {
    const v = el.getAttribute(a);
    if (!v || !HEB.test(v)) continue;
    // Only write on change: setAttribute with the same value still fires a
    // mutation, which would loop forever on text with an untranslated word.
    const t = translateText(v);
    if (t !== v) el.setAttribute(a, t);
  }
}

/** Translate a subtree in place. */
export function translateTree(root) {
  if (current === "he" || !root) return;
  if (root.nodeType === 3) return translateTextNode(root);
  if (root.nodeType !== 1 && root.nodeType !== 11) return;
  if (root.nodeType === 1) translateEl(root);
  const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  const texts = [];
  while (w.nextNode()) {
    const n = w.currentNode;
    if (n.nodeType === 3) texts.push(n);
    else translateEl(n);
  }
  texts.forEach(translateTextNode);
}

function startObserver() {
  if (observer || typeof MutationObserver !== "function") return;
  observer = new MutationObserver((muts) => {
    for (const mu of muts) {
      if (mu.type === "characterData") translateTextNode(mu.target);
      else if (mu.type === "attributes") translateEl(mu.target);
      else mu.addedNodes.forEach((n) => translateTree(n));
    }
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ATTRS,
  });
}

/**
 * Apply a language to the whole document. Idempotent; call freely.
 * @param {string} lang  "he" | "en" | "ru"
 */
export function applyLang(lang) {
  const next = valid(lang);
  if (next === current) return false;
  current = next;
  try {
    localStorage.setItem(KEY, next);
  } catch (_) {}
  const root = document.documentElement;
  root.lang = next;
  root.dir = next === "he" ? "rtl" : "ltr";
  if (next !== "he") {
    startObserver();
    translateTree(document.body);
  } else if (observer) {
    observer.disconnect();
    observer = null;
  }
  return true;
}

export function currentLang() {
  return current;
}
