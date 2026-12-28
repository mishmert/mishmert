// views-main.js — the primary logged-in views.
// Extracted from index.html on 2026-11-24.
//
// Contents (every function renders a top-level screen or a modal under it):
//  - viewHeader               : top navigation bar, role-aware.
//  - viewHome                 : the employee landing screen.
//  - viewSchedule             : the weekly schedule grid, desktop + mobile
//                               (viewScheduleDayMobile), cell editor
//                               (viewCellEditor), and viewWorkload sidebar.
//  - viewEmployees            : admin's employee list.
//  - viewVacations            : vacation requests + approvals, plus the
//                               'Edit / cancel approved vacations' subview.
//  - viewSwaps                : full swap-and-join-request workflow across
//                               the admin-approve and employee-peer tabs,
//                               with its own _swapWeekCache +
//                               loadScheduleForSwapWeek + invalidateSwapCache.
//  - viewEmpView              : the employee self-service surface for
//                               their shifts, blocks, swap requests, etc.
//  - Modal views              : viewConstraintsModal, viewPreviewSelectModal,
//                               viewInviteModal, viewExportModal,
//                               viewPublishModal.
//
// Dependencies at call time: `S` / `sb` / `render()` / `goto()` /
// `getEmp` / `escHtml` / `isUserBusy` / etc. (inline), all handlers from
// actions.js, the data loaders, the constants, and the pure helpers from
// utils.js. Everything resolves at call time via the shared global scope
// of classic <script>s.

// ── HEADER ──
"use strict";

import { platformTab } from "./platform.js";
import {
  STATIONS,
  shiftBaseLabel,
  stationById,
  stationOf,
  stationsEnabled,
  SHIFT_META,
  stWord,
  rolesEnabled,
  JOB_ROLES,
  roleCoverage,
  cellCoverage,
  roleCountsFor,
  targetFor,
  roleById,
  empRoleIds,
  writableShift,
  blockOptionsFor,
  blockOptionsForDow,
  dayGroupLabel,
  groupOf,
  idsForDow,
  idsInGroup,
  isWeekendDow,
  isWorkDow,
} from "./shift-config.js";
import { ic } from "./icons.js";
import { S } from "./state.js";
import {
  _blockPresetBase,
  empIdx,
  filterNavByFeatures,
  fmtDate,
  getNotifiedManagers,
  getTimeBasedGreeting,
  isFeatureEnabled,
  isNavActive,
  schedulableEmployees,
  isWeekendTotal,
  weekendLimit,
  WEEKEND_TOTAL_ROW,
} from "./helpers.js";
import {
  btn,
  div,
  e,
  friendlyError,
  getMonthInfo,
  getWeekDates,
  haptic,
  israelNow,
  israelTodayIso,
  israelYear,
  skeletonSchedule,
  toast,
  today,
  uiConfirm,
  uiPrompt,
  pageHero,
  pageTitle,
  greetIcon,
} from "./utils.js";
import { render, silentRefresh } from "./main.js";
import { handleLogout, logAction, saveScheduleToDB, sendEmail } from "./audit.js";
import {
  DAYS,
  DAY_SHIFT_OVERRIDES,
  SHIFTS,
  SHIFT_BY_ID,
  ec,
  getHoliday,
  getShiftsForDate,
} from "./constants.js";
import { PERMS, can, getActiveEmpId, getActiveProfile, isManager, isOwner } from "./roles.js";
import { sb } from "./sb.js";
import { _swapWeekCache, getEmp, invalidateMemo, invalidateSwapCache } from "./memo.js";
import {
  loadEmployees,
  loadInvitations,
  loadMyMonthData,
  loadSchedule,
  loadSwapRequests,
  loadVacations,
} from "./data.js";
import { captureError } from "./sentry.js";
import { runSmartSchedule } from "./scheduler.js";
import { toggleTheme } from "./theme.js";
import {
  renderEmpHome,
  empPageHero,
  renderEmpMonth,
  vacationKpis,
  deadlineText,
} from "./emp-home.js";
import { canRedo, canUndo, pushScheduleHistory, redoSchedule, undoSchedule } from "./history.js";
import {
  addEmployee,
  checkJoinRestConflict,
  checkShiftConflict,
  checkShiftConflictAsync,
  copyInviteLink,
  createInvitation,
  deleteEmployee,
  deleteVacRequest,
  describePartialVac,
  processJoinRequest,
  publishWeek,
  renameEmployee,
  requestJoinShift,
  resendInvitation,
  resetPassword,
  revokeInvitation,
  saveConstraints,
  submitAvailability,
  toggleCellEmp,
  toggleLock,
  updateVacStatus,
} from "./actions.js";
import { viewEmpVacations } from "./views-secondary.js";
import {
  _parseNote,
  escHtml,
  exportMyShiftsToCalendar,
  exportScheduleCSV,
  exportSchedulePDF,
  exportScheduleWhatsApp,
} from "./export.js";
// Schedule editing needs the 'schedule' permission; without it the grid is read-only.
const canSched = () => isManager() && can("schedule");

// True when the device has a mouse or trackpad (even if it also has a touch
// screen). HTML5 drag & drop in the schedule grid is enabled only then.
function canMouseDrag() {
  try {
    if (window.matchMedia) return window.matchMedia("(any-pointer: fine)").matches;
  } catch {
    /* old browser */
  }
  return !("ontouchstart" in window);
}

// When the tabs don't fit the header (more tabs than room), hide their labels
// and show icons only (label stays in the tooltip). The width at which that
// happened is remembered so later renders don't flash the labels first.
let _navCompactBelow = 0;
function fitNav(nav) {
  if (window.innerWidth <= _navCompactBelow) {
    nav.classList.add("nav-compact");
    return nav;
  }
  requestAnimationFrame(() => {
    if (nav.isConnected && nav.scrollWidth > nav.clientWidth + 2) {
      _navCompactBelow = window.innerWidth;
      nav.classList.add("nav-compact");
    }
  });
  return nav;
}

export function viewHeader() {
  const pendingVacs = S.vacations.filter((v) => v.status === "pending").length;
  const pendingSwaps = (S.swaps || []).filter(
    (s) => s.status === "pending_manager" || s.status === "pending_peer"
  ).length;

  const empOnly = ["employee", "viewer"].includes(S.profile?.role);
  const tabs = empOnly
    ? [
        { id: "empview", icon: "🏠", label: "בית" },
        { id: "schedule", icon: "📅", label: "סידור" },
        { id: "mymonth_nav", icon: "📆", label: "החודש שלי" },
        { id: "blocks", icon: "🚫", label: "חסימות" },
        { id: "vacations", icon: "🌴", label: "היעדרויות" },
        { id: "swaps", icon: "🔄", label: "חילופים" },
        { id: "emp_settings", icon: "⚙️", label: "הגדרות" },
      ].filter(
        (t) =>
          !(
            S.profile?.role === "viewer" &&
            ["blocks", "vacations", "swaps", "swaps_nav"].includes(t.id)
          )
      )
    : [
        { id: "home", icon: "🏠", label: "בית" },
        { id: "schedule", icon: "📅", label: "סידור" },
        { id: "calendar", icon: "🗓️", label: "חודש" },
        { id: "employees", icon: "👥", label: "עובדים" },
        { id: "manager_blocks", icon: "🚫", label: "חסימות" }, // <--- הוספנו את הטאב הזה למנהלים!
        { id: "qualifications", icon: "🎯", label: "כשירות" },
        { id: "vacations", icon: "🌴", label: "חופשות", badge: pendingVacs },
        {
          id: "swaps",
          icon: "🔄",
          label: "חילופים",
          badge: pendingSwaps,
          badgeClass: "badge-purple",
        },
        { id: "analytics", icon: "📊", label: "אנליטיקה" },
        { id: "weekend", icon: "🔁", label: "סבב סופ״ש" },
        { id: "empview", icon: "👤", label: "עובד" },
        { id: "settings", icon: "⚙️", label: "הגדרות" },
        ...platformTab(),
      ];
  const filteredTabs = filterNavByFeatures(tabs);
  return e("header", { class: "header" }, [
    div("header-inner", [
      div(
        "",
        [
          e("img", { src: "logo-favicon.png", style: "width:40px;height:40px;border-radius:12px" }),
          e("div", { style: "margin-right:10px" }, [
            e(
              "div",
              { class: "no-tr", style: "font-weight:900;font-size:15px;color:var(--c-text)" },
              "משמרת"
            ),
          ]),
        ].map((x, i) => (i === 0 ? x : x)),
        { style: "display:flex;align-items:center;gap:10px" }
      ),
      fitNav(
        div(
          "nav",
          filteredTabs.map((t) =>
            e(
              "button",
              {
                class: "nav-btn" + (isNavActive(empOnly, t.id) ? " active" : ""),
                title: t.label, // tooltip when label is hidden on narrow desktops
                onclick: () => {
                  haptic(8); // subtle click feedback on tap
                  if (t.id === "swaps_nav") {
                    S.view = "empview";
                    S.empViewTab = "swaps_emp";
                    S.selectedCell = null;
                    render();
                  } else if (t.id === "mymonth_nav") {
                    S.view = "empview";
                    S.empViewTab = "mymonth";
                    S.selectedCell = null;
                    render();
                  } else if (t.id === "empview") {
                    S.view = "empview";
                    S.empViewTab = "shifts";
                    S.selectedCell = null;
                    render();
                  } else {
                    S.view = t.id;
                    S.selectedCell = null;
                    render();
                  }
                },
              },
              [
                t.badge > 0
                  ? e("span", { class: "badge " + (t.badgeClass || "") }, String(t.badge))
                  : null,
                e("span", { class: "nav-ic" }, ic(t.icon, 18)),
                e("span", { class: "nav-label" }, t.label),
              ]
            )
          )
        )
      ),
      div("user-area", [
        (function () {
          // Live "last updated" chip — reassures the user data is fresh, and gives them
          // a one-tap hard refresh when they want to force-check right now.
          const ts = S._lastDataRefresh || Date.now();
          const secs = Math.floor((Date.now() - ts) / 1000);
          // Offline overrides the "live" indicator with a clear offline chip.
          if (!S._online) {
            const ageTxt =
              S._offlineAge != null
                ? S._offlineAge < 60
                  ? "לפני " + S._offlineAge + " דק'"
                  : "לפני " + Math.floor(S._offlineAge / 60) + " ש'"
                : "";
            return e(
              "div",
              {
                title: "אין חיבור · מציג מידע שמור" + (ageTxt ? " מ" + ageTxt : ""),
                onclick: () => {
                  if (navigator.onLine) {
                    S._online = true;
                    silentRefresh();
                  } else {
                    toast("עדיין אין חיבור לרשת", "err");
                  }
                },
                style:
                  "display:flex;align-items:center;gap:6px;padding:4px 10px;border-radius:14px;background:#EF444422;border:1px solid #EF444466;cursor:pointer;font-size:11px;color:var(--t-red);font-weight:700",
              },
              [
                e("span", {
                  style:
                    "width:6px;height:6px;border-radius:50%;background:#EF4444;display:inline-block",
                }),
                e("span", {}, "לא מקוון" + (ageTxt ? " · " + ageTxt : "")),
              ]
            );
          }
          const label =
            secs < 10
              ? "חי עכשיו"
              : secs < 60
                ? "לפני " + secs + "ש"
                : "לפני " + Math.floor(secs / 60) + "ד";
          const dotColor = secs < 10 ? "#10B981" : secs < 120 ? "#3B82F6" : "#64748B";
          return e(
            "div",
            {
              title: "עדכון אחרון · לחץ לרענון",
              onclick: () => {
                S._lastDataRefresh = null;
                silentRefresh();
                toast("מרענן...");
              },
              style:
                "display:flex;align-items:center;gap:6px;padding:4px 10px;border-radius:14px;background:var(--c-surface);border:1px solid rgba(var(--rgb-line),0.4);cursor:pointer;font-size:11px;color:var(--c-text2)",
            },
            [
              e("span", {
                style: `width:6px;height:6px;border-radius:50%;background:${dotColor};display:inline-block`,
              }),
              e("span", {}, label),
            ]
          );
        })(),
        e("div", {}, [
          e("div", { class: "user-name" }, S.profile?.name || ""),
          e(
            "div",
            { class: "user-role-label" },
            S.profile?.role === "admin" || S.profile?.role === "manager" ? "מנהל" : "עובד"
          ),
        ]),
        e(
          "button",
          {
            class: "theme-toggle",
            title: document.documentElement.dataset.theme === "light" ? "מצב כהה" : "מצב בהיר",
            "aria-label": "החלפת ערכת נושא",
            onclick: () => {
              toggleTheme();
              render();
            },
          },
          ic(document.documentElement.dataset.theme === "light" ? "moon" : "sun", 17)
        ),
        btn("btn-logout", "יציאה", handleLogout),
      ]),
    ]),
  ]);
}

// ── HOME ──
export function viewHome() {
  const wd = getWeekDates(S.weekOffset);
  const weekStart = wd[0];
  const isPublished = S.publishedWeeks.has(weekStart);
  const pendingVacs = S.vacations.filter((v) => v.status === "pending").length;
  const pendingSwaps = (S.swaps || []).filter(
    (s) => s.status === "pending_manager" || s.status === "pending_peer"
  ).length;
  // Swaps specifically awaiting MANAGER approval (what the manager must act on).
  const pendingSwapsManager = (S.swaps || []).filter(
    (s) => s.status === "pending_manager" || s.status === "pending_approval"
  ).length;
  const totalAssigned = wd.reduce(
    (t, d) => t + SHIFTS.reduce((s, sh) => s + (S.schedule[d]?.[sh.id]?.length || 0), 0),
    0
  );
  const wrap = e("div");
  // Hero greeting — bigger, with a subtle gradient accent bar on the right (RTL-aware)
  {
    const g = getTimeBasedGreeting();
    const firstName = (getActiveProfile()?.name || "").split(" ")[0];
    const dayLabel = new Date().toLocaleDateString("he-IL", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    });
    wrap.appendChild(
      e("div", { style: "position:relative;margin-bottom:28px;padding:6px 0" }, [
        // Right-side accent bar (RTL)
        e("div", {
          style:
            "position:absolute;top:8px;right:-22px;bottom:8px;width:4px;border-radius:4px;background:linear-gradient(180deg,#3B82F6 0%,#A855F7 50%,#EC4899 100%);box-shadow:0 0 16px rgba(99,102,241,0.5)",
        }),
        e(
          "div",
          {
            style:
              "font-size:11px;color:var(--c-muted);font-weight:700;letter-spacing:1.5px;text-transform:uppercase;margin-bottom:6px",
          },
          dayLabel
        ),
        e("div", { class: "greet-row" }, [
          e(
            "div",
            {
              style:
                "font-weight:900;font-size:36px;letter-spacing:-1.3px;line-height:1.08;background:linear-gradient(180deg,var(--c-strongest) 0%,var(--c-text3) 100%);-webkit-background-clip:text;-webkit-text-fill-color:transparent;background-clip:text",
            },
            g.text + ", " + firstName
          ),
          greetIcon(g),
        ]),
      ])
    );
  }

  // KPIs
  const kpis = [
    { icon: "👥", lbl: "עובדים", val: S.employees.length, color: "#3B82F6" },
    { icon: "📅", lbl: "שיבוצים השבוע", val: totalAssigned, color: "#10B981" },
    { icon: "🌴", lbl: "חופשות ממתינות", val: pendingVacs, color: "#F59E0B" },
    { icon: "🔄", lbl: "חילופים ממתינים", val: pendingSwapsManager, color: "#A855F7" },
  ];
  const kpiGrid = div("kpi-grid");
  kpis.forEach((k) => {
    // Convert hex to rgba for the glow — creates a subtle color halo matching each KPI's tone
    const hex = k.color.replace("#", "");
    const r = parseInt(hex.substring(0, 2), 16),
      g = parseInt(hex.substring(2, 4), 16),
      b = parseInt(hex.substring(4, 6), 16);
    kpiGrid.appendChild(
      div(
        "kpi",
        [
          div("kpi-icon", [ic(k.icon, 20)]),
          e(
            "div",
            {
              class: "kpi-val",
              style:
                "background:linear-gradient(180deg," +
                k.color +
                "," +
                k.color +
                "cc);-webkit-background-clip:text;-webkit-text-fill-color:transparent;background-clip:text",
            },
            String(k.val)
          ),
          div("kpi-lbl", [k.lbl]),
        ],
        {
          style:
            "--kpi-c:" +
            k.color +
            ";--kpi-glow:rgba(" +
            r +
            "," +
            g +
            "," +
            b +
            ",0.22);--kpi-accent:rgba(" +
            r +
            "," +
            g +
            "," +
            b +
            ",0.7);border-color:rgba(" +
            r +
            "," +
            g +
            "," +
            b +
            ",0.2)",
        }
      )
    );
  });
  wrap.appendChild(kpiGrid);

  // Preload the ACTUAL current week into S.schedule so "מי במשמרת עכשיו" works even
  // when the manager has navigated to a different week (e.g. preparing next week's
  // schedule). Runs once per minute and merges — never overwrites — other weeks.
  if (!S._nowCardPreloaded || Date.now() - S._nowCardPreloaded > 60000) {
    S._nowCardPreloaded = Date.now();
    (async () => {
      try {
        // Israel time: the real current week is Sunday–Saturday in Jerusalem,
        // not in the device's zone.
        const nowDate = israelNow();
        const dow = nowDate.getDay();
        const sunday = new Date(nowDate);
        sunday.setDate(sunday.getDate() - dow);
        const sundayStr =
          sunday.getFullYear() +
          "-" +
          String(sunday.getMonth() + 1).padStart(2, "0") +
          "-" +
          String(sunday.getDate()).padStart(2, "0");
        const { data: sched } = await sb
          .from("schedules")
          .select("id")
          .eq("business_id", S.profile.business_id)
          .eq("week_start", sundayStr)
          .maybeSingle();
        if (!sched) return;
        const { data: assigns } = await sb
          .from("assignments")
          .select("date,shift,employee_id,custom_start,custom_end")
          .eq("schedule_id", sched.id);
        let changed = false;
        (assigns || []).forEach((a) => {
          if (!S.schedule[a.date]) S.schedule[a.date] = {};
          if (!S.schedule[a.date][a.shift]) S.schedule[a.date][a.shift] = [];
          if (!S.schedule[a.date][a.shift].includes(a.employee_id)) {
            S.schedule[a.date][a.shift].push(a.employee_id);
            changed = true;
          }
          if (a.custom_start && a.custom_end) {
            S.customHours[a.date + "|" + a.shift + "|" + a.employee_id] = {
              start: a.custom_start.slice(0, 5),
              end: a.custom_end.slice(0, 5),
            };
          }
        });
        if (changed) render();
      } catch (err) {
        console.warn("Now-card preload failed:", err);
      }
    })();
  }

  // ── מי במשמרת עכשיו ──
  // Shows who's actively working right now, plus the next shift starting soon.
  // Reads from S.schedule for today + yesterday (so a night shift that started
  // yesterday 22:45 and ends today 07:00 is correctly shown as "currently working").
  {
    // Israel time: "now" and "today" are the team's local wall-clock, not the device's.
    const nowDate = israelNow();
    const todayStr =
      nowDate.getFullYear() +
      "-" +
      String(nowDate.getMonth() + 1).padStart(2, "0") +
      "-" +
      String(nowDate.getDate()).padStart(2, "0");
    const yesterdayDt = new Date(nowDate);
    yesterdayDt.setDate(yesterdayDt.getDate() - 1);
    const yesterdayStr =
      yesterdayDt.getFullYear() +
      "-" +
      String(yesterdayDt.getMonth() + 1).padStart(2, "0") +
      "-" +
      String(yesterdayDt.getDate()).padStart(2, "0");
    const nowMs = nowDate.getTime();
    const nowHM = nowDate.getHours() * 60 + nowDate.getMinutes();

    // Convert a "HH:MM" string on a given date to a Date object. For a shift that
    // crosses midnight (end <= start), the end is the next day.
    const shiftWindow = (dateStr, sh) => {
      const d = new Date(dateStr + "T00:00:00");
      const [sh1, sm1] = (sh.start || "00:00").split(":").map(Number);
      const [eh1, em1] = (sh.end || "00:00").split(":").map(Number);
      const startMs = d.getTime() + sh1 * 3600000 + sm1 * 60000;
      const startMin = sh1 * 60 + sm1;
      const endMin = eh1 * 60 + em1;
      let endMs = d.getTime() + eh1 * 3600000 + em1 * 60000;
      if (endMin <= startMin) endMs += 86400000;
      return { startMs, endMs };
    };

    const currentShifts = []; // {date, sh, empIds, endMs}
    const upcomingShifts = []; // {date, sh, empIds, startMs, minsUntil}
    const scanDays = [yesterdayStr, todayStr];
    scanDays.forEach((dateStr) => {
      const dayShifts = getShiftsForDate(dateStr);
      dayShifts.forEach((sh) => {
        const empIds = S.schedule[dateStr]?.[sh.id] || [];
        if (empIds.length === 0) return;
        const win = shiftWindow(dateStr, sh);
        if (nowMs >= win.startMs && nowMs < win.endMs) {
          currentShifts.push({ dateStr, sh, empIds, endMs: win.endMs });
        } else if (win.startMs > nowMs && win.startMs - nowMs < 12 * 3600000) {
          upcomingShifts.push({ dateStr, sh, empIds, startMs: win.startMs });
        }
      });
    });
    // Earliest upcoming only
    upcomingShifts.sort((a, b) => a.startMs - b.startMs);
    const nextShift = upcomingShifts[0];

    const nowCard = div("card", [
      e("div", { style: "display:flex;align-items:center;gap:10px;margin-bottom:14px" }, [
        e("span", { class: "live-dot", "aria-hidden": "true" }),
        e("div", { style: "flex:1" }, [
          e(
            "div",
            { style: "font-weight:800;font-size:15px;color:var(--c-text)" },
            "מי במשמרת עכשיו"
          ),
          e(
            "div",
            { style: "font-size:11px;color:var(--c-muted);margin-top:2px" },
            nowDate.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" }) +
              " · " +
              nowDate.toLocaleDateString("he-IL", {
                weekday: "long",
                day: "numeric",
                month: "numeric",
              })
          ),
        ]),
      ]),
    ]);

    if (currentShifts.length === 0) {
      nowCard.appendChild(
        e(
          "div",
          { style: "text-align:center;padding:16px;color:var(--c-muted);font-size:13px" },
          "אין משמרת פעילה כרגע"
        )
      );
    } else {
      currentShifts.forEach((cs) => {
        const minsLeft = Math.round((cs.endMs - nowMs) / 60000);
        const hoursLeft = Math.floor(minsLeft / 60);
        const remMins = minsLeft % 60;
        const timeLeftStr = hoursLeft > 0 ? `${hoursLeft}ש' ${remMins}דק'` : `${remMins} דק'`;

        const shiftBlock = e(
          "div",
          {
            style: `background:var(--c-bg);border:1px solid ${cs.sh.color}44;border-radius:12px;padding:12px;margin-bottom:8px`,
          },
          [
            e(
              "div",
              {
                style:
                  "display:flex;align-items:center;justify-content:space-between;margin-bottom:8px",
              },
              [
                e("div", { style: "display:flex;align-items:center;gap:8px" }, [
                  e("span", {
                    style:
                      "display:inline-block;width:10px;height:10px;border-radius:50%;background:" +
                      cs.sh.color +
                      ";box-shadow:0 0 8px " +
                      cs.sh.color,
                  }),
                  e(
                    "span",
                    { style: `font-weight:800;font-size:14px;color:${cs.sh.color}` },
                    cs.sh.label
                  ),
                  e(
                    "span",
                    { style: "direction:ltr;font-size:11px;color:var(--c-text2)" },
                    cs.sh.start + "-" + cs.sh.end
                  ),
                ]),
                e(
                  "span",
                  {
                    style:
                      "font-size:11px;background:#10B98122;color:#10B981;border:1px solid #10B98144;border-radius:6px;padding:3px 8px;font-weight:700",
                  },
                  "עוד " + timeLeftStr
                ),
              ]
            ),
            e(
              "div",
              { style: "display:flex;flex-wrap:wrap;gap:6px" },
              cs.empIds
                .map((id) => {
                  const emp = getEmp(id);
                  if (!emp) return null;
                  const col = ec(empIdx(id));
                  const chKey = cs.dateStr + "|" + cs.sh.id + "|" + id;
                  const ch = S.customHours[chKey];
                  return e(
                    "div",
                    {
                      style: `background:${col}22;border:1px solid ${col}66;border-radius:10px;padding:5px 11px;display:flex;align-items:center;gap:6px`,
                    },
                    [
                      e(
                        "span",
                        { style: `font-weight:700;font-size:12px;color:${col}` },
                        emp.name.split(" ")[0]
                      ),
                      ch
                        ? e(
                            "span",
                            { style: "direction:ltr;font-size:10px;color:var(--c-text2)" },
                            "(" + ch.start + "-" + ch.end + ")"
                          )
                        : null,
                    ]
                  );
                })
                .filter(Boolean)
            ),
          ]
        );
        nowCard.appendChild(shiftBlock);
      });
    }

    // Next shift coming up (within 12h)
    if (nextShift) {
      const minsUntil = Math.round((nextShift.startMs - nowMs) / 60000);
      const hUntil = Math.floor(minsUntil / 60);
      const mUntil = minsUntil % 60;
      const untilStr = hUntil > 0 ? `${hUntil}ש' ${mUntil}דק'` : `${mUntil} דק'`;
      nowCard.appendChild(
        e(
          "div",
          {
            style: `background:${nextShift.sh.color}08;border:1px dashed ${nextShift.sh.color}44;border-radius:10px;padding:10px 12px;margin-top:10px`,
          },
          [
            e(
              "div",
              {
                style:
                  "display:flex;align-items:center;justify-content:space-between;margin-bottom:6px",
              },
              [
                e(
                  "span",
                  {
                    style:
                      "font-size:11px;color:var(--c-text2);font-weight:700;display:inline-flex;align-items:center;gap:5px",
                  },
                  [
                    ic("hourglass", 13),
                    "הבא: " + nextShift.sh.label + " (" + nextShift.sh.start + ")",
                  ]
                ),
                e(
                  "span",
                  { style: "font-size:11px;color:" + nextShift.sh.color + ";font-weight:700" },
                  "בעוד " + untilStr
                ),
              ]
            ),
            e(
              "div",
              { style: "display:flex;flex-wrap:wrap;gap:4px" },
              nextShift.empIds
                .map((id) => {
                  const emp = getEmp(id);
                  if (!emp) return null;
                  return e(
                    "span",
                    { style: "font-size:11px;color:var(--c-text3)" },
                    emp.name.split(" ")[0]
                  );
                })
                .filter(Boolean)
                .reduce((acc, el, i) => {
                  if (i > 0) acc.push(e("span", { style: "color:var(--c-line2)" }, " · "));
                  acc.push(el);
                  return acc;
                }, [])
            ),
          ]
        )
      );
    }

    wrap.appendChild(nowCard);
  }

  // Week snapshot
  const snap = div("card", [
    div(
      "",
      [
        e(
          "div",
          { class: "title-ic", style: "font-weight:700;font-size:14px;color:var(--c-text)" },
          "📅 השבוע הנוכחי"
        ),
        e(
          "div",
          { style: "font-size:12px;color:var(--c-muted);margin-top:2px" },
          fmtDate(wd[0]) + " — " + fmtDate(wd[6])
        ),
      ].map((x) => x),
      { style: "display:flex;justify-content:space-between;align-items:center;margin-bottom:14px" }
    ),
    isPublished
      ? div("", [
          div("published-banner", ["📢 פורסם לעובדים"]),
          btn(
            "btn-sm btn-sm-gray",
            "🔁 יש עדכון? פרסם שוב",
            () => {
              S.showPublishModal = true;
              render();
            },
            { style: "width:100%;margin-top:8px" }
          ),
        ])
      : totalAssigned > 0
        ? btn(
            "btn-purple",
            "📢 פרסם סידור לעובדים",
            () => {
              S.showPublishModal = true;
              render();
            },
            { style: "width:100%" }
          )
        : e(
            "div",
            { style: "color:var(--c-muted);font-size:13px;text-align:center" },
            "אין שיבוצים השבוע"
          ),
  ]);
  wrap.appendChild(snap);

  // Alerts
  const alerts = [];
  if (pendingVacs > 0)
    alerts.push({
      class: "alert-warn",
      icon: "🌴",
      msg: `${pendingVacs} בקשות חופשה ממתינות לאישור`,
      view: "vacations",
    });
  if (pendingSwapsManager > 0)
    alerts.push({
      class: "alert-warn",
      icon: "🔄",
      msg: `${pendingSwapsManager} בקשות חילוף ממתינות לאישורך`,
      view: "swaps",
    });
  if (alerts.length > 0) {
    const alertCard = div("card", [
      e(
        "div",
        {
          class: "title-ic",
          style: "font-weight:700;font-size:14px;color:var(--c-text);margin-bottom:10px",
        },
        "🔔 דורש טיפול"
      ),
    ]);
    alerts.forEach((a) =>
      alertCard.appendChild(
        e(
          "div",
          {
            class: "alert " + a.class,
            style: "cursor:pointer",
            onclick: () => {
              S.view = a.view;
              render();
            },
          },
          [
            e("span", { style: "flex-shrink:0" }, a.icon),
            e("span", { style: "flex:1" }, a.msg),
            e("span", {}, "←"),
          ]
        )
      )
    );
    wrap.appendChild(alertCard);
  }

  // Quick nav
  const quick = div("quick-grid");
  [
    { icon: "📅", lbl: "סידור עבודה", sub: "שיבוץ השבוע", v: "schedule", c: "#3B82F6" },
    {
      icon: "👥",
      lbl: "עובדים",
      sub: `${S.employees.length} עובדים`,
      v: "employees",
      c: "#6366F1",
    },
    { icon: "🌴", lbl: "חופשות", sub: `${pendingVacs} ממתינות`, v: "vacations", c: "#F59E0B" },
  ].forEach((it) =>
    quick.appendChild(
      e(
        "button",
        {
          class: "quick-btn",
          style: "--q-c:" + it.c,
          onclick: () => {
            S.view = it.v;
            render();
          },
        },
        [div("q-icon", [ic(it.icon, 22)]), div("q-label", [it.lbl]), div("q-sub", [it.sub])]
      )
    )
  );
  wrap.appendChild(quick);
  return wrap;
}

