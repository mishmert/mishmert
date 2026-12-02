// onboarding.js — the setup wizard a new business's owner sees on first login
// (businesses.onboarded_at IS NULL). Asks about the business in short steps,
// builds a matching shift setup (shift_types / overrides / stations / rules),
// and marks the business onboarded. Every suggestion stays editable here and
// later in Settings → משמרות ושעות.

"use strict";

import { S } from "./state.js";
import { sb } from "./sb.js";
import { e, div, btn, toast, friendlyError } from "./utils.js";
import { render } from "./main.js";
import { logAction, handleLogout } from "./audit.js";
import { invalidateMemo } from "./memo.js";
import { loadShiftConfig } from "./shift-config.js";

const DAY_SHORT = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳"];
const DAY_NAMES = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
const COLORS = { morning: "#F59E0B", evening: "#10B981", night: "#6366F1", other: "#3B82F6" };

// Industry presets — only starting points for the next questions.
const INDUSTRIES = [
  {
    id: "security",
    icon: "🛡️",
    label: "אבטחה ושמירה",
    days: [0, 1, 2, 3, 4, 5, 6],
    weekend: [5, 6],
    mode: "24",
    start24: "07:00",
    count: 3,
    headcount: 1,
    stations: true,
  },
  {
    id: "soc",
    icon: "🖥️",
    label: "מוקד / חדר בקרה",
    quals: true, // qualifications on (תכונות)
    days: [0, 1, 2, 3, 4, 5, 6],
    weekend: [5, 6],
    mode: "24",
    start24: "07:00",
    count: 3,
    headcount: 2,
  },
  {
    id: "health",
    icon: "🏥",
    label: "בריאות וסיעוד",
    days: [0, 1, 2, 3, 4, 5, 6],
    weekend: [5, 6],
    mode: "24",
    start24: "07:00",
    count: 3,
    headcount: 2,
    stations: true,
  },
  {
    id: "food",
    icon: "🍽️",
    label: "מסעדה / בית קפה",
    days: [0, 1, 2, 3, 4, 5, 6],
    weekend: [5, 6],
    mode: "hours",
    from: "08:00",
    to: "23:00",
    count: 2,
    headcount: 3,
  },
  {
    id: "retail",
    icon: "🛍️",
    label: "חנות / קמעונאות",
    days: [0, 1, 2, 3, 4, 5],
    weekend: [5],
    mode: "hours",
    from: "09:00",
    to: "21:00",
    count: 2,
    headcount: 2,
    shortDays: { 5: "14:00" },
  },
  {
    id: "factory",
    icon: "🏭",
    label: "ייצור / מפעל",
    days: [0, 1, 2, 3, 4],
    weekend: [],
    mode: "hours",
    from: "06:00",
    to: "22:00",
    count: 2,
    headcount: 4,
    stations: true,
  },
  {
    id: "logistics",
    icon: "📦",
    label: "לוגיסטיקה / מחסן",
    days: [0, 1, 2, 3, 4, 5],
    weekend: [5],
    mode: "hours",
    from: "07:00",
    to: "23:00",
    count: 2,
    headcount: 3,
    shortDays: { 5: "13:00" },
  },
  {
    id: "office",
    icon: "🎧",
    label: "שירות לקוחות / משרד",
    days: [0, 1, 2, 3, 4],
    weekend: [],
    mode: "hours",
    from: "08:00",
    to: "20:00",
    count: 2,
    headcount: 2,
  },
  {
    id: "other",
    icon: "✨",
    label: "אחר",
    days: [0, 1, 2, 3, 4],
    weekend: [],
    mode: "hours",
    from: "09:00",
    to: "17:00",
    count: 1,
    headcount: 1,
  },
];

const STEPS = [
  { id: "type", title: "מה העסק שלכם?" },
  { id: "days", title: "באילו ימים עובדים?" },
  { id: "hours", title: "מתי פתוח?" },
  { id: "shifts", title: "המשמרות" },
  { id: "special", title: "ימים עם שעות אחרות" },
  { id: "stations", title: "סניפים, עמדות ותפקידים" },
  { id: "rules", title: "חוקי שיבוץ" },
  { id: "blocks", title: "הגשת חסימות" },
  { id: "summary", title: "סיכום" },
];

