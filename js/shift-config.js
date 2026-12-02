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
import { S } from "./state.js";

// key → { typeId, kind, blockGroup, headcount, days, dayHeadcount: {dow: n} }
export const SHIFT_META = {};
let _version = 1;
export const isConfigV2 = () => _version >= 2;
// Active stations (empty when the business doesn't use stations).
export const STATIONS = [];
export const stationsEnabled = () => STATIONS.length > 0;
export const stationOf = (id) => SHIFT_META[id]?.stationId || null;
export const stationById = (sid) => STATIONS.find((x) => x.id === sid) || null;
// The shift's own name, without the "station · " prefix.
export const shiftBaseLabel = (id) => SHIFT_META[id]?.baseLabel || SHIFT_BY_ID[id]?.label || id;
// Can the logged-in manager write this shift? (owner / no scope / no station → yes)
export function writableShift(id) {
  if (!stationsEnabled()) return true;
  if (_biz?.owner_id && _biz.owner_id === S.user?.id) return true;
  const scope = S.profile?.manage_station_ids;
  if (!Array.isArray(scope)) return true;
  const st = stationOf(id);
  return !st || scope.includes(st);
}
// May this employee work this shift? (no station on the shift / no list → yes)
export function empCanWork(emp, id) {
  if (!stationsEnabled()) return true;
  const st = stationOf(id);
  const list = emp?.station_ids;
  return !st || !Array.isArray(list) || list.length === 0 || list.includes(st);
}

// ── Stations as branches ──────────────────────────────────────────────
// businesses.stations_kind only changes the wording.
export const isBranches = () => _biz?.stations_kind === "branch";
export const stWord = (plural = false) =>
  isBranches() ? (plural ? "סניפים" : "סניף") : plural ? "עמדות" : "עמדה";

// ── Job roles inside a shift (optional, enabled_features.job_roles) ───
// A shift may ask for a minimum per role ("בוקר: 3 מאבטחים + בודק"). Which
// role each assigned person fills is derived by matching people to role
// slots, so assignments themselves carry no role.
export const JOB_ROLES = [];
export const rolesEnabled = () =>
  _biz?.enabled_features?.job_roles === true && JOB_ROLES.length > 0;
export const roleById = (rid) => JOB_ROLES.find((r) => r.id === rid) || null;
export const empRoleIds = (emp) => (Array.isArray(emp?.job_role_ids) ? emp.job_role_ids : []);
// {roleId: min} for a shift, only active roles; null when none / feature off.
export function roleCountsFor(id) {
  if (!rolesEnabled()) return null;
  const rc = SHIFT_META[id]?.roleCounts;
  if (!rc) return null;
  const out = {};
  Object.entries(rc).forEach(([rid, n]) => {
    if (roleById(rid) && +n > 0) out[rid] = +n;
  });
  return Object.keys(out).length ? out : null;
}
const _roleSum = (rc) => Object.values(rc || {}).reduce((a, n) => a + n, 0);
// Max matching of people to role slots (Kuhn). people: [{id, roles:[rid]}].
function _match(rc, people) {
  const slots = [];
  JOB_ROLES.forEach((r) => {
    for (let k = 0; k < (rc[r.id] || 0); k++) slots.push(r.id);
  });
  const slotOwner = new Array(slots.length).fill(-1);
  const tryAssign = (pi, seen) => {
    for (let si = 0; si < slots.length; si++) {
      if (seen[si] || !people[pi].roles.includes(slots[si])) continue;
      seen[si] = true;
      if (slotOwner[si] === -1 || tryAssign(slotOwner[si], seen)) {
        slotOwner[si] = pi;
        return true;
      }
    }
    return false;
  };
  let size = 0;
  people.forEach((_, pi) => {
    if (tryAssign(pi, new Array(slots.length).fill(false))) size++;
  });
  const roleOf = {};
  slotOwner.forEach((pi, si) => {
    if (pi >= 0) roleOf[people[pi].id] = slots[si];
  });
  const missing = {};
  slotOwner.forEach((pi, si) => {
    if (pi < 0) missing[slots[si]] = (missing[slots[si]] || 0) + 1;
  });
  return { size, roleOf, missing };
}
const _people = (empIds, getEmp) => empIds.map((id) => ({ id, roles: empRoleIds(getEmp(id)) }));
// Which role each person sits in, and what is still missing.
// fixed: {empId: roleId} — explicit seats (assignments.role_id). An explicit
// seat counts when the role is active and the person has it; the rest are
// placed by matching on the slots left.
// → { roleOf: {empId: roleId|null}, missing: [{role, n}] } or null.
export function roleCoverage(id, empIds, getEmp, fixed = {}) {
  const rc = roleCountsFor(id);
  if (!rc) return null;
  const left = { ...rc };
  const roleOf = {};
  const free = [];
  empIds.forEach((eid) => {
    const rid = fixed[eid];
    if (rid && rc[rid] && roleById(rid) && empRoleIds(getEmp(eid)).includes(rid)) {
      roleOf[eid] = rid;
      if (left[rid]) left[rid]--;
    } else free.push(eid);
  });
  const m = _match(left, _people(free, getEmp));
  free.forEach((eid) => (roleOf[eid] = m.roleOf[eid] || null));
  return {
    roleOf,
    missing: Object.entries(m.missing).map(([rid, n]) => ({ role: roleById(rid), n })),
  };
}
// Seats from S.assignRoles for one cell.
export const fixedRoles = (date, id, empIds) => {
  const out = {};
  empIds.forEach((eid) => {
    const r = S.assignRoles?.[date + "|" + id + "|" + eid];
    if (r) out[eid] = r;
  });
  return out;
};
// Shorthand for one schedule cell.
export const cellCoverage = (date, id, empIds, getEmp) =>
  roleCoverage(id, empIds, getEmp, fixedRoles(date, id, empIds));

