// shift-config.js — loads a business's shift setup into the in-memory tables
// the rest of the app already uses (SHIFTS, DAY_SHIFT_OVERRIDES,
// WEEKEND_SHIFTS, SHIFT_BY_ID, SHIFT_LABELS, DAY_TABLE).
//
// Two sources:
//  • config_version 1 (legacy): the hardcoded SOC defaults in constants.js,
//    patched by businesses.shift_hours / businesses.shift_config.
//  • config_version 2: the shift_types + shift_type_day_overrides tables
//    (multi-tenant phase 1). Built into exactly the same shapes, so the
//    rest of the code does not need to know which source was used.
//
// If loading v2 fails for any reason we fall back to v1, so a bad config
// row can never leave a business without a schedule.

"use strict";

import {
  DAY_SHIFT_OVERRIDES,
  DAY_TABLE,
  SHIFTS,
  SHIFT_BY_ID,
  SHIFT_LABELS,
  WEEKEND_SHIFTS,
} from "./constants.js";

// key → { typeId, kind, blockGroup, headcount, days, dayHeadcount: {dow: n} }
export const SHIFT_META = {};
let _version = 1;
export const isConfigV2 = () => _version >= 2;

const hhmm = (t) => (t ? String(t).slice(0, 5) : t);
const refill = (arr, items) => {
  arr.length = 0;
  arr.push(...items);
  return arr;
};
const CACHE_KEY = (bizId) => "mm-shiftcfg-" + bizId;

// ── v1 ────────────────────────────────────────────────────────────────
export function applyLegacyConfig(business) {
  _version = 1;
  const savedHours = business?.shift_hours || {};
  const set = (obj, h) => {
    if (obj && h?.start) {
      obj.start = h.start;
      obj.end = h.end;
    }
  };
  set(SHIFTS[0], savedHours.morning);
  set(SHIFTS[1], savedHours.morning2);
  set(SHIFTS[2], savedHours.afternoon);
  set(SHIFTS[3], savedHours.night);
  // Legacy weMorning/weNight applied to Saturday only (WEEKEND_SHIFTS alias);
  // the newer per-day keys below win when set.
  set(WEEKEND_SHIFTS[0], savedHours.weMorning);
  set(WEEKEND_SHIFTS[1], savedHours.weNight);
  set(DAY_SHIFT_OVERRIDES[4]?.[0], savedHours.thuNight);
  set(DAY_SHIFT_OVERRIDES[5]?.[0], savedHours.friMorning);
  set(DAY_SHIFT_OVERRIDES[5]?.[1], savedHours.friNight);
  set(DAY_SHIFT_OVERRIDES[6]?.[0], savedHours.satMorning);
  set(DAY_SHIFT_OVERRIDES[6]?.[1], savedHours.satNight);

  // Per-business shift TYPE selection (super admin). Unset = unchanged.
  const baseShiftDefs = {};
  SHIFTS.forEach((s) => (baseShiftDefs[s.id] = { ...s }));
  const shiftCfg = business?.shift_config;
  if (shiftCfg && Array.isArray(shiftCfg.weekday_shifts) && shiftCfg.weekday_shifts.length > 0) {
    refill(SHIFTS, shiftCfg.weekday_shifts.map((id) => baseShiftDefs[id]).filter(Boolean));
    rebuildLookups();
  }
  if (shiftCfg && Array.isArray(shiftCfg.weekend_shifts) && shiftCfg.weekend_shifts.length > 0) {
    refill(WEEKEND_SHIFTS, shiftCfg.weekend_shifts.map((id) => baseShiftDefs[id]).filter(Boolean));
  }
}

function rebuildLookups() {
  Object.keys(SHIFT_BY_ID).forEach((k) => delete SHIFT_BY_ID[k]);
  Object.keys(SHIFT_LABELS).forEach((k) => delete SHIFT_LABELS[k]);
  SHIFTS.forEach((s) => {
    SHIFT_BY_ID[s.id] = s;
    SHIFT_LABELS[s.id] = s.label;
  });
}

// ── v2 ────────────────────────────────────────────────────────────────
// Pure: rows in, plain model out. Exported for the equivalence test.
export function buildShiftModel(types, overrides, business) {
  const active = (types || [])
    .filter((t) => t.active !== false)
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  const weekendDays = business?.weekend_days || [5, 6];
  const ovBy = {};
  (overrides || []).forEach((o) => {
    (ovBy[o.shift_type_id] ||= {})[o.dow] = o;
  });

  const shifts = active.map((t) => ({
    id: t.key,
    label: t.label,
    start: hhmm(t.start_time),
    end: hhmm(t.end_time),
    color: t.color,
  }));
  const meta = {};
  active.forEach((t) => {
    const dayHeadcount = {};
    Object.values(ovBy[t.id] || {}).forEach((o) => {
      if (o.headcount != null) dayHeadcount[o.dow] = o.headcount;
    });
    meta[t.key] = {
      typeId: t.id,
      kind: t.kind,
      blockGroup: t.block_group || t.key,
      headcount: t.headcount,
      days: t.days || [0, 1, 2, 3, 4, 5, 6],
      dayHeadcount,
    };
  });

  // days[dow] = [{ shiftIndex, own: bool, start, end }]
  //   own=false → the day uses the base SHIFTS object itself
  //   own=true  → a separate per-day object (weekend day, or hours override)
  const days = {};
  for (let dow = 0; dow < 7; dow++) {
    const isWe = weekendDays.includes(dow);
    days[dow] = [];
    active.forEach((t, i) => {
      if (!meta[t.key].days.includes(dow)) return;
      const o = ovBy[t.id]?.[dow];
      const hasHours = !!(o && (o.start_time || o.end_time));
      days[dow].push({
        shiftIndex: i,
        own: isWe || hasHours,
        start: hasHours && o.start_time ? hhmm(o.start_time) : shifts[i].start,
        end: hasHours && o.end_time ? hhmm(o.end_time) : shifts[i].end,
      });
    });
  }
  return { shifts, meta, days, weekendDays };
}