// ── SCHEDULE ──
export function viewSchedule() {
  const wd = getWeekDates(S.weekOffset);
  // Only the business's work days get a column.
  const wdDisplay = wd.filter((d) => isWorkDow(new Date(d + "T00:00:00").getDay()));
  const weekStart = wd[0];
  const isPublished = S.publishedWeeks.has(weekStart);
  const isInitial = S.publishedInitial?.has(weekStart);
  const hasPublish = isPublished || isInitial || S.schedPublishType?.[weekStart];
  const wrap = e("div");

  // Employee: block unpublished schedules — or expired (visible_until passed)
  if (!isManager() && (!hasPublish || S.scheduleExpired)) {
    wrap.appendChild(
      div("card", [
        e("div", { style: "text-align:center;padding:40px" }, [
          e("div", { style: "font-size:48px;margin-bottom:12px" }, S.scheduleExpired ? "⏳" : "🔒"),
          e(
            "div",
            { style: "font-weight:800;font-size:18px;color:var(--c-text2);margin-bottom:8px" },
            S.scheduleExpired ? "הסידור בהכנה" : "הסידור טרם פורסם"
          ),
          e(
            "div",
            { style: "font-size:13px;color:var(--c-muted)" },
            S.scheduleExpired
              ? "הסידור הסופי יפורסם בקרוב — נעדכן אותך"
              : "הסידור יהיה זמין לצפייה לאחר פרסום"
          ),
          e("div", { style: "display:flex;gap:8px;justify-content:center;margin-top:20px" }, [
            btn("btn-sm btn-sm-gray", "→", () => {
              S.weekOffset--;
              loadSchedule().then(() => render());
            }),
            btn("btn-sm btn-sm-blue", "השבוע", () => {
              S.weekOffset = 0;
              loadSchedule().then(() => render());
            }),
            btn("btn-sm btn-sm-gray", "←", () => {
              S.weekOffset++;
              loadSchedule().then(() => render());
            }),
          ]),
        ]),
      ])
    );
    return wrap;
  }

  // Header
  const hdr = div("section-header", [
    e("div", {}, [
      pageTitle("📅", "סידור שבועי", "#3B82F6"),
      e(
        "div",
        { style: "font-size:13px;color:var(--c-muted);margin-top:2px" },
        fmtDate(wd[0]) + " — " + fmtDate(wd[6])
      ),
      isPublished ? div("published-banner", ["📢 פורסם"]) : null,
    ]),
    e("div", { style: "display:flex;gap:8px;flex-wrap:wrap" }, [
      btn("btn-sm btn-sm-gray", "→", () => {
        S.weekOffset--;
        S.selectedCell = null;
        loadSchedule().then(() => render());
      }),
      btn("btn-sm btn-sm-blue", "השבוע", () => {
        S.weekOffset = 0;
        S.selectedCell = null;
        loadSchedule().then(() => render());
      }),
      !isManager() &&
      S.weekOffset >= 0 &&
      !S.publishedInitial?.has(getWeekDates(S.weekOffset + 1)[0]) &&
      !S.publishedWeeks.has(getWeekDates(S.weekOffset + 1)[0])
        ? null
        : btn("btn-sm btn-sm-gray", "←", () => {
            S.weekOffset++;
            S.selectedCell = null;
            loadSchedule().then(() => render());
          }),
      canSched()
        ? btn("btn-green", "⚡ שיבוץ אוטומטי", async () => {
            // Never fail silently: the button used to "do nothing" when the run threw.
            try {
              await runSmartSchedule();
            } catch (err) {
              console.error("runSmartSchedule failed:", err);
              captureError(err, { where: "runSmartSchedule" });
              toast("השיבוץ האוטומטי נכשל — " + friendlyError(err), "err");
            }
          })
        : null,
      canSched()
        ? btn(
            canUndo() ? "btn-orange" : "btn-sm btn-sm-gray",
            "↶ בטל",
            canUndo() ? undoSchedule : () => toast("אין מה לבטל", "err"),
            { title: "בטל פעולה אחרונה (Ctrl+Z)", style: canUndo() ? "" : "opacity:0.4" }
          )
        : null,
      canSched()
        ? btn(
            canRedo() ? "btn-orange" : "btn-sm btn-sm-gray",
            "↷ חזור",
            canRedo() ? redoSchedule : () => toast("אין מה לחזור", "err"),
            { title: "חזור על פעולה (Ctrl+Y)", style: canRedo() ? "" : "opacity:0.4" }
          )
        : null,
      canSched()
        ? btn("btn-sm btn-sm-red", "🗑️ נקה שבוע", async () => {
            if (
              !(await uiConfirm({
                title: "לנקות את השבוע?",
                message: "כל השיבוצים בשבוע הנוכחי יימחקו. הפעולה ניתנת לביטול עם ↶.",
                tone: "warn",
                okLabel: "נקה שבוע",
              }))
            )
              return;
            const wd2 = getWeekDates(S.weekOffset);
            wd2.forEach((d) => {
              if (S.schedule[d])
                SHIFTS.forEach((sh) => {
                  S.schedule[d][sh.id] = [];
                });
            });
            saveScheduleToDB();
            toast("השבוע נוקה ✓");
            render();
          })
        : null,
      canSched()
        ? isPublished
          ? btn("btn-sm btn-sm-gray", "🔁 פרסם שוב", () => {
              S.showPublishModal = true;
              render();
            })
          : btn("btn-purple", "📢 פרסם", () => {
              S.showPublishModal = true;
              render();
            })
        : null,
    ]),
  ]);
  wrap.appendChild(hdr);

  // Employee blocks + notes for this week (managers only)
  if (isManager()) {
    const weekSubsForNotes = (S.availSubmissions || []).filter(
      (s) =>
        s.week_start === weekStart &&
        getEmp(s.employee_id) &&
        ((s.slots || []).length > 0 || (s.note || "").trim())
    );
    if (weekSubsForNotes.length > 0) {
      const notesBtn = e(
        "button",
        {
          style:
            "width:100%;background:#F59E0B18;border:1px solid #F59E0B44;color:var(--t-amber);border-radius:12px;padding:12px 16px;font-family:inherit;font-weight:700;font-size:13px;cursor:pointer;margin-bottom:12px;display:flex;justify-content:space-between;align-items:center",
          onclick: () => {
            S.showWeekNotes = !S.showWeekNotes;
            render();
          },
        },
        [
          e("span", {}, "🚫 חסימות והערות עובדים לשבוע זה (" + weekSubsForNotes.length + ")"),
          e("span", { style: "font-size:11px" }, S.showWeekNotes ? "▲ הסתר" : "▼ הצג"),
        ]
      );
      wrap.appendChild(notesBtn);

      if (S.showWeekNotes) {
        const notesCard = div("card", [], {
          style: "margin-bottom:12px;border:1px solid #F59E0B33;background:#F59E0B08",
        });
        weekSubsForNotes.forEach((sub) => {
          const emp = getEmp(sub.employee_id);
          const idx = empIdx(sub.employee_id);
          const col = ec(idx);
          const row = e(
            "div",
            {
              style:
                "display:flex;gap:10px;padding:10px 0;border-bottom:1px solid rgba(var(--rgb-line),0.27)",
            },
            [
              e(
                "div",
                {
                  style:
                    "width:32px;height:32px;border-radius:8px;background:" +
                    col +
                    "22;border:1px solid " +
                    col +
                    "44;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:12px;color:" +
                    col +
                    ";flex-shrink:0",
                },
                emp.name
                  .split(" ")
                  .map((n) => n[0])
                  .join("")
                  .slice(0, 2)
              ),
              e("div", { style: "flex:1" }),
            ]
          );
          const infoCol = row.lastChild;
          infoCol.appendChild(
            e(
              "div",
              { style: "font-weight:700;font-size:13px;color:var(--c-text);margin-bottom:4px" },
              emp.name
            )
          );

          // Show the actual blocked shifts (slots), if any
          // Sort by date first, then by shift chronologically (morning → morning2 → afternoon → night)
          const SHIFT_ORDER = { morning: 0, morning2: 1, afternoon: 2, night: 3 };
          const slots = (sub.slots || []).slice().sort((a, b) => {
            const dateCmp = (a.date || "").localeCompare(b.date || "");
            if (dateCmp !== 0) return dateCmp;
            return (SHIFT_ORDER[a.shift] ?? 99) - (SHIFT_ORDER[b.shift] ?? 99);
          });
          if (slots.length > 0) {
            const slotsGrid = e("div", {
              style: "display:flex;flex-wrap:wrap;gap:5px;margin-bottom:4px",
            });
            slots.forEach((sl) => {
              const sh = SHIFT_BY_ID[sl.shift];
              const dt = sl.date ? new Date(sl.date + "T00:00:00") : null;
              const dayLabel = dt
                ? DAYS[dt.getDay()] + " " + dt.getDate() + "/" + (dt.getMonth() + 1)
                : "יום " + (DAYS[sl.day] || sl.day);
              slotsGrid.appendChild(
                e(
                  "div",
                  {
                    style:
                      "background:var(--c-bg);border:1px solid " +
                      (sh?.color || "#64748B") +
                      "44;border-radius:6px;padding:3px 8px;font-size:10px",
                  },
                  [
                    e(
                      "span",
                      { style: "font-weight:700;color:" + (sh?.color || "#94A3B8") },
                      dayLabel + " · " + (sh?.label || sl.shift)
                    ),
                  ]
                )
              );
            });
            infoCol.appendChild(slotsGrid);
          }

          if ((sub.note || "").trim()) {
            infoCol.appendChild(
              e(
                "div",
                { style: "font-size:12px;color:var(--t-amber);font-style:italic" },
                "💬 " + sub.note
              )
            );
          }

          notesCard.appendChild(row);
        });
        wrap.appendChild(notesCard);
      }
    }
  }

  // Mobile view toggle (week / day)
  const isDayMode = S.schedMobileView === "day";
  const mobileToggle = e("div", { class: "sched-mobile-toggle" }, [
    e(
      "button",
      {
        class: !isDayMode ? "active" : "",
        onclick: () => {
          S.schedMobileView = "week";
          render();
        },
      },
      "📅 שבוע"
    ),
    e(
      "button",
      {
        class: isDayMode ? "active" : "",
        onclick: () => {
          S.schedMobileView = "day";
          if (S.schedDayIdx == null) {
            // Default: today if in this week, else first day
            const todayIdx = wd.findIndex((d) => d === today());
            S.schedDayIdx = todayIdx >= 0 ? todayIdx : 0;
          }
          render();
        },
      },
      "📆 יום"
    ),
  ]);
  wrap.appendChild(mobileToggle);

  // Mobile day view (only shown when toggle is on day, hidden on desktop via CSS)
  if (isDayMode) {
    wrap.appendChild(viewScheduleDayMobile(wd));
    return wrap;
  }

  // Branches / stations: show one or all
  const stBar = stationFilterBar();
  if (stBar) wrap.appendChild(stBar);

  // Grid
  const gridCard = div("card", [], { style: "padding:8px;overflow:hidden;max-width:100%" });
  const gridWrap = div("sched-wrap");
  // Scroll hint on mobile
  gridWrap.appendChild(
    e(
      "div",
      {
        style:
          "font-size:10px;color:var(--c-line2);text-align:center;margin-bottom:4px;display:none",
        class: "scroll-hint",
      },
      "← גלול לצדדים לראות את כל הימים →"
    )
  );
  const tbl = e("table", { class: "sched-table" });
  const thead = e("thead");
  const hrow = e("tr", [e("th", { style: "width:90px" }, "משמרת")]);
  wdDisplay.forEach((date) => {
    const dt = new Date(date + "T00:00:00");
    const isToday = date === today();
    hrow.appendChild(
      e(
        "th",
        {
          class: "day-header" + (isToday ? " is-today" : ""),
          style: isToday ? "color:var(--t-blue)" : "",
        },
        [
          e("div", { style: "font-size:11px" }, DAYS[dt.getDay()]),
          e(
            "div",
            {
              style:
                "font-size:18px;font-weight:900;color:" +
                (isToday ? "var(--t-blue)" : "var(--c-text)"),
            },
            String(dt.getDate())
          ),
          getHoliday(date)
            ? e(
                "div",
                {
                  style:
                    "font-size:8px;color:var(--t-amber);font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:70px",
                },
                "✡️ " + getHoliday(date)
              )
            : null,
        ]
      )
    );
  });
  thead.appendChild(hrow);
  tbl.appendChild(thead);

  const tbody = e("tbody");

  // ── שורת העדרויות ──
  if (isManager()) {
    const absRow = e("tr");
    absRow.appendChild(
      e("td", { style: "border-right:2px solid #F59E0B44;padding-right:12px" }, [
        e("div", { style: "font-weight:700;font-size:12px;color:#F59E0B" }, "🌴 היעדרויות"),
        e("div", { style: "font-size:9px;color:var(--c-line2)" }, "חופשה / מילואים"),
      ])
    );
    wdDisplay.forEach((date) => {
      const td = e("td", { style: "vertical-align:top;padding:4px 2px" });
      const dayAbs = S.vacations.filter(
        (v) =>
          v.status === "approved" && v.type !== "exam" && date >= v.start_date && date <= v.end_date
      );
      const dayExams = S.vacations.filter(
        (v) =>
          v.type === "exam" && v.status === "approved" && date >= v.start_date && date <= v.end_date
      );
      const dayBlocks = (S.availSubmissions || []).filter((b) => b.date === date);

      if (dayAbs.length === 0 && dayExams.length === 0 && dayBlocks.length === 0) {
        td.appendChild(
          e(
            "div",
            { style: "font-size:10px;color:var(--c-line);text-align:center;padding:4px" },
            "—"
          )
        );
      } else {
        dayAbs.forEach((v) => {
          const emp = getEmp(v.employee_id);
          if (!emp) return;
          const icon = v.type === "reserve" ? "🎖️" : "🌴";
          td.appendChild(
            e(
              "div",
              {
                style:
                  "font-size:10px;font-weight:700;color:#F59E0B;white-space:nowrap;margin-bottom:1px",
              },
              icon + " " + emp.name.split(" ")[0]
            )
          );
        });
        dayExams.forEach((v) => {
          const emp = getEmp(v.employee_id);
          if (!emp) return;
          td.appendChild(
            e(
              "div",
              {
                style:
                  "font-size:10px;font-weight:700;color:#10B981;white-space:nowrap;margin-bottom:1px",
              },
              "📝 " + emp.name.split(" ")[0]
            )
          );
        });
        dayBlocks.forEach((b) => {
          const emp = getEmp(b.employee_id);
          const sh = SHIFT_BY_ID[b.shift];
          if (!emp) return;
          td.appendChild(
            e(
              "div",
              { style: "font-size:9px;color:#EF4444;white-space:nowrap;margin-bottom:1px" },
              "🚫 " + emp.name.split(" ")[0] + (sh ? " " + sh.label : "")
            )
          );
        });
      }
      absRow.appendChild(td);
    });
    tbody.appendChild(absRow);
  }

  let _lastStation = undefined;
  SHIFTS.filter(inStationFilter).forEach((shift) => {
    // Businesses with stations: a header row above each station's shifts.
    if (stationsEnabled()) {
      const sid = stationOf(shift.id);
      if (sid !== _lastStation) {
        _lastStation = sid;
        const st = stationById(sid);
        tbody.appendChild(
          e("tr", { class: "st-row" }, [
            e(
              "td",
              { colspan: String(wdDisplay.length + 1), class: "no-tr" },
              st ? st.name : "כל ה" + stWord(true)
            ),
          ])
        );
      }
    }
    const row = e("tr");
    row.appendChild(
      e("td", { style: "border-right:2px solid " + shift.color + "44;padding-right:12px" }, [
        e(
          "div",
          { style: "font-weight:700;font-size:13px;color:" + shift.color },
          stationsEnabled() ? shiftBaseLabel(shift.id) : shift.label
        ),
        e(
          "div",
          { style: "font-size:10px;color:var(--c-line2);direction:ltr;text-align:right" },
          shift.start + "–" + shift.end
        ),
      ])
    );
    wdDisplay.forEach((date) => {
      const dayNum = new Date(date + "T00:00:00").getDay();
      // Shift doesn't run on this weekday (SOC: no צהריים / בוקר ב׳ on Fri-Sat)
      if (!idsForDow(dayNum).includes(shift.id)) {
        row.appendChild(
          e("td", { style: "background:rgba(var(--rgb-bg),0.27);cursor:default" }, [
            e(
              "div",
              { style: "font-size:9px;color:var(--c-line);text-align:center;padding:10px 0" },
              "—"
            ),
          ])
        );
        return;
      }
      const empIds = S.schedule[date]?.[shift.id] || [];
      const isSel = S.selectedCell?.date === date && S.selectedCell?.shift === shift.id;
      const canEdit = canSched() && writableShift(shift.id);
      // Drag needs a mouse/trackpad. Touch-screen laptops report touch support
      // too, so test for a fine pointer instead of "has touch".
      const _isTouchDev = !canMouseDrag();
      const tdProps = {
        class: isSel ? "selected" : "",
        style: "--shift-color:" + shift.color + (canEdit ? ";cursor:pointer" : ";cursor:default"),
        onclick: () => {
          if (!canEdit) return;
          S.selectedCell = isSel ? null : { date, shift: shift.id };
          render();
        },
      };
      // Drag & drop target (desktop only)
      if (canEdit && !_isTouchDev) {
        tdProps.ondragover = (ev) => {
          ev.preventDefault();
          ev.dataTransfer.dropEffect = "move";
          ev.currentTarget.style.background = shift.color + "22";
          ev.currentTarget.style.outline = "2px dashed " + shift.color;
        };
        tdProps.ondragleave = (ev) => {
          // Only clear if leaving the cell entirely (not entering child element)
          if (!ev.currentTarget.contains(ev.relatedTarget)) {
            ev.currentTarget.style.background = "";
            ev.currentTarget.style.outline = "";
          }
        };
        tdProps.ondrop = async (ev) => {
          ev.preventDefault();
          ev.currentTarget.style.background = "";
          ev.currentTarget.style.outline = "";
          try {
            const data = JSON.parse(ev.dataTransfer.getData("text/plain"));
            const { empId, fromDate, fromShift } = data;
            // Same cell - do nothing
            if (fromDate === date && fromShift === shift.id) return;
            // Check if employee is already in target cell
            const targetIds = S.schedule[date]?.[shift.id] || [];
            if (targetIds.includes(empId)) {
              toast("העובד כבר משובץ למשמרת הזאת", "err");
              return;
            }

            const empName = getEmp(empId)?.name || "העובד";
            const targetShiftLabel = shift.label;

            // CHECK 1: Block check - did this employee block this shift?
            const blockShiftId = groupOf(shift.id);
            const empBlocked = S.availSubmissions.some(
              (s) =>
                s.employee_id === empId &&
                (s.slots || []).some((sl) => {
                  if (sl.date && sl.date === date)
                    return sl.shift === blockShiftId || sl.shift === shift.id;
                  return false;
                })
            );
            if (empBlocked) {
              if (
                !(await uiConfirm({
                  title: "העובד חסם משמרת זו",
                  message: empName + " חסם את " + targetShiftLabel + " ביום זה.",
                  tone: "warn",
                  okLabel: "שבץ בכל זאת",
                }))
              )
                return;
            }

            // CHECK 2: Vacation/reserve/exam
            const vac = S.vacations.find(
              (v) =>
                v.employee_id === empId &&
                v.status === "approved" &&
                date >= v.start_date &&
                date <= v.end_date
            );
            if (vac) {
              const vacLabel =
                vac.type === "reserve" ? "מילואים" : vac.type === "exam" ? "מבחן" : "חופש";
              if (
                !(await uiConfirm({
                  title: "העובד בהיעדרות",
                  message: empName + " ב" + vacLabel + " בתאריך זה.",
                  tone: "warn",
                  okLabel: "שבץ בכל זאת",
                }))
              )
                return;
            }

            // CHECK 3: Cross-week rest (night yesterday → morning today)
            const crossConflict = await checkShiftConflictAsync(
              date,
              shift.id,
              empId,
              fromDate,
              fromShift
            );
            if (crossConflict) {
              if (
                !(await uiConfirm({
                  title: "התנגשות שעות",
                  message: crossConflict,
                  tone: "warn",
                  okLabel: "שבץ בכל זאת",
                }))
              )
                return;
            }

            // Snapshot for undo (any manual move should be undoable, just like click-assign).
            const dragEmpName = getEmp(empId)?.name?.split(" ")[0] || "עובד";
            pushScheduleHistory("העברת " + dragEmpName);

            // Remove from source
            if (S.schedule[fromDate] && S.schedule[fromDate][fromShift]) {
              S.schedule[fromDate][fromShift] = S.schedule[fromDate][fromShift].filter(
                (id) => id !== empId
              );
            }
            // Also drop the source's lock, if any — the manual decision moved with the chip.
            const oldLockKeyDrag = fromDate + "|" + fromShift;
            if (S.lockedSlots[oldLockKeyDrag]) S.lockedSlots[oldLockKeyDrag].delete(empId);
            // Add to target
            if (!S.schedule[date]) S.schedule[date] = {};
            if (!S.schedule[date][shift.id]) S.schedule[date][shift.id] = [];
            S.schedule[date][shift.id].push(empId);
            // Auto-lock: dragging is a manual assignment, protect from auto-schedule reset.
            const newLockKeyDrag = date + "|" + shift.id;
            if (!S.lockedSlots[newLockKeyDrag]) S.lockedSlots[newLockKeyDrag] = new Set();
            S.lockedSlots[newLockKeyDrag].add(empId);

            // Move custom hours and notes if exist
            const oldChKey = fromDate + "|" + fromShift + "|" + empId;
            const newChKey = date + "|" + shift.id + "|" + empId;
            if (S.customHours[oldChKey]) {
              S.customHours[newChKey] = S.customHours[oldChKey];
              delete S.customHours[oldChKey];
            }
            const oldNoteKey = fromDate + "|" + fromShift + "|" + empId;
            const newNoteKey = date + "|" + shift.id + "|" + empId;
            if (S.assignRoles?.[oldNoteKey]) {
              S.assignRoles[newNoteKey] = S.assignRoles[oldNoteKey];
              delete S.assignRoles[oldNoteKey];
            }
            if (S.assignmentNotes[oldNoteKey]) {
              S.assignmentNotes[newNoteKey] = S.assignmentNotes[oldNoteKey];
              delete S.assignmentNotes[oldNoteKey];
            }

            invalidateMemo && invalidateMemo();
            render();
            saveScheduleToDB();
            if (typeof logAction === "function") {
              logAction("drag_drop_move", {
                empId,
                from: { date: fromDate, shift: fromShift },
                to: { date, shift: shift.id },
              });
            }
            toast("הועבר ✓");
          } catch (err) {
            console.error("Drag drop error:", err);
            toast("שגיאה בגרירה: " + (err?.message || err), "err");
          }
        };
      }
      const td = e("td", tdProps);
      const cov = cellCoverage(date, shift.id, empIds, getEmp);
      const secs = cov ? roleSections(cov, shift.id, empIds) : null;
      if (secs) secs.nodes.forEach((n) => td.appendChild(n));
      if (empIds.length === 0) {
        if (!secs) td.appendChild(div("cell-empty", ["ריק"]));
      } else {
        empIds.forEach((empId) => {
          const emp = getEmp(empId);
          if (!emp) return;
          const i = empIdx(empId);
          const col = ec(i);
          const ch = S.customHours[date + "|" + shift.id + "|" + empId];
          const isFilteredOut = S.schedFilter && S.schedFilter !== empId;
          const isHighlighted = S.schedFilter && S.schedFilter === empId;
          const chipProps = {
            class: "emp-chip",
            style: `background:${isHighlighted ? col + "44" : col + "22"};border:${isHighlighted ? "2px" : "1px"} solid ${isHighlighted ? col : col + "44"};color:${col};opacity:${isFilteredOut ? "0.2" : "1"};${isHighlighted ? "box-shadow:0 0 8px " + col + "44;" : ""};cursor:${isManager() ? "grab" : "default"}`,
          };
          // Drag & drop only on desktop (not touch devices)
          const isTouchDevice = !canMouseDrag();
          if (canSched() && !isTouchDevice) {
            chipProps.draggable = "true";
            chipProps.ondragstart = (ev) => {
              ev.dataTransfer.setData(
                "text/plain",
                JSON.stringify({ empId: empId, fromDate: date, fromShift: shift.id })
              );
              ev.dataTransfer.effectAllowed = "move";
              ev.dataTransfer.dropEffect = "move";
              // The drag target can be a text node (no .style) — dim the chip itself.
              const chip = ev.currentTarget;
              setTimeout(() => {
                if (chip?.style) chip.style.opacity = "0.3";
              }, 0);
            };
            chipProps.ondragend = (ev) => {
              const chip = ev.currentTarget || ev.target;
              if (chip?.style) chip.style.opacity = "";
            };
          }
          // Parse note for tags and free text
          const noteKey = date + "|" + shift.id + "|" + empId;
          const rawNote = S.assignmentNotes[noteKey] || "";
          let chipTags = [];
          let chipNoteText = "";
          if (rawNote.startsWith("🏷️ ")) {
            const parts = rawNote.split(" | ");
            chipTags = parts[0]
              .replace("🏷️ ", "")
              .split(", ")
              .map((t) => t.trim())
              .filter(Boolean);
            chipNoteText = parts.slice(1).join(" | ");
          } else if (rawNote) {
            chipNoteText = rawNote;
          }

          // Always show hours: custom-per-employee if set, otherwise the shift's default.
          // Uses DAY_SHIFT_OVERRIDES so day-specific hours (Thu night 22:45-07:30,
          // Fri/Sat mornings with their own times) show correctly on each chip.
          const dowForChip = new Date(date + "T00:00:00").getDay();
          const overridesForChip = DAY_SHIFT_OVERRIDES[dowForChip];
          const shiftForHours =
            (overridesForChip && overridesForChip.find((s) => s.id === shift.id)) || shift;
          const displayStart = ch?.start || shiftForHours.start;
          const displayEnd = ch?.end || shiftForHours.end;
          const hasCustom = !!ch;

          const chip = e("div", chipProps, [
            // Name row with color dot
            e("div", { class: "emp-chip-row" }, [
              e(
                "span",
                { style: `width:6px;height:6px;border-radius:50%;background:${col};flex-shrink:0` },
                ""
              ),
              e("span", { style: "font-weight:700" }, emp.name.split(" ")[0]),
            ]),
            // Hours row — always visible. direction:ltr keeps "07:00-15:00" from reversing
            // to "15:00-07:00" inside the RTL app frame.
            e(
              "div",
              {
                class: "emp-chip-hours",
                style: "direction:ltr;text-align:center;color:#F59E0B;font-weight:700",
              },
              [e("span", { style: "margin-left:3px" }, "⏰"), displayStart + "–" + displayEnd]
            ),
            // System tags
            chipTags.length > 0
              ? e(
                  "div",
                  { class: "emp-chip-tags" },
                  chipTags.map((t) => e("span", { class: "emp-chip-tag" }, "🏷️ " + t))
                )
              : null,
            // Free-text note
            chipNoteText ? e("div", { class: "emp-chip-note" }, "📝 " + chipNoteText) : null,
          ]);
          (secs ? secs.box(empId) : td).appendChild(chip);
        });
      }
      row.appendChild(td);
    });
    tbody.appendChild(row);
  });
  tbl.appendChild(tbody);
  gridWrap.appendChild(tbl);
  gridCard.appendChild(gridWrap);
  wrap.appendChild(gridCard);

  // Cell editor
  if (S.selectedCell) {
    wrap.appendChild(viewCellEditor(S.selectedCell.date, S.selectedCell.shift));
  }

  // Workload
  wrap.appendChild(viewWorkload(wd));
  return wrap;
}

// Stations / branches filter for the schedule (S.stationFilter = id | null).
// A shift without a station ("כל הסניפים") always shows.
function inStationFilter(shift) {
  if (!stationsEnabled() || !S.stationFilter || !stationById(S.stationFilter)) return true;
  const sid = stationOf(shift.id);
  return !sid || sid === S.stationFilter;
}
function stationFilterBar() {
  if (!stationsEnabled() || STATIONS.length < 2) return null;
  const cur = stationById(S.stationFilter) ? S.stationFilter : null;
  const chip = (id, label) =>
    e(
      "button",
      {
        type: "button",
        class: "stf-chip" + (cur === id ? " on" : "") + (id ? " no-tr" : ""),
        onclick: () => {
          S.stationFilter = id;
          S.selectedCell = null;
          render();
        },
      },
      label
    );
  return e("div", { class: "stf-bar" }, [
    chip(null, "כל ה" + stWord(true)),
    ...STATIONS.map((st) => chip(st.id, st.name)),
  ]);
}

// Job roles: one section per role inside a shift cell ("מאבטח 2/3"), people
// sitting in that role below it, and a general section for anyone without.
function roleSections(cov, shiftId, empIds) {
  const rc = roleCountsFor(shiftId) || {};
  const nodes = [];
  const boxes = {};
  JOB_ROLES.forEach((r) => {
    const need = rc[r.id] || 0;
    const have = empIds.filter((id) => cov.roleOf[id] === r.id).length;
    if (!need && !have) return;
    const box = e("div", { class: "rl-sec-list" });
    nodes.push(
      e("div", { class: "rl-sec", style: "--rc:" + r.color }, [
        e("div", { class: "rl-sec-h" }, [
          e("span", { class: "no-tr" }, r.name),
          e("span", { class: "rl-sec-n" + (have < need ? " low" : "") }, have + "/" + need),
        ]),
        box,
      ])
    );
    boxes[r.id] = box;
  });
  if (empIds.some((id) => !cov.roleOf[id])) {
    const box = e("div", { class: "rl-sec-list" });
    nodes.push(
      e("div", { class: "rl-sec", style: "--rc:#64748B" }, [
        e("div", { class: "rl-sec-h" }, [e("span", "כללי")]),
        box,
      ])
    );
    boxes[""] = box;
  }
  return { nodes, box: (id) => boxes[cov.roleOf[id] || ""] };
}

// Job roles: the role a person fills in a shift (derived), and what is missing.
function roleTag(cov, empId) {
  const r = cov && roleById(cov.roleOf[empId]);
  return r ? e("span", { class: "rl-tag no-tr", style: "--rc:" + r.color }, r.name) : null;
}
function roleMissing(cov) {
  if (!cov || !cov.missing.length) return null;
  return e(
    "div",
    { class: "rl-miss" },
    "חסר: " + cov.missing.map((m) => m.role.name + (m.n > 1 ? " ×" + m.n : "")).join(", ")
  );
}

