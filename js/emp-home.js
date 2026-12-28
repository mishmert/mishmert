"use strict";

// emp-home.js — the employee's home screen (the "shifts" tab of viewEmpView).
//
// Built to match the manager dashboard's visual language (glow KPI cards,
// quick-action tiles, gradient hero) instead of the long stack of identical
// boxes it used to be. Sections, top to bottom:
//   1. Hero greeting + one-line week status
//   2. "Next shift" countdown card
//   3. KPI glow cards (shifts / hours / nights / upcoming vacation days)
//   4. Week strip — the whole week in one row, colored per shift
//   5. "Who's working today" — today's team, grouped by shift
//   6. Quick actions (blocks / swap / absence / my month)
//   7. Upcoming shifts list (past shifts collapse into a single line)
//
// The calendar-reminder preference that used to sit at the top of this screen
// now lives in the employee settings view (views-secondary.js).

import { isNightShift, roleById, rolesEnabled } from "./shift-config.js";
import { ic } from "./icons.js";
import { S } from "./state.js";
import { sb } from "./sb.js";
import { render } from "./main.js";
import { e, div, getWeekDates, today, israelNow, pageHero, greetIcon } from "./utils.js";
import { DAYS, SHIFTS, ec, getHoliday, getShiftsForDate } from "./constants.js";
import { empIdx, fmtDate, getTimeBasedGreeting, isFeatureEnabled } from "./helpers.js";
import { getActiveProfile } from "./roles.js";
import { getEmp } from "./memo.js";
import { exportMyShiftsToCalendar } from "./export.js";

const DAY_SHORT = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳"];