// ── time helpers ──────────────────────────────────────────────────────
const toMin = (hm) => {
  const [h, m] = String(hm || "00:00")
    .split(":")
    .map(Number);
  return h * 60 + (m || 0);
};
const toHM = (min) => {
  const x = (((Math.round(min / 15) * 15) % 1440) + 1440) % 1440;
  return String(Math.floor(x / 60)).padStart(2, "0") + ":" + String(x % 60).padStart(2, "0");
};
const kindForStart = (hm) => {
  const h = toMin(hm) / 60;
  if (h >= 4 && h < 11) return "morning";
  if (h >= 11 && h < 19) return "evening";
  return "night";
};
const KIND_LABEL = { morning: "בוקר", evening: "ערב", night: "לילה", other: "משמרת" };

// Split the opening hours into N back-to-back shifts.
function genShifts(o) {
  const n = Math.max(1, Math.min(4, o.count || 1));
  let start, total;
  if (o.mode === "24") {
    start = toMin(o.start24 || "07:00");
    total = 1440;
  } else {
    start = toMin(o.from);
    total = toMin(o.to) - start;
    if (total <= 0) total += 1440;
  }
  const len = total / n;
  const used = {};
  const out = [];
  for (let i = 0; i < n; i++) {
    const s = toHM(start + i * len);
    const en = toHM(start + (i + 1) * len);
    let kind = n === 1 ? "other" : kindForStart(s);
    let label = n === 1 ? "משמרת" : KIND_LABEL[kind];
    // Afternoon reads better than evening for a shift that starts mid-day.
    if (kind === "evening" && toMin(s) < 15 * 60 && n > 2) label = "צהריים";
    used[label] = (used[label] || 0) + 1;
    if (used[label] > 1) label += " " + used[label];
    out.push({
      label,
      kind,
      start: s,
      end: en,
      headcount: o.headcount || 1,
      weHeadcount: "",
    });
  }
  return out;
}

function fresh() {
  return {
    step: 0,
    name: S.business?.name || "",
    industry: null,
    days: [0, 1, 2, 3, 4],
    weekend: [],
    mode: "hours",
    from: "09:00",
    to: "17:00",
    start24: "07:00",
    count: 1,
    headcount: 1,
    shifts: genShifts({ mode: "hours", from: "09:00", to: "17:00", count: 1, headcount: 1 }),
    shiftsTouched: false,
    shortDays: {},
    stationsOn: false,
    stKind: "station",
    stations: [{ name: "", display: "" }],
    rolesOn: false,
    roles: [{ name: "" }, { name: "" }],
    rules: { maxShifts: 5, minRest: 8, oneShift: true },
    deadlineOn: true,
    deadlineDay: 4,
    deadlineTime: "20:00",
    saving: false,
  };
}
const W = () => (S.ob ||= fresh());

function applyIndustry(ind) {
  const w = W();
  w.industry = ind.id;
  w.days = [...ind.days];
  w.weekend = [...ind.weekend];
  w.mode = ind.mode;
  if (ind.from) w.from = ind.from;
  if (ind.to) w.to = ind.to;
  if (ind.start24) w.start24 = ind.start24;
  w.count = ind.count;
  w.headcount = ind.headcount;
  w.shortDays = { ...(ind.shortDays || {}) };
  w.stationsOn = false; // suggested below, but the owner decides
  w.suggestStations = !!ind.stations;
  w.shifts = genShifts(w);
  w.shiftsTouched = false;
}
const regen = () => {
  const w = W();
  if (!w.shiftsTouched) w.shifts = genShifts(w);
};

// ── small UI bits ────────────────────────────────────────────────────
function chips(selected, onToggle, enabled) {
  return e(
    "div",
    { class: "se-days" },
    DAY_SHORT.map((l, dow) => {
      const on = selected.includes(dow);
      const ok = enabled ? enabled.includes(dow) : true;
      return e(
        "button",
        {
          type: "button",
          class: "se-day" + (on ? " on" : ""),
          title: DAY_NAMES[dow],
          disabled: ok ? null : "disabled",
          onclick: () => {
            onToggle(dow, !on);
            render();
          },
        },
        l
      );
    })
  );
}
const toggleIn = (arr, x, on) =>
  on ? [...new Set([...arr, x])].sort() : arr.filter((y) => y !== x);
const q = (t, hint) =>
  e("div", { class: "ob-q" }, [
    e("div", { class: "ob-q-t" }, t),
    hint ? e("div", { class: "se-hint" }, hint) : null,
  ]);
