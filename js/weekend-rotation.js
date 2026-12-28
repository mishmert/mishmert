// ════════════════════════════════════════════════════════════════
// סבב סופ״ש — who worked the weekend shifts lately and who is due.
// Opt-in per business: businesses.enabled_features.weekend_rotation === true.
// Read-only: it changes nothing, it only helps the manager decide.
//
// Weekend = the business's weekend days (shift-config weekendDays()).
// A "slot" = weekend day × block group (שישי בוקר, שבת לילה…), the same
// unit employees block in, so blocks and assignments line up.
// ════════════════════════════════════════════════════════════════
import { S } from "./state.js";
import { sb } from "./sb.js";
import { e, div, pageHero, getWeekDates } from "./utils.js";
import { normalizeSlots } from "./helpers.js";
import { render } from "./main.js";
import { getBlockingVacation } from "./actions.js";
import { weekendDays, idsForDow, groupOf, blockOptionsForDow } from "./shift-config.js";

const DAY_HE = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
const LOOKBACKS = [8, 12, 26];

export const weekendRotationEnabled = () => S.business?.enabled_features?.weekend_rotation === true;

const ddmm = (iso) => {
  const [, m, d] = iso.split("-");
  return Number(d) + "/" + Number(m);
};
const addDays = (iso, n) => {
  const d = new Date(iso + "T00:00:00");
  d.setDate(d.getDate() + n);
  return (
    d.getFullYear() +
    "-" +
    String(d.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(d.getDate()).padStart(2, "0")
  );
};
const weeksBetween = (a, b) =>
  Math.round((new Date(b + "T00:00:00") - new Date(a + "T00:00:00")) / (7 * 86400000));

// Weekend slots of a week: [{ key:"5|morning", dow, group, label, color, date }]
function weekendSlots(weekStart) {
  const out = [];
  [...weekendDays()]
    .sort((a, b) => a - b)
    .forEach((dow) => {
      blockOptionsForDow(dow).forEach((o) => {
        out.push({
          key: dow + "|" + o.id,
          dow,
          group: o.id,
          label: DAY_HE[dow] + " " + o.label,
          color: o.color,
          date: addDays(weekStart, dow),
        });
      });
    });
  return out;
}

function eligibleEmployees() {
  return (S.employees || []).filter(
    (emp) => !emp.is_deleted && !emp.schedule_excluded && emp.role !== "viewer"
  );
}

// Can this employee ever work this slot (days / allowed shifts)?
function canEverWork(emp, slot) {
  const days = emp.active_days || [];
  if (days.length && !days.includes(slot.dow)) return false;
  const allowed = emp.allowed_shifts || [];
  const ids = idsForDow(slot.dow).filter((id) => groupOf(id) === slot.group);
  if (allowed.length && !ids.some((id) => allowed.includes(id))) return false;
  return true;
}

async function loadData(targetStart, lookback) {
  const fromStart = addDays(targetStart, -7 * lookback);
  const bizId = S.profile.business_id;
  const [{ data: scheds }, { data: subs }] = await Promise.all([
    sb
      .from("schedules")
      .select("id,week_start,published")
      .eq("business_id", bizId)
      .gte("week_start", fromStart)
      .lte("week_start", targetStart),
    sb
      .from("availability_submissions")
      .select("employee_id,week_start,slots")
      .eq("business_id", bizId)
      .gte("week_start", fromStart)
      .lte("week_start", targetStart),
  ]);
  // History: published weeks only. The target week: whatever is there now (draft too).
  const ids = (scheds || [])
    .filter((s) => s.week_start === targetStart || s.published)
    .map((s) => s.id);
  let assigns = [];
  if (ids.length) {
    const { data } = await sb
      .from("assignments")
      .select("employee_id,date,shift")
      .in("schedule_id", ids);
    assigns = data || [];
  }
  const we = weekendDays();
  assigns = assigns.filter((a) => we.includes(new Date(a.date + "T00:00:00").getDay()));
  return { assigns, subs: (subs || []).map(normalizeSlots), fromStart };
}

function compute(data, targetStart, lookback) {
  const targetSlots = weekendSlots(targetStart);
  const emps = eligibleEmployees();
  const empIds = new Set(emps.map((x) => x.id));

  // Past weekend work, per employee and per slot.
  const per = {};
  emps.forEach((emp) => {
    per[emp.id] = {
      emp,
      count: 0,
      nights: 0,
      last: null, // { date, slotLabel }
      lastBySlot: {}, // slotKey → date
      target: [], // slots already assigned in the target week
      blockedWeeks: {}, // slotKey → weeks blocked (history)
      submittedWeeks: 0,
      targetBlocked: new Set(),
    };
  });
  const lastBySlotGlobal = {}; // slotKey → [{date, empId}] newest first

  data.assigns.forEach((a) => {
    if (!empIds.has(a.employee_id)) return;
    const dow = new Date(a.date + "T00:00:00").getDay();
    const g = groupOf(a.shift);
    const key = dow + "|" + g;
    const p = per[a.employee_id];
    if (a.date >= targetStart) {
      if (!p.target.includes(key)) p.target.push(key);
      return;
    }
    p.count++;
    if (g === "night" || a.shift === "night") p.nights++;
    if (!p.last || a.date > p.last.date) {
      const opt = blockOptionsForDow(dow).find((o) => o.id === g);
      p.last = { date: a.date, label: DAY_HE[dow] + " " + (opt?.label || g) };
    }
    if (!p.lastBySlot[key] || a.date > p.lastBySlot[key]) p.lastBySlot[key] = a.date;
    (lastBySlotGlobal[key] ||= []).push({ date: a.date, empId: a.employee_id });
  });
  Object.values(lastBySlotGlobal).forEach((arr) => arr.sort((x, y) => (x.date < y.date ? 1 : -1)));

  data.subs.forEach((sub) => {
    const p = per[sub.employee_id];
    if (!p) return;
    const keys = new Set(
      (sub.slots || [])
        .filter((s) => weekendDays().includes(s.day))
        .map((s) => s.day + "|" + groupOf(s.shift))
    );
    if (sub.week_start === targetStart) {
      p.targetBlocked = keys;
      return;
    }
    p.submittedWeeks++;
    keys.forEach((k) => (p.blockedWeeks[k] = (p.blockedWeeks[k] || 0) + 1));
  });

  // Due order: longest since the last weekend shift, then fewest weekend shifts.
  const rows = Object.values(per).map((p) => ({
    ...p,
    weeksSince: p.last
      ? weeksBetween(
          addDays(p.last.date, -new Date(p.last.date + "T00:00:00").getDay()),
          targetStart
        )
      : null,
  }));
  const dueSort = (a, b) => {
    const wa = a.weeksSince ?? 999;
    const wb = b.weeksSince ?? 999;
    if (wa !== wb) return wb - wa;
    return a.count - b.count;
  };
  rows.sort(dueSort);

  // Per slot: who did it last, and who's next (available in the target week).
  const slots = targetSlots.map((slot) => {
    const recent = (lastBySlotGlobal[slot.key] || []).slice(0, 3);
    const assignedNow = rows.filter((r) => r.target.includes(slot.key));
    const candidates = rows
      .filter((r) => canEverWork(r.emp, slot))
      .map((r) => {
        const ids = idsForDow(slot.dow).filter((id) => groupOf(id) === slot.group);
        const vac = ids.some((id) => getBlockingVacation(r.emp.id, slot.date, id));
        return {
          r,
          blocked: r.targetBlocked.has(slot.key),
          vac,
          lastHere: r.lastBySlot[slot.key] || null,
        };
      })
      .sort((a, b) => {
        // Never did this slot first, then the oldest, then fewest weekend shifts overall.
        if (!a.lastHere !== !b.lastHere) return a.lastHere ? 1 : -1;
        if (a.lastHere !== b.lastHere) return a.lastHere < b.lastHere ? -1 : 1;
        return a.r.count - b.r.count;
      });
    return { slot, recent, assignedNow, candidates };
  });

  return { rows, slots, targetSlots, lookback };
}

// ── UI ──────────────────────────────────────────────────────────
const chip = (text, color, extra = "") =>
  e(
    "span",
    {
      style: `display:inline-flex;align-items:center;gap:4px;padding:3px 9px;border-radius:999px;font-size:12px;font-weight:700;background:${color}1f;color:${color};border:1px solid ${color}44;${extra}`,
    },
    text
  );

const nameOf = (id) => (S.employees || []).find((x) => x.id === id)?.name || "—";

// Pure rotation: the order ignores blocks and vacations on purpose — it says
// whose turn it is, the manager decides what to do with that.
function slotCard(s) {
  const { slot, recent, assignedNow, candidates } = s;
  const since = (c) =>
    c.lastHere
      ? "לאחרונה " + ddmm(c.lastHere) + " (לפני " + weeksBetween(c.lastHere, slot.date) + " שב׳)"
      : "לא עשה בתקופה";
  const first = candidates[0];
  return div("card", [
    e(
      "div",
      {
        style:
          "display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px",
      },
      [
        e("div", { style: `font-weight:900;font-size:15px;color:${slot.color}` }, slot.label),
        e("div", { style: "font-size:12px;color:var(--c-muted)" }, ddmm(slot.date)),
      ]
    ),
    first
      ? e(
          "div",
          {
            style: `padding:12px;border-radius:12px;background:${slot.color}1a;border:1px solid ${slot.color}55;margin-bottom:12px`,
          },
          [
            e("div", { style: "font-size:12px;color:var(--c-muted)" }, "לפי הסבב תורו של"),
            e(
              "div",
              { style: "font-size:20px;font-weight:900;color:var(--c-text);margin:2px 0" },
              first.r.emp.name
            ),
            e("div", { style: "font-size:12px;color:var(--c-muted)" }, since(first)),
          ]
        )
      : e(
          "div",
          { style: "font-size:13px;color:var(--c-muted);margin-bottom:12px" },
          "אין עובדים שעובדים במשמרת הזו"
        ),
    assignedNow.length
      ? e("div", { style: "margin-bottom:10px;font-size:13px;color:var(--c-text2)" }, [
          "משובץ כרגע: ",
          ...assignedNow.map((r) => chip(r.emp.name, "#10B981", "margin-inline-start:4px")),
        ])
      : null,
    e("div", { style: "font-size:12px;color:var(--c-muted);margin-bottom:4px" }, "סדר הסבב"),
    e(
      "div",
      { style: "display:flex;flex-direction:column;gap:4px;margin-bottom:12px" },
      candidates.map((c, i) =>
        e(
          "div",
          {
            style:
              "display:flex;align-items:center;justify-content:space-between;gap:8px;padding:5px 10px;border-radius:8px;background:var(--c-bg);border:1px solid var(--c-line)",
          },
          [
            e(
              "span",
              { style: "font-weight:700;color:var(--c-text);font-size:13px" },
              i + 1 + ". " + c.r.emp.name
            ),
            e(
              "span",
              { style: "font-size:11px;color:var(--c-muted);white-space:nowrap" },
              since(c)
            ),
          ]
        )
      )
    ),
    e("div", { style: "font-size:12px;color:var(--c-muted);margin-bottom:4px" }, "עשו לאחרונה"),
    e(
      "div",
      { style: "display:flex;flex-wrap:wrap;gap:6px" },
      recent.length
        ? recent.map((x) => chip(nameOf(x.empId) + " · " + ddmm(x.date), "#64748B"))
        : [e("span", { style: "font-size:12px;color:var(--c-muted)" }, "אין נתונים בתקופה")]
    ),
  ]);
}

function empTable(model) {
  const { rows, targetSlots, lookback } = model;
  const th = (t) =>
    e(
      "th",
      {
        style:
          "padding:8px 6px;text-align:right;font-size:12px;color:var(--c-muted);font-weight:700;border-bottom:1px solid var(--c-line);white-space:nowrap",
      },
      t
    );
  const td = (c, st = "") =>
    e(
      "td",
      { style: "padding:8px 6px;border-bottom:1px solid var(--c-line);font-size:13px;" + st },
      c
    );
  const blockCell = (r, slot) => {
    const n = r.blockedWeeks[slot.key] || 0;
    const of = r.submittedWeeks;
    if (!of) return td("—", "color:var(--c-muted)");
    const pct = n / of;
    const color = pct >= 0.75 ? "var(--t-red)" : pct >= 0.4 ? "var(--t-amber)" : "var(--c-text2)";
    return td(n + "/" + of, `color:${color};font-weight:${pct >= 0.75 ? 800 : 500}`);
  };
  return div("card", [
    e(
      "div",
      { style: "font-weight:800;font-size:15px;color:var(--c-text);margin-bottom:4px" },
      "תור סופ״ש — כל העובדים"
    ),
    e(
      "div",
      { style: "font-size:12px;color:var(--c-muted);margin-bottom:12px" },
      'מסודר לפי מי שלא עבד סופ״ש הכי הרבה זמן. "חסם" = בכמה מהשבועות שהגיש הוא חסם את המשמרת (אדום = 75% ומעלה).'
    ),
    e("div", { style: "overflow-x:auto" }, [
      e("table", { style: "width:100%;border-collapse:collapse" }, [
        e("thead", {}, [
          e("tr", {}, [
            th("#"),
            th("עובד"),
            th("סופ״ש אחרון"),
            th("לפני"),
            th("משמרות סופ״ש (" + lookback + " שב׳)"),
            th("מתוכן לילות"),
            ...targetSlots.map((s) => th("חסם " + s.label)),
            th("השבוע"),
          ]),
        ]),
        e(
          "tbody",
          {},
          rows.map((r, i) =>
            e("tr", {}, [
              td(String(i + 1), "color:var(--c-muted)"),
              td(r.emp.name, "font-weight:800;color:var(--c-text);white-space:nowrap"),
              td(
                r.last ? r.last.label + " " + ddmm(r.last.date) : "לא בתקופה",
                "white-space:nowrap"
              ),
              td(
                r.weeksSince == null ? "—" : r.weeksSince + " שב׳",
                r.weeksSince == null || r.weeksSince >= 4
                  ? "color:var(--t-amber);font-weight:800"
                  : ""
              ),
              td(String(r.count)),
              td(String(r.nights)),
              ...targetSlots.map((s) => blockCell(r, s)),
              td(
                r.target.length
                  ? targetSlots
                      .filter((s) => r.target.includes(s.key))
                      .map((s) => s.label)
                      .join(", ")
                  : "—",
                "white-space:nowrap;color:var(--t-green)"
              ),
            ])
          )
        ),
      ]),
    ]),
  ]);
}

export function viewWeekendRotation() {
  const wrap = e("div", { class: "no-tr" });
  wrap.appendChild(
    pageHero({
      icon: "🔁",
      title: "סבב סופ״ש",
      sub: "מי עבד בסופ״ש לאחרונה ומי בתור",
      accent: "#8B5CF6",
    })
  );

  if (S.wrOffset == null) S.wrOffset = 1; // next week's weekend by default
  if (!S.wrLookback) S.wrLookback = 12;
  const targetStart = getWeekDates(S.wrOffset)[0];
  const lastWe = Math.max(...weekendDays());
  const firstWe = Math.min(...weekendDays());

  const segBtn = (label, sel, onclick) =>
    e(
      "button",
      {
        onclick,
        style: `padding:8px 12px;border-radius:10px;border:1px solid ${sel ? "#8B5CF6" : "var(--c-line)"};background:${sel ? "#8B5CF622" : "var(--c-surface)"};color:${sel ? "#A78BFA" : "var(--c-muted)"};font-family:inherit;font-weight:700;font-size:13px;cursor:pointer`,
      },
      label
    );
  const go = (fn) => () => {
    fn();
    S.wrData = null;
    render();
  };
  wrap.appendChild(
    e(
      "div",
      { style: "display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:16px" },
      [
        segBtn(
          "→",
          false,
          go(() => S.wrOffset--)
        ),
        e("div", { style: "font-weight:800;color:var(--c-text);padding:0 6px" }, [
          "סופ״ש ",
          e(
            "span",
            { dir: "ltr" },
            ddmm(addDays(targetStart, firstWe)) + "–" + ddmm(addDays(targetStart, lastWe))
          ),
        ]),
        segBtn(
          "←",
          false,
          go(() => S.wrOffset++)
        ),
        e("div", { style: "flex:1" }),
        e("span", { style: "font-size:12px;color:var(--c-muted)" }, "תקופה:"),
        ...LOOKBACKS.map((n) =>
          segBtn(
            n + " שב׳",
            S.wrLookback === n,
            go(() => (S.wrLookback = n))
          )
        ),
      ]
    )
  );

  const key = targetStart + "|" + S.wrLookback;
  if (S.wrKey !== key || !S.wrData) {
    S.wrKey = key;
    S.wrData = null;
    wrap.appendChild(div("card", [e("div", { style: "color:var(--c-muted)" }, "טוען נתונים...")]));
    loadData(targetStart, S.wrLookback)
      .then((d) => {
        if (S.wrKey !== key) return;
        S.wrData = d;
        render();
      })
      .catch((err) => {
        console.warn("weekend rotation load failed:", err);
        S.wrData = { error: true };
        render();
      });
    return wrap;
  }
  if (S.wrData.error) {
    wrap.appendChild(
      div("card", [e("div", { style: "color:var(--t-red)" }, "הטעינה נכשלה. נסו לרענן.")])
    );
    return wrap;
  }

  const model = compute(S.wrData, targetStart, S.wrLookback);
  const grid = e("div", {
    style:
      "display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px;margin-bottom:12px",
  });
  model.slots.forEach((s) => grid.appendChild(slotCard(s)));
  wrap.appendChild(grid);
  wrap.appendChild(empTable(model));
  wrap.appendChild(
    e(
      "div",
      { style: "font-size:12px;color:var(--c-muted);margin-top:8px" },
      "נספרים רק שבועות שפורסמו. בשבוע הנבחר מוצג גם מה שמשובץ בטיוטה. הלשונית לא משנה כלום בסידור."
    )
  );
  return wrap;
}