export function viewScheduleDayMobile(wd) {
  const wrap = e("div", { class: "sched-day-view", style: "display:block" });
  if (S.schedDayIdx == null || S.schedDayIdx < 0 || S.schedDayIdx > 6) S.schedDayIdx = 0;
  const date = wd[S.schedDayIdx];
  const dt = new Date(date + "T00:00:00");
  const isToday = date === today();
  const holiday = getHoliday(date);

  // Swipe navigation — swipe right → previous day, swipe left → next day.
  // Keeps the finger interaction natural on a phone: pull the calendar in the direction you want.
  let touchStartX = null,
    touchStartY = null;
  wrap.ontouchstart = (ev) => {
    if (ev.touches.length !== 1) {
      touchStartX = null;
      return;
    }
    touchStartX = ev.touches[0].clientX;
    touchStartY = ev.touches[0].clientY;
  };
  wrap.ontouchend = (ev) => {
    if (touchStartX == null) return;
    const endX = (ev.changedTouches[0] || {}).clientX;
    const endY = (ev.changedTouches[0] || {}).clientY;
    if (endX == null) return;
    const dx = endX - touchStartX;
    const dy = endY - touchStartY;
    touchStartX = null;
    // Threshold: 60px horizontal and mostly horizontal, otherwise ignore.
    if (Math.abs(dx) < 60 || Math.abs(dy) > Math.abs(dx)) return;
    haptic(10);
    // In RTL the natural swipe: right → previous day, left → next day.
    if (dx > 0) {
      // Swipe right — previous day
      if (S.schedDayIdx > 0) {
        S.schedDayIdx--;
        render();
      } else {
        S.weekOffset--;
        S.schedDayIdx = 6;
        loadSchedule().then(() => render());
      }
    } else {
      // Swipe left — next day
      if (S.schedDayIdx < 6) {
        S.schedDayIdx++;
        render();
      } else {
        S.weekOffset++;
        S.schedDayIdx = 0;
        loadSchedule().then(() => render());
      }
    }
  };

  // Navigation row
  const navRow = e("div", { class: "sched-day-nav" }, [
    btn("btn-sm btn-sm-gray", "→", () => {
      haptic(8);
      if (S.schedDayIdx > 0) {
        S.schedDayIdx--;
        render();
      } else {
        // Go to previous week's Saturday
        S.weekOffset--;
        S.schedDayIdx = 6;
        loadSchedule().then(() => render());
      }
    }),
    e("div", { style: "flex:1;text-align:center" }, [
      e(
        "div",
        {
          style:
            "font-weight:800;font-size:15px;color:" + (isToday ? "var(--t-blue)" : "var(--c-text)"),
        },
        DAYS[dt.getDay()] + " " + dt.getDate() + "/" + (dt.getMonth() + 1) + "/" + dt.getFullYear()
      ),
      isToday
        ? e(
            "div",
            { style: "font-size:10px;color:var(--t-blue);font-weight:700;margin-top:2px" },
            "היום"
          )
        : null,
      holiday
        ? e(
            "div",
            { style: "font-size:10px;color:var(--t-amber);font-weight:700;margin-top:2px" },
            "✡️ " + holiday
          )
        : null,
    ]),
    btn("btn-sm btn-sm-gray", "←", () => {
      haptic(8);
      if (S.schedDayIdx < 6) {
        S.schedDayIdx++;
        render();
      } else {
        // Go to next week's Sunday
        S.weekOffset++;
        S.schedDayIdx = 0;
        loadSchedule().then(() => render());
      }
    }),
  ]);
  wrap.appendChild(navRow);

  // Today shortcut
  if (!isToday) {
    wrap.appendChild(
      e("div", { style: "text-align:center;margin-bottom:10px" }, [
        btn("btn-sm btn-sm-blue", "← היום", () => {
          const todayStr = today();
          const todayDt = new Date(todayStr + "T00:00:00");
          const curWeekStart = new Date(wd[0] + "T00:00:00");
          // Calculate offset from current week
          const diffMs = todayDt - curWeekStart;
          const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
          if (diffDays >= 0 && diffDays < 7) {
            // In this week
            S.schedDayIdx = diffDays;
            render();
          } else {
            S.weekOffset = 0;
            S.schedDayIdx = todayDt.getDay();
            loadSchedule().then(() => render());
          }
        }),
      ])
    );
  }

  // Day card with shifts
  const dayCard = e("div", { class: "sched-day-card" });

  // Get absences for this day (managers only)
  if (isManager()) {
    const dayAbs = S.vacations.filter(
      (v) =>
        v.status === "approved" && v.type !== "exam" && date >= v.start_date && date <= v.end_date
    );
    const dayExams = S.vacations.filter(
      (v) =>
        v.type === "exam" && v.status === "approved" && date >= v.start_date && date <= v.end_date
    );
    const dayBlocks = (S.availSubmissions || []).filter((b) =>
      (b.slots || []).some((sl) => sl.date === date)
    );

    if (dayAbs.length > 0 || dayExams.length > 0 || dayBlocks.length > 0) {
      const absSection = e("div", {
        style: "padding:10px 14px;background:#F59E0B11;border-bottom:1px solid var(--c-line)",
      });
      absSection.appendChild(
        e(
          "div",
          { style: "font-weight:700;font-size:12px;color:#F59E0B;margin-bottom:6px" },
          "🌴 היעדרויות וחסימות"
        )
      );
      dayAbs.forEach((v) => {
        const emp = getEmp(v.employee_id);
        if (!emp) return;
        const icon = v.type === "reserve" ? "🎖️" : "🌴";
        absSection.appendChild(
          e(
            "div",
            { style: "font-size:11px;color:#F59E0B;margin-bottom:2px" },
            icon + " " + emp.name
          )
        );
      });
      dayExams.forEach((v) => {
        const emp = getEmp(v.employee_id);
        if (!emp) return;
        absSection.appendChild(
          e("div", { style: "font-size:11px;color:#10B981;margin-bottom:2px" }, "📝 " + emp.name)
        );
      });
      dayBlocks.forEach((b) => {
        (b.slots || [])
          .filter((sl) => sl.date === date)
          .forEach((sl) => {
            const emp = getEmp(b.employee_id);
            const sh = SHIFT_BY_ID[sl.shift];
            if (!emp || !sh) return;
            absSection.appendChild(
              e(
                "div",
                { style: "font-size:11px;color:#EF4444;margin-bottom:2px" },
                "🚫 " + emp.name + " — " + sh.label
              )
            );
          });
      });
      dayCard.appendChild(absSection);
    }
  }

  // Shifts for this day
  const stBarM = stationFilterBar();
  if (stBarM) wrap.appendChild(stBarM);
  const dayShifts = getShiftsForDate(date).filter(inStationFilter);
  dayShifts.forEach((shift) => {
    const empIds = S.schedule[date]?.[shift.id] || [];
    const isSel = S.selectedCell?.date === date && S.selectedCell?.shift === shift.id;

    const shiftRow = e("div", {
      class: "sched-day-shift-row",
      style:
        "padding:12px 14px;cursor:" +
        (canSched() ? "pointer" : "default") +
        ";border-bottom:1px solid var(--c-bg);background:" +
        (isSel ? "rgba(59,130,246,0.08)" : "transparent") +
        ";border-right:3px solid " +
        (isSel ? shift.color : "transparent"),
      onclick: () => {
        if (!canSched()) return;
        S.selectedCell = isSel ? null : { date, shift: shift.id };
        render();
      },
    });

    // Shift label + hours
    shiftRow.appendChild(
      e("div", { class: "sched-day-shift-label", style: "color:" + shift.color }, [
        e("div", {}, shift.label),
        e(
          "div",
          { class: "sched-day-shift-hours", style: "direction:ltr;text-align:right" },
          shift.start + "–" + shift.end
        ),
      ])
    );

    // Employees in this shift
    const empsDiv = e("div", { class: "sched-day-shift-emps" });
    const cov = cellCoverage(date, shift.id, empIds, getEmp);
    const secsM = cov ? roleSections(cov, shift.id, empIds) : null;
    if (secsM) secsM.nodes.forEach((n) => empsDiv.appendChild(n));
    if (empIds.length === 0) {
      if (!secsM)
        empsDiv.appendChild(
          e("div", { style: "color:var(--c-line2);font-size:12px;font-style:italic" }, "— ריק —")
        );
    } else {
      empIds.forEach((empId) => {
        const emp = getEmp(empId);
        if (!emp) return;
        const idx = empIdx(empId);
        const col = ec(idx);
        const ch = S.customHours[date + "|" + shift.id + "|" + empId];
        const noteKey = date + "|" + shift.id + "|" + empId;
        const rawNote = S.assignmentNotes[noteKey] || "";
        let chipTags = [];
        let chipNoteText = "";
        if (rawNote.startsWith("🏷️ ")) {
          const parts = rawNote.split(" | ");
          chipTags = parts[0]
            .replace("🏷️ ", "")
            .split(", ")
            .map((t) => t.trim())
            .filter(Boolean);
          chipNoteText = parts.slice(1).join(" | ");
        } else if (rawNote) {
          chipNoteText = rawNote;
        }

        (secsM ? secsM.box(empId) : empsDiv).appendChild(
          e(
            "div",
            {
              style:
                "background:" +
                col +
                "18;border:1px solid " +
                col +
                "44;border-radius:8px;padding:8px 10px",
            },
            [
              e("div", { style: "display:flex;align-items:center;gap:6px" }, [
                e(
                  "span",
                  {
                    style:
                      "width:8px;height:8px;border-radius:50%;background:" + col + ";flex-shrink:0",
                  },
                  ""
                ),
                e("span", { style: "font-weight:700;font-size:13px;color:" + col }, emp.name),
              ]),
              ch
                ? e(
                    "div",
                    {
                      style:
                        "direction:ltr;text-align:center;font-size:11px;color:#F59E0B;font-weight:700;margin-top:3px",
                    },
                    "⏰ " + ch.start + "–" + ch.end
                  )
                : null,
              chipTags.length > 0
                ? e(
                    "div",
                    { style: "display:flex;flex-wrap:wrap;gap:3px;margin-top:4px" },
                    chipTags.map((t) =>
                      e(
                        "span",
                        {
                          style:
                            "background:rgba(var(--rgb-ink),0.08);font-size:10px;padding:2px 7px;border-radius:6px;color:var(--c-text)",
                        },
                        "🏷️ " + t
                      )
                    )
                  )
                : null,
              chipNoteText
                ? e(
                    "div",
                    { style: "font-size:10px;color:#F59E0B;margin-top:3px;font-style:italic" },
                    "📝 " + chipNoteText
                  )
                : null,
            ]
          )
        );
      });
    }
    shiftRow.appendChild(empsDiv);
    dayCard.appendChild(shiftRow);
  });
  wrap.appendChild(dayCard);

  // Cell editor (if a cell is selected)
  if (S.selectedCell && S.selectedCell.date === date) {
    wrap.appendChild(viewCellEditor(S.selectedCell.date, S.selectedCell.shift));
  }

  return wrap;
}

export function viewCellEditor(date, shiftId) {
  const shift = SHIFT_BY_ID[shiftId];
  const assignedIds = S.schedule[date]?.[shiftId] || [];
  const editor = div("cell-editor");
  editor.appendChild(
    e("div", { class: "cell-editor-title" }, `✏️ ${shift.label} — ${fmtDate(date)}`)
  );
  // Job roles: one tab per role — the list shows the people who have that
  // role, and a click seats them in it (or moves them to it).
  const cellCov = cellCoverage(date, shiftId, assignedIds, getEmp);
  let roleTab; // role id, or "" for the general seats
  if (cellCov) {
    const rc = roleCountsFor(shiftId) || {};
    const sum = Object.values(rc).reduce((a, n) => a + n, 0);
    const dow = new Date(date + "T00:00:00").getDay();
    const tabs = JOB_ROLES.filter((r) => rc[r.id]).map((r) => r.id);
    if (targetFor(shiftId, dow) > sum || assignedIds.some((id) => !cellCov.roleOf[id]))
      tabs.push("");
    const cellKey = date + "|" + shiftId;
    if (S.cellRoleTab?.key !== cellKey || !tabs.includes(S.cellRoleTab.tab)) {
      const firstMissing = cellCov.missing[0]?.role?.id;
      S.cellRoleTab = { key: cellKey, tab: tabs.includes(firstMissing) ? firstMissing : tabs[0] };
    }
    roleTab = S.cellRoleTab.tab;
    const have = (rid) => assignedIds.filter((id) => (cellCov.roleOf[id] || "") === rid).length;
    editor.appendChild(
      e(
        "div",
        { class: "rl-tabs" },
        tabs.map((rid) => {
          const r = roleById(rid);
          const need = rid ? rc[rid] : Math.max(0, targetFor(shiftId, dow) - sum);
          const h = have(rid);
          return e(
            "button",
            {
              type: "button",
              class: "rl-tab" + (rid === roleTab ? " on" : ""),
              style: "--rc:" + (r ? r.color : "#64748B"),
              onclick: () => {
                S.cellRoleTab = { key: cellKey, tab: rid };
                render();
              },
            },
            [
              e("span", { class: r ? "no-tr" : "" }, r ? r.name : "כללי"),
              e("b", { class: "rl-sec-n" + (h < need ? " low" : "") }, h + "/" + need),
            ]
          );
        })
      )
    );
  }

  const btnWrap = e("div");
  schedulableEmployees().forEach((emp, idx) => {
    const col = ec(idx);
    const vac = S.vacations.find(
      (v) =>
        v.employee_id === emp.id &&
        v.status === "approved" &&
        date >= v.start_date &&
        date <= v.end_date
    );
    const onVac = !!vac;
    const vacIcon = vac?.type === "reserve" ? "🎖️" : vac?.type === "exam" ? "📝" : "🌴";
    const vacLabel = vac?.type === "reserve" ? "מילואים" : vac?.type === "exam" ? "מבחן" : "חופש";
    // Job roles: only people who have the selected role.
    if (roleTab && !empRoleIds(emp).includes(roleTab)) return;
    const isAssigned = assignedIds.includes(emp.id);
    const seatRole = cellCov && isAssigned ? cellCov.roleOf[emp.id] || "" : null;
    const seatHere = seatRole === null || seatRole === (roleTab || "");
    const locked = S.lockedSlots[date + "|" + shiftId]?.has(emp.id);

    // Also dim employees who blocked this exact shift on this exact date, so at a glance
    // the manager sees who's available vs who chose not to. Kept clickable with a confirm.
    const blockShiftId = groupOf(shiftId);
    const isBlocked = S.availSubmissions.some(
      (s) =>
        s.employee_id === emp.id &&
        (s.slots || []).some(
          (sl) => sl.date === date && (sl.shift === blockShiftId || sl.shift === shiftId)
        )
    );

    // Rest-between-shifts check: does the employee's previous shift (in this week's schedule
    // OR the previous week's, for Sun mornings after a Sat night) collide with this shift?
    // Same time-based logic the auto-scheduler uses — 8 hours is the legal floor.
    let restViolation = null;
    {
      // Reuses getShiftsForDate() so day-specific hour overrides (Thu-night 22:45-07:30,
      // Fri/Sat hours, etc.) apply consistently to rest-checks, not just to display.
      const dateStrForDefs = (dt) =>
        dt.getFullYear() +
        "-" +
        String(dt.getMonth() + 1).padStart(2, "0") +
        "-" +
        String(dt.getDate()).padStart(2, "0");
      const findDef = (id, dt) => {
        const dayDefs = getShiftsForDate(dateStrForDefs(dt));
        return dayDefs.find((sh) => sh.id === id) || SHIFTS.find((sh) => sh.id === id);
      };
      const dObj = new Date(date + "T00:00:00");
      const thisDef = findDef(shiftId, dObj);
      if (thisDef) {
        const startHM = (thisDef.start || "07:00").split(":").map(Number);
        const shiftStartTs = dObj.getTime() + startHM[0] * 3600000 + startHM[1] * 60000;

        // Scan yesterday, today, AND tomorrow. We need tomorrow because: if I'm placing
        // "night" today, the END of my night (next morning ~07:00) may conflict with a
        // morning/morning2 shift tomorrow that was already assigned to this employee.
        const yesterday = new Date(dObj.getTime() - 86400000);
        const tomorrow = new Date(dObj.getTime() + 86400000);
        const daysToScan = [
          [yesterday, -1],
          [dObj, 0],
          [tomorrow, 1],
        ];

        // Also compute THIS shift's end time for forward rest check
        const endHMThis = (thisDef.end || "00:00").split(":").map(Number);
        const endMinThis = endHMThis[0] * 60 + endHMThis[1];
        const startMinThis = startHM[0] * 60 + startHM[1];
        let shiftEndTs = dObj.getTime() + endHMThis[0] * 3600000 + endHMThis[1] * 60000;
        if (endMinThis <= startMinThis) shiftEndTs += 86400000; // this shift crosses midnight

        let minRest = Infinity;
        daysToScan.forEach(([d, _offset]) => {
          const dStr =
            d.getFullYear() +
            "-" +
            String(d.getMonth() + 1).padStart(2, "0") +
            "-" +
            String(d.getDate()).padStart(2, "0");
          const daySched = S.schedule[dStr] || {};
          Object.keys(daySched).forEach((prevShiftId) => {
            if (!(daySched[prevShiftId] || []).includes(emp.id)) return;
            if (dStr === date && prevShiftId === shiftId) return; // this exact slot doesn't count
            const prevSh = findDef(prevShiftId, d);
            if (!prevSh) return;
            const endHM = (prevSh.end || "00:00").split(":").map(Number);
            const startHM2 = (prevSh.start || "00:00").split(":").map(Number);
            const startMin = startHM2[0] * 60 + startHM2[1];
            const endMin = endHM[0] * 60 + endHM[1];
            let otherStartTs = d.getTime() + startHM2[0] * 3600000 + startHM2[1] * 60000;
            let otherEndTs = d.getTime() + endHM[0] * 3600000 + endHM[1] * 60000;
            if (endMin <= startMin) otherEndTs += 86400000; // other shift crosses midnight

            // Two measurements, keep the smaller:
            //   1) BACKWARD: rest between other shift ending and this one starting
            //   2) FORWARD:  rest between this shift ending and other one starting
            // The smaller of the two is the real violation if any.
            const restBackward = (shiftStartTs - otherEndTs) / 3600000;
            const restForward = (otherStartTs - shiftEndTs) / 3600000;
            // Only consider shifts within 24h window on either side
            if (restBackward >= 0 && restBackward < 24 && restBackward < minRest)
              minRest = restBackward;
            if (restForward >= 0 && restForward < 24 && restForward < minRest)
              minRest = restForward;
            // Overlap case (either direction < 0 means overlap)
            if (restBackward < 0 && restBackward > -24) minRest = Math.min(minRest, restBackward);
            if (restForward < 0 && restForward > -24) minRest = Math.min(minRest, restForward);
          });
        });

        // Round to one decimal before comparing — protects against float precision issues
        // where 7.0h could compute to 6.9999… and false-trigger the warning.
        const restRounded = Math.round(minRest * 10) / 10;
        if (minRest < 0 && minRest !== Infinity) {
          restViolation = "כבר משובץ למשמרת חופפת";
        } else if (restRounded < 7 && minRest !== Infinity) {
          restViolation = "פחות מ-7 שעות מנוחה (" + restRounded + " שעות)";
        }
        // 7 hours and above is legitimate — no warning at all.
      }
    }

    // Combined "dimmed" state — vacation, blocked shift, OR insufficient rest.
    const dimmedBecause = onVac
      ? vacLabel
      : isBlocked
        ? "חסם משמרת זו"
        : restViolation
          ? restViolation
          : null;
    const showDimmed = !!dimmedBecause && !isAssigned;

    const chip = e(
      "button",
      {
        class: "cell-emp-btn" + (isAssigned && seatHere ? " assigned" : ""),
        style: `background:${isAssigned && seatHere ? col + "33" : "var(--c-bg)"};border:1px ${isAssigned && !seatHere ? "dashed" : "solid"} ${isAssigned ? col : col + "44"};color:${col};opacity:${showDimmed ? 0.45 : 1}`,
        title: dimmedBecause ? emp.name + " — " + dimmedBecause : "",
        onclick: async () => {
          // If employee is on vacation/reserve/exam, ask for confirmation before assigning
          if (onVac && !isAssigned) {
            if (
              !(await uiConfirm({
                title: "העובד בהיעדרות",
                message: emp.name + " ב" + vacLabel + " בתאריך " + fmtDate(date),
                tone: "warn",
                okLabel: "שבץ בכל זאת",
              }))
            )
              return;
          }
          // Same for a shift they explicitly blocked
          if (isBlocked && !isAssigned) {
            if (
              !(await uiConfirm({
                title: "העובד חסם משמרת זו",
                message: emp.name + " ביקש לא לעבוד במשמרת זו.",
                tone: "warn",
                okLabel: "שבץ בכל זאת",
              }))
            )
              return;
          }
          // Same for insufficient rest between shifts
          if (restViolation && !isAssigned) {
            if (
              !(await uiConfirm({
                title: "בעיית מנוחה בין משמרות",
                message: emp.name + ": " + restViolation,
                tone: "warn",
                okLabel: "שבץ בכל זאת",
              }))
            )
              return;
          }
          toggleCellEmp(date, shiftId, emp.id, cellCov ? roleTab || null : undefined);
        },
      },
      [
        e("span", { style: `width:7px;height:7px;border-radius:50%;background:${col}` }, ""),
        e("span", {}, emp.name),
        // Seated in another role in this shift → show where.
        isAssigned && !seatHere
          ? e(
              "span",
              { class: "rl-tag no-tr", style: "--rc:" + (roleById(seatRole)?.color || "#64748B") },
              roleById(seatRole)?.name || "כללי"
            )
          : null,
        onVac ? e("span", { style: "font-size:11px", title: vacLabel }, vacIcon) : null,
        isBlocked && !onVac
          ? e("span", { style: "font-size:11px", title: "חסם משמרת זו" }, "🚫")
          : null,
        restViolation && !onVac && !isBlocked
          ? e("span", { style: "font-size:11px", title: restViolation }, "⏰")
          : null,
        locked ? e("span", {}, "🔒") : null,
      ]
    );
    btnWrap.appendChild(chip);

    if (isAssigned) {
      // Lock button
      const lockBtn = e(
        "button",
        {
          class: "btn-icon",
          title: locked ? "שחרר נעילה" : "נעל שיבוץ",
          style: "margin-right:-8px;margin-left:4px",
          onclick: (ev) => {
            ev.stopPropagation();
            toggleLock(date, shiftId, emp.id);
          },
        },
        locked ? "🔒" : "🔓"
      );
      btnWrap.appendChild(lockBtn);

      // Custom hours button
      const chKey = date + "|" + shiftId + "|" + emp.id;
      const existingCh = S.customHours[chKey];
      // Note button
      const noteKey = date + "|" + shiftId + "|" + emp.id;
      const existingNote = S.assignmentNotes[noteKey];
      const noteBtn = e(
        "button",
        {
          class: "btn-icon",
          title: "הערה",
          style:
            "margin-right:-8px;margin-left:4px;font-size:12px;color:" +
            (existingNote ? "#F59E0B" : "var(--c-line2)"),
          onclick: (ev) => {
            ev.stopPropagation();
            const editorId = "note-editor-" + noteKey.replace(/[|]/g, "_");
            const existingEditor = document.getElementById(editorId);
            if (existingEditor) {
              existingEditor.remove();
              return;
            }

            // Parse existing note - separate system tags from free text
            // Format: "🏷️ Sys1, Sys2 | free text" or just plain
            let existingTags = [];
            let existingText = "";
            if (existingNote) {
              const parts = existingNote.split(" | ");
              if (parts[0].startsWith("🏷️ ")) {
                existingTags = parts[0]
                  .replace("🏷️ ", "")
                  .split(", ")
                  .filter((x) => x.trim());
                existingText = parts.slice(1).join(" | ");
              } else {
                existingText = existingNote;
              }
            }

            const selectedTags = new Set(existingTags);
            const editorDiv = e("div", {
              id: editorId,
              style:
                "display:flex;flex-direction:column;gap:8px;background:var(--c-bg);border:1px solid var(--c-line);border-radius:10px;padding:10px;margin:4px;width:100%;max-width:380px",
            });

            // System chips picker
            const systems = isFeatureEnabled("qualifications") ? S.systems || [] : [];
            if (systems.length > 0) {
              editorDiv.appendChild(
                e(
                  "div",
                  { style: "font-size:10px;color:var(--c-muted);font-weight:700" },
                  "🏷️ בחר מערכות:"
                )
              );
              const chipsRow = e("div", { style: "display:flex;flex-wrap:wrap;gap:4px" });
              systems.forEach((sys) => {
                const isSel = selectedTags.has(sys);
                const chipBtn = e(
                  "button",
                  {
                    "data-sys": sys,
                    style: `padding:4px 10px;border-radius:14px;border:1px solid ${isSel ? "#3B82F6" : "var(--c-line)"};background:${isSel ? "#3B82F644" : "var(--c-surface)"};color:${isSel ? "var(--t-blue)" : "var(--c-text2)"};font-size:11px;font-weight:600;cursor:pointer;font-family:inherit`,
                    onclick: (ev2) => {
                      ev2.stopPropagation();
                      if (selectedTags.has(sys)) selectedTags.delete(sys);
                      else selectedTags.add(sys);
                      // Re-style this chip
                      const newSel = selectedTags.has(sys);
                      ev2.target.style.background = newSel ? "#3B82F644" : "var(--c-surface)";
                      ev2.target.style.color = newSel ? "var(--t-blue)" : "var(--c-text2)";
                      ev2.target.style.borderColor = newSel ? "#3B82F6" : "var(--c-line)";
                    },
                  },
                  sys
                );
                chipsRow.appendChild(chipBtn);
              });
              editorDiv.appendChild(chipsRow);
            } else {
              editorDiv.appendChild(
                e(
                  "div",
                  { style: "font-size:10px;color:var(--c-line2);font-style:italic" },
                  "💡 הוסף מערכות בהגדרות לבחירה מהירה"
                )
              );
            }

            // Free text input
            editorDiv.appendChild(
              e(
                "div",
                { style: "font-size:10px;color:var(--c-muted);font-weight:700;margin-top:4px" },
                "💬 הערה חופשית:"
              )
            );
            const textInp = e("input", {
              type: "text",
              value: existingText,
              placeholder: "הערה (אופציונלי)",
              style:
                "background:var(--c-surface);border:1px solid var(--c-line);border-radius:6px;color:var(--c-text);font-size:13px;padding:6px 10px;font-family:inherit;width:100%;box-sizing:border-box",
              id: "note-inp-" + noteKey.replace(/[|]/g, "_"),
            });
            editorDiv.appendChild(textInp);

            // Action buttons
            const btnRow = e("div", { style: "display:flex;gap:6px" });
            btnRow.appendChild(
              e(
                "button",
                {
                  style:
                    "flex:1;background:#10B98122;border:1px solid #10B98144;color:#10B981;border-radius:6px;padding:6px 12px;font-size:12px;font-family:inherit;font-weight:700;cursor:pointer",
                  onclick: (ev2) => {
                    ev2.stopPropagation();
                    const txt = document
                      .getElementById("note-inp-" + noteKey.replace(/[|]/g, "_"))
                      .value.trim();
                    const tags = Array.from(selectedTags);
                    let combined = "";
                    if (tags.length > 0 && txt) combined = "🏷️ " + tags.join(", ") + " | " + txt;
                    else if (tags.length > 0) combined = "🏷️ " + tags.join(", ");
                    else combined = txt;
                    if (combined) S.assignmentNotes[noteKey] = combined;
                    else delete S.assignmentNotes[noteKey];
                    saveScheduleToDB();
                    toast("הערה נשמרה ✓");
                    render();
                  },
                },
                "💾 שמור"
              )
            );
            btnRow.appendChild(
              e(
                "button",
                {
                  style:
                    "background:#EF444422;border:1px solid #EF444444;color:#EF4444;border-radius:6px;padding:6px 12px;font-size:12px;font-family:inherit;font-weight:700;cursor:pointer",
                  onclick: (ev2) => {
                    ev2.stopPropagation();
                    delete S.assignmentNotes[noteKey];
                    saveScheduleToDB();
                    toast("הערה הוסרה");
                    render();
                  },
                },
                "מחק"
              )
            );
            btnRow.appendChild(
              e(
                "button",
                {
                  style:
                    "background:rgba(var(--rgb-muted),0.13);border:1px solid rgba(var(--rgb-muted),0.27);color:var(--c-text2);border-radius:6px;padding:6px 12px;font-size:12px;font-family:inherit;font-weight:700;cursor:pointer",
                  onclick: (ev2) => {
                    ev2.stopPropagation();
                    document.getElementById(editorId)?.remove();
                  },
                },
                "ביטול"
              )
            );
            editorDiv.appendChild(btnRow);

            btnWrap.appendChild(editorDiv);
          },
        },
        existingNote ? "📝" : "💬"
      );
      btnWrap.appendChild(noteBtn);

      const hoursBtn = e(
        "button",
        {
          class: "btn-icon",
          title: "ערוך שעות",
          style: "margin-right:-8px;margin-left:4px;font-size:12px;color:var(--c-text2)",
          onclick: (ev) => {
            ev.stopPropagation();
            // Use day-specific shift definition — Thu-night, Fri and Sat have different
            // hours than the generic weekday defaults.
            const sh = getShiftsForDate(date).find((s) => s.id === shiftId) || SHIFT_BY_ID[shiftId];
            const curStart = existingCh?.start || sh.start;
            const curEnd = existingCh?.end || sh.end;
            // Show inline editor
            const existingEditor = document.getElementById(
              "hours-editor-" + chKey.replace(/[|]/g, "_")
            );
            if (existingEditor) {
              existingEditor.remove();
              return;
            }
            const autoSaveHours = () => {
              const s = document.getElementById("ch-start-" + chKey.replace(/[|]/g, "_"))?.value;
              const en = document.getElementById("ch-end-" + chKey.replace(/[|]/g, "_"))?.value;
              if (!s || !en) return;
              const prev = S.customHours[chKey];
              if (prev ? prev.start === s && prev.end === en : s === sh.start && en === sh.end)
                return;
              if (s === sh.start && en === sh.end) delete S.customHours[chKey];
              else S.customHours[chKey] = { start: s, end: en };
              saveScheduleToDB();
              // No toast here: toast() re-renders, which would close this inline
              // editor while the user is still picking the end time.
              const ok = document.getElementById("hours-editor-" + chKey.replace(/[|]/g, "_"));
              if (ok) ok.style.borderColor = "#10B981";
            };
            const editorDiv = e(
              "div",
              {
                id: "hours-editor-" + chKey.replace(/[|]/g, "_"),
                style:
                  "display:inline-flex;align-items:center;gap:6px;background:var(--c-bg);border:1px solid var(--c-line);border-radius:8px;padding:6px 10px;margin:4px",
              },
              [
                e(
                  "span",
                  { style: "font-size:11px;color:var(--c-text2)" },
                  emp.name.split(" ")[0] + ":"
                ),
                e("input", {
                  type: "time",
                  value: curStart,
                  class: "fi",
                  style: "font-size:12px;padding:6px 8px;border-radius:6px",
                  id: "ch-start-" + chKey.replace(/[|]/g, "_"),
                  // Save as soon as a time is picked — closing the cell without
                  // pressing "שמור" used to silently drop the change.
                  onchange: () => autoSaveHours(),
                }),
                e("span", { style: "color:var(--c-line2);font-size:11px" }, "—"),
                e("input", {
                  type: "time",
                  value: curEnd,
                  class: "fi",
                  style: "font-size:12px;padding:6px 8px;border-radius:6px",
                  id: "ch-end-" + chKey.replace(/[|]/g, "_"),
                  onchange: () => autoSaveHours(),
                }),
                e(
                  "button",
                  {
                    style:
                      "background:#10B98122;border:1px solid #10B98144;color:#10B981;border-radius:6px;padding:3px 8px;font-size:11px;font-family:inherit;font-weight:700",
                    onclick: (ev2) => {
                      ev2.stopPropagation();
                      const s = document.getElementById(
                        "ch-start-" + chKey.replace(/[|]/g, "_")
                      ).value;
                      const en = document.getElementById(
                        "ch-end-" + chKey.replace(/[|]/g, "_")
                      ).value;
                      if (s && en) {
                        S.customHours[chKey] = { start: s, end: en };
                        saveScheduleToDB();
                        toast("שעות עודכנו ✓");
                        render();
                      }
                    },
                  },
                  "שמור"
                ),
                e(
                  "button",
                  {
                    style:
                      "background:#EF444422;border:1px solid #EF444444;color:#EF4444;border-radius:6px;padding:3px 8px;font-size:11px;font-family:inherit;font-weight:700",
                    onclick: (ev2) => {
                      ev2.stopPropagation();
                      delete S.customHours[chKey];
                      saveScheduleToDB();
                      toast("שעות אופסו");
                      render();
                    },
                  },
                  "אפס"
                ),
              ]
            );
            btnWrap.appendChild(editorDiv);
          },
        },
        "⏰"
      );
      btnWrap.appendChild(hoursBtn);
    }
  });
  editor.appendChild(btnWrap);
  return editor;
}

export function viewWorkload(wd) {
  const counts = {};
  S.employees.forEach((emp) => {
    counts[emp.id] = 0;
  });
  wd.forEach((d) =>
    SHIFTS.forEach((sh) => {
      (S.schedule[d]?.[sh.id] || []).forEach((id) => {
        counts[id] = (counts[id] || 0) + 1;
      });
    })
  );

  if (!S.schedFilter) S.schedFilter = null;
  const card = div("card", [
    e(
      "div",
      { style: "display:flex;justify-content:space-between;align-items:center;margin-bottom:14px" },
      [
        e("div", { class: "card-title", style: "margin-bottom:0" }, "עומס עובדים — השבוע"),
        S.schedFilter
          ? btn("btn-sm btn-sm-gray", "✕ הסר פילטר", () => {
              S.schedFilter = null;
              render();
            })
          : null,
      ]
    ),
  ]);
  schedulableEmployees().forEach((emp, idx) => {
    const count = counts[emp.id] || 0;
    const max = emp.max_shifts_per_week || 5;
    const pct = Math.min(Math.round((count / max) * 100), 100);
    const over = count > max;
    const col = ec(idx);
    const barColor = over ? "#EF4444" : pct > 80 ? "#F59E0B" : "#10B981";
    const isFiltered = S.schedFilter === emp.id;
    card.appendChild(
      div("workload-row", [
        div("workload-info", [
          e(
            "div",
            {
              style: "display:flex;align-items:center;gap:7px;cursor:pointer",
              onclick: () => {
                S.schedFilter = isFiltered ? null : emp.id;
                render();
              },
            },
            [
              e("span", { style: `width:8px;height:8px;border-radius:50%;background:${col}` }, ""),
              e(
                "span",
                {
                  style:
                    "font-size:13px;font-weight:" +
                    (isFiltered ? "800" : "600") +
                    ";color:" +
                    (isFiltered ? "var(--t-blue)" : "var(--c-text)"),
                },
                emp.name
              ),
              isFiltered
                ? e(
                    "span",
                    {
                      style:
                        "font-size:10px;background:#3B82F622;color:var(--t-blue);border:1px solid #3B82F644;border-radius:4px;padding:1px 5px",
                    },
                    "מסונן"
                  )
                : null,
              over
                ? e(
                    "span",
                    {
                      style:
                        "font-size:10px;background:#EF444422;color:#EF4444;border:1px solid #EF444444;border-radius:4px;padding:1px 5px",
                    },
                    "חריגה!"
                  )
                : null,
            ]
          ),
          e(
            "span",
            { style: "font-size:12px;color:" + (over ? "#EF4444" : "var(--c-text2)") },
            `${count}/${max}`
          ),
        ]),
        div("workload-bar-bg", [
          e("div", {
            class: "workload-bar-fill",
            style: `width:${pct}%;background:${isFiltered ? "#3B82F6" : barColor}`,
          }),
        ]),
      ])
    );
  });
  return card;
}