// Would adding this employee cover one more required role slot?
export function fillsMissingRole(id, empIds, emp, getEmp) {
  const rc = roleCountsFor(id);
  if (!rc || !empRoleIds(emp).length) return false;
  const base = _match(rc, _people(empIds, getEmp)).size;
  const people = _people(empIds, getEmp);
  people.push({ id: emp.id, roles: empRoleIds(emp) });
  return _match(rc, people).size > base;
}
// Role slots still open + "any role" slots still open, for the auto-scheduler.
export function roleNeeds(id, dow, empIds, getEmp) {
  const rc = roleCountsFor(id);
  if (!rc) return null;
  const m = _match(rc, _people(empIds, getEmp));
  const roleOpen = _roleSum(rc) - m.size;
  const general = Math.max(0, targetFor(id, dow) - _roleSum(rc));
  const generalUsed = empIds.length - m.size;
  return { roleOpen, generalOpen: Math.max(0, general - generalUsed) };
}

const hhmm = (t) => (t ? String(t).slice(0, 5) : t);
const refill = (arr, items) => {
  arr.length = 0;
  arr.push(...items);
  return arr;
};
const CACHE_KEY = (bizId) => "mm-shiftcfg-" + bizId;

// ── Business-agnostic questions about shifts ──────────────────────────
// Everything outside this file should ask these instead of comparing ids
// like "night" / "morning2" or day numbers 5 / 6. On config_version 1 they
// answer with the original SOC behaviour.
let _biz = null;
let _rows = null; // last { types, overrides } loaded for a v2 business
export const getShiftRows = () => _rows;
export const setShiftBusiness = (b) => (_biz = b || null);

// SOC ids on config_version 1 (no SHIFT_META).
const LEGACY_KIND = {
  morning: "morning",
  morning2: "morning",
  afternoon: "evening",
  night: "night",
};
const LEGACY_GROUP = { morning2: "morning" };

// Business rules (businesses.rules). Defaults = what the engine always did.
export const bizRule = (k, def) => {
  const v = _biz?.rules?.[k];
  return v === undefined || v === null ? def : v;
};
export const minRestHours = () => +bizRule("min_rest_hours", 7) || 0;
export const oneShiftPerDay = () => bizRule("one_shift_per_day", true) !== false;
export const defaultMaxShifts = () => +bizRule("max_shifts_per_week", 5) || 5;
export const weekendDays = () => _biz?.weekend_days || [5, 6];
export const isWeekendDow = (dow) => weekendDays().includes(dow);
export const workDays = () => _biz?.work_days || [0, 1, 2, 3, 4, 5, 6];

// "morning" | "evening" | "night" | "other"
export const kindOf = (id) => SHIFT_META[id]?.kind || LEGACY_KIND[id] || "other";
export const isNightShift = (id) => kindOf(id) === "night";
// Shifts that overlap in role (בוקר + בוקר ב׳) share a group. Constraints
// ("I can't do mornings") and fairness counts work per group.
export const groupOf = (id) => SHIFT_META[id]?.blockGroup || LEGACY_GROUP[id] || id;
// Groups in display order (first appearance in SHIFTS).
export function shiftGroups() {
  const out = [];
  SHIFTS.forEach((s) => {
    const g = groupOf(s.id);
    if (!out.includes(g)) out.push(g);
  });
  return out;
}
export const idsInGroup = (g) => SHIFTS.filter((s) => groupOf(s.id) === g).map((s) => s.id);
export const idsOfKind = (k) => SHIFTS.filter((s) => kindOf(s.id) === k).map((s) => s.id);
// A shift that is not the first of its group (בוקר ב׳) — the overlap/extra
// slot, filled last by the auto-scheduler.
export const isExtraShift = (id) => idsInGroup(groupOf(id))[0] !== id;