function rgb(hex) {
  const h = (hex || "#6366F1").replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
const rgba = (hex, a) => {
  const [r, g, b] = rgb(hex);
  return `rgba(${r},${g},${b},${a})`;
};

function shiftWindow(dateStr, start, end) {
  const d = new Date(dateStr + "T00:00:00");
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  const startMs = d.getTime() + sh * 3600000 + sm * 60000;
  let endMs = d.getTime() + eh * 3600000 + em * 60000;
  if (eh * 60 + em <= sh * 60 + sm) endMs += 86400000;
  return { startMs, endMs };
}

function durH(start, end) {
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  let d = eh * 60 + em - (sh * 60 + sm);
  if (d <= 0) d += 1440;
  return d / 60;
}

function goTab(tab) {
  S.view = "empview"; // schedule/blocks/vacations/swaps views force their own tab
  S.empViewTab = tab;
  render();
}

// Pre-load this week + next week's published assignments for this employee so
// the next-shift countdown works even while the user browses a different week.
function preloadUpcoming(emp) {
  if (S._nextShiftPreloaded && Date.now() - S._nextShiftPreloaded < 60000) return;
  S._nextShiftPreloaded = Date.now();
  (async () => {
    try {
      const needDates = [getWeekDates(0)[0], getWeekDates(1)[0]];
      const { data: scheds } = await sb
        .from("schedules")
        .select("id,week_start")
        .eq("business_id", S.profile.business_id)
        .eq("published", true)
        .in("week_start", needDates);
      const schedIds = (scheds || []).map((s) => s.id);
      if (schedIds.length === 0) return;
      const { data: assigns } = await sb
        .from("assignments")
        .select("date,shift,employee_id,custom_start,custom_end,role_id")
        .in("schedule_id", schedIds)
        .eq("employee_id", emp.id);
      let changed = false;
      (assigns || []).forEach((a) => {
        if (!S.schedule[a.date]) S.schedule[a.date] = {};
        if (!S.schedule[a.date][a.shift]) S.schedule[a.date][a.shift] = [];
        if (!S.schedule[a.date][a.shift].includes(a.employee_id)) {
          S.schedule[a.date][a.shift].push(a.employee_id);
          changed = true;
        }
        if (a.role_id)
          (S.assignRoles ||= {})[a.date + "|" + a.shift + "|" + a.employee_id] = a.role_id;
        if (a.custom_start && a.custom_end) {
          S.customHours[a.date + "|" + a.shift + "|" + a.employee_id] = {
            start: a.custom_start.slice(0, 5),
            end: a.custom_end.slice(0, 5),
          };
        }
      });
      if (changed) render();
    } catch (err) {
      console.warn("Next-shift preload failed:", err);
    }
  })();
}

// Approved absences for this employee, used for the strip + KPI.
function myApprovedVacations(empId) {
  return (S.vacations || []).filter((v) => v.employee_id === empId && v.status === "approved");
}
function vacationOn(vacs, dateStr) {
  return vacs.find((v) => v.start_date <= dateStr && (v.end_date || v.start_date) >= dateStr);
}

// ── 1. Hero ─────────────────────────────────────────────────────────────
function hero(emp, myShifts, totalHours) {
  const g = getTimeBasedGreeting();
  const firstName = (getActiveProfile()?.name || emp.name || "").split(" ")[0];
  const col = ec(empIdx(emp.id));
  const initials = (emp.name || "")
    .split(" ")
    .map((n) => n[0])
    .join("")
    .slice(0, 2);
  const dayLabel = israelNow().toLocaleDateString("he-IL", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  const status =
    myShifts.length > 0
      ? `השבוע: ${myShifts.length} משמרות · ${Math.round(totalHours)} שעות`
      : "אין לך משמרות השבוע";
  return e("div", { class: "eh-hero" }, [
    e("div", { class: "eh-hero-bar" }),
    e("div", { class: "eh-hero-text" }, [
      e("div", { class: "eh-hero-date" }, dayLabel),
      e("div", { class: "greet-row" }, [
        e("div", { class: "eh-hero-title" }, g.text + ", " + firstName),
        greetIcon(g),
      ]),
      e("div", { class: "eh-hero-status" }, status),
    ]),
    e(
      "div",
      {
        class: "eh-avatar",
        style: `background:linear-gradient(135deg,${rgba(col, 0.9)},${rgba(col, 0.45)});box-shadow:0 10px 30px -10px ${rgba(col, 0.8)}`,
      },
      initials
    ),
  ]);
}

// ── 2. Next shift countdown ─────────────────────────────────────────────
function nextShiftCard(emp) {
  const nowMs = Date.now();
  const all = [];
  Object.keys(S.schedule || {}).forEach((dateStr) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return;
    getShiftsForDate(dateStr).forEach((sh) => {
      if (!(S.schedule[dateStr]?.[sh.id] || []).includes(emp.id)) return;
      const ch = S.customHours[dateStr + "|" + sh.id + "|" + emp.id];
      const start = ch?.start || sh.start;
      const end = ch?.end || sh.end;
      const w = shiftWindow(dateStr, start, end);
      all.push({ date: dateStr, shift: sh, start, end, ...w });
    });
  });
  const next = all.filter((s) => s.endMs > nowMs).sort((a, b) => a.startMs - b.startMs)[0];
  if (!next) return null;

  const active = nowMs >= next.startMs && nowMs < next.endMs;
  const mins = Math.round(((active ? next.endMs : next.startMs) - nowMs) / 60000);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const countdown =
    !active && mins > 1440
      ? Math.round(mins / 1440) + " ימים"
      : h > 0
        ? h + ":" + String(m).padStart(2, "0") + " שעות"
        : m + " דקות";
  const dt = new Date(next.date + "T00:00:00");
  const c = next.shift.color;
  // Progress through the current shift (only meaningful while active).
  const pct = active
    ? Math.min(100, Math.max(0, ((nowMs - next.startMs) / (next.endMs - next.startMs)) * 100))
    : 0;

  return e(
    "div",
    {
      class: "eh-next",
      style: `background:linear-gradient(135deg,${rgba(c, 0.2)},${rgba(c, 0.05)});border-color:${rgba(c, 0.38)};box-shadow:0 22px 50px -22px ${rgba(c, 0.55)},0 1px 0 rgba(var(--rgb-ink),0.08) inset`,
    },
    [
      e("div", {
        class: "eh-next-blob",
        style: `background:radial-gradient(circle,${rgba(c, 0.38)} 0%,transparent 70%)`,
      }),
      e("div", { class: "eh-next-top" }, [
        active
          ? e("div", { class: "eh-pill eh-pill-live" }, [
              e("span", { class: "eh-live-dot" }),
              "במשמרת כרגע",
            ])
          : e(
              "div",
              {
                class: "eh-pill",
                style: `background:${rgba(c, 0.2)};border-color:${rgba(c, 0.4)};color:${c}`,
              },
              "המשמרת הבאה"
            ),
        e(
          "div",
          { class: "eh-next-day" },
          DAYS[dt.getDay()] + " · " + dt.getDate() + "/" + (dt.getMonth() + 1)
        ),
      ]),
      e("div", { class: "eh-next-main" }, [
        e("div", { class: "eh-next-label", style: `color:${c}` }, [
          next.shift.label,
          // Job roles: my seat in this shift
          (() => {
            const r = rolesEnabled()
              ? roleById(S.assignRoles?.[next.date + "|" + next.shift.id + "|" + emp.id])
              : null;
            return r
              ? e("span", { class: "rl-tag no-tr eh-role", style: "--rc:" + r.color }, r.name)
              : null;
          })(),
        ]),
        e("div", { class: "eh-next-hours" }, next.start + "–" + next.end),
      ]),
      e("div", { class: "eh-next-count", style: `border-color:${rgba(c, 0.22)}` }, [
        e("div", { class: "eh-next-count-lbl" }, active ? "⏱️ נשאר למשמרת" : "⏳ מתחיל בעוד"),
        e("div", { class: "eh-next-count-val", style: `color:${c}` }, countdown),
      ]),
      active
        ? e("div", { class: "eh-progress" }, [
            e("div", {
              class: "eh-progress-fill",
              style: `width:${pct.toFixed(1)}%;background:linear-gradient(90deg,${rgba(c, 0.6)},${c})`,
            }),
          ])
        : null,
    ]
  );
}

// ── 3. KPI glow cards (same component the manager dashboard uses) ───────
function kpiGrid(items) {
  const grid = div("kpi-grid");
  items.forEach((k) => {
    const [r, g, b] = rgb(k.color);
    grid.appendChild(
      div(
        "kpi",
        [
          div("kpi-icon", [ic(k.icon, 20)]),
          e(
            "div",
            {
              class: "kpi-val",
              style: `background:linear-gradient(180deg,${k.color},${k.color}cc);-webkit-background-clip:text;-webkit-text-fill-color:transparent;background-clip:text`,
            },
            String(k.val)
          ),
          div("kpi-lbl", [k.lbl]),
        ],
        {
          style: `--kpi-c:${k.color};--kpi-glow:rgba(${r},${g},${b},0.22);--kpi-accent:rgba(${r},${g},${b},0.7);border-color:rgba(${r},${g},${b},0.2)`,
        }
      )
    );
  });
  return grid;
}

// ── 4. Week strip ───────────────────────────────────────────────────────
function weekStrip(emp, wd, published, vacs) {
  const todayStr = today();
  const strip = e("div", { class: "eh-strip" });
  wd.forEach((date) => {
    const dt = new Date(date + "T00:00:00");
    const mine = published
      ? getShiftsForDate(date).filter((sh) => (S.schedule[date]?.[sh.id] || []).includes(emp.id))
      : [];
    const vac = vacationOn(vacs, date);
    const isToday = date === todayStr;
    const isPast = date < todayStr;
    const main = mine[0];
    const cls =
      "eh-day" +
      (isToday ? " is-today" : "") +
      (isPast ? " is-past" : "") +
      (main ? " has-shift" : "");
    const style = main
      ? `--day-c:${main.color};background:linear-gradient(180deg,${rgba(main.color, 0.22)},${rgba(main.color, 0.06)});border-color:${rgba(main.color, isToday ? 0.9 : 0.35)}`
      : "";
    strip.appendChild(
      e("div", { class: cls, style }, [
        e("div", { class: "eh-day-name" }, DAY_SHORT[dt.getDay()]),
        e("div", { class: "eh-day-num" }, String(dt.getDate())),
        e(
          "div",
          { class: "eh-day-tags" },
          mine.length > 0
            ? mine.map((sh) =>
                e("div", { class: "eh-day-tag", style: `background:${sh.color}` }, sh.label)
              )
            : [e("div", { class: "eh-day-off" }, vac ? "🌴" : getHoliday(date) ? "✡️" : "—")]
        ),
      ])
    );
  });
  return div("card eh-card", [
    e("div", { class: "eh-card-head" }, [
      e("div", { class: "eh-card-title" }, "🗓️ השבוע שלי"),
      e("div", { class: "eh-card-sub" }, fmtDate(wd[0]) + " — " + fmtDate(wd[6])),
    ]),
    strip,
  ]);
}

// ── 5. Who's working today ──────────────────────────────────────────────
function teamToday(emp) {
  const todayStr = today();
  const rows = getShiftsForDate(todayStr)
    .map((sh) => ({ sh, ids: S.schedule[todayStr]?.[sh.id] || [] }))
    .filter((r) => r.ids.length > 0);
  if (rows.length === 0) return null;
  const nowMs = Date.now();
  return div("card eh-card", [
    e("div", { class: "eh-card-head" }, [
      e("div", { class: "eh-card-title" }, "👥 מי עובד היום"),
      e(
        "div",
        { class: "eh-card-sub" },
        rows.reduce((n, r) => n + r.ids.length, 0) + " אנשים במשמרות"
      ),
    ]),
    ...rows.map(({ sh, ids }) => {
      const w = shiftWindow(todayStr, sh.start, sh.end);
      const live = nowMs >= w.startMs && nowMs < w.endMs;
      const done = nowMs >= w.endMs;
      return e(
        "div",
        { class: "eh-team-row" + (done ? " is-done" : ""), style: `--row-c:${sh.color}` },
        [
          e("div", { class: "eh-team-shift" }, [
            e("span", {
              class: "eh-dot" + (live ? " is-live" : ""),
              style: `background:${sh.color};box-shadow:0 0 10px ${sh.color}`,
            }),
            e("span", { class: "eh-team-label", style: `color:${sh.color}` }, sh.label),
            e("span", { class: "eh-team-hours" }, sh.start + "–" + sh.end),
          ]),
          e(
            "div",
            { class: "eh-chips" },
            ids
              .map((id) => {
                const p = getEmp(id);
                if (!p) return null;
                const pc = ec(empIdx(id));
                const isMe = id === emp.id;
                return e(
                  "span",
                  {
                    class: "eh-chip" + (isMe ? " is-me" : ""),
                    style: `color:${pc};background:${rgba(pc, 0.14)};border-color:${rgba(pc, isMe ? 0.8 : 0.35)}`,
                  },
                  isMe ? "אני" : p.name.split(" ")[0]
                );
              })
              .filter(Boolean)
          ),
        ]
      );
    }),
  ]);
}

// ── 6. Quick actions ────────────────────────────────────────────────────
function quickActions() {
  const dlDay = S.business?.deadline_day;
  const dlTime = (S.business?.deadline_time || "").slice(0, 5);
  const dlSub = dlDay != null ? `עד יום ${DAY_SHORT[dlDay]} ${dlTime}` : "לשבוע הבא";
  const items = [
    { icon: "🚫", lbl: "הגשת חסימות", sub: dlSub, tab: "avail", c: "#EF4444" },
    { icon: "🔄", lbl: "חילוף משמרת", sub: "בקשה מעמית", tab: "swaps_emp", c: "#06B6D4" },
    { icon: "🌴", lbl: "בקשת היעדרות", sub: "חופש / מילואים", tab: "vacation", c: "#10B981" },
    { icon: "📆", lbl: "החודש שלי", sub: "שעות וסיכום", tab: "mymonth", c: "#8B5CF6" },
  ].filter((it) => S.profile?.role !== "viewer" || it.tab === "mymonth");
  return div(
    "quick-grid eh-quick",
    items.map((it) =>
      e("button", { class: "quick-btn", style: "--q-c:" + it.c, onclick: () => goTab(it.tab) }, [
        div("q-icon", [ic(it.icon, 22)]),
        div("q-label", [it.lbl]),
        div("q-sub", [it.sub]),
      ])
    )
  );
}

// ── 7. Upcoming shifts list ─────────────────────────────────────────────
function upcomingList(emp, myShifts, wd) {
  const todayStr = today();
  const upcoming = myShifts.filter((s) => s.date >= todayStr);
  const doneCount = myShifts.length - upcoming.length;

  const card = div("card eh-card", [
    e("div", { class: "eh-card-head" }, [
      e("div", { class: "eh-card-title" }, "📌 המשמרות הקרובות"),
      e("div", { class: "eh-card-sub" }, upcoming.length + " השבוע"),
    ]),
  ]);

  if (upcoming.length === 0) {
    card.appendChild(
      e("div", { class: "eh-empty" }, [
        e("div", { class: "eh-empty-icon" }, doneCount > 0 ? "🎉" : "☕"),
        e(
          "div",
          { class: "eh-empty-text" },
          doneCount > 0 ? "סיימת את כל המשמרות של השבוע" : "אין משמרות קרובות השבוע"
        ),
      ])
    );
  }

  upcoming.forEach(({ date, shift, ch }) => {
    const dt = new Date(date + "T00:00:00");
    const isToday = date === todayStr;
    const start = ch ? ch.start : shift.start;
    const end = ch ? ch.end : shift.end;
    const partners = (S.schedule[date]?.[shift.id] || [])
      .filter((id) => id !== emp.id)
      .map((id) => getEmp(id)?.name.split(" ")[0])
      .filter(Boolean);
    const note = S.assignmentNotes?.[date + "|" + shift.id + "|" + emp.id];
    const holiday = getHoliday(date);
    card.appendChild(
      e(
        "div",
        {
          class: "eh-row" + (isToday ? " is-today" : ""),
          style: `--row-c:${shift.color};background:linear-gradient(270deg,${rgba(shift.color, 0.1)},rgba(var(--rgb-bg),0.6) 60%)`,
        },
        [
          e("div", { class: "eh-row-date", style: `color:${shift.color}` }, [
            e("div", { class: "eh-row-dow" }, DAYS[dt.getDay()]),
            e("div", { class: "eh-row-num" }, String(dt.getDate())),
          ]),
          e("div", { class: "eh-row-body" }, [
            e("div", { class: "eh-row-top" }, [
              e("span", { class: "eh-row-label", style: `color:${shift.color}` }, shift.label),
              isToday ? e("span", { class: "eh-badge eh-badge-today" }, "היום") : null,
              ch ? e("span", { class: "eh-badge eh-badge-custom" }, "שעות מיוחדות") : null,
              holiday ? e("span", { class: "eh-badge eh-badge-holiday" }, "✡️ " + holiday) : null,
            ]),
            e("div", { class: "eh-row-hours" }, start + " – " + end),
            partners.length
              ? e("div", { class: "eh-row-with" }, "👥 עם " + partners.join(", "))
              : null,
            note ? e("div", { class: "eh-row-note" }, "📝 " + note) : null,
          ]),
        ]
      )
    );
  });

  if (doneCount > 0 && upcoming.length > 0) {
    card.appendChild(
      e("div", { class: "eh-done-line" }, "✅ " + doneCount + " משמרות כבר הושלמו השבוע")
    );
  }

  if (myShifts.length > 0 && isFeatureEnabled("calendar_export")) {
    card.appendChild(
      e(
        "button",
        { class: "eh-cal-btn", onclick: () => exportMyShiftsToCalendar(emp.id, S.weekOffset) },
        "🗓️ הוסף את המשמרות שלי ליומן"
      )
    );
  }
  return card;
}

/** Render the employee home into `wrap`. */
export function renderEmpHome(wrap, emp) {
  preloadUpcoming(emp);

  const wd = getWeekDates(S.weekOffset);
  const weekStart = wd[0];
  const isRealEmp = ["employee", "viewer"].includes(S.profile?.role) || S.testAsEmployee;
  const published =
    !isRealEmp ||
    S.publishedWeeks.has(weekStart) ||
    S.publishedInitial?.has(weekStart) ||
    !!S.schedPublishType?.[weekStart];

  const myShifts = [];
  if (published) {
    wd.forEach((date) => {
      getShiftsForDate(date).forEach((sh) => {
        if ((S.schedule[date]?.[sh.id] || []).includes(emp.id)) {
          myShifts.push({ date, shift: sh, ch: S.customHours[date + "|" + sh.id + "|" + emp.id] });
        }
      });
    });
  }
  const totalHours = myShifts.reduce(
    (t, s) => t + durH(s.ch?.start || s.shift.start, s.ch?.end || s.shift.end),
    0
  );
  const nights = myShifts.filter((s) => isNightShift(s.shift.id)).length;
  const vacs = myApprovedVacations(emp.id);
  const todayStr = today();
  let vacDays = 0;
  vacs.forEach((v) => {
    const s = new Date((v.start_date > todayStr ? v.start_date : todayStr) + "T00:00:00");
    const end = new Date((v.end_date || v.start_date) + "T00:00:00");
    if (end >= s) vacDays += Math.round((end - s) / 86400000) + 1;
  });

  wrap.appendChild(hero(emp, myShifts, totalHours));

  const next = nextShiftCard(emp);
  if (next) wrap.appendChild(next);

  wrap.appendChild(
    kpiGrid([
      { icon: "📅", lbl: "משמרות השבוע", val: myShifts.length, color: "#3B82F6" },
      { icon: "⏱️", lbl: "שעות השבוע", val: Math.round(totalHours), color: "#10B981" },
      { icon: "🌙", lbl: "לילות", val: nights, color: "#8B5CF6" },
      { icon: "🌴", lbl: "ימי חופש קרובים", val: vacDays, color: "#F59E0B" },
    ])
  );

  if (!published) {
    wrap.appendChild(
      div("card eh-card", [
        e("div", { class: "eh-empty" }, [
          e("div", { class: "eh-empty-icon" }, "⏳"),
          e("div", { class: "eh-empty-text" }, "הסידור לשבוע הזה עוד לא פורסם"),
          e("div", { class: "eh-empty-sub" }, "תקבל/י מייל והתראה ברגע שהוא יפורסם"),
        ]),
      ])
    );
  } else {
    wrap.appendChild(weekStrip(emp, wd, published, vacs));
    const team = wd.includes(todayStr) ? teamToday(emp) : null;
    if (team) wrap.appendChild(team);
  }

  wrap.appendChild(quickActions());

  if (published) wrap.appendChild(upcomingList(emp, myShifts, wd));
}

// ═══════════════════════════════════════════════════════════════════════
// Shared pieces for the other employee tabs (schedule / my month / blocks /
// absences / swaps), so every tab opens with the same gradient page hero
// instead of a bare title.
// ═══════════════════════════════════════════════════════════════════════

export const empPageHero = pageHero;

/** Deadline countdown text for the blocks tab. */
export function deadlineText(deadlineDate) {
  const ms = deadlineDate.getTime() - israelNow().getTime();
  if (ms <= 0) return "⛔ הדדליין עבר";
  const d = Math.floor(ms / 86400000);
  const h = Math.floor((ms % 86400000) / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const left = d > 0 ? `${d} ימים ו-${h} שעות` : h > 0 ? `${h} שעות ו-${m} דק׳` : `${m} דקות`;
  return `⏳ נותרו ${left} להגשה`;
}

/** Absence summary KPIs (this year) for the employee's absences tab. */
export function vacationKpis(empId) {
  const year = String(israelNow().getFullYear());
  const todayStr = today();
  const mine = (S.vacations || []).filter((v) => v.employee_id === empId);
  const days = (v) => {
    const s = v.start_date;
    const en = v.end_date || v.start_date;
    return Math.round((new Date(en + "T00:00:00") - new Date(s + "T00:00:00")) / 86400000) + 1;
  };
  const approvedYear = mine
    .filter((v) => v.status === "approved" && (v.start_date || "").startsWith(year))
    .reduce((a, v) => a + days(v), 0);
  const pending = mine.filter((v) => v.status === "pending").length;
  const upcoming = mine.filter(
    (v) => v.status === "approved" && (v.end_date || v.start_date) >= todayStr
  ).length;
  const rejected = mine.filter((v) => v.status === "rejected").length;
  return kpiGrid([
    { icon: "🌴", val: approvedYear, lbl: "ימים שאושרו השנה", color: "#10B981" },
    { icon: "⏳", val: pending, lbl: "ממתינות לאישור", color: "#F59E0B" },
    { icon: "📅", val: upcoming, lbl: "היעדרויות קרובות", color: "#3B82F6" },
    { icon: "✖️", val: rejected, lbl: "נדחו", color: "#EF4444" },
  ]);
}

/**
 * "My month" tab body: KPIs, shift-mix bar, month heat-calendar, full list.
 * @param {HTMLElement} wrap
 * @param {{shifts:any[],totalHours:number,byShift:Object,vacationDays:number}} md
 * @param {{year:number,month:number,first:Date,last:Date,firstStr:string,lastStr:string}} mi
 * @param {string} empId
 */
export function renderEmpMonth(wrap, md, mi, empId) {
  const todayStr = today();
  const order = (id) => {
    const i = SHIFTS.findIndex((s) => s.id === id);
    return i < 0 ? 9 : i;
  };
  const shifts = [...md.shifts].sort((a, b) =>
    a.date === b.date ? order(a.shift) - order(b.shift) : a.date < b.date ? -1 : 1
  );
  const nights = shifts.filter((s) => /night/i.test(s.shift)).length;
  const done = shifts.filter((s) => s.date < todayStr).length;

  wrap.appendChild(
    kpiGrid([
      { icon: "📅", val: shifts.length, lbl: "משמרות בחודש", color: "#3B82F6" },
      { icon: "⏱️", val: Math.round(md.totalHours * 10) / 10, lbl: "שעות", color: "#10B981" },
      { icon: "🌙", val: nights, lbl: "לילות", color: "#8B5CF6" },
      { icon: "🌴", val: md.vacationDays, lbl: "ימי חופש", color: "#F59E0B" },
    ])
  );

  // Shift mix — one stacked bar + legend
  if (shifts.length > 0) {
    const groups = {};
    shifts.forEach((s) => {
      if (!groups[s.shift]) groups[s.shift] = { label: s.label, color: s.color, n: 0, h: 0 };
      groups[s.shift].n++;
      groups[s.shift].h += s.hours;
    });
    const list = Object.entries(groups).sort((a, b) => order(a[0]) - order(b[0]));
    const bar = e(
      "div",
      { class: "eh-mix-bar" },
      list.map(([, g]) =>
        e("div", {
          class: "eh-mix-seg",
          style: `flex:${g.n};background:linear-gradient(90deg,${g.color},${rgba(g.color, 0.7)})`,
          title: g.label + " × " + g.n,
        })
      )
    );
    const legend = e(
      "div",
      { class: "eh-mix-legend" },
      list.map(([, g]) =>
        e("div", { class: "eh-mix-item" }, [
          e("span", { class: "eh-dot", style: `background:${g.color};color:${g.color}` }),
          e("span", { class: "eh-mix-lbl", style: `color:${g.color}` }, g.label),
          e("span", { class: "eh-mix-n" }, `× ${g.n} · ${Math.round(g.h)} ש׳`),
        ])
      )
    );
    const pct = Math.round((done / shifts.length) * 100);
    wrap.appendChild(
      div("card eh-card", [
        e("div", { class: "eh-card-head" }, [
          e("div", { class: "eh-card-title" }, "📊 פילוח משמרות"),
          e("div", { class: "eh-card-sub" }, `${done}/${shifts.length} הושלמו · ${pct}%`),
        ]),
        bar,
        legend,
      ])
    );
  }

  // Month heat-calendar
  const byDate = {};
  shifts.forEach((s) => (byDate[s.date] = byDate[s.date] || []).push(s));
  const vacs = myApprovedVacations(empId);
  const cal = e("div", { class: "eh-cal" });
  DAY_SHORT.forEach((d) => cal.appendChild(e("div", { class: "eh-cal-h" }, d)));
  for (let i = 0; i < mi.first.getDay(); i++) cal.appendChild(e("div", { class: "eh-cal-pad" }));
  for (let day = 1; day <= mi.last.getDate(); day++) {
    const ds =
      mi.year + "-" + String(mi.month + 1).padStart(2, "0") + "-" + String(day).padStart(2, "0");
    const my = byDate[ds] || [];
    const c = my[0]?.color;
    const vac = !my.length && vacationOn(vacs, ds);
    const cls =
      "eh-cal-day" +
      (ds === todayStr ? " is-today" : "") +
      (ds < todayStr ? " is-past" : "") +
      (my.length ? " has-shift" : "");
    cal.appendChild(
      e(
        "div",
        {
          class: cls,
          style: c ? `--d-c:${c};background:${rgba(c, 0.2)};border-color:${rgba(c, 0.5)}` : "",
          title: my.map((s) => s.label).join(" + "),
        },
        [
          e("div", { class: "eh-cal-num" }, String(day)),
          my.length
            ? e(
                "div",
                { class: "eh-cal-dots" },
                my.map((s) => e("span", { style: `background:${s.color}` }))
              )
            : vac
              ? e("div", { class: "eh-cal-ic" }, "🌴")
              : getHoliday(ds)
                ? e("div", { class: "eh-cal-ic" }, "✡️")
                : null,
        ]
      )
    );
  }
  wrap.appendChild(
    div("card eh-card", [
      e("div", { class: "eh-card-head" }, [
        e("div", { class: "eh-card-title" }, "🗓️ לוח החודש"),
        e("div", { class: "eh-card-sub" }, Object.keys(byDate).length + " ימי עבודה"),
      ]),
      cal,
    ])
  );

  // Full list
  const listCard = div("card eh-card", [
    e("div", { class: "eh-card-head" }, [
      e("div", { class: "eh-card-title" }, "📋 כל המשמרות בחודש"),
      e("div", { class: "eh-card-sub" }, shifts.length + " משמרות"),
    ]),
  ]);
  if (shifts.length === 0) {
    listCard.appendChild(
      e("div", { class: "eh-empty" }, [
        e("div", { class: "eh-empty-icon" }, "📭"),
        e("div", { class: "eh-empty-text" }, "אין משמרות מפורסמות בחודש זה"),
      ])
    );
  } else {
    shifts.forEach((s) => {
      const dt = new Date(s.date + "T00:00:00");
      const isToday = s.date === todayStr;
      listCard.appendChild(
        e(
          "div",
          {
            class: "eh-row" + (isToday ? " is-today" : "") + (s.date < todayStr ? " is-past" : ""),
            style: `--row-c:${s.color};background:linear-gradient(90deg,${rgba(s.color, 0.02)},${rgba(s.color, 0.1)})`,
          },
          [
            e("div", { class: "eh-row-date", style: `color:${s.color}` }, [
              e("div", { class: "eh-row-dow" }, DAYS[dt.getDay()]),
              e("div", { class: "eh-row-num" }, String(dt.getDate())),
            ]),
            e("div", { class: "eh-row-body" }, [
              e("div", { class: "eh-row-top" }, [
                e("span", { class: "eh-row-label", style: `color:${s.color}` }, s.label),
                isToday ? e("span", { class: "eh-badge eh-badge-today" }, "היום") : null,
                s.date < todayStr
                  ? e("span", { class: "eh-badge eh-badge-done" }, "✓ הושלם")
                  : null,
              ]),
              e(
                "div",
                { class: "eh-row-hours" },
                (s.start || "") +
                  " – " +
                  (s.end || "") +
                  "  ·  " +
                  Math.round(s.hours * 10) / 10 +
                  " ש׳"
              ),
            ]),
          ]
        )
      );
    });
  }
  wrap.appendChild(listCard);
}