// ── EMPLOYEES ──
export function viewEmployees() {
  const wrap = e("div");
  wrap.appendChild(
    div("section-header", [
      pageTitle("👥", "עובדים", "#6366F1"),
      e("div", { style: "display:flex;gap:8px;align-items:center" }, [
        btn("btn-add", "✉️ הזמן עובד", () => {
          S.showInviteModal = true;
          S.newInvitation = { name: "", email: "", role: "employee" };
          loadInvitations().then(() => render());
        }),
      ]),
    ])
  );

  // Invitations modal
  if (S.showInviteModal) {
    wrap.appendChild(viewInviteModal());
  }

  // Pending invitations list
  const pendingInvs = (S.invitations || []).filter((i) => i.status === "pending");
  if (pendingInvs.length > 0) {
    const invCard = div("card", [
      e(
        "div",
        { style: "font-weight:700;font-size:14px;color:var(--t-blue);margin-bottom:12px" },
        "✉️ הזמנות פתוחות (" + pendingInvs.length + ")"
      ),
    ]);
    pendingInvs.forEach((inv) => {
      const expDate = new Date(inv.expires_at);
      const isExpiringSoon = expDate - new Date() < 12 * 60 * 60 * 1000; // < 12h
      invCard.appendChild(
        e(
          "div",
          {
            style:
              "background:var(--c-bg);border:1px solid var(--c-line);border-radius:10px;padding:10px 14px;margin-bottom:8px",
          },
          [
            e(
              "div",
              {
                style:
                  "display:flex;justify-content:space-between;align-items:start;gap:10px;flex-wrap:wrap",
              },
              [
                e("div", { style: "flex:1;min-width:180px" }, [
                  e(
                    "div",
                    { style: "font-weight:700;font-size:13px;color:var(--c-text)" },
                    inv.name || inv.email
                  ),
                  e(
                    "div",
                    { style: "font-size:11px;color:var(--c-text2);margin-top:2px" },
                    "📧 " + inv.email
                  ),
                  e("div", { style: "font-size:11px;color:var(--c-muted);margin-top:2px" }, [
                    "תפקיד: " + (inv.role === "admin" || inv.role === "manager" ? "מנהל" : "עובד"),
                    " · ",
                    e(
                      "span",
                      { style: "color:" + (isExpiringSoon ? "#F59E0B" : "var(--c-muted)") },
                      "פג: " +
                        expDate.toLocaleString("he-IL", {
                          day: "numeric",
                          month: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })
                    ),
                  ]),
                ]),
                e("div", { style: "display:flex;gap:4px;flex-wrap:wrap" }, [
                  btn("btn-sm btn-sm-blue", "📋", () => copyInviteLink(inv), {
                    title: "העתק לינק",
                  }),
                  btn("btn-sm btn-sm-gray", "📧", () => resendInvitation(inv), {
                    title: "שלח מחדש",
                  }),
                  btn("btn-sm btn-sm-red", "✕", () => revokeInvitation(inv.id), { title: "בטל" }),
                ]),
              ]
            ),
          ]
        )
      );
    });
    wrap.appendChild(invCard);
  }

  // Add form
  if (S.showAddEmp) {
    const form = div("card", [div("card-title", ["עובד חדש"])]);
    const r1 = div("form-row", [
      div("form-col", [
        e("label", { class: "form-label" }, "שם מלא *"),
        e("input", {
          class: "fi",
          placeholder: "ישראל ישראלי",
          value: S.newEmp.name,
          oninput: (ev) => {
            S.newEmp.name = ev.target.value;
          },
        }),
      ]),
      div("form-col", [
        e("label", { class: "form-label" }, "אימייל"),
        e("input", {
          class: "fi",
          type: "email",
          placeholder: "name@example.com",
          value: S.newEmp.email,
          oninput: (ev) => {
            S.newEmp.email = ev.target.value;
          },
        }),
      ]),
    ]);
    const r2 = div("form-row", [
      div("form-col", [
        e("label", { class: "form-label" }, "תעודת זהות"),
        e("input", {
          class: "fi",
          placeholder: "000000000",
          value: S.newEmp.idNumber,
          oninput: (ev) => {
            S.newEmp.idNumber = ev.target.value;
          },
        }),
      ]),
      div("form-col", [
        e("label", { class: "form-label" }, "תפקיד"),
        e(
          "select",
          {
            class: "fi",
            onchange: (ev) => {
              S.newEmp.role = ev.target.value;
            },
          },
          [
            e(
              "option",
              { value: "employee", selected: S.newEmp.role === "employee" ? "selected" : null },
              "עובד"
            ),
            e(
              "option",
              { value: "viewer", selected: S.newEmp.role === "viewer" ? "selected" : null },
              "צפייה בלבד"
            ),
            e(
              "option",
              { value: "admin", selected: S.newEmp.role === "admin" ? "selected" : null },
              "מנהל"
            ),
          ]
        ),
      ]),
    ]);
    form.appendChild(r1);
    form.appendChild(r2);
    form.appendChild(
      div("form-actions", [
        btn("btn-add", "שמור עובד", addEmployee, { style: "flex:1" }),
        btn("btn-sm btn-sm-gray", "ביטול", () => {
          S.showAddEmp = false;
          render();
        }),
      ])
    );
    wrap.appendChild(form);
  }

  // List
  if (S.employees.length === 0) {
    wrap.appendChild(
      div("card", [
        e("div", { style: "text-align:center;padding:40px;color:var(--c-muted)" }, [
          "אין עובדים עדיין",
        ]),
      ])
    );
  } else {
    const card = div("card");
    const tbl = e("table", { class: "emp-table" }, [
      e("thead", [
        e("tr", [
          e("th", {}, "שם"),
          e("th", {}, "אימייל"),
          e("th", {}, "ת.ז."),
          e("th", {}, "תפקיד"),
          e("th", {}, ""),
        ]),
      ]),
    ]);
    const tbody = e("tbody");
    S.employees.forEach((emp, idx) => {
      const col = ec(idx);
      const tr = e("tr", [
        e("td", { style: "font-weight:700" }, [
          e(
            "span",
            {
              style: `display:inline-block;width:8px;height:8px;border-radius:50%;background:${col};margin-left:8px`,
            },
            ""
          ),
          e(
            "span",
            {
              style: "cursor:pointer;border-bottom:1px dashed transparent;transition:all 0.2s",
              onmouseover: (ev) => {
                ev.target.style.borderBottomColor = "#3B82F6";
                ev.target.style.color = "var(--t-blue)";
              },
              onmouseout: (ev) => {
                ev.target.style.borderBottomColor = "transparent";
                ev.target.style.color = "";
              },
              onclick: () => renameEmployee(emp),
              title: "לחץ לעריכת השם",
            },
            emp.name
          ),
          e("span", { style: "font-size:10px;color:var(--c-line2);margin-right:4px" }, "✏️"),
        ]),
        e("td", { style: "color:var(--c-text2)" }, emp.email || "—"),
        e("td", { style: "color:var(--c-muted)" }, emp.id_number || "—"),
        e("td", {}, [
          e(
            "span",
            {},
            emp.role === "admin" || emp.role === "manager"
              ? "מנהל"
              : emp.role === "viewer"
                ? "צפייה בלבד"
                : "עובד"
          ),
          emp.schedule_excluded
            ? e(
                "span",
                {
                  style:
                    "display:inline-block;background:#A855F722;color:var(--t-purple);border:1px solid #A855F744;border-radius:5px;padding:1px 6px;font-size:9px;font-weight:700;margin-right:6px",
                },
                "👔 ניהול בלבד"
              )
            : null,
          emp.employment_end_date
            ? e(
                "span",
                {
                  style:
                    "display:inline-block;background:#EF444422;color:var(--t-red);border:1px solid #EF444444;border-radius:5px;padding:1px 6px;font-size:9px;font-weight:700;margin-right:6px",
                },
                "🚪 עוזב " + emp.employment_end_date.split("-").reverse().slice(0, 2).join("/")
              )
            : null,
        ]),
        e("td", {}, [
          btn(
            "btn-sm btn-sm-blue",
            "✏️ הגבלות",
            () => {
              S.constraintsEmp = emp;
              render();
            },
            { style: "margin-left:4px" }
          ),
          // Only the owner (מנהל ראשי) changes roles — the DB enforces it too.
          emp.id !== S.user.id && isOwner() && emp.id !== S.business?.owner_id
            ? e(
                "select",
                {
                  style:
                    "background:var(--c-bg);border:1px solid var(--c-line);border-radius:6px;color:var(--c-text2);font-size:11px;padding:3px 6px;font-family:inherit;margin-left:4px",
                  onchange: async (ev) => {
                    const newRole = ev.target.value;
                    const { error } = await sb
                      .from("profiles")
                      .update({ role: newRole })
                      .eq("id", emp.id);
                    if (error) {
                      toast("שינוי תפקיד נכשל — " + friendlyError(error), "err");
                      render();
                      return;
                    }
                    await loadEmployees();
                    toast("תפקיד עודכן ✓");
                    render();
                  },
                },
                [
                  e(
                    "option",
                    { value: "employee", selected: emp.role === "employee" ? "selected" : null },
                    "עובד"
                  ),
                  e(
                    "option",
                    { value: "viewer", selected: emp.role === "viewer" ? "selected" : null },
                    "צפייה בלבד"
                  ),
                  e(
                    "option",
                    {
                      value: "admin",
                      selected: emp.role === "admin" || emp.role === "manager" ? "selected" : null,
                    },
                    "מנהל"
                  ),
                ]
              )
            : e("span", { style: "font-size:11px;color:#F59E0B;margin-left:4px" }, ""),
          emp.role === "admin" || emp.role === "manager"
            ? btn(
                emp.schedule_excluded ? "btn-sm btn-sm-purple" : "btn-sm btn-sm-gray",
                emp.schedule_excluded ? "👔 ניהול בלבד" : "👔 שבץ בסידור",
                async () => {
                  const newVal = !emp.schedule_excluded;
                  const { error } = await sb
                    .from("profiles")
                    .update({ schedule_excluded: newVal })
                    .eq("id", emp.id);
                  if (error) {
                    toast(friendlyError(error), "err");
                    return;
                  }
                  await loadEmployees();
                  toast(
                    newVal
                      ? emp.name + " מוסתר מהסידור — ניהול בלבד ✓"
                      : emp.name + " יופיע בסידור ✓"
                  );
                  render();
                },
                {
                  style: "margin-left:4px",
                  title: emp.schedule_excluded
                    ? "כרגע מנהל בלבד — לחץ כדי להחזיר לסידור"
                    : "לחץ כדי להסתיר מהסידור (ניהול בלבד)",
                }
              )
            : null,
          emp.email && emp.id !== S.user.id
            ? btn("btn-sm btn-sm-gray", "🔑", () => resetPassword(emp), {
                style: "margin-left:4px",
                title: "שליחת איפוס סיסמה",
              })
            : null,
          emp.id !== S.user.id
            ? btn("btn-sm btn-sm-red", "🗑️", () => deleteEmployee(emp.id))
            : null,
        ]),
      ]);
      tbody.appendChild(tr);
    });
    tbl.appendChild(tbody);
    card.appendChild(tbl);
    wrap.appendChild(card);
  }

  return wrap;
}

// ── VACATIONS ──
export function viewVacations() {
  const wrap = e("div");
  wrap.appendChild(
    pageHero({
      icon: "🌴",
      title: "היעדרויות",
      sub: "אישור חופשות, מילואים ומבחנים",
      accent: "#10B981",
    })
  );

  const icons = { vacation: "🌴", reserve: "🎖️", exam: "📝" };
  const names = { vacation: "חופשה", reserve: "מילואים", exam: "מבחן" };
  const colors = { vacation: "#10B981", reserve: "#6366F1", exam: "#F59E0B" };

  // Manager tabs
  if (!S.mgrVacTab) S.mgrVacTab = "approve";
  const vacTabRow = e("div", { style: "display:flex;gap:6px;margin-bottom:14px" });
  [
    { id: "mine", label: "🌴 ההיעדרויות שלי" },
    { id: "approve", label: "👥 אישור בקשות" },
  ].forEach((t) => {
    const isActive = S.mgrVacTab === t.id;
    vacTabRow.appendChild(
      e(
        "button",
        {
          style:
            "flex:1;padding:10px;border-radius:10px;border:1px solid " +
            (isActive ? "#3B82F6" : "var(--c-line)") +
            ";background:" +
            (isActive ? "#3B82F622" : "var(--c-surface)") +
            ";color:" +
            (isActive ? "var(--t-blue)" : "var(--c-muted)") +
            ";font-family:inherit;font-weight:700;font-size:13px",
          onclick: () => {
            S.mgrVacTab = t.id;
            render();
          },
        },
        t.label
      )
    );
  });
  wrap.appendChild(vacTabRow);

  // Manager personal vacations
  if (S.mgrVacTab === "mine") {
    wrap.appendChild(viewEmpVacations());
    return wrap;
  }

  // ── בקשות הצטרפות למשמרת ממתינות ──
  const pendingJoins = (S.joinRequests || []).filter(
    (r) => r.status === "pending" && getEmp(r.employee_id)
  );
  if (pendingJoins.length > 0) {
    const jCard = div("card", [
      e(
        "div",
        { style: "font-weight:800;font-size:15px;color:#F59E0B;margin-bottom:14px" },
        `➕ בקשות הצטרפות למשמרת (${pendingJoins.length})`
      ),
    ]);
    pendingJoins.forEach((req) => {
      const emp = getEmp(req.employee_id);
      const sh = SHIFT_BY_ID[req.shift];
      const dt = new Date(req.date + "T00:00:00");
      const dateLabel = DAYS[dt.getDay()] + " " + dt.getDate() + "/" + (dt.getMonth() + 1);
      jCard.appendChild(
        e(
          "div",
          {
            style: `background:var(--c-bg);border:1px solid #F59E0B44;border-radius:14px;padding:14px;margin-bottom:10px`,
          },
          [
            e("div", { style: "margin-bottom:10px" }, [
              e(
                "div",
                { style: "font-weight:700;font-size:14px;color:var(--c-text)" },
                emp?.name || "עובד"
              ),
              e(
                "div",
                {
                  style: `font-size:13px;color:${sh?.color || "#94A3B8"};font-weight:700;margin-top:4px`,
                },
                "מבקש להצטרף: " + dateLabel + " · " + (sh?.label || req.shift)
              ),
              req.note
                ? e(
                    "div",
                    {
                      style: "font-size:12px;color:var(--c-text2);font-style:italic;margin-top:4px",
                    },
                    `"${req.note}"`
                  )
                : null,
            ]),
            div("form-actions", [
              btn("btn-green", "✓ אשר ושבץ", () => processJoinRequest(req, true), {
                style: "flex:1",
              }),
              btn("btn-sm btn-sm-red", "✗ דחה", () => processJoinRequest(req, false), {
                style: "flex:1",
              }),
            ]),
          ]
        )
      );
    });
    wrap.appendChild(jCard);
  }

  // ── הוספת היעדרות ישירה (למנהל) — מוסיף היעדרות מאושרת ישירות, בלי צורך באישור ──
  const addCard = div("card");
  addCard.appendChild(
    btn(
      S.showMgrAddVac ? "btn-sm btn-sm-gray" : "btn-add",
      S.showMgrAddVac ? "✕ ביטול" : "➕ הוסף היעדרות לעובד",
      () => {
        S.showMgrAddVac = !S.showMgrAddVac;
        if (S.showMgrAddVac) {
          S.newVac = {
            type: "vacation",
            startDate: "",
            endDate: "",
            reason: "",
            employeeId: "",
            startDayShifts: null,
            endDayShifts: null,
          };
        }
        render();
      },
      { style: "width:100%;padding:14px;font-weight:800" }
    )
  );

  if (S.showMgrAddVac) {
    const typeIcons = { vacation: "🌴", reserve: "🎖️", exam: "📝" };
    const typeNames = { vacation: "חופשה", reserve: "מילואים", exam: "מבחן" };
    const typeColors = { vacation: "#10B981", reserve: "#6366F1", exam: "#F59E0B" };

    addCard.appendChild(
      e(
        "div",
        {
          style:
            "background:#10B98111;border:1px solid #10B98133;border-radius:10px;padding:10px 14px;font-size:12px;font-weight:600;color:#10B981;margin:14px 0",
        },
        "ℹ️ הוספה ישירה — מאושרת אוטומטית, לא ממתינה לאישור"
      )
    );

    // Employee picker
    const empSel = e("select", {
      class: "fi",
      style: "width:100%;margin-bottom:14px",
      onchange: (ev) => {
        S.newVac.employeeId = ev.target.value;
        render();
      },
    });
    empSel.appendChild(
      e("option", { value: "", selected: !S.newVac.employeeId ? "selected" : null }, "— בחר עובד —")
    );
    S.employees
      .filter((em) => em.id !== S.user.id)
      .sort((a, b) => a.name.localeCompare(b.name, "he"))
      .forEach((em) => {
        empSel.appendChild(
          e(
            "option",
            { value: em.id, selected: S.newVac.employeeId === em.id ? "selected" : null },
            em.name
          )
        );
      });
    addCard.appendChild(e("label", { class: "form-label" }, "עובד *"));
    addCard.appendChild(empSel);

    // Type selector
    const typeSel = e("div", {
      style: "display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;margin-bottom:14px",
    });
    ["vacation", "reserve", "exam"].forEach((type) => {
      const sel = (S.newVac.type || "vacation") === type;
      typeSel.appendChild(
        e(
          "button",
          {
            style: `padding:12px 8px;border-radius:12px;border:2px solid ${sel ? typeColors[type] : typeColors[type] + "44"};background:${sel ? typeColors[type] + "22" : "var(--c-bg)"};color:${sel ? typeColors[type] : "var(--c-muted)"};font-family:inherit;font-weight:800;font-size:13px;cursor:pointer`,
            onclick: () => {
              S.newVac.type = type;
              render();
            },
          },
          [
            e("div", { style: "font-size:20px;margin-bottom:4px" }, typeIcons[type]),
            e("div", {}, typeNames[type]),
          ]
        )
      );
    });
    addCard.appendChild(typeSel);

    // Clamp dates to a sane window: last 30 days (for retroactive sick-day entry)
    // through 2 years ahead. Prevents the iOS wheel from drifting back to 1950.
    const _vacMin = (() => {
      // Build the ISO string from the Israel-wall-clock Date's own fields —
      // never via .toISOString(), which reinterprets the Date as UTC and can
      // round back a day for times near Israel midnight.
      const d = israelNow();
      d.setDate(d.getDate() - 30);
      return (
        d.getFullYear() +
        "-" +
        String(d.getMonth() + 1).padStart(2, "0") +
        "-" +
        String(d.getDate()).padStart(2, "0")
      );
    })();
    const _vacMax = israelYear() + 2 + "-12-31";
    addCard.appendChild(
      div("form-row", [
        div("form-col", [
          e("label", { class: "form-label" }, "מתאריך *"),
          e("input", {
            type: "date",
            class: "fi",
            min: _vacMin,
            max: _vacMax,
            value: S.newVac.startDate || "",
            onchange: (ev) => {
              S.newVac.startDate = ev.target.value;
              // Auto-fill end date = start date if empty — most vacations are single-day,
              // and this prevents the user from leaving endDate blank or picking the wrong year.
              if (!S.newVac.endDate || S.newVac.endDate < ev.target.value) {
                S.newVac.endDate = ev.target.value;
              }
              render();
            },
          }),
        ]),
        div("form-col", [
          e("label", { class: "form-label" }, "עד תאריך *"),
          e("input", {
            type: "date",
            class: "fi",
            min: S.newVac.startDate || _vacMin,
            max: _vacMax,
            value: S.newVac.endDate || "",
            onchange: (ev) => {
              S.newVac.endDate = ev.target.value;
              render();
            },
          }),
        ]),
      ])
    );

    // Live day-count indicator — shows the number of days and flags overlong ranges.
    if (S.newVac.startDate && S.newVac.endDate) {
      const dayDiff =
        Math.round(
          (new Date(S.newVac.endDate + "T00:00:00") - new Date(S.newVac.startDate + "T00:00:00")) /
            86400000
        ) + 1;
      const tooLong = dayDiff > 90;
      const weirdYear =
        S.newVac.endDate.slice(0, 4) !== S.newVac.startDate.slice(0, 4) && dayDiff > 180;
      addCard.appendChild(
        e(
          "div",
          {
            style: `padding:8px 12px;border-radius:8px;margin-bottom:10px;font-size:13px;font-weight:600;background:${tooLong ? "#EF444422" : "#10B98122"};color:${tooLong ? "var(--t-red)" : "#86EFAC"};border:1px solid ${tooLong ? "#EF444466" : "#10B98144"}`,
          },
          tooLong
            ? `⚠️ טווח חריג: ${dayDiff} ימים${weirdYear ? " (חוצה שנה — בדוק שהשנה נכונה!)" : ""}`
            : `✓ ${dayDiff} ${dayDiff === 1 ? "יום" : "ימים"}`
        )
      );
    }

    addCard.appendChild(
      e(
        "label",
        { class: "form-label", style: "margin-top:10px;display:block" },
        "הערה (אופציונלי)"
      )
    );
    addCard.appendChild(
      e("input", {
        class: "fi",
        placeholder: "סיבה / פרטים",
        style: "margin-bottom:14px",
        value: S.newVac.reason || "",
        oninput: (ev) => {
          S.newVac.reason = ev.target.value;
        },
      })
    );

    addCard.appendChild(
      btn(
        "btn-green",
        "✓ הוסף היעדרות מאושרת",
        async () => {
          if (!S.newVac.employeeId) return toast("נא לבחור עובד", "err");
          if (!S.newVac.startDate || !S.newVac.endDate) return toast("נא למלא תאריכים", "err");
          if (S.newVac.endDate < S.newVac.startDate) return toast("תאריך סיום לפני התחלה", "err");

          // Sanity check: anything over 90 days is almost always a data-entry error (wrong year
          // in the picker wheel). Prompt the manager to confirm before inserting the row.
          const dayDiff =
            Math.round(
              (new Date(S.newVac.endDate + "T00:00:00") -
                new Date(S.newVac.startDate + "T00:00:00")) /
                86400000
            ) + 1;
          if (dayDiff > 90) {
            const empName = getEmp(S.newVac.employeeId)?.name || "העובד";
            const confirmLong = await uiConfirm({
              title: "היעדרות ארוכה — לאשר?",
              message: `אתה עומד להוסיף ${dayDiff} ימים (${fmtDate(S.newVac.startDate)} עד ${fmtDate(S.newVac.endDate)}) ל${empName}. בטוח שזה נכון? זה עלול להיות טעות של שנה או חודש בלוח התאריכים.`,
              tone: "warn",
              okLabel: "כן, זה נכון",
            });
            if (!confirmLong) return;
          }

          const type = S.newVac.type || "vacation";
          const payload = {
            employee_id: S.newVac.employeeId,
            business_id: S.profile.business_id,
            start_date: S.newVac.startDate,
            end_date: S.newVac.endDate,
            type,
            status: "approved", // Direct manager-added — approved immediately
            reason: S.newVac.reason || null,
          };
          const { data: inserted, error } = await sb
            .from("vacations")
            .insert([payload])
            .select("id")
            .maybeSingle();
          if (error) {
            toast(friendlyError(error), "err");
            return;
          }

          // Notify the employee by email
          const empObj = getEmp(S.newVac.employeeId);
          if (empObj?.email) {
            sendEmail("vacation_approved", empObj.email, {
              empName: empObj.name,
              startDate: S.newVac.startDate,
              endDate: S.newVac.endDate,
              vacationType: type,
            });
          }

          toast("היעדרות נוספה ואושרה ✓");
          S.showMgrAddVac = false;
          S.newVac = { type: "vacation", startDate: "", endDate: "", reason: "" };
          await loadVacations();
          render();
        },
        { style: "width:100%;padding:12px" }
      )
    );
  }

  wrap.appendChild(addCard);

  // ── בקשות ממתינות לאישור ──
  const pending = S.vacations.filter((v) => v.status === "pending" && getEmp(v.employee_id));
  if (pending.length > 0) {
    const pCard = div("card", [
      e(
        "div",
        { style: "font-weight:800;font-size:15px;color:#F59E0B;margin-bottom:14px" },
        `⏳ ממתינות לאישור (${pending.length})`
      ),
    ]);
    pending.forEach((vac) => {
      const emp = getEmp(vac.employee_id);
      const col = colors[vac.type] || "#10B981";
      const icon = icons[vac.type] || "🌴";
      const name = names[vac.type] || "חופשה";
      const isExam = vac.type === "exam";

      pCard.appendChild(
        e(
          "div",
          {
            style: `background:var(--c-bg);border:1px solid ${col}44;border-radius:14px;padding:14px;margin-bottom:10px`,
          },
          [
            e(
              "div",
              {
                style:
                  "display:flex;justify-content:space-between;align-items:start;margin-bottom:10px",
              },
              [
                e("div", {}, [
                  e(
                    "div",
                    { style: `font-weight:800;font-size:15px;color:${col}` },
                    `${icon} ${name}`
                  ),
                  e(
                    "div",
                    { style: "font-weight:700;font-size:14px;color:var(--c-text);margin-top:4px" },
                    emp?.name || "עובד"
                  ),
                  e(
                    "div",
                    { style: "font-size:12px;color:var(--c-muted);margin-top:2px" },
                    fmtDate(vac.start_date) +
                      (vac.start_date !== vac.end_date ? " — " + fmtDate(vac.end_date) : "")
                  ),
                  vac.reason
                    ? e(
                        "div",
                        {
                          style:
                            "font-size:12px;color:var(--c-text2);font-style:italic;margin-top:4px",
                        },
                        `"${vac.reason}"`
                      )
                    : null,
                ]),
                isExam
                  ? e(
                      "div",
                      {
                        style:
                          "background:#F59E0B22;border:1px solid #F59E0B44;border-radius:8px;padding:4px 8px;font-size:10px;color:var(--t-amber);font-weight:700",
                      },
                      "לא חוסם"
                    )
                  : null,
              ]
            ),
            div("form-actions", [
              btn("btn-green", "✓ אשר", () => updateVacStatus(vac.id, "approved"), {
                style: "flex:1",
              }),
              btn(
                "btn-sm btn-sm-red",
                "✗ דחה",
                async () => {
                  const reason = await uiPrompt({
                    title: "סיבת דחייה",
                    message: "סיבת הדחייה (אופציונלי, ישלח לעובד)",
                    placeholder: "למשל: אין מספיק כיסוי",
                  });
                  if (reason === null) return; // cancelled
                  updateVacStatus(vac.id, "rejected", reason);
                },
                { style: "flex:1" }
              ),
            ]),
          ]
        )
      );
    });
    wrap.appendChild(pCard);
  } else {
    wrap.appendChild(
      div("card", [
        e(
          "div",
          { style: "text-align:center;padding:20px;color:var(--c-muted);font-size:13px" },
          "אין בקשות ממתינות לאישור ✓"
        ),
      ])
    );
  }

  // ── חופשות מאושרות (עם אפשרות עריכה/ביטול) ──
  const approved = S.vacations.filter((v) => v.status === "approved" && getEmp(v.employee_id));
  if (approved.length > 0) {
    const appCard = div("card", [
      e(
        "div",
        { style: "font-weight:800;font-size:15px;color:#10B981;margin-bottom:14px" },
        `✅ העדרויות מאושרות (${approved.length})`
      ),
    ]);
    approved
      .sort((a, b) => (a.start_date || "").localeCompare(b.start_date || ""))
      .forEach((vac) => {
        const emp = getEmp(vac.employee_id);
        const col = colors[vac.type] || "#10B981";
        const icon = icons[vac.type] || "🌴";
        const name = names[vac.type] || "חופשה";
        const isPast = vac.end_date < today();

        appCard.appendChild(
          e(
            "div",
            {
              style: `background:var(--c-bg);border:1px solid ${col}44;border-radius:12px;padding:12px;margin-bottom:10px;opacity:${isPast ? 0.6 : 1}`,
            },
            [
              e(
                "div",
                {
                  style:
                    "display:flex;justify-content:space-between;align-items:start;gap:10px;flex-wrap:wrap",
                },
                [
                  e("div", { style: "flex:1;min-width:160px" }, [
                    e(
                      "div",
                      { style: `font-weight:700;font-size:13px;color:${col}` },
                      `${icon} ${name}`
                    ),
                    e(
                      "div",
                      {
                        style: "font-weight:700;font-size:14px;color:var(--c-text);margin-top:3px",
                      },
                      emp?.name || "עובד"
                    ),
                    e(
                      "div",
                      { style: "font-size:11px;color:var(--c-text2);margin-top:2px" },
                      fmtDate(vac.start_date) +
                        (vac.start_date !== vac.end_date ? " — " + fmtDate(vac.end_date) : "")
                    ),
                    vac.reason
                      ? e(
                          "div",
                          {
                            style:
                              "font-size:11px;color:var(--c-muted);font-style:italic;margin-top:3px",
                          },
                          `"${vac.reason}"`
                        )
                      : null,
                    isPast
                      ? e(
                          "div",
                          { style: "font-size:10px;color:var(--c-muted);margin-top:3px" },
                          "⏳ הסתיים"
                        )
                      : null,
                  ]),
                  e("div", { style: "display:flex;gap:4px;flex-wrap:wrap" }, [
                    !isPast
                      ? btn("btn-sm btn-sm-blue", "✏️ ערוך", () => editApprovedVacation(vac), {
                          title: "ערוך תאריכים/סיבה",
                        })
                      : null,
                    btn("btn-sm btn-sm-red", "✕ בטל", () => cancelApprovedVacation(vac), {
                      title: "בטל את ההעדרות",
                    }),
                  ]),
                ]
              ),
            ]
          )
        );
      });
    wrap.appendChild(appCard);

    wrap.appendChild(
      div(
        "form-actions",
        [
          btn(
            "btn-green",
            "📤 ייצוא CSV",
            () => {
              const icons = { vacation: "חופשה", reserve: "מילואים", exam: "מבחן" };
              let csv =
                "\u05E9\u05DD,\u05E1\u05D5\u05D2,\u05DE\u05EA\u05D0\u05E8\u05D9\u05DA,\u05E2\u05D3 \u05EA\u05D0\u05E8\u05D9\u05DA,\u05E1\u05D8\u05D8\u05D5\u05E1,\u05E1\u05D9\u05D1\u05D4" +
                String.fromCharCode(10);
              approved.forEach((v) => {
                const emp = getEmp(v.employee_id);
                csv +=
                  '"' +
                  (emp?.name || "?") +
                  '"' +
                  "," +
                  '"' +
                  (icons[v.type] || "חופשה") +
                  '"' +
                  "," +
                  v.start_date +
                  "," +
                  v.end_date +
                  "," +
                  "מאושר" +
                  "," +
                  '"' +
                  (v.reason || "") +
                  '"' +
                  String.fromCharCode(10);
              });
              const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = "absences_approved.csv";
              a.click();
              URL.revokeObjectURL(url);
              toast("קובץ CSV הורד ✓");
            },
            { style: "flex:1" }
          ),
          btn(
            "btn-sm btn-sm-blue",
            "🖨️ הדפסה",
            () => {
              const icons = { vacation: "🌴 חופשה", reserve: "🎖️ מילואים", exam: "📝 מבחן" };
              // Every interpolated value is escHtml()-wrapped to prevent HTML injection from
              // user-controlled fields (names, reasons).
              let html =
                "<!DOCTYPE html><html dir=rtl lang=he><head><meta charset=UTF-8><style>body{font-family:Arial;padding:20px}table{width:100%;border-collapse:collapse}th{background:var(--c-surface);color:white;padding:8px;text-align:right}td{padding:6px 8px;border:1px solid #ddd}</style></head><body>";
              html += "<h1>היעדרויות מאושרות — " + escHtml(S.business?.name || "") + "</h1>";
              html +=
                "<table><tr><th>שם</th><th>סוג</th><th>מתאריך</th><th>עד תאריך</th><th>סיבה</th></tr>";
              approved.forEach((v) => {
                const emp = getEmp(v.employee_id);
                html +=
                  "<tr><td>" +
                  escHtml(emp?.name || "?") +
                  "</td><td>" +
                  escHtml(icons[v.type] || "חופשה") +
                  "</td><td>" +
                  escHtml(v.start_date || "") +
                  "</td><td>" +
                  escHtml(v.end_date || "") +
                  "</td><td>" +
                  escHtml(v.reason || "") +
                  "</td></tr>";
              });
              html += "</table></body></html>";
              const win = window.open("", "_blank");
              if (win) {
                win.document.write(html);
                win.document.close();
                setTimeout(() => win.print(), 500);
              }
              toast("פותח להדפסה ✓");
            },
            { style: "flex:1" }
          ),
        ],
        { style: "margin-bottom:14px" }
      )
    );
  }

  // ── היסטוריה ──
  const history = S.vacations.filter((v) => v.status !== "pending" && getEmp(v.employee_id));
  if (history.length > 0) {
    const hCard = div("card", [
      e(
        "div",
        { style: "font-weight:700;font-size:14px;color:var(--c-text2);margin-bottom:14px" },
        "📜 היסטוריה"
      ),
    ]);
    history
      .sort((a, b) => (b.start_date || "").localeCompare(a.start_date || ""))
      .forEach((vac) => {
        const emp = getEmp(vac.employee_id);
        const isApp = vac.status === "approved";
        const col = colors[vac.type] || "#10B981";
        const icon = icons[vac.type] || "🌴";

        hCard.appendChild(
          e(
            "div",
            {
              style:
                "display:flex;justify-content:space-between;align-items:center;padding:10px 0;border-bottom:1px solid var(--c-bg)",
            },
            [
              e("div", {}, [
                e("div", { style: "font-weight:700;font-size:13px;color:var(--c-text)" }, [
                  e("span", { style: `color:${col};margin-left:6px` }, icon),
                  emp?.name || "עובד",
                ]),
                e(
                  "div",
                  { style: "font-size:11px;color:var(--c-muted);margin-top:2px" },
                  fmtDate(vac.start_date) +
                    (vac.start_date !== vac.end_date ? " — " + fmtDate(vac.end_date) : "")
                ),
              ]),
              e("div", { style: "display:flex;align-items:center;gap:6px" }, [
                e(
                  "span",
                  { class: "status-badge status-" + (isApp ? "approved" : "rejected") },
                  isApp ? "אושר" : "נדחה"
                ),
                vac.reject_reason
                  ? e(
                      "div",
                      { style: "font-size:10px;color:var(--t-red);margin-top:2px" },
                      "סיבה: " + vac.reject_reason
                    )
                  : null,
                describePartialVac(vac)
                  ? e(
                      "div",
                      { style: "font-size:10px;color:var(--t-purple);margin-top:2px" },
                      "🕐 " + describePartialVac(vac)
                    )
                  : null,
                btn("btn-sm btn-sm-red", "🗑️", () => deleteVacRequest(vac.id), {
                  style: "padding:4px 6px",
                }),
              ]),
            ]
          )
        );
      });
    wrap.appendChild(hCard);
  }

  return wrap;
}