// Shift ids that run on a weekday (0=Sun).
export function idsForDow(dow) {
  if (DAY_TABLE[dow]) return DAY_TABLE[dow].map((s) => s.id);
  const ids = SHIFTS.map((s) => s.id);
  return isWeekendDow(dow) ? ids.filter((s) => s !== "afternoon" && s !== "morning2") : ids;
}

export const isWorkDow = (dow) => workDays().includes(dow);
const DAY_NAMES = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];

// What an employee can block on a given weekday: one option per shift group
// that runs that day (בוקר covers בוקר + בוקר ב׳). { id, label, color }.
// Shift definitions (with that day's hours) for a weekday.
export function defsForDow(dow) {
  if (DAY_TABLE[dow]) return DAY_TABLE[dow];
  if (isWeekendDow(dow) && DAY_SHIFT_OVERRIDES[dow]) return DAY_SHIFT_OVERRIDES[dow];
  const ov = DAY_SHIFT_OVERRIDES[dow] || [];
  return SHIFTS.filter((s) => idsForDow(dow).includes(s.id)).map(
    (s) => ov.find((o) => o.id === s.id) || s
  );
}
const _min = (hm) => {
  const [h, m] = String(hm || "00:00")
    .split(":")
    .map(Number);
  return h * 60 + m;
};
// { id, label, color, start, end } — start/end span every shift in the group.
export function blockOptionsForDow(dow) {
  const out = [];
  const defs = defsForDow(dow);
  idsForDow(dow).forEach((id) => {
    const g = groupOf(id);
    if (out.some((o) => o.id === g)) return;
    const first = SHIFTS.find((s) => groupOf(s.id) === g) || SHIFTS.find((s) => s.id === id);
    const members = defs.filter((d) => groupOf(d.id) === g);
    let start = null,
      end = null,
      bestS = Infinity,
      bestE = -Infinity;
    members.forEach((d) => {
      const st = _min(d.start);
      let en = _min(d.end);
      if (en <= st) en += 1440;
      if (st < bestS) ((bestS = st), (start = d.start));
      if (en > bestE) ((bestE = en), (end = d.end));
    });
    const label = (first && SHIFT_META[first.id]?.baseLabel) || first?.label || g;
    out.push({ id: g, label, color: first?.color || "#64748B", start, end });
  });
  return out;
}
// Block options across all regular (weekend=false) or weekend work days.
export function blockOptionsFor(weekend) {
  const out = [];
  workDays()
    .filter((d) => isWeekendDow(d) === weekend)
    .forEach((d) =>
      blockOptionsForDow(d).forEach((o) => {
        if (!out.some((x) => x.id === o.id)) out.push(o);
      })
    );
  // Keep the business's group order.
  const order = shiftGroups();
  return out.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
}
// Work days of one category, as a label: "ראשון — חמישי" or "שני, רביעי".
export function dayGroupLabel(weekend) {
  const ds = workDays()
    .filter((d) => isWeekendDow(d) === weekend)
    .sort((a, b) => a - b);
  if (!ds.length) return "";
  const consecutive = ds.every((d, i) => i === 0 || d === ds[i - 1] + 1);
  if (ds.length === 1) return DAY_NAMES[ds[0]];
  if (consecutive) return DAY_NAMES[ds[0]] + " — " + DAY_NAMES[ds[ds.length - 1]];
  return ds.map((d) => DAY_NAMES[d]).join(", ");
}

// How many people a shift needs on a weekday.
export function targetFor(id, dow) {
  if (isConfigV2()) {
    const m = SHIFT_META[id];
    if (!m) return 1;
    const base = m.dayHeadcount?.[dow] ?? m.headcount ?? 1;
    const rc = roleCountsFor(id);
    return rc ? Math.max(base, _roleSum(rc)) : base;
  }
  if (isWeekendDow(dow)) {
    const wt = _biz?.weekend_targets || { morning: 2, night: 1 };
    return wt[id] || 1;
  }
  const st = _biz?.shift_targets || { morning: 2, morning2: 1, afternoon: 1, night: 1 };
  return st[id] || 2;
}