const choice = (on, label, sub, onclick) =>
  e("button", { type: "button", class: "ob-choice" + (on ? " on" : ""), onclick }, [
    e("div", { class: "ob-choice-l" }, label),
    sub ? e("div", { class: "se-hint" }, sub) : null,
  ]);
function timeIn(val, onSet) {
  return e("input", {
    class: "fi",
    type: "time",
    value: val || "",
    onchange: (ev) => {
      onSet(ev.target.value);
      render();
    },
  });
}
function numIn(val, onSet, min = 0, max = 50, placeholder = "") {
  return e("input", {
    class: "fi",
    type: "number",
    min: String(min),
    max: String(max),
    placeholder,
    value: val === "" || val == null ? "" : String(val),
    oninput: (ev) => onSet(ev.target.value === "" ? "" : parseInt(ev.target.value, 10)),
  });
}

// ── steps ────────────────────────────────────────────────────────────
function stepType(w) {
  return [
    q("איך קוראים לעסק?"),
    e("input", {
      class: "fi no-tr",
      value: w.name,
      maxlength: "60",
      placeholder: "שם העסק",
      oninput: (ev) => (w.name = ev.target.value),
    }),
    q("באיזה תחום?", "לפי זה נציע ימים, שעות ומשמרות. הכל ניתן לשינוי בשלבים הבאים."),
    e(
      "div",
      { class: "ob-grid" },
      INDUSTRIES.map((ind) =>
        e(
          "button",
          {
            type: "button",
            class: "ob-ind" + (w.industry === ind.id ? " on" : ""),
            onclick: () => {
              applyIndustry(ind);
              render();
            },
          },
          [e("span", { class: "ob-ind-ic" }, ind.icon), e("span", ind.label)]
        )
      )
    ),
  ];
}

function stepDays(w) {
  return [
    q("ימי פעילות", "באילו ימים יש משמרות?"),
    chips(w.days, (d, on) => {
      w.days = toggleIn(w.days, d, on);
      if (!on) w.weekend = w.weekend.filter((x) => x !== d);
    }),
    q(
      "ימי סוף שבוע",
      "ימים שמשובצים ראשונים ומתחלקים בתורות בין העובדים, עם מכסת חסימות נפרדת. אם אין — השאירו ריק."
    ),
    chips(w.weekend, (d, on) => (w.weekend = toggleIn(w.weekend, d, on)), w.days),
  ];
}

function stepHours(w) {
  const out = [
    q("שעות הפעילות"),
    e("div", { class: "ob-row2" }, [
      choice(w.mode === "24", "24/7", "פועל מסביב לשעון", () => {
        w.mode = "24";
        regen();
        render();
      }),
      choice(w.mode === "hours", "שעות קבועות", "פותח וסוגר", () => {
        w.mode = "hours";
        regen();
        render();
      }),
    ]),
  ];
  if (w.mode === "24") {
    out.push(
      e("label", { class: "se-field" }, [
        e("span", "המשמרת הראשונה מתחילה ב-"),
        timeIn(w.start24, (v) => {
          w.start24 = v;
          regen();
        }),
      ])
    );
  } else {
    out.push(
      e("div", { class: "ob-row2" }, [
        e("label", { class: "se-field" }, [
          e("span", "פותח"),
          timeIn(w.from, (v) => {
            w.from = v;
            regen();
          }),
        ]),
        e("label", { class: "se-field" }, [
          e("span", "סוגר"),
          timeIn(w.to, (v) => {
            w.to = v;
            regen();
          }),
        ]),
      ])
    );
  }
  out.push(q("כמה משמרות ביום?"));
  out.push(
    e(
      "div",
      { class: "ob-row4" },
      [1, 2, 3, 4].map((n) =>
        choice(w.count === n, String(n), null, () => {
          w.count = n;
          w.shiftsTouched = false;
          regen();
          render();
        })
      )
    )
  );
  out.push(q("כמה עובדים בכל משמרת, בדרך כלל?"));
  out.push(
    numIn(
      w.headcount,
      (v) => {
        w.headcount = v || 1;
        w.shifts.forEach((s) => (s.headcount = w.headcount));
      },
      1
    )
  );
  return out;
}