// ── Edit / cancel approved vacations ──
export async function editApprovedVacation(vac) {
  const types = { vacation: "חופשה", reserve: "מילואים", exam: "מבחן" };
  const emp = getEmp(vac.employee_id);
  const empName = emp?.name || "עובד";

  // Prompt for new dates
  const newStart = await uiPrompt({
    title: "עריכת תאריך התחלה",
    message: "עובד: " + empName + "\nסוג: " + (types[vac.type] || "חופשה"),
    defaultValue: vac.start_date,
    placeholder: "YYYY-MM-DD",
  });
  if (!newStart) return;

  // Validate date format
  if (!/^\d{4}-\d{2}-\d{2}$/.test(newStart)) {
    toast("פורמט תאריך לא תקין", "err");
    return;
  }

  const newEnd = await uiPrompt({
    title: "עריכת תאריך סיום",
    defaultValue: vac.end_date,
    placeholder: "YYYY-MM-DD",
  });
  if (!newEnd) return;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(newEnd)) {
    toast("פורמט תאריך לא תקין", "err");
    return;
  }

  if (newEnd < newStart) {
    toast("תאריך סיום חייב להיות אחרי תאריך התחלה", "err");
    return;
  }

  const newReason = await uiPrompt({
    title: "סיבה / הערה",
    message: "טקסט חופשי (אופציונלי)",
    defaultValue: vac.reason || "",
  });
  if (newReason === null) return; // cancelled

  // Update in DB
  const { error } = await sb
    .from("vacations")
    .update({
      start_date: newStart,
      end_date: newEnd,
      reason: newReason || null,
    })
    .eq("id", vac.id);

  if (error) {
    toast("עדכון נכשל — " + friendlyError(error), "err");
    return;
  }

  if (typeof logAction === "function") {
    logAction("vacation_edited", {
      vacation_id: vac.id,
      employee_id: vac.employee_id,
      old_dates: vac.start_date + " — " + vac.end_date,
      new_dates: newStart + " — " + newEnd,
    });
  }

  await loadVacations();
  toast("✓ ההעדרות עודכנה");
  render();
}

export async function cancelApprovedVacation(vac) {
  const types = { vacation: "חופשה", reserve: "מילואים", exam: "מבחן" };
  const emp = getEmp(vac.employee_id);
  const empName = emp?.name || "עובד";
  const typeLabel = types[vac.type] || "חופשה";

  if (
    !(await uiConfirm({
      title: `לבטל ${typeLabel}?`,
      message:
        empName +
        "\nתאריכים: " +
        fmtDate(vac.start_date) +
        (vac.start_date !== vac.end_date ? " — " + fmtDate(vac.end_date) : "") +
        "\n\nההיעדרות תימחק מהמערכת.",
      tone: "danger",
      okLabel: "בטל היעדרות",
    }))
  )
    return;

  // Delete from DB
  const { error } = await sb.from("vacations").delete().eq("id", vac.id);

  if (error) {
    toast("ביטול נכשל — " + friendlyError(error), "err");
    return;
  }

  if (typeof logAction === "function") {
    logAction("vacation_cancelled", {
      vacation_id: vac.id,
      employee_id: vac.employee_id,
      type: vac.type,
      dates: vac.start_date + " — " + vac.end_date,
    });
  }

  await loadVacations();
  toast("✓ ההעדרות בוטלה");
  render();
}

// ── SWAPS ──
// Job roles: the person who takes a shift takes the seat (role) with it.
function moveSeat(date, shift, fromEmp, toEmp) {
  const from = date + "|" + shift + "|" + fromEmp;
  const r = S.assignRoles?.[from];
  if (!r) return;
  delete S.assignRoles[from];
  S.assignRoles[date + "|" + shift + "|" + toEmp] = r;
}
// The seat someone has in a shift (null without roles).
function seatOf(date, shiftId, empId) {
  const cov = cellCoverage(date, shiftId, S.schedule[date]?.[shiftId] || [], getEmp);
  return cov ? cov.roleOf[empId] || null : null;
}
// Can this person sit in that seat? (no seat / no roles → yes)
const canTakeSeat = (empId, seat) => !seat || empRoleIds(getEmp(empId)).includes(seat);

export async function processManagerDecision(swap, isApproved, rejectReason) {
  if (isApproved) {
    // אימות אחרון לפני אישור בסידור
    if (swap.target_date && swap.giver_id) {
      // חילוף הדדי
      // מקבל המשמרת (העובד השני) מקבל את המשמרת שלך, ומתעלמים מהמשמרת שהוא מוסר
      const c1 = checkShiftConflict(
        swap.date,
        swap.shift,
        swap.taker_id,
        swap.target_date,
        swap.target_shift
      );
      // אתה (מוסר המשמרת) מקבל את המשמרת שלו, ומתעלמים מהמשמרת שאתה מוסר
      const c2 = checkShiftConflict(
        swap.target_date,
        swap.target_shift,
        swap.giver_id,
        swap.date,
        swap.shift
      );

      if (c1) {
        toast("לא ניתן לאשר: " + c1, "err");
        return;
      }
      if (c2) {
        toast("לא ניתן לאשר: " + c2, "err");
        return;
      }

      const empsA = S.schedule[swap.date]?.[swap.shift];
      if (empsA) {
        const i = empsA.indexOf(swap.giver_id);
        if (i > -1) empsA[i] = swap.taker_id;
        moveSeat(swap.date, swap.shift, swap.giver_id, swap.taker_id);
      }
      const empsB = S.schedule[swap.target_date]?.[swap.target_shift];
      if (empsB) {
        const i = empsB.indexOf(swap.taker_id);
        if (i > -1) empsB[i] = swap.giver_id;
        moveSeat(swap.target_date, swap.target_shift, swap.taker_id, swap.giver_id);
      }
    } else if (swap.giver_id) {
      // מסירת משמרת
      const c = checkShiftConflict(swap.date, swap.shift, swap.taker_id);
      if (c) {
        toast("לא ניתן לאשר: " + c, "err");
        return;
      }
      const emps = S.schedule[swap.date]?.[swap.shift];
      if (emps) {
        const i = emps.indexOf(swap.giver_id);
        if (i > -1) emps[i] = swap.taker_id;
        moveSeat(swap.date, swap.shift, swap.giver_id, swap.taker_id);
      }
    } else {
      // הצטרפות למשמרת
      const c = checkShiftConflict(swap.date, swap.shift, swap.taker_id);
      if (c) {
        toast("לא ניתן לאשר: " + c, "err");
        return;
      }
      const emps = S.schedule[swap.date]?.[swap.shift];
      if (emps && !emps.includes(swap.taker_id)) emps.push(swap.taker_id);
    }
    saveScheduleToDB();
  }

  const swapUpdate = { status: isApproved ? "approved" : "rejected" };
  if (rejectReason) swapUpdate.reject_reason = rejectReason;
  const { data: swUpd, error: swErr } = await sb
    .from("swaps")
    .update(swapUpdate)
    .eq("id", swap.id)
    .select("id,status")
    .maybeSingle();
  if (swErr || !swUpd || swUpd.status !== swapUpdate.status) {
    toast("❌ הפעולה נכשלה: " + (swErr?.message || "לא ניתן לאמת את העדכון"), "err");
    return;
  }
  if (typeof logAction === "function") {
    logAction(isApproved ? "swap_approved" : "swap_rejected", {
      swap_id: swap.id,
      giver_id: swap.giver_id,
      taker_id: swap.taker_id,
      date: swap.date,
      shift: swap.shift,
      target_date: swap.target_date || null,
      target_shift: swap.target_shift || null,
      reject_reason: rejectReason || null,
    });
  }

  const taker = getEmp(swap.taker_id);
  if (taker?.email) {
    const sh = SHIFT_BY_ID[swap.shift];
    sendEmail("swap_decision", taker.email, {
      empName: taker.name,
      targetDate: swap.target_date
        ? fmtDate(swap.date) + " ⇆ " + fmtDate(swap.target_date)
        : fmtDate(swap.date),
      shiftLabel: sh?.label || swap.shift,
      statusText: isApproved ? "אושרה" : "נדחתה",
      isApproved: isApproved,
      rejectReason: rejectReason || "",
    });
  }

  toast(isApproved ? "✓ אושר ועודכן בסידור" : "נדחה");
  await loadSwapRequests();
  render();
  silentRefresh();
}

// ── אישור/דחייה של העובד השני (Peer) ──
export async function processPeerDecision(swap, isApproved) {
  const newStatus = isApproved ? "pending_manager" : "rejected";
  const { error } = await sb.from("swaps").update({ status: newStatus }).eq("id", swap.id);
  if (error) {
    toast(friendlyError(error), "err");
    return;
  }
  if (typeof logAction === "function") {
    logAction(isApproved ? "swap_peer_approved" : "swap_peer_rejected", {
      swap_id: swap.id,
      giver_id: swap.giver_id,
      taker_id: swap.taker_id,
      date: swap.date,
      shift: swap.shift,
    });
  }

  // אם העובד אישר, עכשיו שולחים את המייל למנהל!
  if (isApproved) {
    const allMgrs = getNotifiedManagers();
    const giverEmp = getEmp(swap.giver_id);
    const takerEmp = getEmp(swap.taker_id);
    const sh = SHIFT_BY_ID[swap.shift];
    const tSh = SHIFT_BY_ID[swap.target_shift];

    allMgrs.forEach((adminEmp) => {
      let shiftLabel = "";
      let tDateStr = fmtDate(swap.date);

      if (swap.target_date) {
        shiftLabel = "החלפה הדדית בין " + giverEmp?.name + " ל-" + takerEmp?.name;
        tDateStr =
          fmtDate(swap.date) +
          " (" +
          sh?.label +
          ") ⇆ " +
          fmtDate(swap.target_date) +
          " (" +
          tSh?.label +
          ")";
      } else {
        shiftLabel = sh?.label + " — מסירה מ-" + giverEmp?.name + " ל-" + takerEmp?.name;
      }

      let emailTitle = swap.target_date ? "🔄 בקשת החלפה הדדית" : "📤 בקשת מסירת משמרת";
      sendEmail("swap_request", adminEmp.email, {
        title: emailTitle, // <--- הוספנו כותרת
        requesterName: "הודעת מערכת",
        targetDate: tDateStr,
        shiftLabel: shiftLabel,
        note: swap.note || "",
      });
    });
    toast("אישרת את הבקשה! הועבר לאישור מנהל ✓");
  } else {
    toast("דחית את הבקשה");
  }

  await loadSwapRequests();
  render();
  silentRefresh();
}

// Cache for schedule data loaded for swap weeks (other than current)

export async function loadScheduleForSwapWeek(weekOffset) {
  const wd = getWeekDates(weekOffset);
  const weekStart = wd[0];

  // If it's the current week being viewed in schedule, just use S.schedule
  if (weekOffset === S.weekOffset) {
    return S.schedule;
  }

  // Check cache
  if (_swapWeekCache[weekStart]) {
    return _swapWeekCache[weekStart];
  }

  // Load from DB
  try {
    const { data: sched } = await sb
      .from("schedules")
      .select("id")
      .eq("business_id", S.profile.business_id)
      .eq("week_start", weekStart)
      .maybeSingle();

    if (!sched) {
      _swapWeekCache[weekStart] = {};
      return {};
    }

    const { data: assigns } = await sb.from("assignments").select("*").eq("schedule_id", sched.id);

    const result = {};
    (assigns || []).forEach((a) => {
      if (!result[a.date]) result[a.date] = {};
      if (!result[a.date][a.shift]) result[a.date][a.shift] = [];
      result[a.date][a.shift].push(a.employee_id);
    });

    _swapWeekCache[weekStart] = result;
    return result;
  } catch (err) {
    console.warn("Could not load swap week:", err);
    return {};
  }
}

export function viewSwaps(forceEmployee, hideTitle) {
  const wrap = e("div");
  if (!hideTitle)
    wrap.appendChild(
      pageHero({
        icon: "🔄",
        title: "חילופים והצטרפות",
        sub: "החלפות, מסירות ובקשות הצטרפות",
        accent: "#06B6D4",
      })
    );

  const todayStr = today();
  if (!S.swaps) S.swaps = [];

  const myEmpId = getActiveEmpId();

  // ══ מנהל: טאבים — שלי / אישור בקשות ══
  if (isManager() && can("requests") && !forceEmployee) {
    if (!S.mgrSwapsTab) S.mgrSwapsTab = "approve";
    const swapTabRow = e("div", { style: "display:flex;gap:6px;margin-bottom:14px" });
    [
      { id: "mine", label: "🔄 החילופים שלי" },
      { id: "approve", label: "👥 אישור בקשות" },
    ].forEach((t) => {
      const isActive = S.mgrSwapsTab === t.id;
      swapTabRow.appendChild(
        e(
          "button",
          {
            style:
              "flex:1;padding:10px;border-radius:10px;border:1px solid " +
              (isActive ? "#3B82F6" : "var(--c-line)") +
              ";background:" +
              (isActive ? "#3B82F622" : "var(--c-surface)") +
              ";color:" +
              (isActive ? "var(--t-blue)" : "var(--c-muted)") +
              ";font-family:inherit;font-weight:700;font-size:13px",
            onclick: () => {
              S.mgrSwapsTab = t.id;
              render();
            },
          },
          t.label
        )
      );
    });
    wrap.appendChild(swapTabRow);

    // Manager's personal swaps tab
    if (S.mgrSwapsTab === "mine") {
      // Render the employee swap view for the manager
      const mgrSwapContent = viewSwaps(true);
      // Copy children from the returned element
      while (mgrSwapContent.firstChild) {
        // Skip the title (already have it)
        const child = mgrSwapContent.firstChild;
        mgrSwapContent.removeChild(child);
        if (child.classList?.contains("page-title") || child.classList?.contains("eh-phero"))
          continue;
        wrap.appendChild(child);
      }
      return wrap;
    }

    // Approval tab (existing code continues)
    const pending = S.swaps.filter(
      (s) =>
        (s.status === "pending_manager" || s.status === "pending_approval") &&
        (getEmp(s.taker_id) || getEmp(s.giver_id))
    );

    if (pending.length === 0) {
      wrap.appendChild(
        div("card", [
          e(
            "div",
            { style: "text-align:center;padding:30px;color:var(--c-muted)" },
            "אין בקשות ממתינות לאישור"
          ),
        ])
      );
    } else {
      const mCard = div("card", [
        e(
          "div",
          { style: "font-weight:800;font-size:14px;color:#F59E0B;margin-bottom:14px" },
          "⏳ ממתינות לאישורך (" + pending.length + ")"
        ),
      ]);

      pending.forEach((s) => {
        const giver = getEmp(s.giver_id);
        const taker = getEmp(s.taker_id);
        const giverShift = SHIFT_BY_ID[s.shift];
        const takerShift = SHIFT_BY_ID[s.target_shift];
        const isSwap = !!s.target_date;
        const isJoin = !s.giver_id;

        mCard.appendChild(
          e(
            "div",
            {
              style:
                "background:var(--c-bg);border:1px solid var(--c-line);border-radius:14px;padding:14px;margin-bottom:10px",
            },
            [
              e(
                "div",
                { style: "font-weight:800;font-size:14px;color:var(--c-text);margin-bottom:10px" },
                isJoin
                  ? "➕ " + (taker?.name || "?") + " מבקש להצטרף למשמרת"
                  : isSwap
                    ? "🔄 החלפה הדדית"
                    : "📤 מסירת משמרת"
              ),
              isSwap
                ? e(
                    "div",
                    {
                      style:
                        "display:grid;grid-template-columns:1fr auto 1fr;gap:8px;align-items:center;margin-bottom:12px",
                    },
                    [
                      e(
                        "div",
                        {
                          style:
                            "background:" +
                            (giverShift?.color || "#3B82F6") +
                            "18;border:1px solid " +
                            (giverShift?.color || "#3B82F6") +
                            "44;border-radius:10px;padding:10px;text-align:center",
                        },
                        [
                          e(
                            "div",
                            { style: "font-size:11px;color:var(--c-muted);margin-bottom:2px" },
                            "מוסר"
                          ),
                          e(
                            "div",
                            {
                              style:
                                "font-weight:800;font-size:13px;color:" +
                                (giverShift?.color || "#E2E8F0"),
                            },
                            giver?.name || "?"
                          ),
                          e(
                            "div",
                            { style: "font-size:11px;color:var(--c-text2)" },
                            fmtDate(s.date)
                          ),
                          e(
                            "div",
                            {
                              style:
                                "font-size:11px;font-weight:700;color:" +
                                (giverShift?.color || "#E2E8F0"),
                            },
                            giverShift?.label || s.shift
                          ),
                        ]
                      ),
                      e("div", { style: "font-size:20px;text-align:center" }, "⇆"),
                      e(
                        "div",
                        {
                          style:
                            "background:" +
                            (takerShift?.color || "#3B82F6") +
                            "18;border:1px solid " +
                            (takerShift?.color || "#3B82F6") +
                            "44;border-radius:10px;padding:10px;text-align:center",
                        },
                        [
                          e(
                            "div",
                            { style: "font-size:11px;color:var(--c-muted);margin-bottom:2px" },
                            "מקבל"
                          ),
                          e(
                            "div",
                            {
                              style:
                                "font-weight:800;font-size:13px;color:" +
                                (takerShift?.color || "#E2E8F0"),
                            },
                            taker?.name || "?"
                          ),
                          e(
                            "div",
                            { style: "font-size:11px;color:var(--c-text2)" },
                            fmtDate(s.target_date)
                          ),
                          e(
                            "div",
                            {
                              style:
                                "font-size:11px;font-weight:700;color:" +
                                (takerShift?.color || "#E2E8F0"),
                            },
                            takerShift?.label || s.target_shift
                          ),
                        ]
                      ),
                    ]
                  )
                : e(
                    "div",
                    {
                      style:
                        "background:" +
                        (giverShift?.color || "#3B82F6") +
                        "18;border:1px solid " +
                        (giverShift?.color || "#3B82F6") +
                        "44;border-radius:10px;padding:10px;margin-bottom:12px;display:flex;gap:10px;align-items:center",
                    },
                    [
                      e("div", { style: "flex:1" }, [
                        e(
                          "div",
                          { style: "font-size:12px;color:var(--c-muted)" },
                          isJoin ? "מצטרף" : "מוסר"
                        ),
                        e(
                          "div",
                          { style: "font-weight:800;font-size:14px" },
                          isJoin ? taker?.name : giver?.name
                        ),
                        !isJoin
                          ? e(
                              "div",
                              { style: "font-size:12px;color:var(--c-text2)" },
                              "← מועבר אל " + (taker?.name || "?")
                            )
                          : null,
                      ]),
                      e("div", { style: "text-align:left" }, [
                        e("div", { style: "font-size:12px;color:var(--c-text2)" }, fmtDate(s.date)),
                        e(
                          "div",
                          {
                            style:
                              "font-weight:700;font-size:13px;color:" +
                              (giverShift?.color || "#3B82F6"),
                          },
                          giverShift?.label || s.shift
                        ),
                      ]),
                    ]
                  ),
              s.note
                ? e(
                    "div",
                    {
                      style:
                        "font-size:12px;color:var(--c-muted);font-style:italic;margin-bottom:10px",
                    },
                    '"' + s.note + '"'
                  )
                : null,
              div("form-actions", [
                btn("btn-green", "✓ אשר בסידור", () => processManagerDecision(s, true), {
                  style: "flex:1",
                }),
                btn(
                  "btn-sm btn-sm-red",
                  "✗ דחה",
                  async () => {
                    const reason = await uiPrompt({
                      title: "סיבת דחייה",
                      message: "סיבת הדחייה (אופציונלי, ישלח לעובד)",
                      placeholder: "למשל: אין מספיק כיסוי",
                    });
                    if (reason === null) return;
                    processManagerDecision(s, false, reason);
                  },
                  { style: "flex:1" }
                ),
              ]),
            ]
          )
        );
      });
      wrap.appendChild(mCard);
    }

    const done = S.swaps
      .filter(
        (s) =>
          (s.status === "approved" || s.status === "rejected") &&
          (getEmp(s.taker_id) || getEmp(s.giver_id))
      )
      .slice(0, 5);
    if (done.length > 0) {
      const hCard = div("card", [
        e(
          "div",
          { style: "font-weight:700;font-size:13px;color:var(--c-muted);margin-bottom:10px" },
          "היסטוריה אחרונה"
        ),
      ]);
      done.forEach((s) => {
        const giver = getEmp(s.giver_id);
        const taker = getEmp(s.taker_id);
        const isApp = s.status === "approved";
        hCard.appendChild(
          e(
            "div",
            {
              style:
                "display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--c-bg)",
            },
            [
              e(
                "div",
                { style: "font-size:12px;color:var(--c-text2)" },
                (taker?.name || "?") +
                  " · " +
                  fmtDate(s.date) +
                  " · " +
                  (SHIFT_BY_ID[s.shift]?.label || s.shift)
              ),
              e(
                "span",
                { class: "status-badge status-" + (isApp ? "approved" : "rejected") },
                isApp ? "אושר" : "נדחה"
              ),
            ]
          )
        );
      });
      wrap.appendChild(hCard);
    }
    return wrap;
  }

  // ══ עובד: בקשות הממתינות לאישור שלי (Peer) ══
  const incomingReqs = S.swaps.filter(
    (s) => s.status === "pending_peer" && s.taker_id === myEmpId && getEmp(s.giver_id)
  );
  if (incomingReqs.length > 0) {
    const incCard = div(
      "card",
      [
        e("div", { style: "display:flex;align-items:center;gap:8px;margin-bottom:14px" }, [
          e("span", { style: "font-size:20px" }, "📥"),
          e(
            "div",
            { style: "font-weight:800;font-size:15px;color:var(--t-blue)" },
            "בקשות שממתינות לאישורך (" + incomingReqs.length + ")"
          ),
        ]),
      ],
      { style: "border:1px solid #3B82F644;background:#1E3A5F22" }
    );

    incomingReqs.forEach((s) => {
      const giver = getEmp(s.giver_id);
      const giverShift = SHIFT_BY_ID[s.shift];
      const takerShift = SHIFT_BY_ID[s.target_shift];
      const isSwap = !!s.target_date;

      incCard.appendChild(
        e(
          "div",
          {
            style:
              "background:var(--c-bg);border:1px solid var(--c-line);border-radius:12px;padding:12px;margin-bottom:10px",
          },
          [
            e(
              "div",
              { style: "font-weight:700;font-size:13px;color:var(--c-text);margin-bottom:8px" },
              isSwap
                ? (giver?.name || "?") + " מציע החלפה הדדית:"
                : (giver?.name || "?") + " רוצה למסור לך משמרת:"
            ),
            e("div", { style: "font-size:12px;color:var(--c-text2);margin-bottom:10px" }, [
              e(
                "div",
                {},
                "📅 המשמרת שתקבל: " + fmtDate(s.date) + " — " + (giverShift?.label || "?")
              ),
              isSwap
                ? e(
                    "div",
                    { style: "margin-top:4px" },
                    "📅 המשמרת שתיתן: " +
                      fmtDate(s.target_date) +
                      " — " +
                      (takerShift?.label || "?")
                  )
                : null,
            ]),
            div("form-actions", [
              btn("btn-green", "✓ אשר (העבר למנהל)", () => processPeerDecision(s, true), {
                style: "flex:1",
              }),
              btn("btn-sm btn-sm-red", "✗ דחה", () => processPeerDecision(s, false), {
                style: "flex:1",
              }),
            ]),
          ]
        )
      );
    });
    wrap.appendChild(incCard);
  }

  // ══ עובד: הגשת בקשות ══
  if (!S.empSwapTab) S.empSwapTab = "swap";
  if (S.swapWeekOffset == null) S.swapWeekOffset = 0;

  // Week navigator
  const swapWd = getWeekDates(S.swapWeekOffset);
  const navRow = e("div", {
    style:
      "display:flex;align-items:center;justify-content:center;gap:8px;margin-bottom:12px;background:var(--c-bg);border:1px solid var(--c-line);border-radius:10px;padding:10px 14px",
  });
  navRow.appendChild(
    btn("btn-sm btn-sm-gray", "→", () => {
      S.swapWeekOffset--;
      render();
    })
  );
  navRow.appendChild(
    e("div", { style: "flex:1;text-align:center" }, [
      e(
        "div",
        { style: "font-size:13px;font-weight:700;color:var(--c-text)" },
        S.swapWeekOffset === 0
          ? "השבוע"
          : S.swapWeekOffset === 1
            ? "שבוע הבא"
            : "עוד " + S.swapWeekOffset + " שבועות"
      ),
      e(
        "div",
        { style: "font-size:11px;color:var(--c-muted);margin-top:2px" },
        fmtDate(swapWd[0]) + " — " + fmtDate(swapWd[6])
      ),
    ])
  );
  navRow.appendChild(
    btn("btn-sm btn-sm-blue", "היום", () => {
      S.swapWeekOffset = 0;
      render();
    })
  );
  navRow.appendChild(
    btn("btn-sm btn-sm-gray", "←", () => {
      S.swapWeekOffset++;
      render();
    })
  );
  wrap.appendChild(navRow);

  // Trigger loading of schedule data for the selected swap week (if different from current)
  const swapTargetWeek = swapWd[0];
  if (S.swapWeekOffset !== S.weekOffset && !_swapWeekCache[swapTargetWeek]) {
    loadScheduleForSwapWeek(S.swapWeekOffset).then(() => render());
    // Show loading state
    wrap.appendChild(skeletonSchedule());
    return wrap;
  }

  const tabs = div("", [], { style: "display:flex;gap:6px;margin-bottom:14px" });
  [
    { id: "swap", label: "🔄 החלפה" },
    { id: "handover", label: "📤 מסירה" },
    { id: "join", label: "➕ הצטרפות" },
  ].forEach((t) => {
    const isActive = S.empSwapTab === t.id;
    tabs.appendChild(
      e(
        "button",
        {
          style:
            "flex:1;padding:10px;border-radius:10px;border:1px solid " +
            (isActive ? "#3B82F6" : "var(--c-line)") +
            ";background:" +
            (isActive ? "#3B82F622" : "var(--c-surface)") +
            ";color:" +
            (isActive ? "var(--t-blue)" : "var(--c-muted)") +
            ";font-family:inherit;font-weight:700;font-size:13px",
          onclick: () => {
            S.empSwapTab = t.id;
            render();
          },
        },
        t.label
      )
    );
  });
  wrap.appendChild(tabs);

  // Date range for filtering shifts to this week only (and future)
  const swapWeekStart = swapWd[0];
  const swapWeekEnd = swapWd[6];
  const minDate = todayStr > swapWeekStart ? todayStr : swapWeekStart;
  const inSwapWeek = (d) => d >= minDate && d <= swapWeekEnd;

  // Use the correct schedule data — either current S.schedule or cached for other weeks
  const swapSched =
    S.swapWeekOffset === S.weekOffset ? S.schedule : _swapWeekCache[swapWeekStart] || {};

  // ── החלפה הדדית ──
  if (S.empSwapTab === "swap") {
    const card = div("card", [e("div", { class: "card-title" }, "🔄 בקשת החלפה הדדית")]);
    card.appendChild(
      e(
        "div",
        { style: "font-size:13px;color:var(--c-muted);margin-bottom:14px" },
        "בחר את המשמרת שתרצה לתת, ואת המשמרת שתרצה לקבל."
      )
    );

    const myFutureShifts = [];
    Object.keys(swapSched)
      .filter((d) => inSwapWeek(d))
      .sort()
      .forEach((date) => {
        const mfDt = new Date(date + "T00:00:00");
        const mfIds = idsForDow(mfDt.getDay());
        SHIFTS.filter((sh) => mfIds.includes(sh.id)).forEach((sh) => {
          if ((swapSched[date]?.[sh.id] || []).includes(myEmpId)) {
            myFutureShifts.push({ date, shift: sh });
          }
        });
      });

    if (myFutureShifts.length === 0) {
      card.appendChild(
        e(
          "div",
          { style: "text-align:center;padding:20px;color:var(--c-muted);font-size:13px" },
          "אין לך משמרות בשבוע זה."
        )
      );
      wrap.appendChild(card);
    } else {
      card.appendChild(
        e(
          "div",
          { style: "font-weight:700;font-size:13px;color:var(--c-text);margin-bottom:8px" },
          "1️⃣ איזו משמרת שלך תרצה לתת?"
        )
      );
      const myGrid = e("div", { style: "display:flex;flex-wrap:wrap;gap:6px;margin-bottom:16px" });
      myFutureShifts.forEach(({ date, shift }) => {
        const key = date + "|" + shift.id;
        const sel = S.swapMyShift === key;
        myGrid.appendChild(
          e(
            "button",
            {
              style:
                "padding:8px 12px;border-radius:10px;border:1px solid " +
                (sel ? shift.color : shift.color + "44") +
                ";background:" +
                (sel ? shift.color + "33" : "var(--c-bg)") +
                ";color:" +
                (sel ? shift.color : "var(--c-text2)") +
                ";font-family:inherit;font-size:12px;font-weight:700",
              onclick: () => {
                S.swapMyShift = sel ? null : key;
                S.swapTargetShift = null;
                render();
              },
            },
            [
              e(
                "div",
                {},
                DAYS[new Date(date + "T00:00:00").getDay()] +
                  " " +
                  new Date(date + "T00:00:00").getDate()
              ),
              e("div", { style: "font-size:10px;opacity:0.8" }, shift.label),
            ]
          )
        );
      });
      card.appendChild(myGrid);

      if (S.swapMyShift) {
        card.appendChild(
          e(
            "div",
            { style: "font-weight:700;font-size:13px;color:var(--c-text);margin-bottom:8px" },
            "2️⃣ איזו משמרת תרצה לקבל?"
          )
        );
        const otherShifts = [];
        Object.keys(swapSched)
          .filter((d) => inSwapWeek(d))
          .sort()
          .forEach((date) => {
            SHIFTS.forEach((sh) => {
              const empIds = swapSched[date]?.[sh.id] || [];
              empIds.forEach((empId) => {
                if (empId !== myEmpId) {
                  const [myDate, myShiftId] = S.swapMyShift.split("|");
                  if (checkShiftConflict(date, sh.id, myEmpId, myDate, myShiftId)) return;
                  if (checkShiftConflict(myDate, myShiftId, empId, date, sh.id)) return;
                  // Job roles: each must be able to sit in the other's seat.
                  if (!canTakeSeat(empId, seatOf(myDate, myShiftId, myEmpId))) return;
                  if (!canTakeSeat(myEmpId, seatOf(date, sh.id, empId))) return;
                  otherShifts.push({ date, shift: sh, empId });
                }
              });
            });
          });

        if (otherShifts.length === 0) {
          card.appendChild(
            e(
              "div",
              { style: "color:var(--c-muted);font-size:13px;padding:10px 0" },
              "אין משמרות פנויות להחלפה ללא התנגשויות."
            )
          );
        } else {
          const targetGrid = e("div", {
            style: "display:flex;flex-wrap:wrap;gap:6px;margin-bottom:14px",
          });
          otherShifts.forEach(({ date, shift, empId }) => {
            const key = date + "|" + shift.id + "|" + empId;
            const sel = S.swapTargetShift === key;
            const emp = getEmp(empId);
            const col = ec(empIdx(empId));
            targetGrid.appendChild(
              e(
                "button",
                {
                  style:
                    "padding:8px 12px;border-radius:10px;border:1px solid " +
                    (sel ? col : col + "44") +
                    ";background:" +
                    (sel ? col + "33" : "var(--c-bg)") +
                    ";color:" +
                    (sel ? col : "var(--c-text2)") +
                    ";font-family:inherit;font-size:12px;font-weight:700",
                  onclick: () => {
                    S.swapTargetShift = sel ? null : key;
                    render();
                  },
                },
                [
                  e(
                    "div",
                    { style: "font-size:10px;color:" + col },
                    emp?.name.split(" ")[0] || "?"
                  ),
                  e(
                    "div",
                    {},
                    DAYS[new Date(date + "T00:00:00").getDay()] +
                      " " +
                      new Date(date + "T00:00:00").getDate()
                  ),
                  e("div", { style: "font-size:10px;opacity:0.8" }, shift.label),
                ]
              )
            );
          });
          card.appendChild(targetGrid);
        }
      }

      if (S.swapMyShift && S.swapTargetShift) {
        const noteInp = e("input", {
          class: "fi",
          placeholder: "הערה לבקשה (אופציונלי)",
          style: "margin-bottom:12px",
        });
        card.appendChild(noteInp);
        card.appendChild(
          btn(
            "btn-add",
            "📤 שלח בקשה לעובד השני",
            async () => {
              if (!S.swapMyShift || !S.swapTargetShift) return; // הגנה
              const [myDate, myShiftId] = S.swapMyShift.split("|");
              const [tDate, tShiftId, tEmpId] = S.swapTargetShift.split("|");

              const { error } = await sb.from("swaps").insert([
                {
                  business_id: S.profile.business_id,
                  giver_id: myEmpId,
                  taker_id: tEmpId,
                  date: myDate,
                  shift: myShiftId,
                  target_date: tDate,
                  target_shift: tShiftId,
                  note: noteInp.value || null,
                  status: "pending_peer",
                },
              ]);

              if (error) {
                toast(friendlyError(error), "err");
                return;
              }
              S.swapMyShift = null;
              S.swapTargetShift = null;
              invalidateSwapCache();
              await loadSwapRequests();

              const takerEmp = getEmp(tEmpId);
              if (takerEmp?.email) {
                const viewingEmp = getActiveProfile();
                sendEmail("swap_request", takerEmp.email, {
                  title: "🔄 בקשת החלפה הדדית",
                  requesterName: viewingEmp?.name || "עובד",
                  targetDate: "החלפה: " + fmtDate(myDate) + " ⇆ " + fmtDate(tDate),
                  shiftLabel: "יש לך בקשה הממתינה לאישור באפליקציה",
                  note: noteInp.value || "",
                });
              }
              toast("הבקשה נשלחה לעובד ✓");
              render();
            },
            { style: "width:100%" }
          )
        );
      }
      wrap.appendChild(card);
    }
  }

  // ── מסירת משמרת ──
  if (S.empSwapTab === "handover") {
    const card = div("card", [e("div", { class: "card-title" }, "📤 מסירת משמרת")]);
    card.appendChild(
      e(
        "div",
        { style: "font-size:13px;color:var(--c-muted);margin-bottom:14px" },
        "בחר משמרת למסירה, ואז בחר עובד. הבקשה תעבור לאישורו ואז למנהל."
      )
    );

    const myHandoverShifts = [];
    Object.keys(swapSched)
      .filter((d) => inSwapWeek(d))
      .sort()
      .forEach((date) => {
        const hoDt = new Date(date + "T00:00:00");
        const hoIds = idsForDow(hoDt.getDay());
        SHIFTS.filter((sh) => hoIds.includes(sh.id)).forEach((sh) => {
          if ((swapSched[date]?.[sh.id] || []).includes(myEmpId)) {
            myHandoverShifts.push({ date, shift: sh });
          }
        });
      });

    if (myHandoverShifts.length === 0) {
      card.appendChild(
        e(
          "div",
          { style: "text-align:center;padding:20px;color:var(--c-muted)" },
          "אין לך משמרות בשבוע זה למסירה"
        )
      );
    } else {
      card.appendChild(
        e(
          "div",
          { style: "font-weight:700;font-size:13px;color:var(--c-text);margin-bottom:8px" },
          "1️⃣ איזו משמרת למסור?"
        )
      );
      const myGrid = e("div", { style: "display:flex;flex-wrap:wrap;gap:6px;margin-bottom:16px" });
      myHandoverShifts.forEach(({ date, shift }) => {
        const key = date + "|" + shift.id;
        const sel = S.handoverShift === key;
        const dt = new Date(date + "T00:00:00");
        myGrid.appendChild(
          e(
            "button",
            {
              style:
                "padding:8px 12px;border-radius:10px;border:1px solid " +
                (sel ? shift.color : shift.color + "44") +
                ";background:" +
                (sel ? shift.color + "33" : "var(--c-bg)") +
                ";color:" +
                (sel ? shift.color : "var(--c-text2)") +
                ";font-family:inherit;font-size:12px;font-weight:700",
              onclick: () => {
                S.handoverShift = sel ? null : key;
                S.handoverTarget = null;
                render();
              },
            },
            [
              e("div", {}, DAYS[dt.getDay()] + " " + dt.getDate() + "/" + (dt.getMonth() + 1)),
              e("div", { style: "font-size:10px;opacity:0.8" }, shift.label),
            ]
          )
        );
      });
      card.appendChild(myGrid);

      if (S.handoverShift) {
        const [hDate, hShiftId] = S.handoverShift.split("|");
        card.appendChild(
          e(
            "div",
            { style: "font-weight:700;font-size:13px;color:var(--c-text);margin-bottom:8px" },
            "2️⃣ למי למסור? (רק למי שפנוי)"
          )
        );

        const mySeat = seatOf(hDate, hShiftId, myEmpId);
        const eligible = schedulableEmployees().filter((emp) => {
          if (emp.id === myEmpId) return false;
          // Job roles: only someone who can sit in my seat.
          if (!canTakeSeat(emp.id, mySeat)) return false;
          return !checkShiftConflict(hDate, hShiftId, emp.id);
        });

        if (eligible.length === 0) {
          card.appendChild(
            e(
              "div",
              { style: "color:var(--c-muted);font-size:13px;padding:10px 0" },
              "אין עובדים פנויים לקחת את המשמרת הזו"
            )
          );
        } else {
          const empGrid = e("div", {
            style: "display:flex;flex-wrap:wrap;gap:6px;margin-bottom:14px",
          });
          eligible.forEach((emp) => {
            const col = ec(empIdx(emp.id));
            const sel = S.handoverTarget === emp.id;
            empGrid.appendChild(
              e(
                "button",
                {
                  style:
                    "padding:8px 14px;border-radius:10px;border:1px solid " +
                    (sel ? col : col + "44") +
                    ";background:" +
                    (sel ? col + "33" : "var(--c-bg)") +
                    ";color:" +
                    (sel ? col : "var(--c-text2)") +
                    ";font-family:inherit;font-size:13px;font-weight:700",
                  onclick: () => {
                    S.handoverTarget = sel ? null : emp.id;
                    render();
                  },
                },
                emp.name
              )
            );
          });
          card.appendChild(empGrid);
        }
      }

      if (S.handoverShift && S.handoverTarget) {
        const noteInp2 = e("input", {
          class: "fi",
          placeholder: "הערה (אופציונלי)",
          style: "margin-bottom:12px",
        });
        card.appendChild(noteInp2);
        card.appendChild(
          btn(
            "btn-add",
            "📤 שלח לאישור העובד",
            async () => {
              if (!S.handoverShift || !S.handoverTarget) return; // הגנה
              const [hDate, hShiftId] = S.handoverShift.split("|");
              const { error } = await sb.from("swaps").insert([
                {
                  business_id: S.profile.business_id,
                  giver_id: myEmpId,
                  taker_id: S.handoverTarget,
                  date: hDate,
                  shift: hShiftId,
                  note: noteInp2.value || null,
                  status: "pending_peer",
                },
              ]);
              if (error) {
                toast(friendlyError(error), "err");
                return;
              }

              const takerEmp = getEmp(S.handoverTarget);
              if (takerEmp?.email) {
                const viewingEmp = getActiveProfile();
                sendEmail("swap_request", takerEmp.email, {
                  title: "📤 בקשת מסירת משמרת",
                  requesterName: viewingEmp?.name || "עובד",
                  targetDate: fmtDate(hDate),
                  shiftLabel: "ממתין לאישורך באפליקציה",
                  note: noteInp2.value || "",
                });
              }
              S.handoverShift = null;
              S.handoverTarget = null;
              await loadSwapRequests();
              toast("הבקשה נשלחה לעובד ✓");
              render();
            },
            { style: "width:100%" }
          )
        );
      }
    }
    wrap.appendChild(card);
  }

  // ── הצטרפות למשמרת (ישירות למנהל) ──
  if (S.empSwapTab === "join") {
    const card = div("card", [e("div", { class: "card-title" }, "➕ הצטרפות למשמרת")]);
    card.appendChild(
      e(
        "div",
        { style: "font-size:13px;color:var(--c-muted);margin-bottom:14px" },
        "כל המשמרות שאתה לא משובץ אליהן — לחץ על אחת כדי לבקש להצטרף."
      )
    );

    const availableShifts = [];
    Object.keys(S.schedule)
      .filter((d) => inSwapWeek(d))
      .sort()
      .forEach((date) => {
        const joinDt = new Date(date + "T00:00:00");
        const joinIds = idsForDow(joinDt.getDay());
        SHIFTS.filter((sh) => joinIds.includes(sh.id)).forEach((sh) => {
          const empIds = S.schedule[date]?.[sh.id] || [];
          if (!empIds.includes(myEmpId)) {
            if (checkShiftConflict(date, sh.id, myEmpId)) return;
            availableShifts.push({ date, shift: sh, empIds });
          }
        });
      });

    if (availableShifts.length === 0) {
      card.appendChild(
        e(
          "div",
          { style: "text-align:center;padding:30px;color:var(--c-muted)" },
          "אין משמרות זמינות להצטרפות בשבוע זה."
        )
      );
    } else {
      availableShifts.forEach(({ date, shift, empIds }) => {
        const dt = new Date(date + "T00:00:00");
        card.appendChild(
          e(
            "div",
            {
              style:
                "background:var(--c-bg);border:1px solid " +
                shift.color +
                "33;border-radius:12px;padding:12px;margin-bottom:10px;display:flex;justify-content:space-between;align-items:center",
            },
            [
              e("div", {}, [
                e(
                  "div",
                  { style: "font-weight:800;font-size:14px;color:" + shift.color },
                  DAYS[dt.getDay()] + " " + dt.getDate() + " — " + shift.label
                ),
                e(
                  "div",
                  { style: "font-size:11px;color:var(--c-muted);margin-top:3px" },
                  empIds.length > 0
                    ? "משובצים: " +
                        empIds.map((id) => getEmp(id)?.name.split(" ")[0] || "?").join(", ")
                    : "אין משובצים"
                ),
              ]),
              btn("btn-sm btn-sm-blue", "+ הצטרף", async () => {
                const conflict = checkShiftConflict(date, shift.id, myEmpId);
                if (conflict) {
                  toast(conflict, "err");
                  return;
                }

                const { error } = await sb.from("swaps").insert([
                  {
                    business_id: S.profile.business_id,
                    taker_id: myEmpId,
                    giver_id: null,
                    date,
                    shift: shift.id,
                    status: "pending_manager",
                  },
                ]);
                if (error) {
                  toast(friendlyError(error), "err");
                  return;
                }
                await loadSwapRequests();
                getNotifiedManagers().forEach((adminEmp2) => {
                  const viewingEmp = getActiveProfile();
                  sendEmail("swap_request", adminEmp2.email, {
                    title: "➕ בקשת הצטרפות למשמרת",
                    requesterName: viewingEmp?.name || "עובד",
                    targetDate: fmtDate(date),
                    shiftLabel: shift.label + " (" + shift.start + "–" + shift.end + ")",
                    note: "",
                  });
                });
                toast("הבקשה נשלחה למנהל ✓");
                render();
              }),
            ]
          )
        );
      });
    }
    wrap.appendChild(card);
  }

  // ── סטטוס הבקשות שהגשתי ──
  const myReqs = S.swaps.filter((s) => s.giver_id === myEmpId || s.taker_id === myEmpId);
  if (myReqs.length > 0) {
    const sCard = div("card", [
      e(
        "div",
        { style: "font-weight:700;font-size:13px;color:var(--c-muted);margin-bottom:10px" },
        "⏳ הבקשות שלי"
      ),
    ]);
    myReqs.slice(0, 10).forEach((s) => {
      const sh = SHIFT_BY_ID[s.shift];

      let badgeClass = "pending";
      let badgeText = "ממתין";
      if (s.status === "approved") {
        badgeClass = "approved";
        badgeText = "אושר";
      } else if (s.status === "rejected") {
        badgeClass = "rejected";
        badgeText = "נדחה";
      } else if (s.status === "pending_peer") {
        badgeClass = "pending";
        badgeText = "ממתין לעובד";
      } else if (s.status === "pending_manager") {
        badgeClass = "pending";
        badgeText = "ממתין למנהל";
      }

      sCard.appendChild(
        e(
          "div",
          {
            style:
              "display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--c-bg)",
          },
          [
            e(
              "div",
              { style: "font-size:12px;color:var(--c-text2)" },
              fmtDate(s.date) + " · " + (sh?.label || s.shift)
            ),
            e("span", { class: "status-badge status-" + badgeClass }, badgeText),
          ]
        )
      );
    });
    wrap.appendChild(sCard);
  }

  return wrap;
}

