// shift-editor.js — the "משמרות ושעות" settings card for config_version 2
// businesses. Edits a draft of shift_types + shift_type_day_overrides and the
// business's work/weekend days, then saves everything in one go.
//
// Never deletes rows: a removed shift is set active=false (old assignments keep
// their key), and a cleared per-day override is written back as NULLs.

"use strict";

import { S } from "./state.js";
import { sb } from "./sb.js";
import { e, div, btn, toast, friendlyError, uiConfirm } from "./utils.js";
import { render } from "./main.js";
import { logAction } from "./audit.js";
import { invalidateMemo } from "./memo.js";
import { getShiftRows, loadShiftConfig, JOB_ROLES, rolesEnabled } from "./shift-config.js";

// "עמדה" or "סניף" — the business chooses what its groups are called.
const W = (d, plural = false) =>
  d.stKind === "branch" ? (plural ? "סניפים" : "סניף") : plural ? "עמדות" : "עמדה";

const DAY_SHORT = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳", "ו׳", "ש׳"];
const DAY_NAMES = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
const KINDS = [
  { id: "morning", label: "בוקר" },
  { id: "evening", label: "ערב / צהריים" },
  { id: "night", label: "לילה" },
  { id: "other", label: "אחר" },
];
const PALETTE = ["#F59E0B", "#10B981", "#6366F1", "#F97316", "#3B82F6", "#EC4899", "#14B8A6"];
const hhmm = (t) => (t ? String(t).slice(0, 5) : "");
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function newKey() {
  return "s" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

// Build the draft from the last loaded rows.
function freshDraft() {
  const rows = getShiftRows() || { types: [], overrides: [] };
  const ov = {};
  rows.overrides.forEach((o) => {
    (ov[o.shift_type_id] ||= {})[o.dow] = {
      start: hhmm(o.start_time),
      end: hhmm(o.end_time),
      headcount: o.headcount ?? "",
    };
  });
  const shifts = rows.types
    .filter((t) => t.active !== false)
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    .map((t) => ({
      id: t.id,
      key: t.key,
      label: t.label,
      kind: t.kind || "other",
      group: t.block_group || t.key,
      start: hhmm(t.start_time),
      end: hhmm(t.end_time),
      headcount: t.headcount ?? 1,
      color: t.color || PALETTE[0],
      days: [...(t.days || [0, 1, 2, 3, 4, 5, 6])],
      overrides: ov[t.id] || {},
      stationId: t.station_id || null,
      roleCounts: { ...(t.role_counts || {}) },
      open: false,
    }));
  const stations = (rows.stations || [])
    .filter((x) => x.active !== false)
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    .map((x) => ({
      id: x.id,
      name: x.name || "",
      display: x.display_name && x.display_name !== x.name ? x.display_name : "",
      color: x.color || null,
    }));
  return {
    workDays: [...(S.business?.work_days || [0, 1, 2, 3, 4, 5, 6])],
    weekendDays: [...(S.business?.weekend_days || [])],
    stationsOn: !!S.business?.stations_enabled,
    stKind: S.business?.stations_kind === "branch" ? "branch" : "station",
    stations,
    removedStations: [],
    shifts,
    removed: [], // ids of existing shift types to deactivate
    dirty: false,
  };
}

const D = () => (S.shiftEditor ||= freshDraft());
const touch = () => {
  D().dirty = true;
};

function dayChips(selected, enabled, onToggle) {
  return e(
    "div",
    { class: "se-days" },
    DAY_SHORT.map((lbl, dow) => {
      const on = selected.includes(dow);
      const can = enabled ? enabled.includes(dow) : true;
      return e(
        "button",
        {
          type: "button",
          class: "se-day" + (on ? " on" : ""),
          disabled: can ? null : "disabled",
          title: DAY_NAMES[dow],
          "aria-pressed": String(on),
          onclick: () => {
            onToggle(dow, !on);
            touch();
            render();
          },
        },
        lbl
      );
    })
  );
}

const field = (label, input) => e("label", { class: "se-field" }, [e("span", label), input]);

function timeInput(val, onSet) {
  return e("input", {
    class: "fi",
    type: "time",
    value: val || "",
    oninput: (ev) => {
      onSet(ev.target.value);
      touch();
    },
  });
}

const stLabel = (d, sid) => {
  const st = d.stations.find((x) => x.id === sid);
  return st ? st.name || W(d) + " ללא שם" : "";
};

function shiftRow(sh, idx, d) {
  const standalone = d.shifts.filter((o) => o !== sh && o.group === o.key);
  const row = e("div", { class: "se-shift", style: "--sc:" + sh.color });

  // Header: color, name, move/remove
  row.appendChild(
    e("div", { class: "se-head" }, [
      e("input", {
        type: "color",
        class: "se-color",
        value: sh.color,
        "aria-label": "צבע",
        oninput: (ev) => {
          sh.color = ev.target.value;
          touch();
        },
      }),
      e("input", {
        class: "fi se-name no-tr",
        value: sh.label,
        placeholder: "שם המשמרת",
        maxlength: "24",
        oninput: (ev) => {
          sh.label = ev.target.value;
          touch();
        },
      }),
      btn("se-icon", "↑", () => move(idx, -1), {
        title: "הזז למעלה",
        disabled: idx === 0 ? "disabled" : null,
      }),
      btn("se-icon", "↓", () => move(idx, 1), {
        title: "הזז למטה",
        disabled: idx === d.shifts.length - 1 ? "disabled" : null,
      }),
      btn("se-icon se-del", "🗑️", () => removeShift(idx), { title: "הסר משמרת" }),
    ])
  );

  // Main fields
  row.appendChild(
    e("div", { class: "se-grid" }, [
      field(
        "התחלה",
        timeInput(sh.start, (v) => (sh.start = v))
      ),
      field(
        "סיום",
        timeInput(sh.end, (v) => (sh.end = v))
      ),
      field(
        "כמה עובדים",
        e("input", {
          class: "fi",
          type: "number",
          min: "0",
          max: "50",
          value: String(sh.headcount),
          oninput: (ev) => {
            sh.headcount = ev.target.value === "" ? "" : parseInt(ev.target.value, 10);
            touch();
          },
        })
      ),
      field(
        "סוג",
        e(
          "select",
          {
            class: "fi",
            onchange: (ev) => {
              sh.kind = ev.target.value;
              touch();
            },
          },
          KINDS.map((k) =>
            e("option", { value: k.id, selected: sh.kind === k.id ? "selected" : null }, k.label)
          )
        )
      ),
    ])
  );
  if (rolesEnabled()) {
    const sum = JOB_ROLES.reduce((a, r) => a + (+sh.roleCounts[r.id] || 0), 0);
    row.appendChild(
      e("div", { class: "se-roles" }, [
        e("div", { class: "se-sub", style: "margin:0" }, "מינימום לכל תפקיד"),
        e(
          "div",
          { class: "se-roles-grid" },
          JOB_ROLES.map((r) =>
            e("label", { class: "se-role", style: "--rc:" + r.color }, [
              e("span", { class: "no-tr" }, r.name),
              e("input", {
                class: "fi",
                type: "number",
                min: "0",
                max: "50",
                placeholder: "0",
                value: sh.roleCounts[r.id] ? String(sh.roleCounts[r.id]) : "",
                oninput: (ev) => {
                  const n = parseInt(ev.target.value, 10);
                  if (n > 0) sh.roleCounts[r.id] = n;
                  else delete sh.roleCounts[r.id];
                  touch();
                },
              }),
            ])
          )
        ),
        e(
          "div",
          { class: "se-hint" },
          !sum
            ? "בלי מינימום — כל אחד יכול למלא את המשמרת"
            : sum > (+sh.headcount || 0)
              ? "סה״כ במשמרת: " + sum + " (סכום התפקידים גבוה מ״כמה עובדים״)"
              : sum === (+sh.headcount || 0)
                ? "כל המקומות במשמרת מחולקים לתפקידים"
                : "עוד " + ((+sh.headcount || 0) - sum) + " מקומות פתוחים לכל תפקיד"
        ),
      ])
    );
  }

  row.appendChild(
    field(
      "חסימות והוגנות",
      e(
        "select",
        {
          class: "fi",
          onchange: (ev) => {
            sh.group = ev.target.value;
            touch();
          },
        },
        [
          e(
            "option",
            { value: sh.key, selected: sh.group === sh.key ? "selected" : null },
            "משמרת עצמאית"
          ),
          ...standalone.map((o) =>
            e(
              "option",
              { value: o.key, selected: sh.group === o.key ? "selected" : null },
              "יחד עם " +
                (d.stationsOn && o.stationId ? stLabel(d, o.stationId) + " · " : "") +
                (o.label || "…") +
                " (חופפת)"
            )
          ),
        ]
      )
    )
  );

  if (d.stationsOn && d.stations.length) {
    row.appendChild(
      field(
        W(d),
        e(
          "select",
          {
            class: "fi no-tr",
            onchange: (ev) => {
              sh.stationId = ev.target.value || null;
              touch();
              render();
            },
          },
          [
            e(
              "option",
              { value: "", selected: !sh.stationId ? "selected" : null },
              "כל ה" + W(d, true)
            ),
            ...d.stations.map((st) =>
              e(
                "option",
                { value: st.id, selected: sh.stationId === st.id ? "selected" : null },
                st.name || W(d) + " ללא שם"
              )
            ),
          ]
        )
      )
    );
  }

  // Days
  row.appendChild(e("div", { class: "se-sub" }, "באילו ימים"));
  row.appendChild(
    dayChips(sh.days, d.workDays, (dow, on) => {
      sh.days = on ? [...sh.days, dow].sort() : sh.days.filter((x) => x !== dow);
    })
  );

  // Per-day hours
  const activeDays = sh.days.filter((dow) => d.workDays.includes(dow));
  const nOv = activeDays.filter((dow) => {
    const o = sh.overrides[dow];
    return o && (o.start || o.end || o.headcount !== "");
  }).length;
  row.appendChild(
    btn(
      "se-link",
      (sh.open ? "▾ " : "▸ ") + "שעות שונות לפי יום" + (nOv ? " (" + nOv + ")" : ""),
      () => {
        sh.open = !sh.open;
        render();
      }
    )
  );
  if (sh.open) {
    const tbl = e("div", { class: "se-perday" }, [
      e("div", { class: "se-perday-h" }, [
        e("span", "יום"),
        e("span", "התחלה"),
        e("span", "סיום"),
        e("span", "עובדים"),
      ]),
    ]);
    activeDays.forEach((dow) => {
      const o = (sh.overrides[dow] ||= { start: "", end: "", headcount: "" });
      tbl.appendChild(
        e("div", { class: "se-perday-r" }, [
          e("span", DAY_NAMES[dow]),
          timeInput(o.start, (v) => (o.start = v)),
          timeInput(o.end, (v) => (o.end = v)),
          e("input", {
            class: "fi",
            type: "number",
            min: "0",
            max: "50",
            placeholder: String(sh.headcount),
            value: o.headcount === "" ? "" : String(o.headcount),
            oninput: (ev) => {
              o.headcount = ev.target.value === "" ? "" : parseInt(ev.target.value, 10);
              touch();
            },
          }),
        ])
      );
    });
    tbl.appendChild(e("div", { class: "se-hint" }, "ריק = כמו ברירת המחדל של המשמרת"));
    row.appendChild(tbl);
  }
  return row;
}

function move(idx, dir) {
  const d = D();
  const j = idx + dir;
  if (j < 0 || j >= d.shifts.length) return;
  [d.shifts[idx], d.shifts[j]] = [d.shifts[j], d.shifts[idx]];
  touch();
  render();
}

async function removeShift(idx) {
  const d = D();
  const sh = d.shifts[idx];
  if (d.shifts.length <= 1) return toast("צריך לפחות משמרת אחת", "err");
  const ok = await uiConfirm({
    title: "להסיר את " + (sh.label || "המשמרת") + "?",
    message: "המשמרת לא תופיע יותר בסידור. שיבוצים קודמים נשמרים בהיסטוריה.",
    tone: "warn",
    okLabel: "הסר",
  });
  if (!ok) return;
  if (sh.id) d.removed.push(sh.id);
  d.shifts.splice(idx, 1);
  // Shifts that were grouped with it become standalone.
  d.shifts.forEach((o) => {
    if (o.group === sh.key) o.group = o.key;
  });
  touch();
  render();
}

function addShift(stationId = null) {
  const d = D();
  const key = newKey();
  d.shifts.push({
    stationId,
    id: null,
    key,
    label: "",
    kind: "other",
    group: key,
    start: "09:00",
    end: "17:00",
    headcount: 1,
    color: PALETTE[d.shifts.length % PALETTE.length],
    days: [...d.workDays],
    overrides: {},
    roleCounts: {},
    open: false,
  });
  touch();
  render();
}

function validate(d) {
  if (!d.workDays.length) return "בחר לפחות יום עבודה אחד";
  if (!d.shifts.length) return "צריך לפחות משמרת אחת";
  for (const sh of d.shifts) {
    const name = sh.label.trim() || "משמרת ללא שם";
    if (!sh.label.trim()) return "לכל משמרת צריך שם";
    if (!TIME_RE.test(sh.start) || !TIME_RE.test(sh.end)) return "שעות לא תקינות ב" + name;
    if (sh.start === sh.end) return "שעת התחלה וסיום זהות ב" + name;
    if (!(sh.headcount >= 0)) return "כמות עובדים לא תקינה ב" + name;
    if (!sh.days.some((x) => d.workDays.includes(x))) return name + " לא רצה באף יום עבודה";
    for (const [dow, o] of Object.entries(sh.overrides)) {
      if ((o.start && !TIME_RE.test(o.start)) || (o.end && !TIME_RE.test(o.end)))
        return "שעות לא תקינות ב" + name + " ביום " + DAY_NAMES[dow];
    }
  }
  if (d.stationsOn) {
    if (!d.stations.length)
      return d.stKind === "branch"
        ? "הוסף לפחות סניף אחד, או כבה את הסניפים"
        : "הוסף לפחות עמדה אחת, או כבה את העמדות";
    if (d.stations.some((st) => !st.name.trim())) return "לכל " + W(d) + " צריך שם";
  }
  // Same name is fine in different stations.
  const names = d.shifts.map(
    (s) => (d.stationsOn ? (s.stationId || "") + "|" : "") + s.label.trim()
  );
  if (new Set(names).size !== names.length) return "יש שתי משמרות עם אותו שם";
  return null;
}

async function save() {
  const d = D();
  const err = validate(d);
  if (err) return toast(err, "err");
  const bizId = S.profile.business_id;
  const fail = (er) => {
    toast("שמירה נכשלה — " + friendlyError(er), "err");
    return false;
  };

  const workDays = [...d.workDays].sort();
  const weekendDays = d.weekendDays.filter((x) => workDays.includes(x)).sort();
  const stationsOn = d.stationsOn && d.stations.length > 0;
  const { error: bErr } = await sb
    .from("businesses")
    .update({
      work_days: workDays,
      weekend_days: weekendDays,
      stations_enabled: stationsOn,
      stations_kind: d.stKind,
    })
    .eq("id", bizId);
  if (bErr) return fail(bErr);
  S.business.stations_kind = d.stKind;
  S.business.work_days = workDays;
  S.business.weekend_days = weekendDays;
  S.business.stations_enabled = stationsOn;

  // Stations (new → insert; temp ids are swapped for real ones on the shifts).
  for (let i = 0; i < d.stations.length; i++) {
    const st = d.stations[i];
    const row = {
      name: st.name.trim(),
      display_name: st.display.trim() || null,
      sort_order: i,
      active: true,
    };
    if (st.id && !String(st.id).startsWith("new:")) {
      const { error } = await sb.from("stations").update(row).eq("id", st.id);
      if (error) return fail(error);
    } else {
      const tmp = st.id;
      const { data, error } = await sb
        .from("stations")
        .insert({ ...row, business_id: bizId })
        .select("id")
        .single();
      if (error) return fail(error);
      st.id = data.id;
      d.shifts.forEach((sh) => {
        if (sh.stationId === tmp) sh.stationId = data.id;
      });
    }
  }
  for (const id of d.removedStations) {
    const { error } = await sb.from("stations").update({ active: false }).eq("id", id);
    if (error) return fail(error);
  }

  // Shift types (existing → update, new → insert)
  for (let i = 0; i < d.shifts.length; i++) {
    const sh = d.shifts[i];
    const row = {
      label: sh.label.trim(),
      kind: sh.kind,
      block_group: sh.group || sh.key,
      start_time: sh.start,
      end_time: sh.end,
      days: [...sh.days].sort(),
      headcount: sh.headcount,
      color: sh.color,
      sort_order: i,
      active: true,
      station_id: stationsOn ? sh.stationId || null : null,
    };
    // Role minimums only when the feature is on (so turning it off keeps them).
    if (rolesEnabled()) {
      const rc = {};
      JOB_ROLES.forEach((r) => {
        if (+sh.roleCounts?.[r.id] > 0) rc[r.id] = +sh.roleCounts[r.id];
      });
      row.role_counts = Object.keys(rc).length ? rc : null;
    }
    if (sh.id) {
      const { error } = await sb.from("shift_types").update(row).eq("id", sh.id);
      if (error) return fail(error);
    } else {
      const { data, error } = await sb
        .from("shift_types")
        .insert({ ...row, business_id: bizId, key: sh.key })
        .select("id")
        .single();
      if (error) return fail(error);
      sh.id = data.id;
    }
  }
  for (const id of d.removed) {
    const { error } = await sb.from("shift_types").update({ active: false }).eq("id", id);
    if (error) return fail(error);
  }

  // Per-day overrides: write every day that has (or had) a row; cleared = NULLs.
  const before = {};
  (getShiftRows()?.overrides || []).forEach((o) => (before[o.shift_type_id + "|" + o.dow] = true));
  const ovRows = [];
  d.shifts.forEach((sh) => {
    for (let dow = 0; dow < 7; dow++) {
      const o = sh.overrides[dow];
      const has = o && (o.start || o.end || o.headcount !== "");
      if (!has && !before[sh.id + "|" + dow]) continue;
      ovRows.push({
        shift_type_id: sh.id,
        dow,
        start_time: has && o.start ? o.start : null,
        end_time: has && o.end ? o.end : null,
        headcount: has && o.headcount !== "" ? o.headcount : null,
      });
    }
  });
  if (ovRows.length) {
    const { error } = await sb
      .from("shift_type_day_overrides")
      .upsert(ovRows, { onConflict: "shift_type_id,dow" });
    if (error) return fail(error);
  }

  await loadShiftConfig(sb, S.business);
  invalidateMemo();
  logAction("shift_config_updated", {
    shifts: d.shifts.map((s) => s.key),
    removed: d.removed.length,
    work_days: workDays,
    weekend_days: weekendDays,
  });
  S.shiftEditor = null;
  toast("המשמרות נשמרו ✓");
  render();
  return true;
}

// Copy every shift of one station into another. The copies share the source
// shifts' group, so a constraint like "can't do mornings" covers both.
function copyShifts(fromId, toId) {
  const d = D();
  const src = d.shifts.filter((sh) => sh.stationId === fromId);
  src.forEach((sh) => {
    const key = newKey();
    d.shifts.push({
      ...sh,
      id: null,
      key,
      stationId: toId,
      days: [...sh.days],
      overrides: JSON.parse(JSON.stringify(sh.overrides || {})),
      roleCounts: { ...(sh.roleCounts || {}) },
      group: sh.group || sh.key,
      open: false,
    });
  });
  touch();
  render();
}

function stationsSection(d) {
  const box = e("div", { class: "se-stations" });
  box.appendChild(
    e("div", { class: "se-st-toggle" }, [
      e("div", [
        e("div", { class: "se-sub", style: "margin:0" }, "עמדות או סניפים"),
        e(
          "div",
          { class: "se-hint" },
          "לעסק עם כמה עמדות או כמה סניפים: לכל אחד משמרות, עובדים ומנהל משלו. לא חובה — אפשר להשאיר כבוי."
        ),
      ]),
      e(
        "button",
        {
          type: "button",
          class: "mc-switch" + (d.stationsOn ? " on" : ""),
          role: "switch",
          "aria-checked": String(d.stationsOn),
          onclick: () => {
            d.stationsOn = !d.stationsOn;
            if (d.stationsOn && !d.stations.length)
              d.stations.push({ id: "new:" + newKey(), name: "", display: "", color: null });
            touch();
            render();
          },
        },
        e("span", { class: "mc-knob" })
      ),
    ])
  );
  if (!d.stationsOn) return box;
  box.appendChild(
    e(
      "div",
      { class: "se-kind" },
      [
        ["station", "עמדות", "כמה עמדות באותו מקום"],
        ["branch", "סניפים", "כמה חנויות / סניפים"],
      ].map(([k, l, h]) =>
        e(
          "button",
          {
            type: "button",
            class: "se-kind-b" + (d.stKind === k ? " on" : ""),
            onclick: () => {
              d.stKind = k;
              touch();
              render();
            },
          },
          [e("b", l), e("span", h)]
        )
      )
    )
  );
  d.stations.forEach((st, i) => {
    box.appendChild(
      e("div", { class: "se-st-row" }, [
        e("input", {
          class: "fi no-tr",
          value: st.name,
          placeholder: "שם ה" + W(d) + " (למנהלים)",
          maxlength: "40",
          oninput: (ev) => {
            st.name = ev.target.value;
            touch();
          },
        }),
        e("input", {
          class: "fi no-tr",
          value: st.display,
          placeholder: "שם שהעובדים רואים (לא חובה)",
          maxlength: "40",
          oninput: (ev) => {
            st.display = ev.target.value;
            touch();
          },
        }),
        btn(
          "se-icon se-del",
          "🗑️",
          async () => {
            const ok = await uiConfirm({
              title: "להסיר את ה" + W(d) + " " + (st.name || "") + "?",
              message: "המשמרות של ה" + W(d) + " יוסרו מהסידור. שיבוצים קודמים נשמרים בהיסטוריה.",
              tone: "warn",
              okLabel: "הסר",
            });
            if (!ok) return;
            if (!String(st.id).startsWith("new:")) d.removedStations.push(st.id);
            d.stations.splice(i, 1);
            d.shifts
              .filter((sh) => sh.stationId === st.id)
              .forEach((sh) => {
                if (sh.id) d.removed.push(sh.id);
              });
            d.shifts = d.shifts.filter((sh) => sh.stationId !== st.id);
            touch();
            render();
          },
          { title: "הסר " + W(d) }
        ),
      ])
    );
  });
  box.appendChild(
    e(
      "div",
      { class: "se-hint" },
      "השם האמיתי מוצג רק למנהלים. עובדים רואים את השם השני (ואם הוא ריק — את השם הרגיל)."
    )
  );
  box.appendChild(
    btn("se-ghost se-add", "+ הוספת " + W(d), () => {
      d.stations.push({ id: "new:" + newKey(), name: "", display: "", color: null });
      touch();
      render();
    })
  );
  return box;
}

export function shiftEditorCard() {
  const d = D();
  const card = div("card se-card", [e("div", { class: "card-title" }, "🕐 משמרות ושעות")]);
  card.dataset.settingsCat = "shifts";

  card.appendChild(e("div", { class: "se-sub" }, "ימי עבודה"));
  card.appendChild(
    dayChips(d.workDays, null, (dow, on) => {
      d.workDays = on ? [...d.workDays, dow].sort() : d.workDays.filter((x) => x !== dow);
      if (!on) d.weekendDays = d.weekendDays.filter((x) => x !== dow);
    })
  );
  card.appendChild(e("div", { class: "se-sub" }, "ימי סוף שבוע"));
  card.appendChild(
    e(
      "div",
      { class: "se-hint" },
      "משובצים ראשונים, מתחלקים בתורות בין העובדים, ויש להם מכסת חסימות נפרדת. אפשר להשאיר ריק."
    )
  );
  card.appendChild(
    dayChips(d.weekendDays, d.workDays, (dow, on) => {
      d.weekendDays = on ? [...d.weekendDays, dow].sort() : d.weekendDays.filter((x) => x !== dow);
    })
  );

  card.appendChild(stationsSection(d));

  card.appendChild(e("div", { class: "se-sub", style: "margin-top:16px" }, "משמרות"));
  if (d.stationsOn && d.stations.length) {
    // Grouped by station; shifts of all stations first.
    [null, ...d.stations.map((st) => st.id)].forEach((sid) => {
      const list = d.shifts
        .map((sh, i) => [sh, i])
        .filter(([sh]) => (sh.stationId || null) === sid);
      if (sid === null && !list.length) return;
      card.appendChild(
        e(
          "div",
          { class: "se-st-h no-tr" },
          sid ? stLabel(d, sid) || W(d) + " ללא שם" : "כל ה" + W(d, true)
        )
      );
      list.forEach(([sh, i]) => card.appendChild(shiftRow(sh, i, d)));
      if (sid) {
        const others = d.stations.filter(
          (st) => st.id !== sid && d.shifts.some((sh) => sh.stationId === st.id)
        );
        card.appendChild(
          e("div", { class: "se-st-actions" }, [
            btn("se-ghost", "+ משמרת ב" + (stLabel(d, sid) || W(d)), () => addShift(sid)),
            others.length
              ? e(
                  "select",
                  {
                    class: "fi no-tr",
                    onchange: (ev) => {
                      if (ev.target.value) copyShifts(ev.target.value, sid);
                    },
                  },
                  [
                    e("option", { value: "" }, "העתק משמרות מ…"),
                    ...others.map((st) => e("option", { value: st.id }, st.name || W(d))),
                  ]
                )
              : null,
          ])
        );
      }
    });
  } else {
    d.shifts.forEach((sh, i) => card.appendChild(shiftRow(sh, i, d)));
    card.appendChild(btn("se-ghost se-add", "+ הוספת משמרת", () => addShift()));
  }

  card.appendChild(
    e("div", { class: "se-actions" }, [
      btn("btn-add", "שמור משמרות", save),
      d.dirty
        ? btn("se-ghost", "בטל שינויים", () => {
            S.shiftEditor = null;
            render();
          })
        : null,
    ])
  );
  return card;
}