export function applyShiftModel(model) {
  _version = 2;
  refill(
    SHIFTS,
    model.shifts.map((s) => ({ ...s }))
  );
  rebuildLookups();
  Object.keys(SHIFT_META).forEach((k) => delete SHIFT_META[k]);
  Object.assign(SHIFT_META, model.meta);

  const lastWe = model.weekendDays.length ? Math.max(...model.weekendDays) : null;
  Object.keys(DAY_TABLE).forEach((k) => delete DAY_TABLE[k]);
  for (let dow = 0; dow < 7; dow++) {
    const list = model.days[dow].map((d) => {
      const base = SHIFTS[d.shiftIndex];
      return d.own ? { ...base, start: d.start, end: d.end } : base;
    });
    DAY_TABLE[dow] = list;
    const isWe = model.weekendDays.includes(dow);
    const ovList = isWe ? list : list.filter((o) => !SHIFTS.includes(o));
    // Keep array identity where it exists (WEEKEND_SHIFTS aliases [lastWe]).
    if (dow === lastWe) {
      DAY_SHIFT_OVERRIDES[dow] = refill(WEEKEND_SHIFTS, ovList);
    } else if (ovList.length || isWe) {
      DAY_SHIFT_OVERRIDES[dow] = DAY_SHIFT_OVERRIDES[dow]
        ? refill(DAY_SHIFT_OVERRIDES[dow], ovList)
        : ovList;
    } else {
      delete DAY_SHIFT_OVERRIDES[dow];
    }
  }
}

async function fetchRows(sb, businessId) {
  const { data: types, error: e1 } = await sb
    .from("shift_types")
    .select(
      "id,key,label,kind,block_group,start_time,end_time,days,headcount,color,sort_order,active,station_id"
    )
    .eq("business_id", businessId);
  if (e1) throw e1;
  if (!types?.length) throw new Error("no shift_types");
  const ids = types.map((t) => t.id);
  const { data: overrides, error: e2 } = await sb
    .from("shift_type_day_overrides")
    .select("shift_type_id,dow,start_time,end_time,headcount")
    .in("shift_type_id", ids);
  if (e2) throw e2;
  return { types, overrides: overrides || [] };
}

// Entry point from loadAll(). Returns the version actually applied.
export async function loadShiftConfig(sb, business) {
  if (!business || (business.config_version || 1) < 2) {
    applyLegacyConfig(business);
    return 1;
  }
  try {
    const rows = await fetchRows(sb, business.id);
    applyShiftModel(buildShiftModel(rows.types, rows.overrides, business));
    try {
      localStorage.setItem(CACHE_KEY(business.id), JSON.stringify(rows));
    } catch (_) {
      /* storage blocked — fine */
    }
    return 2;
  } catch (err) {
    console.warn("shift config v2 failed, using legacy:", err);
    return restoreShiftConfigFromCache(business) ? 2 : (applyLegacyConfig(business), 1);
  }
}

// Offline start: rebuild from the last rows we saw for this business.
export function restoreShiftConfigFromCache(business) {
  if (!business || (business.config_version || 1) < 2) return false;
  try {
    const rows = JSON.parse(localStorage.getItem(CACHE_KEY(business.id)) || "null");
    if (!rows?.types?.length) return false;
    applyShiftModel(buildShiftModel(rows.types, rows.overrides, business));
    return true;
  } catch (_) {
    return false;
  }
}

// Settings screen still edits SHIFTS / DAY_SHIFT_OVERRIDES in place; on v2
// mirror those hours back into the tables. Returns the first error or null.
export async function persistShiftHours(sb) {
  if (!isConfigV2()) return null;
  const jobs = [];
  SHIFTS.forEach((s) => {
    const m = SHIFT_META[s.id];
    if (!m) return;
    jobs.push(
      sb.from("shift_types").update({ start_time: s.start, end_time: s.end }).eq("id", m.typeId)
    );
  });
  const rows = [];
  for (let dow = 0; dow < 7; dow++) {
    (DAY_SHIFT_OVERRIDES[dow] || []).forEach((o) => {
      const m = SHIFT_META[o.id];
      if (m) rows.push({ shift_type_id: m.typeId, dow, start_time: o.start, end_time: o.end });
    });
  }
  if (rows.length)
    jobs.push(
      sb.from("shift_type_day_overrides").upsert(rows, { onConflict: "shift_type_id,dow" })
    );
  const results = await Promise.all(jobs);
  return results.find((r) => r.error)?.error || null;
}