function stepShifts(w) {
  const hasWe = w.weekend.length > 0;
  const rows = w.shifts.map((s, i) =>
    e("div", { class: "ob-shift" }, [
      e("div", { class: "ob-shift-h" }, [
        e("span", { class: "ob-dot", style: "background:" + COLORS[s.kind] }),
        e("input", {
          class: "fi no-tr",
          value: s.label,
          maxlength: "24",
          oninput: (ev) => {
            s.label = ev.target.value;
            w.shiftsTouched = true;
          },
        }),
        w.shifts.length > 1
          ? btn("se-icon se-del", "🗑️", () => {
              w.shifts.splice(i, 1);
              w.shiftsTouched = true;
              render();
            })
          : null,
      ]),
      e("div", { class: "se-grid" }, [
        e("label", { class: "se-field" }, [
          e("span", "התחלה"),
          timeIn(s.start, (v) => {
            s.start = v;
            w.shiftsTouched = true;
          }),
        ]),
        e("label", { class: "se-field" }, [
          e("span", "סיום"),
          timeIn(s.end, (v) => {
            s.end = v;
            w.shiftsTouched = true;
          }),
        ]),
        e("label", { class: "se-field" }, [
          e("span", "כמה עובדים"),
          numIn(s.headcount, (v) => {
            s.headcount = v;
            w.shiftsTouched = true;
          }),
        ]),
        hasWe
          ? e("label", { class: "se-field" }, [
              e("span", "בסופ״ש"),
              numIn(
                s.weHeadcount,
                (v) => {
                  s.weHeadcount = v;
                  w.shiftsTouched = true;
                },
                0,
                50,
                String(s.headcount || "")
              ),
            ])
          : null,
      ]),
    ])
  );
  return [
    q(
      "אלה המשמרות שהצענו",
      "שנו שמות, שעות וכמויות לפי מה שנכון אצלכם. משמרת שמסתיימת אחרי חצות — פשוט שעת סיום קטנה משעת ההתחלה."
    ),
    ...rows,
    btn("se-ghost se-add", "+ הוספת משמרת", () => {
      const last = w.shifts[w.shifts.length - 1];
      const st = last ? last.end : "09:00";
      w.shifts.push({
        label: "משמרת " + (w.shifts.length + 1),
        kind: kindForStart(st),
        start: st,
        end: toHM(toMin(st) + 8 * 60),
        headcount: w.headcount || 1,
        weHeadcount: "",
      });
      w.shiftsTouched = true;
      render();
    }),
  ];
}

function stepSpecial(w) {
  const out = [
    q(
      "יש ימים שבהם סוגרים מוקדם יותר?",
      "למשל שישי עד 14:00. משמרות שמתחילות אחרי שעת הסגירה לא יופיעו באותו יום, ומשמרת שנמשכת אחריה תסתיים בשעת הסגירה."
    ),
  ];
  w.days.forEach((dow) => {
    const on = w.shortDays[dow] != null;
    out.push(
      e("div", { class: "ob-special" }, [
        e(
          "button",
          {
            type: "button",
            class: "mc-switch" + (on ? " on" : ""),
            role: "switch",
            "aria-checked": String(on),
            onclick: () => {
              if (on) delete w.shortDays[dow];
              else w.shortDays[dow] = "14:00";
              render();
            },
          },
          e("span", { class: "mc-knob" })
        ),
        e("span", { class: "ob-special-d" }, DAY_NAMES[dow]),
        on
          ? e("label", { class: "se-field ob-inline" }, [
              e("span", "סוגר ב-"),
              timeIn(w.shortDays[dow], (v) => (w.shortDays[dow] = v)),
            ])
          : null,
      ])
    );
  });
  return out;
}