// ── v1 ────────────────────────────────────────────────────────────────
export function applyLegacyConfig(business) {
  _version = 1;
  _biz = business || null;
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
export function buildShiftModel(types, overrides, business, stations, jobRoles) {
  // Stations (optional): shifts of an inactive station drop out; the rest are
  // ordered station by station, and the label carries the station name.
  const useStations = !!business?.stations_enabled && (stations || []).length > 0;
  const stById = {};
  (stations || []).forEach((st) => (stById[st.id] = st));
  const stOrder = (t) =>
    t.station_id && stById[t.station_id] ? (stById[t.station_id].sort_order ?? 0) + 1 : 0;
  const active = (types || [])
    .filter((t) => t.active !== false)
    .filter((t) => !useStations || !t.station_id || stById[t.station_id]?.active !== false)
    .sort((a, b) =>
      useStations
        ? stOrder(a) - stOrder(b) || (a.sort_order ?? 0) - (b.sort_order ?? 0)
        : (a.sort_order ?? 0) - (b.sort_order ?? 0)
    );
  const weekendDays = business?.weekend_days || [5, 6];
  const ovBy = {};
  (overrides || []).forEach((o) => {
    (ovBy[o.shift_type_id] ||= {})[o.dow] = o;
  });

  const stName = (t) => (useStations && t.station_id ? stById[t.station_id]?.name : null);
  const shifts = active.map((t) => ({
    id: t.key,
    label: stName(t) ? stName(t) + " · " + t.label : t.label,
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
      baseLabel: t.label,
      stationId: useStations ? t.station_id || null : null,
      roleCounts: t.role_counts && typeof t.role_counts === "object" ? t.role_counts : null,
    };
  });

  // days[dow] = [{ shiftIndex, own: bool, start, end }]
  //   own=false → the day uses the base SHIFTS object itself
  //   own=true  → a separate per-day object (weekend day, or hours override)
  const days = {};
  const workDaysList = business?.work_days || [0, 1, 2, 3, 4, 5, 6];
  for (let dow = 0; dow < 7; dow++) {
    const isWe = weekendDays.includes(dow);
    days[dow] = [];
    if (!workDaysList.includes(dow)) continue; // closed day: no shifts at all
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
  const stationList = useStations
    ? (stations || [])
        .filter((x) => x.active !== false)
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    : [];
  const roles = (business?.enabled_features?.job_roles === true ? jobRoles || [] : [])
    .filter((r) => r.active !== false)
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  return { shifts, meta, days, weekendDays, stations: stationList, roles };
}

export function applyShiftModel(model) {
  _version = 2;
  refill(STATIONS, model.stations || []);
  refill(JOB_ROLES, model.roles || []);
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
      "id,key,label,kind,block_group,start_time,end_time,days,headcount,color,sort_order,active,station_id,role_counts"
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
  // Stations: managers read the table (real names); employees only get the
  // display names through get_my_stations_public().
  let stations = [];
  if (_biz?.stations_enabled) {
    const mgr = S.profile?.role === "admin" || S.profile?.role === "manager";
    if (mgr) {
      const { data } = await sb
        .from("stations")
        .select("id,name,display_name,color,sort_order,active")
        .eq("business_id", businessId);
      stations = data || [];
    }
    if (!stations.length) {
      const { data } = await sb.rpc("get_my_stations_public");
      stations = (data || []).map((x) => ({ ...x, display_name: x.name }));
    }
  }
  let roles = [];
  if (_biz?.enabled_features?.job_roles === true) {
    const { data } = await sb
      .from("job_roles")
      .select("id,name,color,sort_order,active")
      .eq("business_id", businessId);
    roles = data || [];
  }
  return { types, overrides: overrides || [], stations, roles };
}

// Entry point from loadAll(). Returns the version actually applied.
export async function loadShiftConfig(sb, business) {
  if (!business || (business.config_version || 1) < 2) {
    applyLegacyConfig(business);
    return 1;
  }
  _biz = business;
  try {
    const rows = await fetchRows(sb, business.id);
    _rows = rows;
    applyShiftModel(
      buildShiftModel(rows.types, rows.overrides, business, rows.stations, rows.roles)
    );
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
    _biz = business;
    _rows = rows;
    applyShiftModel(
      buildShiftModel(rows.types, rows.overrides, business, rows.stations, rows.roles)
    );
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

// Settings "כמויות" cards still edit businesses.shift_targets /
// weekend_targets; on v2 mirror them into headcounts. Returns error or null.
export async function persistTargets(sb, { weekday, weekend } = {}) {
  if (!isConfigV2()) return null;
  const jobs = [];
  if (weekday) {
    Object.entries(weekday).forEach(([key, n]) => {
      const m = SHIFT_META[key];
      if (!m || n == null) return;
      m.headcount = n;
      jobs.push(sb.from("shift_types").update({ headcount: n }).eq("id", m.typeId));
    });
  }
  if (weekend) {
    const rows = [];
    weekendDays().forEach((dow) => {
      Object.entries(weekend).forEach(([key, n]) => {
        const m = SHIFT_META[key];
        if (!m || n == null || !m.days.includes(dow)) return;
        (m.dayHeadcount ||= {})[dow] = n;
        rows.push({ shift_type_id: m.typeId, dow, headcount: n });
      });
    });
    if (rows.length)
      jobs.push(
        sb.from("shift_type_day_overrides").upsert(rows, { onConflict: "shift_type_id,dow" })
      );
  }
  const results = await Promise.all(jobs);
  return results.find((r) => r.error)?.error || null;
}