// ── SUPER ADMIN — cross-business management (platform level) ──
export const SA_FEATURE_LABELS = {
  qualifications: "🎯 כשירות והסמכות",
  chat: "💬 צ'אט משמרת",
  swaps: "🔄 חילופי משמרות",
  calendar_export: "📆 ייצוא ליומן",
  push_notifications: "🔔 התראות Push",
};

// ── EMPLOYEE VIEW ──
export function viewEmpView() {
  const wrap = e("div", { style: "width:100%" });
  const selfOnly = ["employee", "viewer"].includes(S.profile?.role) || S.testAsEmployee;

  // If employee, force self view
  if (selfOnly && !S.empViewId) S.empViewId = S.user.id;

  if (selfOnly) {
    // Employee sees only their own data — no picker. The home tab's hero
    // greeting replaces the old page title + profile card.
  } else {
    // Manager sees picker for all employees + test mode toggle
    wrap.appendChild(
      div(
        "section-header",
        [
          pageTitle("👤", "תצוגת עובד", "#A855F7"),
          e("div", { style: "display:flex;align-items:center;gap:8px" }, [
            e("span", { style: "font-size:12px;color:var(--c-muted)" }, "מצב בדיקה:"),
            e(
              "button",
              {
                style: `padding:6px 14px;border-radius:8px;border:1px solid ${S.testAsEmployee ? "#10B981aa" : "var(--c-line)"};background:${S.testAsEmployee ? "#10B98122" : "var(--c-surface)"};color:${S.testAsEmployee ? "#10B981" : "var(--c-muted)"};font-family:inherit;font-size:12px;font-weight:700`,
                onclick: () => {
                  S.testAsEmployee = !S.testAsEmployee;
                  if (S.testAsEmployee && !S.empViewId) S.empViewId = S.employees[0]?.id;
                  render();
                },
              },
              S.testAsEmployee ? "✅ פעיל — לחץ לביטול" : "הפעל"
            ),
          ]),
        ],
        { style: "margin-bottom:14px" }
      )
    );
    const picker = e("div", { style: "display:flex;flex-wrap:wrap;gap:6px;margin-bottom:16px" });
    S.employees.forEach((emp, idx) => {
      const col = ec(idx);
      const sel = S.empViewId === emp.id;
      picker.appendChild(
        btn(
          "",
          emp.name.split(" ")[0],
          () => {
            S.empViewId = emp.id;
            S.empViewTab = "shifts";
            render();
          },
          {
            style: `padding:7px 14px;border-radius:10px;border:1px solid ${sel ? col + "cc" : col + "44"};background:${sel ? col + "33" : "var(--c-surface)"};color:${sel ? col : "var(--c-text2)"};font-family:inherit;font-weight:${sel ? "700" : "500"};font-size:13px`,
          }
        )
      );
    });
    wrap.appendChild(picker);
  }

  const emp = S.employees.find((e) => e.id === S.empViewId);
  if (!emp) {
    wrap.appendChild(
      div("card", [
        e("div", { style: "text-align:center;padding:40px;color:var(--c-muted)" }, [
          "בחר עובד לצפייה",
        ]),
      ])
    );
    return wrap;
  }

  const idx = empIdx(emp.id);
  const col = ec(idx);
  const wd = getWeekDates(S.weekOffset);
  const weekStart = wd[0];
  const isPublished = S.publishedWeeks.has(weekStart);

  // Emp card — manager preview only (employees see the hero greeting instead)
  if (!selfOnly)
    wrap.appendChild(
      e(
        "div",
        {
          style: `background:var(--c-surface);border:1px solid ${col}44;border-radius:16px;padding:18px;margin-bottom:14px`,
        },
        [
          e("div", { style: "display:flex;align-items:center;gap:14px" }, [
            e(
              "div",
              {
                style: `width:48px;height:48px;border-radius:14px;background:${col}22;border:1px solid ${col}44;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:18px;color:${col};flex-shrink:0`,
              },
              emp.name
                .split(" ")
                .map((n) => n[0])
                .join("")
                .slice(0, 2)
            ),
            e("div", { style: "flex:1" }, [
              e("div", { style: "font-weight:800;font-size:17px;color:var(--c-text)" }, emp.name),
              e(
                "div",
                { style: "font-size:12px;color:var(--c-muted);margin-top:2px" },
                emp.role === "admin" || emp.role === "manager" ? "מנהל" : "עובד"
              ),
              emp.email
                ? e(
                    "div",
                    { style: "font-size:11px;color:var(--c-line2);margin-top:2px" },
                    "✉️ " + emp.email
                  )
                : null,
            ]),
          ]),
        ]
      )
    );

  // Test mode banner
  if (S.testAsEmployee) {
    wrap.appendChild(
      e(
        "div",
        {
          style:
            "background:#F59E0B18;border:1px solid #F59E0B44;border-radius:10px;padding:10px 14px;margin-bottom:12px;display:flex;align-items:center;justify-content:space-between;gap:8px",
        },
        [
          e("div", { style: "display:flex;align-items:center;gap:8px" }, [
            e("span", {}, "⚠️"),
            e(
              "span",
              { style: "font-size:13px;color:var(--t-amber);font-weight:600" },
              "מצב בדיקה — רואה כמו עובד"
            ),
          ]),
          btn("btn-sm btn-sm-gray", "צא", () => {
            S.testAsEmployee = false;
            render();
          }),
        ]
      )
    );
  }

  // ═══ In-app deadline banner ═══
  // Replaces the "I'll check the email when I remember" problem. Shows an urgent
  // banner on the employee home screen when the blocks deadline is within 24 hours
  // AND this user hasn't submitted yet for the upcoming week.
  try {
    const dlDay = S.business?.deadline_day;
    const dlTime = S.business?.deadline_time || "20:00";
    if (dlDay != null && selfOnly) {
      // Deadline is business-local (Israel). Compare "now" and the upcoming
      // deadline in Israel's wall clock so an employee abroad sees the correct
      // countdown — the business's Thursday 20:00, not their device's.
      const now = israelNow();
      const [dlH, dlM] = dlTime.split(":").map(Number);
      const upcoming = israelNow();
      const daysUntil = (parseInt(dlDay) - now.getDay() + 7) % 7;
      upcoming.setDate(now.getDate() + daysUntil);
      upcoming.setHours(dlH || 0, dlM || 0, 0, 0);
      if (upcoming <= now) upcoming.setDate(upcoming.getDate() + 7);
      const hoursToDeadline = (upcoming - now) / 3600000;
      // Only show when deadline is within 24 hours
      if (hoursToDeadline > 0 && hoursToDeadline < 24) {
        // Target week = Sunday of the week after the deadline
        const targetSun = new Date(upcoming);
        targetSun.setDate(targetSun.getDate() + ((7 - upcoming.getDay()) % 7));
        if (upcoming.getDay() !== 0)
          targetSun.setDate(upcoming.getDate() + ((0 - upcoming.getDay() + 7) % 7 || 7));
        // Build the ISO string from Israel-local fields — .toISOString() would
        // reinterpret the Israel-wall-clock Date as UTC and can round to the
        // previous day for times near midnight, aiming at the wrong week.
        const targetSunStr =
          targetSun.getFullYear() +
          "-" +
          String(targetSun.getMonth() + 1).padStart(2, "0") +
          "-" +
          String(targetSun.getDate()).padStart(2, "0");
        const hasSubmitted = (S.availSubmissions || []).some(
          (a) => a.employee_id === emp.id && a.week_start === targetSunStr
        );
        if (!hasSubmitted && S.profile?.role !== "viewer") {
          const hrsLeft = Math.floor(hoursToDeadline);
          const minsLeft = Math.floor((hoursToDeadline - hrsLeft) * 60);
          const urgency = hoursToDeadline < 3;
          wrap.appendChild(
            e(
              "div",
              {
                style: `background:${urgency ? "#EF444422" : "#F59E0B22"};border:1px solid ${urgency ? "#EF444466" : "#F59E0B66"};border-radius:12px;padding:12px 14px;margin-bottom:12px;display:flex;align-items:center;justify-content:space-between;gap:10px;cursor:pointer`,
                onclick: () => {
                  S.view = "empview";
                  S.empViewTab = "avail";
                  render();
                },
              },
              [
                e("div", { style: "display:flex;align-items:center;gap:10px;flex:1" }, [
                  e("span", { style: "font-size:24px" }, urgency ? "🚨" : "⏰"),
                  e("div", {}, [
                    e(
                      "div",
                      {
                        style: `font-weight:800;font-size:14px;color:${urgency ? "var(--t-red)" : "var(--t-amber)"}`,
                      },
                      urgency
                        ? "דחוף! עוד " + hrsLeft + "ש " + minsLeft + "ד"
                        : "דדליין חסימות עוד " + hrsLeft + " שעות"
                    ),
                    e(
                      "div",
                      { style: "font-size:12px;color:var(--c-text2);margin-top:2px" },
                      "עדיין לא הגשת חסימות לשבוע הבא"
                    ),
                  ]),
                ]),
                e(
                  "span",
                  {
                    style:
                      "font-size:13px;color:" +
                      (urgency ? "var(--t-red)" : "var(--t-amber)") +
                      ";font-weight:700",
                  },
                  "הגש עכשיו ←"
                ),
              ]
            )
          );
        }
      }
    }
  } catch (_) {}

  // Tabs
  const tabs = [
    ["shifts", "🏠 בית"],
    ["schedule", "📅 סידור"],
    ["mymonth", "📆 החודש שלי"],
    ["avail", "🚫 חסימה"],
    ["vacation", "🌴 היעדרויות"],
    ["swaps_emp", "🔄 חילופים"],
  ];
  // Real employees already navigate with the header (desktop) and the bottom
  // bar (mobile); this inner tab row was a duplicate second bar. Keep it only
  // for a manager previewing as an employee, where the header shows manager tabs.
  if (!["employee", "viewer"].includes(S.profile?.role))
    wrap.appendChild(
      e(
        "div",
        { class: "emp-view-tabs" },
        tabs.map(([id, lbl]) =>
          btn("ev-tab" + (S.empViewTab === id ? " active" : ""), lbl, () => {
            S.empViewTab = id;
            render();
          })
        )
      )
    );

  if (S.empViewTab === "shifts") {
    // Employee home — see js/emp-home.js
    renderEmpHome(wrap, emp);
  } else if (S.empViewTab === "schedule") {
    wrap.appendChild(
      empPageHero({
        icon: "📅",
        title: "סידור שבועי",
        sub: fmtDate(wd[0]) + " — " + fmtDate(wd[6]) + " · כל הצוות",
        accent: "#3B82F6",
      })
    );
    // Read-only week grid
    // Check if schedule is published for this week
    const weekStartRO = wd[0];
    const isPublishedRO =
      S.publishedWeeks.has(weekStartRO) ||
      S.publishedInitial?.has(weekStartRO) ||
      S.schedPublishType?.[weekStartRO];
    const isRealEmployee = ["employee", "viewer"].includes(S.profile?.role) || S.testAsEmployee;

    if (
      isRealEmployee &&
      (!isPublishedRO || S.scheduleExpired) &&
      (Object.keys(S.schedule).length > 0 || S.scheduleExpired)
    ) {
      const card = div("card", [
        e("div", { style: "text-align:center;padding:30px" }, [
          e("div", { style: "font-size:40px;margin-bottom:12px" }, S.scheduleExpired ? "⏳" : "🔒"),
          e(
            "div",
            { style: "font-weight:800;font-size:16px;color:var(--c-text2)" },
            S.scheduleExpired ? "הסידור בהכנה" : "הסידור טרם פורסם"
          ),
          e(
            "div",
            { style: "font-size:13px;color:var(--c-muted);margin-top:8px" },
            S.scheduleExpired
              ? "הסידור הסופי יפורסם בקרוב — נעדכן אותך"
              : "הסידור יהיה זמין לצפייה לאחר פרסום ראשוני או סופי"
          ),
        ]),
      ]);
      wrap.appendChild(card);
      // Still show navigation arrows
      wrap.appendChild(
        e("div", { style: "display:flex;gap:8px;justify-content:center;margin-top:12px" }, [
          btn("btn-sm btn-sm-gray", "→", () => {
            S.weekOffset--;
            loadSchedule().then(() => render());
          }),
          btn("btn-sm btn-sm-blue", "השבוע", () => {
            S.weekOffset = 0;
            loadSchedule().then(() => render());
          }),
          btn("btn-sm btn-sm-gray", "←", () => {
            S.weekOffset++;
            loadSchedule().then(() => render());
          }),
        ])
      );
    } else {
      const card = div("card eh-card", []);

      // Export buttons at the TOP — only for a published week
      card.appendChild(
        e(
          "div",
          {
            style:
              "display:flex;gap:8px;justify-content:center;margin-bottom:14px;padding-bottom:14px;border-bottom:1px solid var(--c-surface);flex-wrap:wrap",
          },
          [
            btn(
              "btn-sm btn-sm-green",
              "🖨️ ייצוא PDF",
              () => {
                exportSchedulePDF(S.weekOffset);
              },
              { title: "ייצוא הסידור כ-PDF" }
            ),
            e(
              "button",
              {
                style:
                  "padding:6px 14px;background:#25D366;color:white;border:none;border-radius:8px;font-weight:700;font-size:12px;font-family:inherit;cursor:pointer",
                onclick: () => {
                  exportScheduleWhatsApp(S.weekOffset);
                },
              },
              "📲 שלח כתמונה"
            ),
          ]
        )
      );

      // Filter by employee name — tap a name to show only that employee's shifts
      const filterEmp = S.empScheduleFilter ? getEmp(S.empScheduleFilter) : null;
      const filterBar = e(
        "div",
        {
          style: "margin-bottom:14px;padding-bottom:14px;border-bottom:1px solid var(--c-surface)",
        },
        [
          e(
            "div",
            { style: "font-size:11px;color:var(--c-muted);margin-bottom:8px;font-weight:600" },
            "🔍 סינון לפי עובד"
          ),
          e("div", { style: "display:flex;flex-wrap:wrap;gap:6px" }, [
            btn(
              "",
              filterEmp ? "↩️ הצג הכל" : "✅ הכל",
              () => {
                S.empScheduleFilter = null;
                render();
              },
              {
                style: `padding:6px 13px;border-radius:10px;border:1px solid ${!filterEmp ? "#3B82F6cc" : "var(--c-line)"};background:${!filterEmp ? "#3B82F633" : "var(--c-surface)"};color:${!filterEmp ? "var(--t-blue)" : "var(--c-text2)"};font-family:inherit;font-weight:${!filterEmp ? "700" : "500"};font-size:13px`,
              }
            ),
            ...schedulableEmployees().map((e2) => {
              const c2 = ec(empIdx(e2.id));
              const sel2 = S.empScheduleFilter === e2.id;
              return btn(
                "",
                e2.name.split(" ")[0],
                () => {
                  S.empScheduleFilter = sel2 ? null : e2.id;
                  render();
                },
                {
                  style: `padding:6px 13px;border-radius:10px;border:1px solid ${sel2 ? c2 + "cc" : c2 + "44"};background:${sel2 ? c2 + "33" : "var(--c-surface)"};color:${sel2 ? c2 : "var(--c-text2)"};font-family:inherit;font-weight:${sel2 ? "700" : "500"};font-size:13px`,
                }
              );
            }),
          ]),
        ]
      );
      card.appendChild(filterBar);

      const gridWrap = div("sched-wrap");
      const tbl = e("table", { class: "sched-table" });
      const thead = e("thead");
      const hrow = e("tr", [e("th", { style: "width:80px" }, "")]);
      wd.forEach((date) => {
        const dt = new Date(date + "T00:00:00");
        const isToday = date === today();
        const fullDate = dt.getDate() + "/" + (dt.getMonth() + 1);
        hrow.appendChild(
          e(
            "th",
            {
              class: "day-header" + (isToday ? " is-today" : ""),
              style: isToday ? "color:var(--t-blue)" : "",
            },
            [
              e("div", { style: "font-size:11px;font-weight:600" }, DAYS[dt.getDay()]),
              e("div", { style: "font-size:16px;font-weight:900" }, String(dt.getDate())),
              e("div", { style: "font-size:9px;color:var(--c-muted)" }, fullDate),
              getHoliday(date)
                ? e("div", { style: "font-size:8px;color:var(--t-amber);font-weight:600" }, "✡️")
                : null,
            ]
          )
        );
      });
      thead.appendChild(hrow);
      tbl.appendChild(thead);
      const tbody = e("tbody");
      SHIFTS.forEach((sh) => {
        const row = e("tr");
        row.appendChild(
          e("td", { style: "font-weight:700;font-size:11px;color:" + sh.color }, sh.label)
        );
        wd.forEach((date) => {
          const dayNum2 = new Date(date + "T00:00:00").getDay();
          if (!idsForDow(dayNum2).includes(sh.id)) {
            row.appendChild(
              e("td", { style: "background:rgba(var(--rgb-bg),0.27)" }, [
                e("div", { style: "font-size:9px;color:var(--c-line)" }, "—"),
              ])
            );
            return;
          }
          const empIdsAll = S.schedule[date]?.[sh.id] || [];
          const empIds = S.empScheduleFilter
            ? empIdsAll.filter((id) => id === S.empScheduleFilter)
            : empIdsAll;
          const isMe = empIds.includes(emp.id);
          const td = e("td", { style: isMe ? "background:" + sh.color + "18" : "" });
          empIds.forEach((id) => {
            const e2 = getEmp(id);
            if (!e2) return;
            const c = ec(empIdx(id));
            const isSelf = id === emp.id;
            const cellKey = date + "|" + sh.id + "|" + id;
            const ch = S.customHours[cellKey];
            const noteInfo = _parseNote(S.assignmentNotes[cellKey]);
            // Show hours ALWAYS — custom if set, otherwise the shift's day-specific default.
            // Uses DAY_SHIFT_OVERRIDES so Thu-night 22:45-07:30, Fri/Sat hours all render correctly.
            const overridesForDay = DAY_SHIFT_OVERRIDES[dayNum2];
            const shForHours =
              (overridesForDay && overridesForDay.find((s) => s.id === sh.id)) || sh;
            const dispStart = ch?.start || shForHours.start;
            const dispEnd = ch?.end || shForHours.end;
            const hasCust = !!ch;
            const empBlock = e(
              "div",
              {
                style: `margin-bottom:4px;padding-bottom:3px;text-align:center;${empIds.length > 1 ? "border-bottom:1px dashed var(--c-surface)" : ""}`,
              },
              [
                e(
                  "div",
                  {
                    style: `font-size:10px;color:${isSelf ? sh.color : c};font-weight:${isSelf ? "900" : "600"};white-space:nowrap;text-align:center`,
                  },
                  e2.name.split(" ")[0]
                ),
                // Job roles: the seat this person has in the shift.
                rolesEnabled() && roleById(S.assignRoles?.[cellKey])
                  ? e(
                      "span",
                      {
                        class: "rl-tag no-tr",
                        style: "--rc:" + roleById(S.assignRoles[cellKey]).color,
                      },
                      roleById(S.assignRoles[cellKey]).name
                    )
                  : null,
                e(
                  "div",
                  {
                    style:
                      "direction:ltr;text-align:center;font-size:8px;color:#F59E0B;font-weight:700;white-space:nowrap",
                  },
                  [e("span", { style: "margin-left:2px" }, "⏰"), dispStart + "-" + dispEnd]
                ),
                noteInfo.tags.length > 0
                  ? e(
                      "div",
                      { style: "display:flex;flex-wrap:wrap;gap:2px;margin-top:1px" },
                      noteInfo.tags.map((t) =>
                        e(
                          "span",
                          {
                            style:
                              "background:#3B82F622;color:var(--t-blue);border-radius:3px;padding:0px 3px;font-size:7px;white-space:nowrap",
                          },
                          "🏷️" + t
                        )
                      )
                    )
                  : null,
                noteInfo.text
                  ? e(
                      "div",
                      {
                        style:
                          "font-size:7px;color:var(--t-amber);font-style:italic;white-space:normal;line-height:1.2",
                      },
                      "📝 " + noteInfo.text
                    )
                  : null,
              ]
            );
            td.appendChild(empBlock);
          });
          // When filtering by a specific employee, cells where someone else is scheduled
          // (but not the filtered employee) should just look empty — not offer "join" actions.
          if (S.empScheduleFilter && empIdsAll.length > 0 && empIds.length === 0) {
            td.style.background = "";
            row.appendChild(td);
            return;
          }
          if (empIds.length === 0) {
            // Unfilled shift — highlight it and let the employee request to join.
            const myReq = (S.joinRequests || []).find(
              (r) =>
                r.employee_id === emp.id &&
                r.date === date &&
                r.shift === sh.id &&
                r.status !== "rejected"
            );
            td.style.background = "#F59E0B12";
            td.style.border = "1px dashed #F59E0B55";
            if (myReq) {
              // Already requested
              td.appendChild(
                e(
                  "div",
                  {
                    style:
                      "font-size:8px;color:#F59E0B;font-weight:700;text-align:center;line-height:1.3",
                  },
                  myReq.status === "approved" ? "✅ אושר" : "⏳ ממתין לאישור"
                )
              );
            } else {
              // Check if joining this shift would break rest rules — if so, show it as unavailable
              const restConflict =
                typeof checkJoinRestConflict === "function"
                  ? checkJoinRestConflict(emp.id, date, sh.id)
                  : null;
              if (restConflict) {
                td.style.background = "var(--c-bg)";
                td.style.border = "1px dashed rgba(var(--rgb-line),0.4)";
                td.appendChild(
                  e(
                    "div",
                    {
                      style:
                        "font-size:7px;color:var(--c-line2);text-align:center;line-height:1.3;cursor:not-allowed",
                      title: restConflict,
                    },
                    [e("div", { style: "font-size:11px" }, "🚫"), e("div", {}, "לא זמין")]
                  )
                );
              } else {
                const joinBtn = e(
                  "button",
                  {
                    style:
                      "width:100%;background:transparent;border:none;cursor:pointer;font-family:inherit;padding:4px 2px;color:#F59E0B;font-size:8px;font-weight:700;text-align:center;line-height:1.3",
                    onclick: () => requestJoinShift(emp.id, date, sh.id, sh.label),
                  },
                  [e("div", { style: "font-size:13px" }, "➕"), e("div", {}, "הצטרף")]
                );
                td.appendChild(joinBtn);
              }
            }
          }
          row.appendChild(td);
        });
        tbody.appendChild(row);
      });
      tbl.appendChild(tbody);
      gridWrap.appendChild(tbl);
      card.appendChild(gridWrap);
      card.appendChild(
        e(
          "div",
          { style: "font-size:11px;color:var(--c-line2);text-align:center;margin-top:8px" },
          "👁 תצוגה בלבד"
        )
      );

      // Navigation arrows for past weeks
      card.appendChild(
        e("div", { style: "display:flex;gap:8px;justify-content:center;margin-top:12px" }, [
          btn("btn-sm btn-sm-gray", "→", () => {
            S.weekOffset--;
            loadSchedule().then(() => render());
          }),
          btn("btn-sm btn-sm-blue", "השבוע", () => {
            S.weekOffset = 0;
            loadSchedule().then(() => render());
          }),
          btn("btn-sm btn-sm-gray", "←", () => {
            S.weekOffset++;
            loadSchedule().then(() => render());
          }),
        ])
      );

      wrap.appendChild(card);
    } // end else (published)
  } else if (S.empViewTab === "mymonth") {
    const monthInfo = getMonthInfo(S.myMonthOffset);
    const cacheKey = emp.id + "|" + monthInfo.year + "-" + monthInfo.month;
    const goMonth = (d) => {
      S.myMonthOffset = d === 0 ? 0 : S.myMonthOffset + d;
      S.myMonthData = null;
      render();
    };
    wrap.appendChild(
      empPageHero({
        icon: "📆",
        title: monthInfo.label,
        sub:
          S.myMonthOffset === 0
            ? "החודש שלי"
            : "החודש שלי · " + (S.myMonthOffset > 0 ? "עתידי" : "עבר"),
        accent: "#8B5CF6",
        side: [
          btn("eh-nav-btn", "→", () => goMonth(-1), { title: "חודש קודם" }),
          S.myMonthOffset !== 0 ? btn("eh-nav-btn eh-nav-now", "היום", () => goMonth(0)) : null,
          btn("eh-nav-btn", "←", () => goMonth(1), { title: "חודש הבא" }),
        ],
      })
    );

    if (S.myMonthKey !== cacheKey) {
      loadMyMonthData(emp.id, monthInfo).then((data) => {
        S.myMonthData = data;
        S.myMonthKey = cacheKey;
        render();
      });
      wrap.appendChild(skeletonSchedule());
      return wrap;
    }

    renderEmpMonth(wrap, S.myMonthData, monthInfo, emp.id);
  } else if (S.empViewTab === "avail") {
    const presetBase = _blockPresetBase(); // 1 normally, 2 from Saturday onward
    // Check deadline — relative to the TARGET week being submitted for.
    const dlDay = S.business?.deadline_day;
    const dlTime = S.business?.deadline_time || "20:00";
    // Israel wall-clock — deadline is set by the business and is business-local,
    // so "past deadline" for a traveler must compare against Jerusalem, not their device.
    const now = israelNow();
    // The week the employee is currently submitting blocks for:
    const _targetOffsetForDeadline =
      S.availTargetOffset !== null && S.availTargetOffset !== undefined
        ? S.availTargetOffset
        : presetBase;
    const _targetWeekDates = getWeekDates(_targetOffsetForDeadline);
    const _targetSunday = new Date(_targetWeekDates[0] + "T00:00:00"); // Sunday of target week
    let isPastDeadline = false;
    let _deadlineDate = null;
    if (dlDay !== null && dlDay !== undefined) {
      // Deadline is dlDay of the week BEFORE the target week, at dlTime.
      // dlDay: 0=Sunday..6=Saturday. The target week starts on Sunday (_targetSunday).
      // Days back from target Sunday to the deadline day:
      // e.g. deadline Thursday(4) → 7 - 4 = 3 days before Sunday = previous Thursday.
      const daysBefore = 7 - dlDay;
      const deadlineDate = new Date(_targetSunday.getTime() - daysBefore * 86400000);
      const [dlH, dlM] = dlTime.split(":").map(Number);
      deadlineDate.setHours(dlH || 0, dlM || 0, 0, 0);
      isPastDeadline = now > deadlineDate;
      _deadlineDate = deadlineDate;
    }
    wrap.appendChild(
      empPageHero({
        icon: "🚫",
        title: "הגשת חסימות",
        sub:
          fmtDate(_targetWeekDates[0]) +
          " — " +
          fmtDate(_targetWeekDates[6]) +
          (dlDay !== null && dlDay !== undefined ? " · עד יום " + DAYS[dlDay] + " " + dlTime : ""),
        accent: isPastDeadline ? "#EF4444" : "#F59E0B",
        side: _deadlineDate
          ? e(
              "div",
              { class: "eh-pill eh-deadline" + (isPastDeadline ? " is-late" : "") },
              deadlineText(_deadlineDate)
            )
          : null,
      })
    );
    // Tell the employee when a manager filled in this week's constraints for them.
    const _bySub = (S.availSubmissions || []).find(
      (a) => a.employee_id === emp.id && a.week_start === _targetWeekDates[0]
    );
    if (_bySub?.submitted_by && _bySub.submitted_by !== emp.id) {
      wrap.appendChild(
        e("div", { class: "mb-pick-note", style: "margin:0 0 14px" }, [
          "📝 ",
          e("b", {}, getEmp(_bySub.submitted_by)?.name || "המנהל"),
          " הגיש/ה עבורך את החסימות לשבוע הזה. אפשר לעדכן ולשלוח מחדש.",
        ])
      );
    }

    if (isPastDeadline) {
      const card = div("card", [
        e("div", { style: "text-align:center;padding:30px" }, [
          e("div", { style: "font-size:40px;margin-bottom:12px" }, "⏰"),
          e(
            "div",
            { style: "font-weight:800;font-size:18px;color:#EF4444;margin-bottom:8px" },
            "הדדליין עבר!"
          ),
          e(
            "div",
            { style: "font-size:13px;color:var(--c-muted)" },
            "לא ניתן להגיש חסימות אחרי יום " + DAYS[dlDay] + " בשעה " + dlTime
          ),
          e(
            "div",
            { style: "font-size:12px;color:var(--c-line2);margin-top:10px" },
            "לבקשות מיוחדות — פנה למנהל"
          ),
        ]),
      ]);
      wrap.appendChild(card);
    } else {
      const targetOffset =
        S.availTargetOffset !== null && S.availTargetOffset !== undefined
          ? S.availTargetOffset
          : presetBase;
      const targetDates = getWeekDates(targetOffset);
      const targetStart = targetDates[0];
      const blockLimits = emp.block_limits || {
        weekday: { morning: 3, afternoon: 3, night: 1 },
        weekend: { morning: 1, afternoon: 1, night: 1 },
      };
      const rawAllowed = emp.allowed_block_slots || {};
      const noConfig = Object.keys(rawAllowed).length === 0;
      const allowedSlots = noConfig
        ? Object.fromEntries(DAYS.map((d) => [d, SHIFTS.map((s) => s.id)]))
        : rawAllowed;

      // Count used blocks per shift per day group
      function getBlockCount(shiftId, isWeekend) {
        let count = 0;
        Object.entries(S.availDraft).forEach(([key, val]) => {
          if (!val) return;
          const [di, sid] = key.split("|");
          if (sid !== shiftId && !(isWeekend && isWeekendTotal(blockLimits))) return;
          const dt = new Date(targetDates[parseInt(di)] + "T00:00:00");
          const isWE = isWeekendDow(dt.getDay());
          if (isWE === isWeekend) count++;
        });
        return count;
      }
      const totalUsed = Object.values(S.availDraft).filter(Boolean).length;

      const card = div("card");

      card.appendChild(
        e("div", { style: "display:flex;gap:6px;margin-bottom:14px" }, [
          e(
            "button",
            {
              onclick: () => {
                S.availTargetOffset = presetBase;
                S.availDraft = {};
                S._draftWeek = null;
                S._draftCleared = false;
                render();
              },
              style: `flex:1;padding:10px;border-radius:10px;border:1px solid ${targetOffset === presetBase ? "#EF4444aa" : "var(--c-line)"};background:${targetOffset === presetBase ? "#EF444422" : "var(--c-surface)"};color:${targetOffset === presetBase ? "#EF4444" : "var(--c-text2)"};font-family:inherit;cursor:pointer`,
            },
            [
              e("div", { style: "font-size:13px;font-weight:700" }, "שבוע הבא"),
              e(
                "div",
                { style: "font-size:10px;opacity:0.8;margin-top:2px" },
                fmtDate(getWeekDates(presetBase)[0]) + " — " + fmtDate(getWeekDates(presetBase)[6])
              ),
            ]
          ),
          e(
            "button",
            {
              onclick: () => {
                S.availTargetOffset = presetBase + 1;
                S.availDraft = {};
                S._draftWeek = null;
                S._draftCleared = false;
                render();
              },
              style: `flex:1;padding:10px;border-radius:10px;border:1px solid ${targetOffset === presetBase + 1 ? "#EF4444aa" : "var(--c-line)"};background:${targetOffset === presetBase + 1 ? "#EF444422" : "var(--c-surface)"};color:${targetOffset === presetBase + 1 ? "#EF4444" : "var(--c-text2)"};font-family:inherit;cursor:pointer`,
            },
            [
              e("div", { style: "font-size:13px;font-weight:700" }, "עוד שבועיים"),
              e(
                "div",
                { style: "font-size:10px;opacity:0.8;margin-top:2px" },
                fmtDate(getWeekDates(presetBase + 1)[0]) +
                  " — " +
                  fmtDate(getWeekDates(presetBase + 1)[6])
              ),
            ]
          ),
        ])
      );

      card.appendChild(
        e(
          "div",
          {
            style:
              "display:flex;gap:6px;margin-bottom:14px;justify-content:center;align-items:center",
          },
          [
            btn("btn-sm btn-sm-gray", "→", () => {
              S.availTargetOffset = Math.max(targetOffset - 1, -4);
              S.availDraft = {};
              S._draftWeek = null;
              S._draftCleared = false;
              render();
            }),
            e(
              "span",
              { style: "font-size:12px;color:var(--c-muted);min-width:80px;text-align:center" },
              targetOffset <= 0
                ? "שבוע " + (targetOffset === 0 ? "נוכחי" : "קודם")
                : "שבוע הבא" + (targetOffset > 1 ? " +" + targetOffset : "")
            ),
            btn("btn-sm btn-sm-gray", "←", () => {
              S.availTargetOffset = targetOffset + 1;
              S.availDraft = {};
              S._draftWeek = null;
              S._draftCleared = false;
              render();
            }),
          ]
        )
      );

      card.appendChild(
        e(
          "div",
          { style: "font-size:12px;color:var(--c-muted);margin-bottom:12px;text-align:center" },
          fmtDate(targetDates[0]) + " — " + fmtDate(targetDates[6])
        )
      );

      // Quota display per shift type
      const quotaCard = e("div", {
        style:
          "background:var(--c-surface);border:1px solid var(--c-line);border-radius:10px;padding:12px;margin-bottom:14px",
      });
      quotaCard.appendChild(
        e(
          "div",
          { style: "font-weight:700;font-size:13px;color:var(--c-text);margin-bottom:8px" },
          "🚫 מכסת חסימות"
        )
      );
      quotaCard.appendChild(
        e(
          "div",
          {
            style:
              "display:grid;grid-template-columns:" +
              (blockOptionsFor(true).length ? "1fr 1fr" : "1fr") +
              ";gap:8px",
          },
          [
            e("div", { style: "background:var(--c-bg);border-radius:8px;padding:8px" }, [
              e(
                "div",
                { style: "font-size:11px;color:#3B82F6;font-weight:700;margin-bottom:6px" },
                dayGroupLabel(false)
              ),
              ...blockOptionsFor(false).map((sh) => {
                const lim = blockLimits.weekday?.[sh.id] ?? 3;
                const used = getBlockCount(sh.id, false);
                return e(
                  "div",
                  {
                    style:
                      "display:flex;justify-content:space-between;font-size:11px;padding:2px 0",
                  },
                  [
                    e("span", { style: "color:" + sh.color }, sh.label),
                    e(
                      "span",
                      {
                        style: `font-weight:700;color:${used >= lim ? "#EF4444" : "var(--c-text2)"}`,
                      },
                      `${used}/${lim}`
                    ),
                  ]
                );
              }),
            ]),
            !blockOptionsFor(true).length
              ? null
              : e("div", { style: "background:var(--c-bg);border-radius:8px;padding:8px" }, [
                  e(
                    "div",
                    { style: "font-size:11px;color:#A855F7;font-weight:700;margin-bottom:6px" },
                    dayGroupLabel(true)
                  ),
                  ...(isWeekendTotal(blockLimits)
                    ? [WEEKEND_TOTAL_ROW]
                    : blockOptionsFor(true)
                  ).map((sh) => {
                    const lim = weekendLimit(blockLimits, sh.id);
                    const used = getBlockCount(sh.id, true);
                    return e(
                      "div",
                      {
                        style:
                          "display:flex;justify-content:space-between;font-size:11px;padding:2px 0",
                      },
                      [
                        e("span", { style: "color:" + sh.color }, sh.label),
                        e(
                          "span",
                          {
                            style: `font-weight:700;color:${used >= lim ? "#EF4444" : "var(--c-text2)"}`,
                          },
                          `${used}/${lim}`
                        ),
                      ]
                    );
                  }),
                ]),
          ]
        )
      );
      card.appendChild(quotaCard);

      {
        // Default blocks: prefer the DB-stored defaults (survive device changes and
        // enable server-side auto-apply after the deadline). Fall back to legacy localStorage.
        const defaultKey = "blockDefaults_" + emp.id;
        let savedDefaults = emp.default_blocks || null;
        if (!savedDefaults) {
          try {
            savedDefaults = JSON.parse(localStorage.getItem(defaultKey) || "null");
          } catch (_) {
            localStorage.removeItem(defaultKey);
          }
        }

        card.appendChild(
          e("div", { style: "display:flex;gap:6px;margin-bottom:12px;flex-wrap:wrap" }, [
            savedDefaults
              ? btn("btn-sm btn-sm-blue", "📥 טען ברירת מחדל", () => {
                  S.availDraft = {};
                  // Map saved defaults to current week dates
                  (savedDefaults || []).forEach((def) => {
                    targetDates.forEach((date, di) => {
                      const dt = new Date(date + "T00:00:00");
                      if (dt.getDay() === def.day) {
                        S.availDraft[di + "|" + def.shift] = true;
                      }
                    });
                  });
                  toast("ברירת מחדל נטענה ✓");
                  render();
                })
              : null,
            e(
              "div",
              { style: "font-size:11px;color:var(--c-line2);display:flex;align-items:center" },
              savedDefaults
                ? "✓ יש ברירת מחדל — תופעל אוטומטית אם לא תגיש עד יום ראשון 16:00"
                : "אין ברירת מחדל — חסום ולחץ ׳שמור כברירת מחדל׳"
            ),
          ])
        );

        card.appendChild(
          e(
            "div",
            { style: "font-size:13px;color:var(--c-text2);margin-bottom:12px" },
            "לחץ על משמרות שאתה לא יכול לעבוד:"
          )
        );

        targetDates.forEach((date, di) => {
          const dt = new Date(date + "T00:00:00");
          const dayName = DAYS[dt.getDay()];
          const dayAllowed = allowedSlots[dayName] || [];
          if (dayAllowed.length === 0) return;
          if (!isWorkDow(dt.getDay())) return;
          const dayOpts = blockOptionsForDow(dt.getDay());
          if (!dayOpts.length) return;

          const dayCard = e("div", {
            style:
              "background:var(--c-bg);border:1px solid var(--c-line);border-radius:12px;padding:12px;margin-bottom:10px",
          });
          const dateStr = dt.getDate() + "/" + (dt.getMonth() + 1) + "/" + dt.getFullYear();
          dayCard.appendChild(
            e(
              "div",
              {
                style:
                  "display:flex;justify-content:space-between;align-items:center;margin-bottom:10px",
              },
              [
                e("div", { style: "font-weight:800;font-size:15px;color:var(--c-text)" }, dayName),
                e("div", { style: "font-size:13px;color:var(--c-muted)" }, dateStr),
              ]
            )
          );

          const shiftsRow = e("div", {
            style: "display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px",
          });
          const isWeekendDay = isWeekendDow(dt.getDay());
          dayOpts.forEach((sh) => {
            const key = di + "|" + sh.id;
            const canBlock = dayAllowed.includes(sh.id);
            const picked = !!S.availDraft[key];
            const isWeekend = isWeekendDay;
            const shiftLimit = isWeekend
              ? weekendLimit(blockLimits, sh.id)
              : (blockLimits.weekday?.[sh.id] ?? 3);
            const shiftUsed = getBlockCount(sh.id, isWeekend);
            const atLimit = !picked && shiftUsed >= shiftLimit;

            if (!canBlock) {
              shiftsRow.appendChild(
                e(
                  "div",
                  {
                    style:
                      "padding:14px 8px;border-radius:10px;background:var(--c-surface);color:var(--c-line2);text-align:center;font-size:11px",
                  },
                  [
                    e("div", {}, sh.label),
                    e("div", { style: "font-size:9px;margin-top:2px" }, "לא ניתן"),
                  ]
                )
              );
              return;
            }

            shiftsRow.appendChild(
              e(
                "button",
                {
                  disabled: atLimit && !picked,
                  style: picked
                    ? `padding:14px 8px;border-radius:10px;background:#EF444433;border:2px solid #EF4444;color:#EF4444;font-weight:800;cursor:pointer;font-family:inherit`
                    : atLimit
                      ? `padding:14px 8px;border-radius:10px;background:var(--c-bg);border:1px solid var(--c-surface);color:var(--c-surface);cursor:not-allowed;font-family:inherit`
                      : `padding:14px 8px;border-radius:10px;background:var(--c-surface);border:1px solid ${sh.color}44;color:${sh.color};font-weight:700;cursor:pointer;font-family:inherit`,
                  onclick: () => {
                    S.availDraft[key] = !S.availDraft[key];
                    render();
                  },
                },
                [
                  e("div", { style: "font-size:13px" }, picked ? "🚫 " + sh.label : sh.label),
                  e(
                    "div",
                    {
                      style:
                        "direction:ltr;text-align:center;font-size:9px;opacity:0.8;margin-top:2px",
                    },
                    sh.start + "-" + sh.end
                  ),
                ]
              )
            );
          });
          dayCard.appendChild(shiftsRow);
          card.appendChild(dayCard);
        });

        const selKeys = Object.entries(S.availDraft)
          .filter(([, v]) => v)
          .map(([k]) => k);

        // Single note field for all blocks
        card.appendChild(
          e(
            "div",
            { style: "margin-top:14px;border-top:1px solid var(--c-line);padding-top:12px" },
            [
              e(
                "div",
                { style: "font-weight:700;font-size:13px;color:#F59E0B;margin-bottom:8px" },
                "💬 פירוט / הערה (אופציונלי)"
              ),
              e("textarea", {
                class: "fi",
                placeholder: "למשל: מבחן ביום ראשון, אירוע משפחתי בשישי...",
                style: "min-height:70px;resize:vertical",
                id: "block-special-request",
              }),
            ]
          )
        );

        card.appendChild(
          div(
            "form-actions",
            [
              btn("btn-sm btn-sm-blue", "💾 שמור כברירת מחדל", async () => {
                const selKeys2 = Object.entries(S.availDraft)
                  .filter(([, v]) => v)
                  .map(([k]) => k);
                if (!selKeys2.length) {
                  toast("בחר לפחות משמרת אחת", "err");
                  return;
                }
                const defaults = selKeys2.map((k) => {
                  const [di, shId] = k.split("|");
                  const dt = new Date(targetDates[parseInt(di)] + "T00:00:00");
                  return { day: dt.getDay(), shift: shId };
                });
                // Save to the DB so other devices and the server-side auto-apply cron can use it.
                // Keep writing to localStorage too as a cache + legacy fallback.
                try {
                  const { error } = await sb
                    .from("profiles")
                    .update({ default_blocks: defaults })
                    .eq("id", emp.id);
                  if (error) throw error;
                  emp.default_blocks = defaults;
                  localStorage.setItem("blockDefaults_" + emp.id, JSON.stringify(defaults));
                  toast("ברירת מחדל נשמרה ✓ תופעל אוטומטית בכל יום ראשון 16:00 אם לא תגיש");
                  render();
                } catch (err) {
                  toast(friendlyError(err), "err");
                }
              }),
              btn(
                "btn-sm btn-sm-red",
                "📤 שלח / עדכן חסימות",
                async () => {
                  if (
                    !selKeys.length &&
                    !document.getElementById("block-special-request")?.value?.trim()
                  ) {
                    toast("בחר משמרת או כתוב הודעה", "err");
                    return;
                  }
                  const specialMsg =
                    document.getElementById("block-special-request")?.value?.trim() || "";
                  // Always save the submission to the DB — even if it's a note-only submission with no specific shifts.
                  // (Previously a note-only submission only emailed the manager and was never stored, so it never
                  //  appeared in the blocks panel.)
                  const slots = selKeys.map((k) => {
                    const [di, shId] = k.split("|");
                    return {
                      day: new Date(targetDates[parseInt(di)] + "T00:00:00").getDay(),
                      shift: shId,
                      date: targetDates[parseInt(di)],
                      reason: "",
                    };
                  });
                  if (
                    !(await submitAvailability(emp.id, targetStart, slots, specialMsg || "חסימות"))
                  )
                    return;
                  S.availDraft = {};
                  S.blockReasons = {};
                  render();
                },
                { style: "flex:1" }
              ),
              btn("btn-sm btn-sm-gray", "נקה", () => {
                S.availDraft = {};
                S.blockReasons = {};
                S._draftCleared = true;
                render();
              }),
            ],
            { style: "margin-top:12px" }
          )
        );
      }

      wrap.appendChild(card);
    } // end deadline else

    // History — all past submissions
    const myPastSubs = (S.availSubmissions || []).filter((b) => b.employee_id === emp.id);
    const myPastBlocks = myPastSubs;
    if (myPastSubs.length > 0) {
      const histCard = div("card", [
        e(
          "div",
          { style: "font-weight:800;font-size:14px;color:var(--c-text2);margin-bottom:12px" },
          "📜 חסימות שהגשת בעבר"
        ),
      ]);

      myPastSubs
        .sort((a, b) => (b.week_start || "").localeCompare(a.week_start || ""))
        .forEach((sub) => {
          const wk = sub.week_start;
          histCard.appendChild(
            e(
              "div",
              {
                style:
                  "font-weight:700;font-size:12px;color:var(--t-blue);margin-bottom:6px;margin-top:10px",
              },
              "שבוע " + (wk ? fmtDate(wk) : "לא ידוע")
            )
          );

          const slotsGrid = e("div", {
            style: "display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px",
          });
          const SHIFT_ORDER_PAST = { morning: 0, morning2: 1, afternoon: 2, night: 3 };
          (sub.slots || [])
            .slice()
            .sort((a, b) => {
              const dateCmp = (a.date || "").localeCompare(b.date || "");
              if (dateCmp !== 0) return dateCmp;
              return (SHIFT_ORDER_PAST[a.shift] ?? 99) - (SHIFT_ORDER_PAST[b.shift] ?? 99);
            })
            .forEach((sl) => {
              const sh = SHIFT_BY_ID[sl.shift];
              const dt = sl.date ? new Date(sl.date + "T00:00:00") : null;
              const dayLabel = dt
                ? DAYS[dt.getDay()] + " " + dt.getDate() + "/" + (dt.getMonth() + 1)
                : "יום " + (DAYS[sl.day] || sl.day);
              slotsGrid.appendChild(
                e(
                  "div",
                  {
                    style:
                      "background:var(--c-surface);border:1px solid " +
                      (sh?.color || "#64748B") +
                      "44;border-radius:8px;padding:6px 10px",
                  },
                  [
                    e(
                      "div",
                      { style: "font-weight:700;font-size:11px;color:" + (sh?.color || "#94A3B8") },
                      dayLabel
                    ),
                    e(
                      "div",
                      { style: "font-size:10px;color:" + (sh?.color || "#64748B") },
                      sh?.label || sl.shift
                    ),
                    sl.reason
                      ? e(
                          "div",
                          { style: "font-size:9px;color:var(--t-red);margin-top:2px" },
                          "💬 " + sl.reason
                        )
                      : null,
                  ]
                )
              );
            });
          histCard.appendChild(slotsGrid);

          if (sub.note) {
            histCard.appendChild(
              e(
                "div",
                { style: "font-size:11px;color:#F59E0B;font-style:italic;margin-bottom:8px" },
                "📩 " + sub.note
              )
            );
          }
        });
      wrap.appendChild(histCard);
    }
  } else if (S.empViewTab === "vacation") {
    wrap.appendChild(
      empPageHero({
        icon: "🌴",
        title: "היעדרויות",
        sub: "חופשות, מילואים ומבחנים",
        accent: "#10B981",
      })
    );
    wrap.appendChild(vacationKpis(emp.id));
    wrap.appendChild(viewEmpVacations(true));
  } else if (S.empViewTab === "swaps_emp") {
    wrap.appendChild(
      empPageHero({
        icon: "🔄",
        title: "חילופים והצטרפות",
        sub: "החלפה הדדית, מסירת משמרת או הצטרפות",
        accent: "#06B6D4",
      })
    );
    wrap.appendChild(viewSwaps(true, true));
  }

  return wrap;
}