function stepStations(w) {
  const br = w.stKind === "branch";
  const one = br ? "סניף" : "עמדה";
  const out = [
    q(
      "יש לכם כמה סניפים או כמה עמדות שצריך לשבץ בנפרד?",
      w.suggestStations ? "בתחום שלכם זה נפוץ — אבל לא חובה." : "לא חובה. אפשר להוסיף גם בהמשך."
    ),
    e("div", { class: "ob-row3" }, [
      choice(!w.stationsOn, "לא, מקום אחד", null, () => {
        w.stationsOn = false;
        render();
      }),
      choice(w.stationsOn && br, "כמה סניפים", "למשל כמה חנויות", () => {
        w.stationsOn = true;
        w.stKind = "branch";
        render();
      }),
      choice(w.stationsOn && !br, "כמה עמדות", "באותו מקום", () => {
        w.stationsOn = true;
        w.stKind = "station";
        render();
      }),
    ]),
  ];
  if (w.stationsOn) {
    out.push(
      e(
        "div",
        { class: "se-hint" },
        br
          ? "לכל סניף יהיו המשמרות מהשלב הקודם (אפשר לשנות אחר כך). אפשר לשים מנהל לכל סניף, ועובד יכול לעבוד בכמה סניפים."
          : "לכל עמדה יהיו המשמרות מהשלב הקודם. אפשר לתת שם אחר שהעובדים יראו, אם השם האמיתי רגיש."
      )
    );
    w.stations.forEach((st, i) =>
      out.push(
        e("div", { class: "se-st-row" }, [
          e("input", {
            class: "fi no-tr",
            value: st.name,
            placeholder: "שם ה" + one,
            maxlength: "40",
            oninput: (ev) => (st.name = ev.target.value),
          }),
          br
            ? e("span")
            : e("input", {
                class: "fi no-tr",
                value: st.display,
                placeholder: "שם לעובדים (לא חובה)",
                maxlength: "40",
                oninput: (ev) => (st.display = ev.target.value),
              }),
          w.stations.length > 1
            ? btn("se-icon se-del", "🗑️", () => {
                w.stations.splice(i, 1);
                render();
              })
            : e("span"),
        ])
      )
    );
    out.push(
      btn("se-ghost se-add", br ? "+ סניף נוסף" : "+ עמדה נוספת", () => {
        w.stations.push({ name: "", display: "" });
        render();
      })
    );
  }

  // Job roles
  out.push(
    e("div", { style: "height:14px" }),
    q(
      "יש לכם כמה סוגי עובדים באותה משמרת?",
      "למשל מאבטחים ובודקים, אחיות וכוח עזר, טבחים ומלצרים."
    ),
    e("div", { class: "ob-row2" }, [
      choice(!w.rolesOn, "לא, כולם עושים אותו דבר", null, () => {
        w.rolesOn = false;
        render();
      }),
      choice(w.rolesOn, "כן, יש תפקידים", null, () => {
        w.rolesOn = true;
        render();
      }),
    ])
  );
  if (w.rolesOn) {
    out.push(
      e(
        "div",
        { class: "se-hint" },
        "כתבו את התפקידים. אחרי הפתיחה מסמנים לכל עובד את התפקידים שלו, ובהגדרות המשמרות קובעים כמה צריך מכל תפקיד."
      )
    );
    w.roles.forEach((r, i) =>
      out.push(
        e("div", { class: "se-st-row" }, [
          e("input", {
            class: "fi no-tr",
            value: r.name,
            placeholder: i === 0 ? "למשל: מאבטח" : i === 1 ? "למשל: בודק" : "שם התפקיד",
            maxlength: "40",
            oninput: (ev) => (r.name = ev.target.value),
          }),
          w.roles.length > 1
            ? btn("se-icon se-del", "🗑️", () => {
                w.roles.splice(i, 1);
                render();
              })
            : e("span"),
        ])
      )
    );
    out.push(
      btn("se-ghost se-add", "+ תפקיד נוסף", () => {
        w.roles.push({ name: "" });
        render();
      })
    );
  }
  return out;
}

function stepRules(w) {
  const r = w.rules;
  return [
    q("כמה משמרות בשבוע לעובד, לכל היותר?", "אפשר לשנות לכל עובד בנפרד."),
    numIn(r.maxShifts, (v) => (r.maxShifts = v || 5), 1, 14),
    q("כמה שעות מנוחה לפחות בין משמרות?", "השיבוץ האוטומטי לא ישבץ עם פחות מזה."),
    numIn(r.minRest, (v) => (r.minRest = v === "" ? 0 : v), 0, 24),
    q("מותר לעבוד שתי משמרות באותו יום?"),
    e("div", { class: "ob-row2" }, [
      choice(r.oneShift, "לא — משמרת אחת ביום", null, () => {
        r.oneShift = true;
        render();
      }),
      choice(!r.oneShift, "כן — כפולה מותרת", "רק כשהשעות לא חופפות", () => {
        r.oneShift = false;
        render();
      }),
    ]),
  ];
}

