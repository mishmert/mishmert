"use strict";

// helpers.js — small single-concept helpers that don't fit anywhere larger.
//
// Contents:
//  - _blockPresetBase, fmtDate                 : date formatting edge cases.
//  - empIdx, schedulableEmployees              : S.employees lookups / filters.
//  - isFeatureEnabled, SA_NAV_FEATURE_MAP,
//    filterNavByFeatures                       : super-admin per-business toggles.
//  - getNotifiedManagers                       : who gets absence/swap notifications.
//  - getTimeBasedGreeting                      : 'בוקר טוב/לילה טוב' per hour.
//  - generateSecureToken                       : 256-bit hex token from crypto.getRandomValues.
//  - isValidEmail                              : RFC-light email format check.
//
// Dependencies at call time: `S` (state.js), `israelNow()` (utils.js).

// By Saturday (Jerusalem time), "next week" is basically tomorrow, so the
// block-submission presets bump forward by one: "next week" becomes what used
// to be "in two weeks", etc.
import { can, isManager } from "./roles.js";
import { israelNow } from "./utils.js";
import { S } from "./state.js";
export function _blockPresetBase() {
  return israelNow().getDay() === 6 ? 2 : 1;
}
export function fmtDate(d) {
  return new Date(d + "T00:00:00").toLocaleDateString("he-IL");
}
// (getEmp defined later as a cached version)
export function empIdx(id) {
  return S.employees.findIndex((e) => e.id === id);
}
// Employees who should actually appear in the schedule / shift lists.
// Managers flagged schedule_excluded only do management work and are hidden from scheduling.
export function schedulableEmployees() {
  return S.employees.filter((e) => !e.schedule_excluded && e.role !== "viewer");
}

// Per-business feature toggles, controlled by the platform super admin.
// Opt-in features: off unless the business turned them on explicitly.
const OPT_IN_FEATURES = new Set(["weekend_rotation"]);
export function isFeatureEnabled(key) {
  const v = S.business?.enabled_features?.[key];
  return OPT_IN_FEATURES.has(key) ? v === true : v !== false;
}
export const SA_NAV_FEATURE_MAP = {
  qualifications: "qualifications",
  swaps: "swaps",
  swaps_nav: "swaps",
  weekend: "weekend_rotation",
};
// Manager tabs that need a permission (see roles.js can()).
export const NAV_PERM_MAP = {
  employees: "employees",
  qualifications: "employees",
  vacations: "requests",
  manager_blocks: "schedule",
};
export function filterNavByFeatures(tabsArr) {
  return tabsArr.filter((t) => {
    const key = SA_NAV_FEATURE_MAP[t.id];
    if (key && !isFeatureEnabled(key)) return false;
    const perm = NAV_PERM_MAP[t.id];
    return !perm || !isManager() || can(perm);
  });
}

// Returns which admins/managers should receive absence/swap/join notifications.
// The business owner can narrow this down in Settings; otherwise it's everyone with the role.
export function getNotifiedManagers() {
  const allMgrs = S.employees.filter(
    (e) => (e.role === "admin" || e.role === "manager") && e.email
  );
  const configured = S.business?.notified_manager_ids;
  if (Array.isArray(configured) && configured.length > 0) {
    return allMgrs.filter((m) => configured.includes(m.id));
  }
  return allMgrs;
}

// Time-based greeting in Hebrew — use Israel wall-clock so someone opening the
// app from abroad still gets the greeting that matches their team's day.
export function getTimeBasedGreeting() {
  const hour = israelNow().getHours();
  // icon = Lucide name (js/icons.js), tone = greeting tile gradient (.greet-ic--<tone>)
  if (hour >= 5 && hour < 12)
    return { text: "בוקר טוב", emoji: "☀️", icon: "sun", tone: "morning" };
  if (hour >= 12 && hour < 17)
    return { text: "צהריים טובים", emoji: "🌤️", icon: "cloud-sun", tone: "noon" };
  if (hour >= 17 && hour < 21)
    return { text: "ערב טוב", emoji: "🌆", icon: "sunset", tone: "evening" };
  return { text: "לילה טוב", emoji: "🌙", icon: "moon-star", tone: "night" };
}

// Generate cryptographically secure token (64 hex chars = 256 bits entropy)
export function generateSecureToken() {
  const arr = new Uint8Array(32);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
}

// Validate email format
export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/**
 * Which top/bottom nav item should be highlighted. Employee tabs all render
 * inside view "empview" (or are redirected into it from schedule/blocks/
 * vacations/swaps), so map the inner tab back to the nav item that opened it.
 * @param {boolean} empOnly
 * @param {string} navId
 */
export function isNavActive(empOnly, navId) {
  if (!empOnly) return S.view === navId;
  const redirected = { schedule: 1, blocks: 1, vacations: 1, swaps: 1, empview: 1 };
  if (!redirected[S.view]) return S.view === navId;
  const tabToNav = {
    shifts: ["empview"],
    schedule: ["schedule"],
    mymonth: ["mymonth_nav"],
    avail: ["blocks"],
    vacation: ["vacations"],
    swaps_emp: ["swaps", "swaps_nav"],
  };
  return (tabToNav[S.empViewTab] || ["empview"]).includes(navId);
}

// Weekend block quota: per shift group (default) or one total for the whole
// weekend (block_limits.weekend_mode === "total", block_limits.weekend_total).
export const isWeekendTotal = (bl) => bl?.weekend_mode === "total";
export function weekendLimit(bl, shiftId) {
  return isWeekendTotal(bl) ? (bl.weekend_total ?? 2) : (bl?.weekend?.[shiftId] ?? 1);
}
export const WEEKEND_TOTAL_ROW = { id: "__total", label: "סה״כ סופ״ש", color: "#A855F7" };

// availability_submissions.slots must be [{day, date, shift, reason}]. Older
// server-applied default blocks were stored as {"1|night": true, ...}; read
// either shape so a bad row can never crash a screen.
export function normalizeSlots(sub) {
  const sl = sub?.slots;
  if (Array.isArray(sl) || !sub) return sub;
  if (!sl || typeof sl !== "object") return { ...sub, slots: [] };
  const base = new Date(sub.week_start + "T00:00:00");
  const slots = Object.keys(sl)
    .filter((k) => sl[k])
    .map((k) => {
      const [d, shift] = k.split("|");
      const day = Number(d);
      const dt = new Date(base);
      dt.setDate(base.getDate() + day);
      const date =
        dt.getFullYear() +
        "-" +
        String(dt.getMonth() + 1).padStart(2, "0") +
        "-" +
        String(dt.getDate()).padStart(2, "0");
      return { day, date, shift, reason: "" };
    });
  return { ...sub, slots };
}