// ── CONSTRAINTS MODAL ──
export function viewConstraintsModal() {
  const emp = S.constraintsEmp;
  if (!emp) return null;

  const WEEKDAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי"];
  const WEEKEND = ["שישי", "שבת"];

  let localDC = JSON.parse(JSON.stringify(emp.day_constraints || {}));
  let localMax = emp.max_shifts_per_week || 5;
  let localPerShift = JSON.parse(JSON.stringify(emp.max_per_shift || {}));
  let localAvail = [...(emp.availability || DAYS)];
  let localPref = [...(emp.preferred_shifts || [])];
  let localActiveDays = [...(emp.active_days || [0, 1, 2, 3, 4, 5, 6])]; // 0=Sun..6=Sat
  let localWorkShifts = [...(emp.allowed_shifts || SHIFTS.map((s) => s.id))];
  let localFixedShifts = JSON.parse(JSON.stringify(emp.fixed_shifts || {}));
  // Stations this employee works (null = all). Only shown for businesses with stations.
  let localStations = Array.isArray(emp.station_ids) ? [...emp.station_ids] : null;
  // Job roles this employee can fill (only for businesses using roles).
  let localRoles = Array.isArray(emp.job_role_ids) ? [...emp.job_role_ids] : [];
  let localExcludeFrom = emp.exclude_from || null;
  let localExcludeTo = emp.exclude_to || null;
  let localEndDate = emp.employment_end_date || null;
  let localExcludeReason = emp.exclude_reason || "";
  let localMaxBlocks = emp.max_blocks_per_week ?? 99;
  let localBlockLimits = JSON.parse(
    JSON.stringify(
      emp.block_limits || {
        weekday: { morning: 3, afternoon: 3, night: 1 },
        weekend: { morning: 1, afternoon: 1, night: 1 },
      }
    )
  );
  let localAllowedBlocks = JSON.parse(JSON.stringify(emp.allowed_block_slots || {}));

  const modal = div("modal");
  const mh = div("modal-header", [
    div("modal-title", [`הגבלות — ${emp.name}`]),
    btn("modal-close", "✕", () => {
      S.constraintsEmp = null;
      render();
    }),
  ]);
  modal.appendChild(mh);

  function rebuildModal() {
    // Clear and rebuild
    while (modal.childNodes.length > 1) modal.removeChild(modal.lastChild);

    // Max shifts
    const r1 = div(
      "card",
      [
        e("div", { class: "form-label", style: "margin-bottom:6px" }, "מקסימום משמרות בשבוע"),
        e("div", { style: "display:flex;align-items:center;gap:10px" }, [
          e("input", {
            class: "fi",
            type: "number",
            min: 1,
            max: 21,
            value: localMax,
            style: "width:80px;text-align:center",
            oninput: (ev) => {
              localMax = parseInt(ev.target.value) || 1;
            },
          }),
          e("span", { style: "font-size:13px;color:var(--c-muted)" }, "משמרות"),
        ]),
      ],
      { style: "margin-bottom:12px" }
    );
    modal.appendChild(r1);

    // ── Active days ──
    const daysCard = div(
      "card",
      [
        e("div", { class: "form-label", style: "margin-bottom:10px" }, "📅 ימים פעילים"),
        e(
          "div",
          { style: "font-size:11px;color:var(--c-line2);margin-bottom:10px" },
          "בחר באילו ימים העובד עובד — ימים לא פעילים לא יישובצו אוטומטית"
        ),
      ],
      { style: "margin-bottom:12px" }
    );
    const daysGrid = e("div", { style: "display:flex;flex-wrap:wrap;gap:6px" });
    DAYS.forEach((dayName, dayIdx) => {
      const isActive = localActiveDays.includes(dayIdx);
      daysGrid.appendChild(
        e(
          "button",
          {
            style: `padding:10px 14px;border-radius:10px;border:1px solid ${isActive ? "#10B981" : "var(--c-line)"};background:${isActive ? "#10B98122" : "var(--c-bg)"};color:${isActive ? "#10B981" : "var(--c-line2)"};font-family:inherit;font-weight:700;font-size:13px;cursor:pointer`,
            onclick: () => {
              if (isActive) localActiveDays = localActiveDays.filter((d) => d !== dayIdx);
              else localActiveDays.push(dayIdx);
              rebuildModal();
            },
          },
          isActive ? "✓ " + dayName : dayName
        )
      );
    });
    daysCard.appendChild(daysGrid);
    modal.appendChild(daysCard);

    // ── Allowed shifts ──
    const shiftsCard = div(
      "card",
      [
        e("div", { class: "form-label", style: "margin-bottom:10px" }, "🕐 משמרות מותרות"),
        e(
          "div",
          { style: "font-size:11px;color:var(--c-line2);margin-bottom:10px" },
          "למשל: עובד שעובד רק בוקר — בטל את הסימון מצהריים ולילה"
        ),
      ],
      { style: "margin-bottom:12px" }
    );
    const shiftsGrid = e("div", { style: "display:flex;gap:8px" });
    SHIFTS.forEach((sh) => {
      const isAllowed = localWorkShifts.includes(sh.id);
      shiftsGrid.appendChild(
        e(
          "button",
          {
            style: `flex:1;padding:14px 10px;border-radius:12px;border:2px solid ${isAllowed ? sh.color : sh.color + "33"};background:${isAllowed ? sh.color + "22" : "var(--c-bg)"};color:${isAllowed ? sh.color : "var(--c-line2)"};font-family:inherit;font-weight:800;font-size:14px;cursor:pointer;text-align:center`,
            onclick: () => {
              if (isAllowed) localWorkShifts = localWorkShifts.filter((s) => s !== sh.id);
              else localWorkShifts.push(sh.id);
              rebuildModal();
            },
          },
          [
            e("div", { style: "font-size:20px;margin-bottom:4px" }, isAllowed ? "✓" : "✗"),
            e("div", {}, sh.label),
          ]
        )
      );
    });
    shiftsCard.appendChild(shiftsGrid);
    modal.appendChild(shiftsCard);

    // ── Stations ──
    if (stationsEnabled()) {
      const stCard = div("card", [
        e("div", { class: "form-label", style: "margin-bottom:6px" }, "🏢 " + stWord(true)),
        e(
          "div",
          { style: "font-size:11px;color:var(--c-line2);margin-bottom:10px" },
          "באילו " + stWord(true) + " העובד יכול לעבוד. השיבוץ האוטומטי ישבץ אותו רק בהם."
        ),
      ]);
      const chips = e("div", { class: "se-days" });
      const all = localStations === null;
      chips.appendChild(
        e(
          "button",
          {
            type: "button",
            class: "se-day" + (all ? " on" : ""),
            style: "padding:0 12px",
            onclick: () => {
              localStations = all ? [] : null;
              rebuildModal();
            },
          },
          "כל ה" + stWord(true)
        )
      );
      STATIONS.forEach((st) => {
        const on = !all && localStations.includes(st.id);
        chips.appendChild(
          e(
            "button",
            {
              type: "button",
              class: "se-day no-tr" + (on ? " on" : ""),
              style: "padding:0 12px",
              disabled: all ? "disabled" : null,
              onclick: () => {
                localStations = on
                  ? localStations.filter((x) => x !== st.id)
                  : [...localStations, st.id];
                rebuildModal();
              },
            },
            st.name
          )
        );
      });
      stCard.appendChild(chips);
      modal.appendChild(stCard);
    }

    // ── Job roles ──
    if (rolesEnabled()) {
      const rlCard = div("card", [
        e("div", { class: "form-label", style: "margin-bottom:6px" }, "👷 תפקידים"),
        e(
          "div",
          { style: "font-size:11px;color:var(--c-line2);margin-bottom:10px" },
          "אילו תפקידים העובד יכול למלא. אפשר לבחור כמה."
        ),
      ]);
      const chips = e("div", { class: "se-days" });
      JOB_ROLES.forEach((r) => {
        const on = localRoles.includes(r.id);
        chips.appendChild(
          e(
            "button",
            {
              type: "button",
              class: "se-day no-tr" + (on ? " on" : ""),
              style:
                "padding:0 12px;" +
                (on ? "background:" + r.color + ";border-color:" + r.color : ""),
              onclick: () => {
                localRoles = on ? localRoles.filter((x) => x !== r.id) : [...localRoles, r.id];
                rebuildModal();
              },
            },
            r.name
          )
        );
      });
      rlCard.appendChild(chips);
      modal.appendChild(rlCard);
    }

    // ── Fixed schedule ──
    const fixedCard = div(
      "card",
      [
        e("div", { class: "form-label", style: "margin-bottom:10px" }, "📌 שיבוץ קבוע"),
        e(
          "div",
          { style: "font-size:11px;color:var(--c-line2);margin-bottom:10px" },
          "העובד ישובץ אוטומטית בימים ובמשמרות שתבחר — תמיד, בכל שבוע"
        ),
      ],
      { style: "margin-bottom:12px" }
    );
    if (!localFixedShifts) localFixedShifts = {};
    // Day-by-day cards layout (mobile friendly)
    // One button per shift group that runs that day; a group button fixes every
    // shift in the group (בוקר → בוקר + בוקר ב׳).
    DAYS.forEach((dayName, dayIdx) => {
      if (!isWorkDow(dayIdx)) return;
      const isWE = isWeekendDow(dayIdx);
      const dayShifts = blockOptionsForDow(dayIdx);
      const dayRow = e("div", {
        style:
          "background:var(--c-bg);border:1px solid var(--c-line);border-radius:10px;padding:10px 12px;margin-bottom:6px;display:flex;align-items:center;justify-content:space-between",
      });
      dayRow.appendChild(
        e(
          "div",
          {
            style:
              "font-weight:700;font-size:13px;color:" +
              (isWE ? "#A855F7" : "var(--c-text)") +
              ";min-width:50px",
          },
          dayName
        )
      );
      const btnsWrap = e("div", { style: "display:flex;gap:6px;flex-wrap:wrap" });
      dayShifts.forEach((sh) => {
        const keys = idsInGroup(sh.id).map((id) => dayIdx + "_" + id);
        if (!keys.length) keys.push(dayIdx + "_" + sh.id);
        const isFixed = keys.some((k) => !!localFixedShifts[k]);
        btnsWrap.appendChild(
          e(
            "button",
            {
              style:
                "padding:8px 14px;border-radius:8px;border:1px solid " +
                (isFixed ? sh.color : sh.color + "33") +
                ";background:" +
                (isFixed ? sh.color + "22" : "var(--c-surface)") +
                ";color:" +
                (isFixed ? sh.color : "var(--c-line2)") +
                ";font-weight:700;font-size:12px;cursor:pointer;font-family:inherit;white-space:nowrap",
              onclick: () => {
                if (isFixed) keys.forEach((k) => delete localFixedShifts[k]);
                else keys.forEach((k) => (localFixedShifts[k] = true));
                rebuildModal();
              },
            },
            (isFixed ? "✓ " : "") + sh.label
          )
        );
      });
      dayRow.appendChild(btnsWrap);
      fixedCard.appendChild(dayRow);
    });
    const fixedCount = Object.values(localFixedShifts).filter(Boolean).length;
    if (fixedCount > 0) {
      fixedCard.appendChild(
        e(
          "div",
          { style: "margin-top:8px;font-size:11px;color:#10B981;font-weight:700" },
          "📌 " + fixedCount + " משמרות קבועות הוגדרו"
        )
      );
    }
    modal.appendChild(fixedCard);

    // ── Temporary exclusion ──
    const exCard = div(
      "card",
      [
        e("div", { class: "form-label", style: "margin-bottom:10px" }, "🚑 השעיה זמנית מהסידור"),
        e(
          "div",
          { style: "font-size:11px;color:var(--c-line2);margin-bottom:10px" },
          "העובד לא יישובץ בתאריכים אלו (מחלה, חל״ת, וכו׳)"
        ),
      ],
      { style: "margin-bottom:12px" }
    );
    // Date limits: today through 2 years ahead. Picker opens on today when both
    // inputs are empty, so a stale saved value from a past exclusion doesn't drag
    // the iOS picker back to that old month.
    const _todayIso = israelTodayIso();
    const _dateMin = _todayIso;
    const _dateMax = israelYear() + 2 + "-12-31";
    // If the previously saved exclusion range already ended, treat it as stale
    // and present a blank form so the picker opens on today instead of jumping
    // back half a year to the old value.
    if (localExcludeTo && localExcludeTo < _todayIso) {
      localExcludeFrom = null;
      localExcludeTo = null;
      localExcludeReason = "";
    }
    // Live summary element — a reference we mutate on every input change so the
    // red "מושעה" banner reflects what the user just typed without waiting for a
    // full modal rebuild.
    const _exSummaryEl = e(
      "div",
      {
        style:
          "margin-top:10px;background:#EF444418;border:1px solid #EF444433;border-radius:8px;padding:8px 12px;font-size:12px;color:var(--t-red);display:none",
      },
      ""
    );
    const _refreshExSummary = () => {
      if (localExcludeFrom && localExcludeTo) {
        _exSummaryEl.textContent =
          "🚑 מושעה: " +
          fmtDate(localExcludeFrom) +
          " — " +
          fmtDate(localExcludeTo) +
          (localExcludeReason ? " (" + localExcludeReason + ")" : "");
        _exSummaryEl.style.display = "";
      } else {
        _exSummaryEl.textContent = "";
        _exSummaryEl.style.display = "none";
      }
    };
    exCard.appendChild(
      div("form-row", [
        div("form-col", [
          e("label", { class: "form-label" }, "מתאריך"),
          e("input", {
            class: "fi",
            type: "date",
            min: _dateMin,
            max: _dateMax,
            value: localExcludeFrom || "",
            oninput: (ev) => {
              localExcludeFrom = ev.target.value || null;
              _refreshExSummary();
            },
          }),
        ]),
        div("form-col", [
          e("label", { class: "form-label" }, "עד תאריך"),
          e("input", {
            class: "fi",
            type: "date",
            min: _dateMin,
            max: _dateMax,
            value: localExcludeTo || "",
            oninput: (ev) => {
              localExcludeTo = ev.target.value || null;
              _refreshExSummary();
            },
          }),
        ]),
      ])
    );
    exCard.appendChild(
      e("input", {
        class: "fi",
        placeholder: "סיבה (מחלה, חל״ת...)",
        value: localExcludeReason,
        style: "margin-top:8px",
        oninput: (ev) => {
          localExcludeReason = ev.target.value;
          _refreshExSummary();
        },
      })
    );
    exCard.appendChild(_exSummaryEl);
    _refreshExSummary();
    exCard.appendChild(
      btn(
        "btn-sm btn-sm-gray",
        "נקה השעיה",
        () => {
          localExcludeFrom = null;
          localExcludeTo = null;
          localExcludeReason = "";
          rebuildModal();
        },
        { style: "margin-top:8px" }
      )
    );
    modal.appendChild(exCard);

    // ── End of employment ──
    const endSummary = e("div", {
      style:
        "margin-top:8px;font-size:12px;color:var(--t-red);font-weight:700;" +
        (localEndDate ? "" : "display:none"),
    });
    const refreshEnd = () => {
      endSummary.textContent = localEndDate
        ? "🚪 יום אחרון: " +
          fmtDate(localEndDate) +
          " — מאותו יום לא ישובץ, והמשתמש יימחק אוטומטית באותו יום"
        : "";
      endSummary.style.display = localEndDate ? "" : "none";
    };
    refreshEnd();
    modal.appendChild(
      div(
        "card",
        [
          e("div", { class: "form-label", style: "margin-bottom:6px" }, "🚪 סיום העסקה"),
          e(
            "div",
            { style: "font-size:11px;color:var(--c-line2);margin-bottom:10px" },
            "היום שבו העובד עוזב. מהיום הזה הוא לא ישובץ, ובאותו יום המשתמש שלו יימחק והגישה תיסגר. ההיסטוריה נשמרת."
          ),
          e("div", { style: "display:flex;gap:8px;align-items:center" }, [
            e("input", {
              class: "fi",
              type: "date",
              min: _todayIso,
              max: _dateMax,
              value: localEndDate || "",
              style: "max-width:200px",
              oninput: (ev) => {
                localEndDate = ev.target.value || null;
                refreshEnd();
              },
            }),
            localEndDate
              ? btn("btn-sm btn-sm-gray", "בטל", () => {
                  localEndDate = null;
                  rebuildModal();
                })
              : null,
          ]),
          endSummary,
        ],
        { style: "margin-bottom:12px" }
      )
    );

    // Per shift limits removed - handled by block_limits

    // ── Block limits per day group ──
    const limCard = div(
      "card",
      [
        e(
          "div",
          { class: "form-label", style: "margin-bottom:10px" },
          "🚫 כמות חסימות מותרת לעובד"
        ),
      ],
      { style: "margin-bottom:12px" }
    );

    // Weekday limits (Sun-Thu)
    limCard.appendChild(
      e(
        "div",
        { style: "font-weight:700;font-size:13px;color:#3B82F6;margin-bottom:8px" },
        dayGroupLabel(false)
      )
    );
    limCard.appendChild(
      e(
        "div",
        { style: "display:flex;gap:10px;margin-bottom:14px" },
        blockOptionsFor(false).map((sh) =>
          div("form-col", [
            e("label", { style: "font-size:11px;font-weight:700;color:" + sh.color }, sh.label),
            e("input", {
              class: "fi",
              type: "number",
              min: 0,
              max: 5,
              value: localBlockLimits.weekday?.[sh.id] ?? 3,
              style: "text-align:center",
              oninput: (ev) => {
                if (!localBlockLimits.weekday) localBlockLimits.weekday = {};
                localBlockLimits.weekday[sh.id] = parseInt(ev.target.value) || 0;
              },
            }),
          ])
        )
      )
    );

    // Weekend limits — per shift group, or one total for the whole weekend.
    if (blockOptionsFor(true).length) {
      const total = isWeekendTotal(localBlockLimits);
      const modeBtn = (label, on, mode) =>
        e(
          "button",
          {
            type: "button",
            onclick: () => {
              if (mode === "total") {
                localBlockLimits.weekend_mode = "total";
                if (localBlockLimits.weekend_total == null) localBlockLimits.weekend_total = 2;
              } else delete localBlockLimits.weekend_mode;
              rebuildModal();
            },
            style: `flex:1;padding:6px 8px;border-radius:8px;font-family:inherit;font-size:12px;font-weight:700;cursor:pointer;border:1px solid ${on ? "#A855F7" : "var(--c-line)"};background:${on ? "#A855F722" : "var(--c-surface)"};color:${on ? "#C084FC" : "var(--c-muted)"}`,
          },
          label
        );
      limCard.appendChild(
        e(
          "div",
          { style: "font-weight:700;font-size:13px;color:#A855F7;margin-bottom:8px" },
          dayGroupLabel(true)
        )
      );
      limCard.appendChild(
        e("div", { style: "display:flex;gap:6px;margin-bottom:10px" }, [
          modeBtn("לפי משמרת", !total, "shift"),
          modeBtn("סה״כ לכל הסופ״ש", total, "total"),
        ])
      );
      limCard.appendChild(
        total
          ? e("div", { style: "display:flex;gap:10px;margin-bottom:8px" }, [
              div("form-col", [
                e(
                  "label",
                  { style: "font-size:11px;font-weight:700;color:#A855F7" },
                  "חסימות בסופ״ש (כל המשמרות)"
                ),
                e("input", {
                  class: "fi",
                  type: "number",
                  min: 0,
                  max: 6,
                  value: localBlockLimits.weekend_total ?? 2,
                  style: "text-align:center;max-width:120px",
                  oninput: (ev) => {
                    localBlockLimits.weekend_total = parseInt(ev.target.value) || 0;
                  },
                }),
              ]),
            ])
          : e(
              "div",
              { style: "display:flex;gap:10px;margin-bottom:8px" },
              blockOptionsFor(true).map((sh) =>
                div("form-col", [
                  e(
                    "label",
                    { style: "font-size:11px;font-weight:700;color:" + sh.color },
                    sh.label
                  ),
                  e("input", {
                    class: "fi",
                    type: "number",
                    min: 0,
                    max: 2,
                    value: localBlockLimits.weekend?.[sh.id] ?? 1,
                    style: "text-align:center",
                    oninput: (ev) => {
                      if (!localBlockLimits.weekend) localBlockLimits.weekend = {};
                      localBlockLimits.weekend[sh.id] = parseInt(ev.target.value) || 0;
                    },
                  }),
                ])
              )
            )
      );
    }
    limCard.appendChild(
      e("div", { style: "font-size:11px;color:var(--c-line2)" }, "0 = אסור לחסום כלל")
    );
    modal.appendChild(limCard);

    // Block slots are now controlled by block_limits above

    // Actions
    modal.appendChild(
      div("form-actions", [
        btn(
          "btn-add",
          "שמור הגבלות",
          async () => {
            await saveConstraints(emp.id, {
              maxShifts: localMax,
              blockLimits: localBlockLimits,
              activeDays: localActiveDays,
              allowedShifts: localWorkShifts,
              excludeFrom: localExcludeFrom,
              excludeTo: localExcludeTo,
              excludeReason: localExcludeReason,
              employmentEndDate: localEndDate,
              fixedShifts: localFixedShifts,
              ...(stationsEnabled()
                ? { stationIds: localStations && localStations.length ? localStations : null }
                : {}),
              ...(rolesEnabled() ? { jobRoleIds: localRoles.length ? localRoles : null } : {}),
            });
          },
          { style: "flex:1" }
        ),
        btn("btn-sm btn-sm-gray", "ביטול", () => {
          S.constraintsEmp = null;
          render();
        }),
      ])
    );
  }

  rebuildModal();
  return div("modal-bg", [modal], {
    onclick: (ev) => {
      if (ev.target.classList.contains("modal-bg")) {
        S.constraintsEmp = null;
        render();
      }
    },
  });
}