function stepBlocks(w) {
  const out = [
    q(
      "עובדים מגישים מראש מתי הם לא יכולים לעבוד.",
      "עד מתי צריך להגיש לשבוע הבא? אחרי המועד ההגשה ננעלת."
    ),
    e("div", { class: "ob-row2" }, [
      choice(w.deadlineOn, "יש מועד אחרון", null, () => {
        w.deadlineOn = true;
        render();
      }),
      choice(!w.deadlineOn, "בלי מועד אחרון", null, () => {
        w.deadlineOn = false;
        render();
      }),
    ]),
  ];
  if (w.deadlineOn) {
    out.push(
      e("div", { class: "ob-row2" }, [
        e("label", { class: "se-field" }, [
          e("span", "יום"),
          e(
            "select",
            { class: "fi", onchange: (ev) => (w.deadlineDay = +ev.target.value) },
            DAY_NAMES.map((n, i) =>
              e(
                "option",
                { value: String(i), selected: w.deadlineDay === i ? "selected" : null },
                n
              )
            )
          ),
        ]),
        e("label", { class: "se-field" }, [
          e("span", "שעה"),
          timeIn(w.deadlineTime, (v) => (w.deadlineTime = v)),
        ]),
      ])
    );
  }
  return out;
}

// What will actually be created, per weekday.
function plan(w) {
  return w.shifts.map((s) => {
    const days = [];
    const overrides = {};
    w.days.forEach((dow) => {
      const close = w.shortDays[dow];
      const st = toMin(s.start);
      let en = toMin(s.end);
      const overnight = en <= st;
      if (close != null) {
        const c = toMin(close);
        if (st >= c) return; // starts after closing — not on this day
        if (!overnight && en > c) en = c;
        if (overnight) en = c; // an overnight shift ends at closing on a short day
        if (en !== toMin(s.end)) overrides[dow] = { end: close };
      }
      days.push(dow);
      if (w.weekend.includes(dow) && s.weHeadcount !== "" && s.weHeadcount != null)
        (overrides[dow] ||= {}).headcount = s.weHeadcount;
    });
    return { ...s, days, overrides };
  });
}

function stepSummary(w) {
  const p = plan(w);
  const dayList = (ds) => ds.map((d) => DAY_SHORT[d]).join(" ");
  const lines = [
    ["שם", w.name || "—"],
    ["ימי פעילות", dayList(w.days)],
    ["סופ״ש", w.weekend.length ? dayList(w.weekend) : "אין"],
    [
      w.stKind === "branch" ? "סניפים" : "עמדות",
      w.stationsOn
        ? w.stations
            .map((s) => s.name)
            .filter(Boolean)
            .join(", ")
        : "סידור אחד",
    ],
    [
      "תפקידים",
      w.rolesOn
        ? w.roles
            .map((r) => r.name.trim())
            .filter(Boolean)
            .join(", ")
        : "אין",
    ],
    ["מקסימום משמרות לעובד", String(w.rules.maxShifts)],
    ["מנוחה מינימלית", w.rules.minRest + " שעות"],
    ["כפולה ביום", w.rules.oneShift ? "לא" : "כן"],
    ["מועד הגשת חסימות", w.deadlineOn ? DAY_NAMES[w.deadlineDay] + " " + w.deadlineTime : "ללא"],
  ];
  return [
    e(
      "div",
      { class: "ob-sum" },
      lines.map(([k, v]) =>
        e("div", { class: "ob-sum-r" }, [e("span", k), e("b", { class: "no-tr" }, v)])
      )
    ),
    q("המשמרות"),
    ...p.map((s) =>
      e("div", { class: "ob-sum-shift" }, [
        e("span", { class: "ob-dot", style: "background:" + COLORS[s.kind] }),
        e("b", { class: "no-tr" }, s.label),
        e("span", { style: "direction:ltr" }, s.start + "–" + s.end),
        e("span", "× " + s.headcount),
        e("span", { class: "se-hint" }, dayList(s.days)),
        Object.keys(s.overrides).length
          ? e(
              "span",
              { class: "se-hint" },
              Object.entries(s.overrides)
                .map(
                  ([d, o]) =>
                    DAY_SHORT[d] +
                    (o.end ? " עד " + o.end : "") +
                    (o.headcount != null ? " ×" + o.headcount : "")
                )
                .join(" · ")
            )
          : null,
      ])
    ),
    e(
      "div",
      { class: "se-hint", style: "margin-top:10px" },
      "הכל ניתן לשינוי אחר כך בהגדרות ← משמרות ושעות."
    ),
  ];
}

function validate(w, step) {
  const id = STEPS[step].id;
  if (id === "type" && !w.name.trim()) return "כתבו את שם העסק";
  if (id === "days" && !w.days.length) return "בחרו לפחות יום אחד";
  if (id === "shifts") {
    if (!w.shifts.length) return "צריך לפחות משמרת אחת";
    for (const s of w.shifts) {
      if (!s.label.trim()) return "לכל משמרת צריך שם";
      if (!s.start || !s.end || s.start === s.end) return "שעות לא תקינות ב" + s.label;
      if (!(s.headcount >= 1)) return "כמות עובדים לא תקינה ב" + s.label;
    }
    const names = w.shifts.map((s) => s.label.trim());
    if (new Set(names).size !== names.length) return "יש שתי משמרות עם אותו שם";
  }
  if (id === "stations" && w.stationsOn && !w.stations.some((s) => s.name.trim()))
    return w.stKind === "branch" ? "כתבו שם לפחות לסניף אחד" : "כתבו שם לפחות לעמדה אחת";
  if (id === "stations" && w.rolesOn && w.roles.filter((r) => r.name.trim()).length < 2)
    return "כתבו לפחות שני תפקידים, או בחרו ״לא״";
  return null;
}

const newKey = () => "s" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

async function create() {
  const w = W();
  if (w.saving) return;
  w.saving = true;
  render();
  const bizId = S.profile.business_id;
  const fail = (er) => {
    w.saving = false;
    toast("השמירה נכשלה — " + friendlyError(er), "err");
    render();
  };
  try {
    // Anything from an earlier attempt goes inactive (never deleted).
    await sb.from("shift_types").update({ active: false }).eq("business_id", bizId);
    await sb.from("stations").update({ active: false }).eq("business_id", bizId);

    const stations = w.stationsOn ? w.stations.filter((s) => s.name.trim()) : [null];
    const p = plan(w);
    const groups = p.map(() => newKey()); // one group per shift, shared across stations
    let sort = 0;
    for (let si = 0; si < stations.length; si++) {
      const st = stations[si];
      let stationId = null;
      if (st) {
        const { data, error } = await sb
          .from("stations")
          .insert({
            business_id: bizId,
            name: st.name.trim(),
            display_name: st.display.trim() || null,
            sort_order: si,
          })
          .select("id")
          .single();
        if (error) return fail(error);
        stationId = data.id;
      }
      for (let i = 0; i < p.length; i++) {
        const s = p[i];
        const key = si === 0 ? groups[i] : newKey();
        const { data, error } = await sb
          .from("shift_types")
          .insert({
            business_id: bizId,
            station_id: stationId,
            key,
            label: s.label.trim(),
            kind: s.kind,
            block_group: groups[i],
            start_time: s.start,
            end_time: s.end,
            days: s.days,
            headcount: s.headcount,
            color: COLORS[s.kind] || COLORS.other,
            sort_order: sort++,
          })
          .select("id")
          .single();
        if (error) return fail(error);
        const ov = Object.entries(s.overrides).map(([dow, o]) => ({
          shift_type_id: data.id,
          dow: +dow,
          start_time: null,
          end_time: o.end || null,
          headcount: o.headcount ?? null,
        }));
        if (ov.length) {
          const { error: oErr } = await sb.from("shift_type_day_overrides").upsert(ov, {
            onConflict: "shift_type_id,dow",
          });
          if (oErr) return fail(oErr);
        }
      }
    }

    // Job roles (only new names; an earlier attempt's roles are reused).
    if (w.rolesOn) {
      const { data: existing } = await sb
        .from("job_roles")
        .select("name")
        .eq("business_id", bizId)
        .eq("active", true);
      const have = new Set((existing || []).map((r) => r.name));
      const PAL = ["#3B82F6", "#F59E0B", "#10B981", "#EC4899", "#8B5CF6", "#14B8A6"];
      const rows = w.roles
        .map((r) => r.name.trim())
        .filter((n, i, a) => n && a.indexOf(n) === i && !have.has(n))
        .map((name, i) => ({
          business_id: bizId,
          name,
          color: PAL[(have.size + i) % PAL.length],
          sort_order: have.size + i,
        }));
      if (rows.length) {
        const { error: rErr } = await sb.from("job_roles").insert(rows);
        if (rErr) return fail(rErr);
      }
    }

    const patch = {
      name: w.name.trim(),
      work_days: [...w.days].sort(),
      weekend_days: w.weekend.filter((d) => w.days.includes(d)).sort(),
      stations_enabled: w.stationsOn,
      stations_kind: w.stKind,
      rules: {
        min_rest_hours: w.rules.minRest,
        one_shift_per_day: w.rules.oneShift,
        max_shifts_per_week: w.rules.maxShifts,
      },
      deadline_day: w.deadlineOn ? w.deadlineDay : null,
      deadline_time: w.deadlineOn ? w.deadlineTime : null,
      // Optional features: qualifications only for control-room style
      // businesses; the owner can change it later in Settings → תכונות.
      enabled_features: {
        ...(S.business.enabled_features || {}),
        qualifications: !!INDUSTRIES.find((i) => i.id === w.industry)?.quals,
        job_roles: !!w.rolesOn,
      },
      config_version: 2,
      onboarded_at: new Date().toISOString(),
    };
    const { error: bErr } = await sb.from("businesses").update(patch).eq("id", bizId);
    if (bErr) return fail(bErr);
    Object.assign(S.business, patch);
    await loadShiftConfig(sb, S.business);
    invalidateMemo();
    logAction("business_onboarded", {
      industry: w.industry,
      shifts: p.length,
      stations: stations.length,
    });
    S.ob = null;
    S.view = "home";
    toast("העסק מוכן ✓ עכשיו אפשר להזמין עובדים");
    render();
  } catch (err) {
    fail(err);
  }
}