// ── INVITATION MODAL ──
export function viewPreviewSelectModal() {
  const managers = S.employees.filter(
    (e) => (e.role === "admin" || e.role === "manager") && e.email
  );

  return div(
    "modal-bg",
    [
      div("modal", [
        div("modal-header", [
          div("modal-title", ["📝 בחר מנהלים לשליחת ניסיון"]),
          btn("modal-close", "✕", () => {
            S.showPreviewSelectModal = false;
            S.previewSelectedMgrs = null;
            S.previewConfirmed = false;
            render();
          }),
        ]),
        e(
          "div",
          { style: "color:var(--c-muted);font-size:13px;margin-bottom:14px" },
          "בחר אילו מנהלים יקבלו את הסידור הניסיוני במייל:"
        ),

        // Quick select buttons
        e("div", { style: "display:flex;gap:6px;margin-bottom:14px" }, [
          btn(
            "btn-sm btn-sm-blue",
            "✓ בחר הכל",
            () => {
              S.previewSelectedMgrs = new Set(managers.map((m) => m.id));
              render();
            },
            { style: "flex:1" }
          ),
          btn(
            "btn-sm btn-sm-gray",
            "✕ נקה",
            () => {
              S.previewSelectedMgrs = new Set();
              render();
            },
            { style: "flex:1" }
          ),
        ]),

        // Manager list with checkboxes
        e(
          "div",
          { style: "max-height:400px;overflow-y:auto;margin-bottom:14px" },
          managers.map((mgr, idx) => {
            const col = ec(empIdx(mgr.id));
            const isSelected = S.previewSelectedMgrs?.has(mgr.id);
            const isSelf = mgr.id === S.user.id;
            return e(
              "label",
              {
                style: `display:flex;align-items:center;gap:10px;padding:10px 12px;background:var(--c-bg);border:1px solid ${isSelected ? col + "66" : "var(--c-line)"};border-radius:10px;margin-bottom:6px;cursor:pointer;transition:all 0.15s`,
              },
              [
                e("input", {
                  type: "checkbox",
                  checked: isSelected ? "checked" : null,
                  style: "width:18px;height:18px;cursor:pointer;accent-color:" + col,
                  onchange: (ev) => {
                    if (!S.previewSelectedMgrs) S.previewSelectedMgrs = new Set();
                    if (ev.target.checked) S.previewSelectedMgrs.add(mgr.id);
                    else S.previewSelectedMgrs.delete(mgr.id);
                    render();
                  },
                }),
                e(
                  "div",
                  {
                    style: `width:34px;height:34px;border-radius:10px;background:${col}22;border:1px solid ${col}44;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:13px;color:${col};flex-shrink:0`,
                  },
                  mgr.name
                    .split(" ")
                    .map((n) => n[0])
                    .join("")
                    .slice(0, 2)
                ),
                e("div", { style: "flex:1" }, [
                  e("div", { style: "font-weight:700;font-size:13px;color:var(--c-text)" }, [
                    mgr.name,
                    isSelf
                      ? e(
                          "span",
                          {
                            style:
                              "font-size:10px;color:var(--t-blue);margin-right:6px;background:#3B82F622;border-radius:5px;padding:1px 6px",
                          },
                          "אני"
                        )
                      : null,
                  ]),
                  e(
                    "div",
                    { style: "font-size:11px;color:var(--c-muted);margin-top:2px" },
                    "📧 " + mgr.email
                  ),
                ]),
              ]
            );
          })
        ),

        // Footer with action buttons
        e(
          "div",
          { style: "display:flex;justify-content:space-between;align-items:center;gap:10px" },
          [
            e(
              "div",
              { style: "font-size:12px;color:var(--c-muted)" },
              `נבחרו: ${S.previewSelectedMgrs?.size || 0} / ${managers.length}`
            ),
            e("div", { style: "display:flex;gap:6px" }, [
              btn("btn-sm btn-sm-gray", "ביטול", () => {
                S.showPreviewSelectModal = false;
                S.previewSelectedMgrs = null;
                S.previewConfirmed = false;
                render();
              }),
              btn("btn-add", "📤 שלח", () => {
                if (!S.previewSelectedMgrs || S.previewSelectedMgrs.size === 0) {
                  toast("בחר לפחות מנהל אחד", "err");
                  return;
                }
                // Mark that the user confirmed selection, then run the publish flow
                S.previewConfirmed = true;
                S.showPreviewSelectModal = false;
                publishWeek("preview");
              }),
            ]),
          ]
        ),
      ]),
    ],
    {
      onclick: (ev) => {
        if (ev.target.classList.contains("modal-bg")) {
          S.showPreviewSelectModal = false;
          S.previewSelectedMgrs = null;
          render();
        }
      },
    }
  );
}

export function viewInviteModal() {
  return div(
    "modal-bg",
    [
      div("modal", [
        div("modal-header", [
          div("modal-title", ["✉️ הזמנת עובד חדש"]),
          btn("modal-close", "✕", () => {
            S.showInviteModal = false;
            render();
          }),
        ]),
        e(
          "div",
          { style: "color:var(--c-muted);font-size:13px;margin-bottom:16px" },
          "תישלח הזמנה במייל עם לינק חד-פעמי. הלינק תקף 48 שעות."
        ),

        div(
          "form-col",
          [
            e("label", { class: "form-label" }, "שם מלא (אופציונלי)"),
            e("input", {
              class: "fi",
              placeholder: "ישראל ישראלי",
              value: S.newInvitation.name,
              oninput: (ev) => {
                S.newInvitation.name = ev.target.value;
              },
            }),
          ],
          { style: "margin-bottom:12px" }
        ),

        div(
          "form-col",
          [
            e("label", { class: "form-label" }, "אימייל *"),
            e("input", {
              class: "fi",
              type: "email",
              placeholder: "name@example.com",
              value: S.newInvitation.email,
              oninput: (ev) => {
                S.newInvitation.email = ev.target.value;
              },
            }),
          ],
          { style: "margin-bottom:12px" }
        ),

        div(
          "form-col",
          [
            e("label", { class: "form-label" }, "תפקיד"),
            e(
              "select",
              {
                class: "fi",
                onchange: (ev) => {
                  S.newInvitation.role = ev.target.value;
                },
              },
              [
                e(
                  "option",
                  {
                    value: "employee",
                    selected: S.newInvitation.role === "employee" ? "selected" : null,
                  },
                  "👤 עובד"
                ),
                e(
                  "option",
                  {
                    value: "viewer",
                    selected: S.newInvitation.role === "viewer" ? "selected" : null,
                  },
                  "👁️ צפייה בלבד"
                ),
                e(
                  "option",
                  {
                    value: "admin",
                    selected: S.newInvitation.role === "admin" ? "selected" : null,
                  },
                  "👑 מנהל"
                ),
              ]
            ),
          ],
          { style: "margin-bottom:16px" }
        ),

        div("form-actions", [
          btn("btn-add", "📤 שלח הזמנה", createInvitation, { style: "flex:1" }),
          btn("btn-sm btn-sm-gray", "ביטול", () => {
            S.showInviteModal = false;
            render();
          }),
        ]),
      ]),
    ],
    {
      onclick: (ev) => {
        if (ev.target.classList.contains("modal-bg")) {
          S.showInviteModal = false;
          render();
        }
      },
    }
  );
}

// ── PUBLISH MODAL ──
export function viewExportModal() {
  const exportType = S.showExportModal; // "pdf", "csv", or "whatsapp"
  const currentOffset = S.weekOffset;
  // Show options: -2, -1, 0, +1, +2 weeks
  const offsets = [-3, -2, -1, 0, 1, 2];
  const exportTypeLabel = exportType === "pdf" ? "PDF" : exportType === "csv" ? "CSV" : "WhatsApp";

  return div(
    "modal-bg",
    [
      div("modal", [
        div("modal-header", [
          div("modal-title", [
            (exportType === "whatsapp" ? "📲" : "📤") + ` שליחה ל-${exportTypeLabel} — בחר שבוע`,
          ]),
          btn("modal-close", "✕", () => {
            S.showExportModal = null;
            render();
          }),
        ]),
        e(
          "div",
          { style: "color:var(--c-muted);font-size:13px;margin-bottom:16px" },
          "אפשר לייצא גם סידור שעוד עובדים עליו"
        ),

        e(
          "div",
          { style: "display:flex;flex-direction:column;gap:8px;margin-bottom:16px" },
          offsets.map((off) => {
            const wd = getWeekDates(off);
            const isCurrent = off === currentOffset;
            const isPast = off < 0;
            const isFuture = off > 0;
            let label = "";
            if (off === 0) label = "השבוע הזה";
            else if (off === -1) label = "שבוע שעבר";
            else if (off === 1) label = "שבוע הבא";
            else if (off < 0) label = `לפני ${Math.abs(off)} שבועות`;
            else label = `עוד ${off} שבועות`;

            return e(
              "button",
              {
                style: `width:100%;text-align:right;padding:14px;background:${isCurrent ? "#3B82F622" : "var(--c-bg)"};border:1px solid ${isCurrent ? "#3B82F6" : "var(--c-line)"};border-radius:12px;color:var(--c-text);font-family:inherit;cursor:pointer;font-size:14px;display:flex;justify-content:space-between;align-items:center;transition:all 0.15s`,
                onmouseover: (ev) => {
                  ev.currentTarget.style.borderColor = "var(--t-blue)";
                  ev.currentTarget.style.background = "#3B82F611";
                },
                onmouseout: (ev) => {
                  ev.currentTarget.style.borderColor = isCurrent ? "#3B82F6" : "var(--c-line)";
                  ev.currentTarget.style.background = isCurrent ? "#3B82F622" : "var(--c-bg)";
                },
                onclick: async () => {
                  S.showExportModal = null;
                  render();
                  if (exportType === "pdf") await exportSchedulePDF(off);
                  else if (exportType === "csv") await exportScheduleCSV(off);
                  else await exportScheduleWhatsApp(off);
                },
              },
              [
                e("div", {}, [
                  e("div", { style: "font-weight:700;margin-bottom:2px" }, [
                    label,
                    isCurrent
                      ? e(
                          "span",
                          {
                            style:
                              "font-size:10px;background:#3B82F644;color:var(--t-blue);border-radius:4px;padding:2px 6px;margin-right:6px",
                          },
                          "נוכחי"
                        )
                      : null,
                  ]),
                  e(
                    "div",
                    { style: "font-size:11px;color:var(--c-muted)" },
                    `${fmtDate(wd[0])} — ${fmtDate(wd[6])}`
                  ),
                ]),
                e("span", { style: "font-size:18px;color:var(--c-muted)" }, "←"),
              ]
            );
          })
        ),

        btn(
          "btn-sm btn-sm-gray",
          "ביטול",
          () => {
            S.showExportModal = null;
            render();
          },
          { style: "width:100%" }
        ),
      ]),
    ],
    {
      onclick: (ev) => {
        if (ev.target.classList.contains("modal-bg")) {
          S.showExportModal = null;
          render();
        }
      },
    }
  );
}

export function viewPublishModal() {
  const wd = getWeekDates(S.weekOffset);
  const weekStart = wd[0];
  const currentType = S.schedPublishType?.[weekStart];
  const isInitialPublished = S.publishedInitial?.has(weekStart);
  const isFinalPublished = S.publishedWeeks.has(weekStart);

  return div(
    "modal-bg",
    [
      div("modal", [
        div("modal-header", [
          div("modal-title", ["📢 פרסום סידור"]),
          btn("modal-close", "✕", () => {
            S.showPublishModal = false;
            render();
          }),
        ]),
        e(
          "div",
          { style: "color:var(--c-muted);font-size:13px;margin-bottom:16px" },
          `שבוע ${fmtDate(wd[0])} — ${fmtDate(wd[6])}`
        ),

        // Preview card (managers only)
        e(
          "div",
          {
            style:
              "background:#A855F708;border:1px solid #A855F744;border-radius:14px;padding:16px;margin-bottom:12px",
          },
          [
            e("div", { style: "display:flex;align-items:center;gap:10px;margin-bottom:8px" }, [
              e("span", { style: "font-size:22px" }, "📝"),
              e("div", {}, [
                e(
                  "div",
                  { style: "font-weight:800;font-size:15px;color:var(--c-text)" },
                  "שליחה ניסיונית"
                ),
                e(
                  "div",
                  { style: "font-size:12px;color:var(--c-muted)" },
                  "רק למנהלים — לבדיקה לפני פרסום רשמי"
                ),
              ]),
            ]),
            btn("btn-purple", "📝 שלח למנהלים לבדיקה", () => publishWeek("preview"), {
              style: "width:100%",
            }),
          ]
        ),

        // Initial publish card — with optional "visible until" deadline so employees stop
        // seeing it when the manager starts tweaking the schedule for the final version.
        e(
          "div",
          {
            style: `background:#1E3A5F22;border:1px solid ${isInitialPublished ? "#3B82F6" : "var(--c-line)"};border-radius:14px;padding:16px;margin-bottom:12px`,
          },
          [
            e("div", { style: "display:flex;align-items:center;gap:10px;margin-bottom:8px" }, [
              e("span", { style: "font-size:22px" }, "📋"),
              e("div", {}, [
                e(
                  "div",
                  { style: "font-weight:800;font-size:15px;color:var(--c-text)" },
                  "סידור ראשוני"
                ),
                e(
                  "div",
                  { style: "font-size:12px;color:var(--c-muted)" },
                  "ניתן לשינוי לאחר פרסום · עובדים יקבלו מייל עם הערה"
                ),
              ]),
              isInitialPublished
                ? e(
                    "span",
                    {
                      style:
                        "font-size:11px;background:#3B82F622;color:var(--t-blue);border:1px solid #3B82F644;border-radius:6px;padding:2px 8px",
                    },
                    "פורסם"
                  )
                : null,
            ]),
            // Visibility deadline picker — if set, employees stop seeing the schedule after this
            // time, so when the manager starts working on the final version there's no "spoiler".
            e(
              "div",
              {
                style:
                  "background:rgba(var(--rgb-bg),0.4);border:1px solid var(--c-line);border-radius:10px;padding:10px;margin-bottom:10px",
              },
              [
                e(
                  "label",
                  {
                    style:
                      "display:flex;align-items:center;gap:8px;font-size:12px;color:var(--c-text2);cursor:pointer;margin-bottom:6px",
                  },
                  [
                    e("input", {
                      type: "checkbox",
                      checked: !!S.publishVisibleUntil,
                      onchange: (ev) => {
                        if (ev.target.checked) {
                          // Default: Thursday 20:00 of this week
                          const def = new Date(wd[4] + "T20:00:00");
                          const pad = (n) => String(n).padStart(2, "0");
                          S.publishVisibleUntil =
                            def.getFullYear() +
                            "-" +
                            pad(def.getMonth() + 1) +
                            "-" +
                            pad(def.getDate()) +
                            "T" +
                            pad(def.getHours()) +
                            ":" +
                            pad(def.getMinutes());
                        } else {
                          S.publishVisibleUntil = null;
                        }
                        render();
                      },
                    }),
                    e("span", {}, "⏰ זמין לצפייה רק עד תאריך/שעה מסוימים"),
                  ]
                ),
                S.publishVisibleUntil
                  ? e("input", {
                      class: "fi",
                      type: "datetime-local",
                      value: S.publishVisibleUntil,
                      style: "width:100%;font-size:13px",
                      oninput: (ev) => {
                        S.publishVisibleUntil = ev.target.value;
                      },
                    })
                  : null,
                S.publishVisibleUntil
                  ? e(
                      "div",
                      {
                        style: "font-size:10px;color:var(--c-muted);margin-top:4px;line-height:1.4",
                      },
                      'אחרי הזמן הזה, העובדים יראו "הסידור בהכנה — יפורסם בקרוב" עד שתפרסם סופית.'
                    )
                  : null,
              ]
            ),
            btn(
              "btn-add",
              isInitialPublished ? "📋 פרסם מחדש (ראשוני)" : "📋 פרסם ראשוני",
              () => publishWeek("initial"),
              { style: "width:100%" }
            ),
          ]
        ),

        // Final publish card
        e(
          "div",
          {
            style: `background:#10B98108;border:1px solid ${isFinalPublished ? "#10B981" : "var(--c-line)"};border-radius:14px;padding:16px;margin-bottom:16px`,
          },
          [
            e("div", { style: "display:flex;align-items:center;gap:10px;margin-bottom:8px" }, [
              e("span", { style: "font-size:22px" }, "📢"),
              e("div", {}, [
                e(
                  "div",
                  { style: "font-weight:800;font-size:15px;color:var(--c-text)" },
                  "סידור סופי"
                ),
                e(
                  "div",
                  { style: "font-size:12px;color:var(--c-muted)" },
                  "נעול · עובדים יקבלו מייל סופי"
                ),
              ]),
              isFinalPublished
                ? e(
                    "span",
                    {
                      style:
                        "font-size:11px;background:#10B98122;color:#10B981;border:1px solid #10B98144;border-radius:6px;padding:2px 8px",
                    },
                    "פורסם"
                  )
                : null,
            ]),
            btn(
              "btn-green",
              isFinalPublished ? "📢 פרסם מחדש (סופי)" : "📢 פרסם סופי",
              () => publishWeek("final"),
              { style: "width:100%" }
            ),
          ]
        ),

        btn(
          "btn-sm btn-sm-gray",
          "ביטול",
          () => {
            S.showPublishModal = false;
            render();
          },
          { style: "width:100%" }
        ),
      ]),
    ],
    {
      onclick: (ev) => {
        if (ev.target.classList.contains("modal-bg")) {
          S.showPublishModal = false;
          render();
        }
      },
    }
  );
}