export function needsOnboarding() {
  return !!S.business && !S.business.onboarded_at && S.business.owner_id === S.user?.id;
}

export function viewSetupPending() {
  return e("div", { class: "ob-wrap" }, [
    e("div", { class: "ob-top" }, [
      e("div", { class: "ob-brand no-tr" }, "משמרת"),
      btn("se-ghost ob-logout", "יציאה", handleLogout),
    ]),
    e("div", { class: "ob-card card", style: "text-align:center" }, [
      e("div", { style: "font-size:40px;margin:8px 0" }, "🛠️"),
      e("h2", { class: "ob-title" }, "העסק עוד בהקמה"),
      e(
        "div",
        { class: "se-hint", style: "font-size:13px" },
        "המנהל הראשי משלים את הגדרת המשמרות. נסו שוב בעוד כמה דקות."
      ),
      btn("btn-add", "רענון", () => location.reload(), { style: "margin-top:16px" }),
    ]),
  ]);
}

export function viewOnboarding() {
  const w = W();
  const step = STEPS[w.step];
  const body = {
    type: stepType,
    days: stepDays,
    hours: stepHours,
    shifts: stepShifts,
    special: stepSpecial,
    stations: stepStations,
    rules: stepRules,
    blocks: stepBlocks,
    summary: stepSummary,
  }[step.id](w);
  const last = w.step === STEPS.length - 1;
  return e("div", { class: "ob-wrap" }, [
    e("div", { class: "ob-top" }, [
      e("div", { class: "ob-brand no-tr" }, "משמרת"),
      btn("se-ghost ob-logout", "יציאה", handleLogout),
    ]),
    e("div", { class: "ob-card card" }, [
      e("div", { class: "ob-progress" }, [
        e("div", {
          class: "ob-progress-bar",
          style: `width:${((w.step + 1) / STEPS.length) * 100}%`,
        }),
      ]),
      e("div", { class: "ob-stepno" }, "שלב " + (w.step + 1) + " מתוך " + STEPS.length),
      e("h2", { class: "ob-title" }, step.title),
      e("div", { class: "ob-body" }, body),
      e("div", { class: "ob-actions" }, [
        w.step > 0
          ? btn("se-ghost", "→ חזרה", () => {
              w.step--;
              render();
            })
          : e("span"),
        last
          ? btn("btn-add", w.saving ? "יוצר…" : "✓ צור את העסק", create, {
              disabled: w.saving ? "disabled" : null,
            })
          : btn("btn-add", "המשך ←", () => {
              const err = validate(w, w.step);
              if (err) return toast(err, "err");
              w.step++;
              render();
            }),
      ]),
    ]),
  ]);
}
