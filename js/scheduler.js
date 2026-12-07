// scheduler.js — the SMART SCHEDULE auto-fill algorithm.
// Extracted from index.html on 2026-11-24.
//
// runSmartSchedule() iterates every (date, shift) slot in the current week and
// scores each employee against the pluggable RULES engine from constants.js:
// hard blocks (vacation, availability, cross-shift conflicts) rule people out,
// soft scores (prefer fewer hours, prefer last-week's pairing, etc.) rank the
// remaining candidates, and the top-scoring employee is assigned. Writes land
// in S.schedule in memory; actual DB persistence happens later from the
// schedule-actions code path.
//
// A copy of the pre-run schedule is pushed into S.scheduleBackup so the user
// can hit Undo and get back to where they started if the result is wrong.
//
// Dependencies at call time: `S` (state.js), `SHIFTS`/`getShiftsForDate`/
// `SHIFT_BY_ID`/`RULES`/`runRules` (constants.js), `getWeekDates`/`fmtYMD`/
// `toast` (utils.js), `render()` (inline).

// ══════════════════════════════════════════════════════
// SMART SCHEDULE ALGORITHM
// ══════════════════════════════════════════════════════
"use strict";

import { S } from "./state.js";
import { pushScheduleHistory } from "./history.js";
import { loadAvailSubmissions } from "./data.js";
import { friendlyError, getWeekDates, toast, uiAlert } from "./utils.js";
import { captureError } from "./sentry.js";
import { sb } from "./sb.js";
import { schedulableEmployees } from "./helpers.js";
import { DAYS, SHIFTS, getShiftsForDate, runRules } from "./constants.js";
import {
  groupOf,
  idsForDow,
  idsOfKind,
  isExtraShift,
  isNightShift,
  isWeekendDow,
  kindOf,
  shiftGroups,
  targetFor,
  defaultMaxShifts,
  empCanWork,
  weekendDays,
  writableShift,
  roleCountsFor,
  roleNeeds,
  fillsMissingRole,
  rolesEnabled,
  empRoleIds,
  cellCoverage,
} from "./shift-config.js";
import { getEmp } from "./memo.js";
import { getBlockingVacation } from "./actions.js";
import { _saveTimer, logAction } from "./audit.js";
import { render } from "./main.js";
export async function runSmartSchedule() {
  // Backup current schedule for undo
  S.scheduleBackup = {
    weekOffset: S.weekOffset,
    schedule: JSON.parse(JSON.stringify(S.schedule || {})),
    timestamp: Date.now(),
  };

  // Push to history
  pushScheduleHistory("שיבוץ אוטומטי");

  // Reload blocks to ensure fresh data
  await loadAvailSubmissions();

  // ── Weekend rotation memory ─────────────────────────────
  // Look at the past 4 weekends and count:
  //   1) How many weekend shifts each employee has worked (rotation).
  //   2) What shift-type each did last weekend (variety — morning vs night).
  //   3) Who was on vacation each of the past 4 weekends (rotation-off).
  // We then use these when scoring weekend shifts this week.
  const weekendHistory = {
    workedByEmp: {}, // empId → total weekend shifts in past 4 weekends
    lastWeType: {}, // empId → last weekend's shift id
    offByEmp: {}, // empId → how many of the past 4 weekends they were OFF
  };
  try {
    // The business's weekend days in each of the past 4 weeks
    // (getWeekDates is Sun..Sat, so index = day of week).
    const weDows = [...weekendDays()].sort((a, b) => a - b);
    const pastWeekends = [];
    for (let i = 1; i <= 4 && weDows.length; i++) {
      const wd = getWeekDates(S.weekOffset - i);
      pastWeekends.push(weDows.map((d) => wd[d]));
    }
    const allWeekendDates = pastWeekends.flat();
    if (allWeekendDates.length > 0) {
      const { data: hist } = await sb
        .from("schedules")
        .select("id, week_start")
        .eq("business_id", S.profile.business_id)
        .in("week_start", [
          getWeekDates(S.weekOffset - 1)[0],
          getWeekDates(S.weekOffset - 2)[0],
          getWeekDates(S.weekOffset - 3)[0],
          getWeekDates(S.weekOffset - 4)[0],
        ]);
      const histIds = (hist || []).map((h) => h.id);
      if (histIds.length > 0) {
        const { data: histAssigns } = await sb
          .from("assignments")
          .select("date, shift, employee_id")
          .in("schedule_id", histIds)
          .in("date", allWeekendDates);
        (histAssigns || []).forEach((a) => {
          weekendHistory.workedByEmp[a.employee_id] =
            (weekendHistory.workedByEmp[a.employee_id] || 0) + 1;
        });
        // For "last weekend type" — look at the most recent weekend
        const lastWeekendDates = pastWeekends[0];
        (histAssigns || []).forEach((a) => {
          if (lastWeekendDates.includes(a.date)) {
            weekendHistory.lastWeType[a.employee_id] = a.shift;
          }
        });
      }
      // Vacations that overlapped past weekends
      pastWeekends.forEach((weDates) => {
        const fri = weDates[0],
          sat = weDates[weDates.length - 1];
        schedulableEmployees().forEach((emp) => {
          const wasOff =
            S.vacations.some(
              (v) =>
                v.employee_id === emp.id &&
                v.status === "approved" &&
                fri <= v.end_date &&
                sat >= v.start_date
            ) || !((weekendHistory.workedByEmp[emp.id] || 0) > 0);
          // We only reliably know "on vacation"; not-worked could be either.
          if (
            S.vacations.some(
              (v) =>
                v.employee_id === emp.id &&
                v.status === "approved" &&
                fri <= v.end_date &&
                sat >= v.start_date
            )
          ) {
            weekendHistory.offByEmp[emp.id] = (weekendHistory.offByEmp[emp.id] || 0) + 1;
          }
        });
      });
    }
  } catch (err) {
    console.warn("Weekend history load failed:", err);
  }

  // Preload previous Saturday (so we know about night shifts from last week)
  const wDates = getWeekDates(S.weekOffset);
  const prevSat = new Date(new Date(wDates[0] + "T12:00:00").getTime() - 86400000);
  const prevSatStr =
    prevSat.getFullYear() +
    "-" +
    String(prevSat.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(prevSat.getDate()).padStart(2, "0");
  if (!S.schedule[prevSatStr]) {
    // Try to load from previous week's schedule
    try {
      const prevWeekStart = getWeekDates(S.weekOffset - 1)[0];
      const { data: prevSched } = await sb
        .from("schedules")
        .select("id")
        .eq("business_id", S.profile.business_id)
        .eq("week_start", prevWeekStart)
        .maybeSingle();
      if (prevSched) {
        const { data: prevAssigns } = await sb
          .from("assignments")
          .select("*")
          .eq("schedule_id", prevSched.id)
          .eq("date", prevSatStr);
        if (prevAssigns && prevAssigns.length > 0) {
          S.schedule[prevSatStr] = {};
          prevAssigns.forEach((a) => {
            if (!S.schedule[prevSatStr][a.shift]) S.schedule[prevSatStr][a.shift] = [];
            if (!S.schedule[prevSatStr][a.shift].includes(a.employee_id)) {
              S.schedule[prevSatStr][a.shift].push(a.employee_id);
            }
          });
        }
      }
    } catch (err) {
      console.warn("Could not preload previous Saturday:", err);
    }
  }
  const weekDates = getWeekDates(S.weekOffset).map((d) => new Date(d + "T00:00:00"));

  // One full scheduling attempt (randomised tie-breaks). It only reads S and
  // returns its own result, so it can run many times; the best try is kept.
  const computeOnce = () => {
    const newSched = {};
    const totalCount = {};
    // Auto-creates a per-employee bucket on first access, so an id that isn't in
    // schedulableEmployees() (e.g. a locked slot holding an excluded manager) can't
    // crash the run with "Cannot read properties of undefined".
    /** @type {Record<string, Record<string, number>>} */
    const shiftTypeCount = new Proxy(
      {},
      {
        get(t, k) {
          if (typeof k === "string" && !(k in t)) t[k] = {};
          return t[k];
        },
      }
    );

    const weekendCount = {};
    schedulableEmployees().forEach((emp) => {
      totalCount[emp.id] = 0;
      shiftTypeCount[emp.id] = {};
      weekendCount[emp.id] = 0;
    });

    // Calculate ideal shifts per employee
    const totalSlotsNeeded = (() => {
      let total = 0;
      weekDates.forEach((d) => {
        const dow = d.getDay();
        idsForDow(dow).forEach((id) => (total += targetFor(id, dow)));
      });
      return total;
    })();
    const availableEmps =
      schedulableEmployees().filter((emp) => {
        if (emp.exclude_from && emp.exclude_to) {
          const start = emp.exclude_from,
            end = emp.exclude_to;
          const weekStart = getWeekDates(S.weekOffset)[0];
          const weekEnd = getWeekDates(S.weekOffset)[6];
          if (start <= weekEnd && end >= weekStart) return false;
        }
        return true;
      }).length || 1;
    // Per-employee target: what does each individual want?
    // The team standard is 5 shifts per week per employee. Anyone with a lower max_shifts_per_week
    // (e.g. Gal with 4) gets THEIR number, not 5. That way the algorithm respects both:
    // "most people should hit 5" AND "person X should hit fewer".
    const perEmpIdeal = {};
    schedulableEmployees().forEach((emp) => {
      perEmpIdeal[emp.id] = Math.min(
        defaultMaxShifts(),
        emp.max_shifts_per_week || defaultMaxShifts()
      );
    });
    // Fallback ideal for old code paths that don't have an emp — average of all targets.
    const idealShifts = Math.round(
      Object.values(perEmpIdeal).reduce((a, b) => a + b, 0) /
        Math.max(1, Object.values(perEmpIdeal).length)
    );
    // Reorder: weekend days FIRST (hardest to staff), then the rest of the week.
    const schedOrder = [];
    weekDates.forEach((d, i) => {
      if (isWeekendDow(d.getDay())) schedOrder.push(i);
    });
    weekDates.forEach((d, i) => {
      if (!isWeekendDow(d.getDay())) schedOrder.push(i);
    });

    schedOrder.forEach((dayIdx) => {
      const dateObj = weekDates[dayIdx];
      const dateStr =
        dateObj.getFullYear() +
        "-" +
        String(dateObj.getMonth() + 1).padStart(2, "0") +
        "-" +
        String(dateObj.getDate()).padStart(2, "0");
      const dayName = DAYS[dateObj.getDay()];
      newSched[dateStr] = {};

      const dayOfWeek = dateObj.getDay();
      const isWeekend = isWeekendDow(dayOfWeek);
      const dayShiftIds = idsForDow(dayOfWeek);

      // Priority: fill CRITICAL shifts first (morning, afternoon, night) — the ones that
      // provide essential coverage. morning2 is the "extra" overlap shift and gets filled
      // LAST, so if the team runs out of available employees due to blocks/vacations, the
      // day still ends up with essential coverage (1 morning, 1 afternoon, 1 night) even if
      // morning2 stays empty.
      // Rotate the order of critical shifts slightly per weekday to avoid patterns, but
      // ALWAYS keep the "extra" overlap shifts (בוקר ב׳) last — they're the sacrifice slot.
      // The rotation is by shift kind; shifts of other kinds keep their order after them.
      const criticalRotations = [
        ["night", "evening", "morning"], // Sun
        ["morning", "night", "evening"], // Mon
        ["evening", "morning", "night"], // Tue
        ["night", "morning", "evening"], // Wed
        ["morning", "evening", "night"], // Thu
      ];
      const core = dayShiftIds.filter((s) => !isExtraShift(s));
      const extra = dayShiftIds.filter((s) => isExtraShift(s));
      const rot = criticalRotations[dayOfWeek] || ["morning", "evening", "night"];
      const rank = (s) => {
        const i = rot.indexOf(kindOf(s));
        return i < 0 ? rot.length : i;
      };
      const orderedShiftIds = isWeekend
        ? dayShiftIds
        : [
            ...core
              .map((s, i) => [s, i])
              .sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1])
              .map((x) => x[0]),
            ...extra,
          ];

      // Initialize all shift arrays for this day with locked slots first.
      // CRITICAL: Do this BEFORE assigning fixed_shifts, so when fixed_shifts puts
      // Ykava into morning2, the morning slot already exists as an empty array and the
      // "no double shift today" check works correctly.
      dayShiftIds.forEach((shiftId) => {
        const lockedKey = dateStr + "|" + shiftId;
        // Shifts of stations this manager doesn't run stay exactly as they are,
        // and count toward everyone's totals like locked slots.
        const lockedEmpIds = !writableShift(shiftId)
          ? [...(S.schedule?.[dateStr]?.[shiftId] || [])]
          : S.lockedSlots[lockedKey]
            ? [...S.lockedSlots[lockedKey]]
            : [];
        newSched[dateStr][shiftId] = [...lockedEmpIds];
        lockedEmpIds.forEach((id) => {
          totalCount[id] = (totalCount[id] || 0) + 1;
          shiftTypeCount[id][shiftId] = (shiftTypeCount[id][shiftId] || 0) + 1;
        });
      });

      // Apply ALL fixed_shifts for the entire day BEFORE iterating through the shift-order
      // loop. This prevents the bug where an employee with fixed=morning2 gets picked up
      // by the earlier morning slot's scoring loop, since morning2 isn't filled yet.
      schedulableEmployees().forEach((emp) => {
        if (!emp.fixed_shifts) return;
        // Find which shift (if any) is fixed for this employee today
        const fixedShiftForToday = dayShiftIds.find((sh) => emp.fixed_shifts[dayOfWeek + "_" + sh]);
        if (!fixedShiftForToday) return;
        if (!writableShift(fixedShiftForToday) || !empCanWork(emp, fixedShiftForToday)) return;
        // Respect active_days — if the employee isn't active today, skip even their fixed shift.
        const activeDaysEmp = emp.active_days || [0, 1, 2, 3, 4, 5, 6];
        if (!activeDaysEmp.includes(dayOfWeek)) return;
        // Respect allowed_shifts — the fixed shift must be in their allowed list.
        const allowedEmp = emp.allowed_shifts || SHIFTS.map((s) => s.id);
        if (!allowedEmp.includes(fixedShiftForToday)) return;
        const lockedEmpIds = S.lockedSlots[dateStr + "|" + fixedShiftForToday]
          ? [...S.lockedSlots[dateStr + "|" + fixedShiftForToday]]
          : [];
        if (lockedEmpIds.includes(emp.id)) return;
        if (newSched[dateStr][fixedShiftForToday].includes(emp.id)) return;
        const empMax = emp.max_shifts_per_week || defaultMaxShifts();
        if ((totalCount[emp.id] || 0) >= empMax) return;
        // No double shift same day
        const hasOtherShiftToday = dayShiftIds.some(
          (s) => s !== fixedShiftForToday && (newSched[dateStr]?.[s] || []).includes(emp.id)
        );
        if (hasOtherShiftToday) return;
        // Exclusions
        if (
          emp.exclude_from &&
          emp.exclude_to &&
          dateStr >= emp.exclude_from &&
          dateStr <= emp.exclude_to
        )
          return;
        const onVac2 =
          typeof getBlockingVacation === "function"
            ? !!getBlockingVacation(emp.id, dateStr, fixedShiftForToday)
            : S.vacations.some(
                (v) =>
                  v.employee_id === emp.id &&
                  v.status === "approved" &&
                  dateStr >= v.start_date &&
                  dateStr <= v.end_date
              );
        if (onVac2) return;
        // Blocks
        const isBlocked2 = S.availSubmissions.some(
          (s) =>
            s.employee_id === emp.id &&
            (s.slots || []).some((sl) => sl.date === dateStr && sl.shift === fixedShiftForToday)
        );
        if (isBlocked2) return;
        newSched[dateStr][fixedShiftForToday].push(emp.id);
        totalCount[emp.id] = (totalCount[emp.id] || 0) + 1;
        shiftTypeCount[emp.id][fixedShiftForToday] =
          (shiftTypeCount[emp.id][fixedShiftForToday] || 0) + 1;
        if (isWeekend) weekendCount[emp.id] = (weekendCount[emp.id] || 0) + 1;
      });

      // Candidates for one shift, best first (hard blocks removed).
      const scoreShift = (shiftId) => {
        const lockedKey = dateStr + "|" + shiftId;
        const lockedEmpIds = S.lockedSlots[lockedKey] ? [...S.lockedSlots[lockedKey]] : [];

        // Score available employees via the modular RULES engine (see const RULES up top).
        // Every hard block and every scoring rule the team defined is enforced consistently
        // here, in one place, so there's no drift between "what's in the RULES definitions"
        // and "what the auto-scheduler actually runs" — they're the same thing now.
        const alreadyInSlot = new Set(newSched[dateStr][shiftId]);
        // Only people who are on the schedule. S.employees also holds managers marked
        // schedule_excluded (and deleted profiles); picking one of them used to crash
        // the run (their counters are never initialised) before anything was saved.
        const shuffledEmps = schedulableEmployees()
          .filter((emp) => !emp.is_deleted)
          .sort(() => Math.random() - 0.5);
        const scored = shuffledEmps
          .filter((emp) => !lockedEmpIds.includes(emp.id) && !alreadyInSlot.has(emp.id))
          .map((emp) => {
            const dayName = DAYS[dateObj.getDay()];
            const ctx = {
              S,
              emp,
              shiftId,
              dateStr,
              dateObj,
              dayIdx,
              dayName,
              dayOfWeek: dateObj.getDay(),
              isWeekend,
              weekDates,
              newSched,
              totalCount,
              shiftTypeCount,
              weekendCount,
              idealShifts,
              perEmpIdeal,
              weekendHistory,
            };
            const result = runRules(ctx);
            if (result.blocked) return null;
            // Does this employee have a fixed_shift for TODAY that's a DIFFERENT shift?
            // If so, they're reserved for that other shift — don't let the scoring loop
            // grab them for the current one even if we got here (e.g. the fixed-shift
            // placement failed because of a block/vacation on that specific slot).
            if (emp.fixed_shifts) {
              const hasFixedOtherShiftToday = Object.keys(emp.fixed_shifts).some((k) => {
                if (!emp.fixed_shifts[k]) return false;
                const [d, s] = k.split("_");
                return parseInt(d, 10) === dateObj.getDay() && s !== shiftId;
              });
              if (hasFixedOtherShiftToday) return null;
            }
            // Base score 100 keeps the same range as the previous algorithm; RULES only add
            // positive/negative adjustments on top.
            const preferred = emp.preferred_shifts || [];
            let extra = 0;
            // Preference bonus only kicks in if the employee is UNDER their ideal for this
            // shift-type. Otherwise "I like mornings" would compound with "I've already done
            // 4 mornings" and give them all the mornings — which broke fairness completely.
            const myCounts = shiftTypeCount[emp.id] || {};
            const myGroup = groupOf(shiftId);
            const thisTypeAlreadyDone = Object.entries(myCounts).reduce(
              (sum, [id, n]) => sum + (groupOf(id) === myGroup ? n || 0 : 0),
              0
            );
            const idealPerType = Math.max(
              1,
              Math.floor((perEmpIdeal[emp.id] || idealShifts) / Math.max(1, shiftGroups().length))
            );
            const stillUnderIdeal = thisTypeAlreadyDone < idealPerType;
            if (preferred.includes(shiftId) && stillUnderIdeal) extra += 15; // was +30
            if ((emp.day_constraints || {})[dayName]?.[shiftId] === 1 && stillUnderIdeal)
              extra += 10; // was +20
            return { emp, score: 100 + result.score + extra };
          })
          .filter(Boolean)
          .sort((a, b) => {
            const diff = b.score - a.score;
            if (Math.abs(diff) < 5) return Math.random() - 0.5; // random tiebreaker
            return diff;
          });
        return scored;
      };

      // Fill a shift up to `cap` people (its target at most).
      const fillShift = (shiftId, cap, scoredIn) => {
        if (!writableShift(shiftId)) return;
        // כמה עובדים דרושים לכל משמרת (ניתן להגדיר בהגדרות)
        const target = Math.min(cap, targetFor(shiftId, dayOfWeek));
        // Count what's ALREADY in the slot (locked slots + fixed_shifts just placed above)
        // so we don't over-fill a shift that already has its target met.
        const currentlyAssigned = (newSched[dateStr][shiftId] || []).length;
        if (currentlyAssigned >= target) return;
        const need = target - currentlyAssigned;
        const scored = scoredIn || scoreShift(shiftId);

        let toAdd;
        if (roleCountsFor(shiftId)) {
          // Job roles: first the required role slots (best-scored person who
          // covers a still-missing role), then the remaining "any role" slots.
          const inSlot = [...newSched[dateStr][shiftId]];
          const picked = [];
          const pool = scored.map((x) => x.emp);
          let open = roleNeeds(shiftId, dayOfWeek, inSlot, getEmp);
          while (open.roleOpen > 0 && picked.length < need) {
            const cand = pool.find(
              (emp) => !picked.includes(emp.id) && fillsMissingRole(shiftId, inSlot, emp, getEmp)
            );
            if (!cand) break;
            picked.push(cand.id);
            inSlot.push(cand.id);
            open = roleNeeds(shiftId, dayOfWeek, inSlot, getEmp);
          }
          const room = Math.min(need - picked.length, open.generalOpen);
          pool
            .filter((emp) => !picked.includes(emp.id))
            .slice(0, Math.max(0, room))
            .forEach((emp) => picked.push(emp.id));
          toAdd = picked.filter((id) => !newSched[dateStr][shiftId].includes(id));
        } else {
          toAdd = scored
            .slice(0, need)
            .map((s) => s.emp.id)
            .filter((id) => !newSched[dateStr][shiftId].includes(id));
        }
        newSched[dateStr][shiftId].push(...toAdd);
        toAdd.forEach((id) => {
          totalCount[id] = (totalCount[id] || 0) + 1;
          if (!shiftTypeCount[id]) shiftTypeCount[id] = {};
          shiftTypeCount[id][shiftId] = (shiftTypeCount[id][shiftId] || 0) + 1;
          if (isWeekend) weekendCount[id] = (weekendCount[id] || 0) + 1;
        });
      };

      // Phase 1 — coverage first: give every shift of the day one person,
      // starting with the shift that the fewest people can work (e.g. a night
      // most of the team blocked). Filling the 2-person morning first used to
      // use up the only people who could do the night, leaving it empty.
      const pending = orderedShiftIds.filter(
        (id) =>
          writableShift(id) &&
          !isExtraShift(id) && // overlap shifts (בוקר ב׳) stay the sacrifice slot
          targetFor(id, dayOfWeek) > 0 &&
          !(newSched[dateStr][id] || []).length
      );
      while (pending.length) {
        let best = null;
        pending.forEach((id, i) => {
          const sc = scoreShift(id);
          // fewest candidates first; ties keep the day's rotation order
          if (!best || sc.length < best.sc.length) best = { id, i, sc };
        });
        pending.splice(best.i, 1);
        if (best.sc.length) fillShift(best.id, 1, best.sc);
      }
      // Phase 2 — the remaining places (second morning, extra shifts) in the
      // day's usual order.
      orderedShiftIds.forEach((shiftId) => fillShift(shiftId, Infinity));
    });

    // Hole repair — a main shift left empty gets someone moved in from a shift
    // of the same day that can spare them (2 in the morning, an overlap shift),
    // or through a chain: move A into the hole and bring in B for A's shift.
    const _ds = (d) =>
      d.getFullYear() +
      "-" +
      String(d.getMonth() + 1).padStart(2, "0") +
      "-" +
      String(d.getDate()).padStart(2, "0");
    // relaxExtraFixed: someone whose fixed shift today is only an overlap shift
    // (בוקר ב׳) may cover an empty main shift instead — what managers do by hand.
    const canWork = (emp, dayIdx, shiftId, relaxExtraFixed = false) => {
      const dateObj = weekDates[dayIdx];
      const dow = dateObj.getDay();
      const r = runRules({
        S,
        emp,
        shiftId,
        dateStr: _ds(dateObj),
        dateObj,
        dayIdx,
        dayName: DAYS[dow],
        dayOfWeek: dow,
        isWeekend: isWeekendDow(dow),
        weekDates,
        newSched,
        totalCount,
        shiftTypeCount,
        weekendCount,
        idealShifts,
        perEmpIdeal,
        weekendHistory,
      });
      if (r.blocked) return false;
      if (emp.fixed_shifts) {
        const other = Object.keys(emp.fixed_shifts).some((k) => {
          if (!emp.fixed_shifts[k]) return false;
          const [d, sh] = k.split("_");
          return (
            parseInt(d, 10) === dow &&
            sh !== shiftId &&
            !(relaxExtraFixed && isExtraShift(sh) && !isExtraShift(shiftId))
          );
        });
        if (other) return false;
      }
      return true;
    };
    const isLocked = (ds, sid, id) => (S.lockedSlots[ds + "|" + sid] || new Set()).has(id);
    const take = (ds, sid, id) => {
      newSched[ds][sid] = newSched[ds][sid].filter((x) => x !== id);
      totalCount[id] = Math.max(0, (totalCount[id] || 0) - 1);
      shiftTypeCount[id][sid] = Math.max(0, (shiftTypeCount[id][sid] || 0) - 1);
    };
    const put = (ds, sid, id, wk) => {
      if (!newSched[ds][sid].includes(id)) newSched[ds][sid].push(id);
      totalCount[id] = (totalCount[id] || 0) + 1;
      shiftTypeCount[id][sid] = (shiftTypeCount[id][sid] || 0) + 1;
      if (wk) weekendCount[id] = (weekendCount[id] || 0) + 1;
    };
    const emps = schedulableEmployees().filter((x) => !x.is_deleted);
    const _slotOf = (ds) => weekDates.findIndex((d) => _ds(d) === ds);
    const movable = (ds, sid, id) =>
      writableShift(sid) && !roleCountsFor(sid) && !isLocked(ds, sid, id);
    const spareAfterTake = (ds, sid, dow) =>
      isExtraShift(sid) || (newSched[ds][sid] || []).length >= 1 || targetFor(sid, dow) < 1;
    // Fill one place of (dayIdx, hole). Depth = how many people may be moved in
    // a chain: take person E out of one of their shifts (same/next/previous day,
    // or any day if E is at their weekly maximum) so E can take the hole; if
    // that leaves E's old shift empty, fill it the same way one level down.
    const fillSlot = (dayIdx, hole, depth, seen) => {
      const dateObj = weekDates[dayIdx];
      const ds = _ds(dateObj);
      const dow = dateObj.getDay();
      const wk = isWeekendDow(dow);
      const here = newSched[ds][hole] || (newSched[ds][hole] = []);
      // Only an EMPTY main shift may borrow someone from their fixed overlap shift.
      const relax = here.length === 0;
      const direct = emps.find((x) => !here.includes(x.id) && canWork(x, dayIdx, hole, relax));
      if (direct) {
        put(ds, hole, direct.id, wk);
        return true;
      }
      if (depth <= 0) return false;
      const key = ds + "|" + hole;
      for (const emp of emps) {
        if (here.includes(emp.id)) continue;
        const atMax = (totalCount[emp.id] || 0) >= (emp.max_shifts_per_week || defaultMaxShifts());
        // E's shifts that could be in the way: neighbouring days, or any day when at max
        const mine = [];
        weekDates.forEach((d2, j) => {
          if (!atMax && Math.abs(j - dayIdx) > 1) return;
          const ds2 = _ds(d2);
          Object.keys(newSched[ds2] || {}).forEach((sid) => {
            if ((newSched[ds2][sid] || []).includes(emp.id) && movable(ds2, sid, emp.id))
              mine.push([j, ds2, sid]);
          });
        });
        for (const [j, ds2, sid] of mine) {
          const k2 = ds2 + "|" + sid;
          if (seen.has(k2)) continue;
          const wk2 = isWeekendDow(weekDates[j].getDay());
          take(ds2, sid, emp.id);
          if (wk2) weekendCount[emp.id] = Math.max(0, (weekendCount[emp.id] || 0) - 1);
          if (canWork(emp, dayIdx, hole, relax)) {
            put(ds, hole, emp.id, wk);
            if (spareAfterTake(ds2, sid, weekDates[j].getDay())) return true;
            const next = new Set(seen);
            next.add(key);
            if (fillSlot(j, sid, depth - 1, next)) return true;
            take(ds, hole, emp.id);
            if (wk) weekendCount[emp.id] = Math.max(0, (weekendCount[emp.id] || 0) - 1);
          }
          put(ds2, sid, emp.id, wk2);
        }
      }
      return false;
    };
    // Empty main shifts first, then missing people in main shifts.
    const repairHoles = (depth) => {
      let fixed = 0;
      for (const onlyEmpty of [true, false]) {
        weekDates.forEach((dateObj, dayIdx) => {
          const ds = _ds(dateObj);
          const dow = dateObj.getDay();
          idsForDow(dow).forEach((hole) => {
            if (!writableShift(hole) || isExtraShift(hole) || roleCountsFor(hole)) return;
            const t = targetFor(hole, dow);
            let n = (newSched[ds][hole] || []).length;
            if (onlyEmpty && n > 0) return;
            while (n < t) {
              if (!fillSlot(dayIdx, hole, depth, new Set([ds + "|" + hole]))) break;
              fixed++;
              n++;
              if (onlyEmpty) break;
            }
          });
        });
      }
      return fixed;
    };
    repairHoles(1);

    // Balance pass — if employees are still under-assigned relative to THEIR OWN ideal, top them up.
    const underAssigned = schedulableEmployees().filter((emp) => {
      const count = totalCount[emp.id] || 0;
      const myIdeal = perEmpIdeal[emp.id] || idealShifts;
      return count < myIdeal - 1 && count < (emp.max_shifts_per_week || defaultMaxShifts());
    });

    // The top-up slot: the business's evening shift (SOC: צהריים). A business
    // without one simply skips this pass.
    const fillerId = idsOfKind("evening").find((id) => writableShift(id)) || null;
    const MIN_TOPUP_REST_MIN = 9 * 60;
    const _ymd = (d) =>
      d.getFullYear() +
      "-" +
      String(d.getMonth() + 1).padStart(2, "0") +
      "-" +
      String(d.getDate()).padStart(2, "0");
    const _toMin = (hm) => {
      const [h, m] = String(hm || "00:00")
        .split(":")
        .map(Number);
      return h * 60 + m;
    };
    // Minutes from that day's midnight; an end at/before the start rolls past midnight.
    const _span = (ds, id) => {
      const def = getShiftsForDate(ds).find((x) => x.id === id) || SHIFTS.find((x) => x.id === id);
      if (!def) return null;
      const st = _toMin(def.start);
      let en = _toMin(def.end);
      if (en <= st) en += 1440;
      return { st, en };
    };

    if (underAssigned.length > 0 && fillerId) {
      // Go through weekdays and try to add them to the filler (evening) shift.
      // IMPORTANT: respect every constraint — otherwise balance will create bugs where
      // Ykava (fixed to morning2) gets slotted into afternoon, Gal (max=4) gets a 5th
      // shift, or afternoon gets overfilled past its target.
      const weekdayDates = weekDates.filter(
        (d) => !isWeekendDow(d.getDay()) && idsForDow(d.getDay()).includes(fillerId)
      );
      for (const emp of underAssigned) {
        const myIdeal = perEmpIdeal[emp.id] || idealShifts;
        // Respect this employee's hard max separately from the ideal.
        const myMax = emp.max_shifts_per_week || defaultMaxShifts();
        for (const dateObj of weekdayDates) {
          if ((totalCount[emp.id] || 0) >= myIdeal) break;
          if ((totalCount[emp.id] || 0) >= myMax) break;
          const ds =
            dateObj.getFullYear() +
            "-" +
            String(dateObj.getMonth() + 1).padStart(2, "0") +
            "-" +
            String(dateObj.getDate()).padStart(2, "0");
          // Check if already working this day
          const worksToday = SHIFTS.some((s) => (newSched[ds]?.[s.id] || []).includes(emp.id));
          if (worksToday) continue;
          // Don't exceed the filler shift's target capacity.
          const currentFiller = (newSched[ds]?.[fillerId] || []).length;
          if (currentFiller >= targetFor(fillerId, dateObj.getDay())) continue;
          // Check active days
          const activeDays = emp.active_days || [0, 1, 2, 3, 4, 5, 6];
          if (!activeDays.includes(dateObj.getDay())) continue;
          // Check allowed shifts
          const empAllowed = emp.allowed_shifts || SHIFTS.map((s) => s.id);
          if (!empAllowed.includes(fillerId)) continue;
          if (!empCanWork(emp, fillerId)) continue;
          // Fixed_shifts — if the employee has a fixed shift on another day type today,
          // they're reserved for that; don't force them into afternoon.
          if (emp.fixed_shifts) {
            const hasFixedToday = Object.keys(emp.fixed_shifts).some((k) => {
              if (!emp.fixed_shifts[k]) return false;
              const [d, _] = k.split("_");
              return parseInt(d, 10) === dateObj.getDay();
            });
            if (hasFixedToday) continue;
          }
          // Check exclusion
          if (emp.exclude_from && emp.exclude_to && ds >= emp.exclude_from && ds <= emp.exclude_to)
            continue;
          // Check vacation
          const onVac =
            typeof getBlockingVacation === "function"
              ? !!getBlockingVacation(emp.id, ds, fillerId)
              : S.vacations.some(
                  (v) =>
                    v.employee_id === emp.id &&
                    v.status === "approved" &&
                    ds >= v.start_date &&
                    ds <= v.end_date
                );
          if (onVac) continue;
          // Check blocks
          const isBlocked = S.availSubmissions.some(
            (s) =>
              s.employee_id === emp.id &&
              (s.slots || []).some((sl) => {
                if (sl.date && sl.date === ds)
                  return sl.shift === fillerId || sl.shift === groupOf(fillerId);
                return false;
              })
          );
          if (isBlocked) continue;
          // Rest check against the neighbouring days inside this week: the filler
          // needs a comfortable gap (9h) to whatever the employee works the day
          // before and the day after (SOC: no צהריים after a night, or before a
          // next-day בוקר).
          const fs = _span(ds, fillerId);
          const idx = weekDates.indexOf(dateObj);
          const prevDay = weekDates[idx - 1];
          const nextDay = weekDates[idx + 1];
          const tooTight = (day, sign) => {
            if (!day || !fs) return false;
            const dds = _ymd(day);
            return Object.keys(newSched[dds] || {}).some((sid) => {
              if (!(newSched[dds][sid] || []).includes(emp.id)) return false;
              const o = _span(dds, sid);
              if (!o) return false;
              const gap = sign < 0 ? 1440 + fs.st - o.en : 1440 + o.st - fs.en;
              return gap < MIN_TOPUP_REST_MIN;
            });
          };
          if (tooTight(prevDay, -1) || tooTight(nextDay, 1)) continue;
          // Add to the filler shift
          if (!newSched[ds][fillerId]) newSched[ds][fillerId] = [];
          if (!newSched[ds][fillerId].includes(emp.id)) {
            newSched[ds][fillerId].push(emp.id);
            totalCount[emp.id] = (totalCount[emp.id] || 0) + 1;
            shiftTypeCount[emp.id][fillerId] = (shiftTypeCount[emp.id][fillerId] || 0) + 1;
          }
        }
      }
    }

    // Final safety net: dedupe every shift's employee list before committing, so no employee
    // can end up assigned twice to the same shift regardless of which code path added them.
    Object.keys(newSched).forEach((dateStr) => {
      Object.keys(newSched[dateStr]).forEach((shiftId) => {
        newSched[dateStr][shiftId] = [...new Set(newSched[dateStr][shiftId])];
      });
    });

    // ═══════════════ SHIFT-TYPE BALANCE PASS ═══════════════
    // After primary allocation is done, look for obvious inequities in shift-type distribution
    // and attempt to swap them out. Example: A has 4 nights and 0 mornings while B has 0 nights
    // and 4 mornings — try to swap a night from A with a morning from B (if the constraints
    // still hold on both sides). Runs up to N iterations, greedily improving each pass.
    const _groups = shiftGroups();
    // Hardest first (SOC: night, afternoon, morning) — the order decides which
    // equally-good swap wins, so keep it stable.
    const _typeOrder = [..._groups].reverse();
    const _typeOf = (shiftId) => groupOf(shiftId);
    function _countsByType(empId) {
      const c = shiftTypeCount[empId] || {};
      const out = {};
      _groups.forEach((g) => (out[g] = 0));
      Object.entries(c).forEach(([id, n]) => {
        const g = groupOf(id);
        if (g in out) out[g] += n || 0;
      });
      return out;
    }
    const empIds = schedulableEmployees().map((e) => e.id);
    const MAX_SWAP_ITERS = 30;
    let swaps = 0;
    for (let iter = 0; iter < MAX_SWAP_ITERS; iter++) {
      // Find the most unbalanced pair — someone with too many of one type, someone with too few
      let bestSwap = null;
      let bestGain = 0;
      for (const empA of empIds) {
        for (const empB of empIds) {
          if (empA === empB) continue;
          const cA = _countsByType(empA);
          const cB = _countsByType(empB);
          // What's each one over/under on?
          // Try swapping A's excess type for B's excess type (only if that reduces the gap)
          for (const typeA of _typeOrder) {
            for (const typeB of _typeOrder) {
              if (typeA === typeB) continue;
              // A has too much of typeA; B has too much of typeB; A wants typeB; B wants typeA.
              if (cA[typeA] <= cB[typeA]) continue; // A doesn't have more of A than B
              if (cB[typeB] <= cA[typeB]) continue; // B doesn't have more of B than A
              const currentGap = Math.abs(cA[typeA] - cB[typeA]) + Math.abs(cA[typeB] - cB[typeB]);
              const newGap =
                Math.abs(cA[typeA] - 1 - (cB[typeA] + 1)) +
                Math.abs(cA[typeB] + 1 - (cB[typeB] - 1));
              const gain = currentGap - newGap;
              if (gain <= bestGain) continue;
              // Find a concrete date/shift where the swap works
              for (const dateStr in newSched) {
                for (const shiftId in newSched[dateStr]) {
                  if (_typeOf(shiftId) !== typeA) continue;
                  if (!writableShift(shiftId)) continue;
                  if (!newSched[dateStr][shiftId].includes(empA)) continue;
                  // Is this slot locked? Skip if it is.
                  if ((S.lockedSlots[dateStr + "|" + shiftId] || new Set()).has(empA)) continue;
                  // Find a matching typeB slot on ANY date where empB works and empA can go
                  for (const dateStr2 in newSched) {
                    for (const shiftId2 in newSched[dateStr2]) {
                      if (_typeOf(shiftId2) !== typeB) continue;
                      if (!writableShift(shiftId2)) continue;
                      if (!newSched[dateStr2][shiftId2].includes(empB)) continue;
                      if ((S.lockedSlots[dateStr2 + "|" + shiftId2] || new Set()).has(empB))
                        continue;
                      // Would empA fit shiftId2 on dateStr2?
                      const empAObj = S.employees.find((e) => e.id === empA);
                      const empBObj = S.employees.find((e) => e.id === empB);
                      if (!empAObj || !empBObj) continue;
                      // Never trade someone into a shift they are already in
                      // (this made the same person appear twice in one shift).
                      if ((newSched[dateStr2][shiftId2] || []).includes(empA)) continue;
                      if ((newSched[dateStr][shiftId] || []).includes(empB)) continue;
                      // Doesn't already work that day / another shift
                      const empAOtherToday = SHIFTS.some(
                        (s) =>
                          s.id !== shiftId2 && (newSched[dateStr2]?.[s.id] || []).includes(empA)
                      );
                      const empBOtherToday = SHIFTS.some(
                        (s) => s.id !== shiftId && (newSched[dateStr]?.[s.id] || []).includes(empB)
                      );
                      if (empAOtherToday || empBOtherToday) continue;
                      // Basic constraints
                      const empAAllowed = empAObj.allowed_shifts || SHIFTS.map((s) => s.id);
                      const empBAllowed = empBObj.allowed_shifts || SHIFTS.map((s) => s.id);
                      if (!empAAllowed.includes(shiftId2)) continue;
                      if (!empBAllowed.includes(shiftId)) continue;
                      if (!empCanWork(empAObj, shiftId2) || !empCanWork(empBObj, shiftId)) continue;
                      // Respect fixed_shifts — don't move anyone OUT of a slot that was
                      // locked to them by their fixed schedule (e.g. Ykava on morning2),
                      // and don't move anyone INTO a slot where someone else should be fixed.
                      const dayA = new Date(dateStr + "T00:00:00").getDay();
                      const dayB = new Date(dateStr2 + "T00:00:00").getDay();
                      if (empAObj.fixed_shifts && empAObj.fixed_shifts[dayA + "_" + shiftId])
                        continue;
                      if (empBObj.fixed_shifts && empBObj.fixed_shifts[dayB + "_" + shiftId2])
                        continue;
                      // Also, if the destination day has a fixed slot pointing to someone
                      // else, don't allow this swap to overwrite them.
                      if (empBObj.fixed_shifts && empBObj.fixed_shifts[dayA + "_" + shiftId])
                        continue;
                      if (empAObj.fixed_shifts && empAObj.fixed_shifts[dayB + "_" + shiftId2])
                        continue;
                      // Vacation / block check
                      const dt2 = new Date(dateStr2 + "T00:00:00");
                      const dt1 = new Date(dateStr + "T00:00:00");
                      const empAVac = S.vacations.some(
                        (v) =>
                          v.employee_id === empA &&
                          v.status === "approved" &&
                          dateStr2 >= v.start_date &&
                          dateStr2 <= v.end_date
                      );
                      const empBVac = S.vacations.some(
                        (v) =>
                          v.employee_id === empB &&
                          v.status === "approved" &&
                          dateStr >= v.start_date &&
                          dateStr <= v.end_date
                      );
                      if (empAVac || empBVac) continue;
                      const empABlocked = S.availSubmissions.some(
                        (s) =>
                          s.employee_id === empA &&
                          (s.slots || []).some(
                            (sl) => sl.date === dateStr2 && sl.shift === shiftId2
                          )
                      );
                      const empBBlocked = S.availSubmissions.some(
                        (s) =>
                          s.employee_id === empB &&
                          (s.slots || []).some((sl) => sl.date === dateStr && sl.shift === shiftId)
                      );
                      if (empABlocked || empBBlocked) continue;
                      // Active days — don't swap into a day the employee isn't active
                      const empAActive = empAObj.active_days || [0, 1, 2, 3, 4, 5, 6];
                      const empBActive = empBObj.active_days || [0, 1, 2, 3, 4, 5, 6];
                      if (!empAActive.includes(dayB)) continue;
                      if (!empBActive.includes(dayA)) continue;
                      // Exclusions (temporary suspension / medical leave)
                      if (
                        empAObj.exclude_from &&
                        empAObj.exclude_to &&
                        dateStr2 >= empAObj.exclude_from &&
                        dateStr2 <= empAObj.exclude_to
                      )
                        continue;
                      if (
                        empBObj.exclude_from &&
                        empBObj.exclude_to &&
                        dateStr >= empBObj.exclude_from &&
                        dateStr <= empBObj.exclude_to
                      )
                        continue;
                      // Job roles: only swap people who can sit in the same roles.
                      if (roleCountsFor(shiftId) || roleCountsFor(shiftId2)) {
                        const ra = [...empRoleIds(empAObj)].sort().join(",");
                        const rb = [...empRoleIds(empBObj)].sort().join(",");
                        if (ra !== rb) continue;
                      }
                      // Rest check — swapping someone to night today when they have morning tomorrow is a violation.
                      // Check the day BEFORE the destination for a night shift (<7h rest to morning/afternoon next day).
                      const checkRestBefore = (empId, dstDate, dstShift) => {
                        if (isNightShift(dstShift)) return true; // night preceded by anything is OK (long gap)
                        const dstDt = new Date(dstDate + "T00:00:00");
                        const prevDt = new Date(dstDt.getTime() - 86400000);
                        const pds =
                          prevDt.getFullYear() +
                          "-" +
                          String(prevDt.getMonth() + 1).padStart(2, "0") +
                          "-" +
                          String(prevDt.getDate()).padStart(2, "0");
                        return !idsOfKind("night").some((sh) =>
                          (newSched[pds]?.[sh] || []).includes(empId)
                        );
                      };
                      const checkRestAfter = (empId, dstDate, dstShift) => {
                        if (!isNightShift(dstShift)) return true;
                        const dstDt = new Date(dstDate + "T00:00:00");
                        const nextDt = new Date(dstDt.getTime() + 86400000);
                        const nds =
                          nextDt.getFullYear() +
                          "-" +
                          String(nextDt.getMonth() + 1).padStart(2, "0") +
                          "-" +
                          String(nextDt.getDate()).padStart(2, "0");
                        const nextSched = newSched[nds] || {};
                        return !SHIFTS.filter((sh) => !isNightShift(sh.id))
                          .map((sh) => sh.id)
                          .some((sh) => (nextSched[sh] || []).includes(empId));
                      };
                      if (!checkRestBefore(empA, dateStr2, shiftId2)) continue;
                      if (!checkRestBefore(empB, dateStr, shiftId)) continue;
                      if (!checkRestAfter(empA, dateStr2, shiftId2)) continue;
                      if (!checkRestAfter(empB, dateStr, shiftId)) continue;
                      // Winner — this swap works
                      bestSwap = {
                        empA,
                        empB,
                        dateA: dateStr,
                        shiftA: shiftId,
                        dateB: dateStr2,
                        shiftB: shiftId2,
                      };
                      bestGain = gain;
                      break;
                    }
                    if (bestSwap && bestGain === gain) break;
                  }
                  if (bestSwap && bestGain === gain) break;
                }
                if (bestSwap && bestGain === gain) break;
              }
            }
          }
        }
      }
      if (!bestSwap) break;
      // Execute the swap
      const { empA, empB, dateA, shiftA, dateB, shiftB } = bestSwap;
      newSched[dateA][shiftA] = newSched[dateA][shiftA].filter((id) => id !== empA);
      if (!newSched[dateA][shiftA].includes(empB)) newSched[dateA][shiftA].push(empB);
      newSched[dateB][shiftB] = newSched[dateB][shiftB].filter((id) => id !== empB);
      if (!newSched[dateB][shiftB].includes(empA)) newSched[dateB][shiftB].push(empA);
      // Update counters
      shiftTypeCount[empA][shiftA] = Math.max(0, (shiftTypeCount[empA][shiftA] || 0) - 1);
      shiftTypeCount[empA][shiftB] = (shiftTypeCount[empA][shiftB] || 0) + 1;
      shiftTypeCount[empB][shiftB] = Math.max(0, (shiftTypeCount[empB][shiftB] || 0) - 1);
      shiftTypeCount[empB][shiftA] = (shiftTypeCount[empB][shiftA] || 0) + 1;
      swaps++;
    }
    return {
      newSched,
      totalCount,
      shiftTypeCount,
      weekendCount,
      perEmpIdeal,
      swaps,
      deepRepair: () => repairHoles(3),
    };
  };

  // Score of a finished try (lower is better): empty main shifts first, then
  // missing people, then how unevenly shifts / nights / weekends are spread.
  const evaluate = (r) => {
    let empty = 0;
    let short = 0;
    let extraShort = 0;
    weekDates.forEach((d) => {
      const ds =
        d.getFullYear() +
        "-" +
        String(d.getMonth() + 1).padStart(2, "0") +
        "-" +
        String(d.getDate()).padStart(2, "0");
      idsForDow(d.getDay()).forEach((sid) => {
        if (!writableShift(sid)) return;
        const t = targetFor(sid, d.getDay());
        const n = (r.newSched[ds]?.[sid] || []).length;
        if (n >= t) return;
        if (isExtraShift(sid)) extraShort += t - n;
        else if (n === 0) empty++;
        else short += t - n;
      });
    });
    const ids = schedulableEmployees().map((x) => x.id);
    const dev = ids.reduce((a, id) => {
      const d = (r.perEmpIdeal[id] || 0) - (r.totalCount[id] || 0);
      return a + (d > 0 ? d * d : 0);
    }, 0);
    const spread = (f) => {
      const v = ids.map(f);
      return v.length ? Math.max(...v) - Math.min(...v) : 0;
    };
    const nightIds = idsOfKind("night");
    const nights = spread((id) =>
      nightIds.reduce((a, sid) => a + (r.shiftTypeCount[id]?.[sid] || 0), 0)
    );
    const weekends = spread((id) => r.weekendCount[id] || 0);
    return empty * 1e6 + short * 1e4 + extraShort * 1e3 + dev * 50 + nights * 20 + weekends * 20;
  };

  // Many tries, keep the best (bounded by time so the button stays snappy).
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;
  let best = null;
  let tries = 0;
  while (tries < 400) {
    const r = computeOnce();
    const sc = evaluate(r);
    tries++;
    if (!best || sc < best.sc) best = { ...r, sc };
    if (tries >= 30 && now() > 2500) break;
    if (tries >= 80 && best.sc < 1e3 && now() > 800) break; // no holes, good enough
  }
  // Deeper search on the winner: chains of up to 3 moves to close what's left.
  if (best.sc >= 1e3) {
    best.deepRepair();
    best.sc = evaluate(best);
  }
  const { newSched, totalCount } = best;
  console.log(
    "auto-schedule: " + tries + " tries, best score " + best.sc + ", " + Math.round(now()) + "ms"
  );

  // Shifts left empty (main shifts only), with why nobody could take them —
  // shown to the manager after saving so a gap is never silent.
  const gaps = [];
  weekDates.forEach((dObj) => {
    const ds =
      dObj.getFullYear() +
      "-" +
      String(dObj.getMonth() + 1).padStart(2, "0") +
      "-" +
      String(dObj.getDate()).padStart(2, "0");
    idsForDow(dObj.getDay()).forEach((sid) => {
      if (!writableShift(sid) || isExtraShift(sid)) return;
      if (targetFor(sid, dObj.getDay()) < 1 || (newSched[ds]?.[sid] || []).length) return;
      const blocked = [];
      const away = [];
      schedulableEmployees().forEach((emp) => {
        const first = (emp.name || "").trim().split(" ")[0];
        if (getBlockingVacation(emp.id, ds, sid)) away.push(first);
        else if (
          S.availSubmissions.some(
            (x) =>
              x.employee_id === emp.id &&
              (x.slots || []).some(
                (sl) => sl.date === ds && (sl.shift === sid || sl.shift === groupOf(sid))
              )
          )
        )
          blocked.push(first);
      });
      gaps.push(
        DAYS[dObj.getDay()] +
          " " +
          dObj.getDate() +
          "/" +
          (dObj.getMonth() + 1) +
          " — " +
          (SHIFTS.find((x) => x.id === sid)?.label || sid) +
          (blocked.length ? "\n   חסמו: " + blocked.join(", ") : "") +
          (away.length ? "\n   בחופשה/היעדרות: " + away.join(", ") : "") +
          "\n   השאר כבר משובצים באותו יום, במנוחה או הגיעו למקסימום"
      );
    });
  });

  // Safety net: one person appears once per shift.
  Object.values(newSched).forEach((shifts) => {
    if (!shifts || typeof shifts !== "object") return;
    Object.keys(shifts).forEach((sh) => {
      if (Array.isArray(shifts[sh])) shifts[sh] = [...new Set(shifts[sh])];
    });
  });
  S.schedule = newSched;
  // Job roles: give every assigned person an explicit seat (role) in the
  // shifts that ask for roles; drop seats of people no longer there.
  if (rolesEnabled()) {
    S.assignRoles ||= {};
    Object.keys(S.assignRoles).forEach((k) => {
      const [d, sh, eid] = k.split("|");
      if (newSched[d] && writableShift(sh) && !(newSched[d][sh] || []).includes(eid))
        delete S.assignRoles[k];
    });
    Object.entries(newSched).forEach(([d, shifts]) => {
      if (!shifts || typeof shifts !== "object") return;
      Object.entries(shifts).forEach(([sh, ids]) => {
        if (!Array.isArray(ids) || !writableShift(sh) || !roleCountsFor(sh)) return;
        const cov = cellCoverage(d, sh, ids, getEmp);
        ids.forEach((eid) => {
          const k = d + "|" + sh + "|" + eid;
          if (cov.roleOf[eid]) S.assignRoles[k] = cov.roleOf[eid];
          else delete S.assignRoles[k];
        });
      });
    });
  }
  // Save immediately (no debounce)
  clearTimeout(_saveTimer);
  (async () => {
    try {
      if (!S.profile?.business_id) return;
      const weekStart = getWeekDates(S.weekOffset)[0];
      let { data: sched } = await sb
        .from("schedules")
        .select("id")
        .eq("business_id", S.profile.business_id)
        .eq("week_start", weekStart)
        .maybeSingle();
      if (!sched) {
        const { data: ns } = await sb
          .from("schedules")
          .insert({
            business_id: S.profile.business_id,
            week_start: weekStart,
            created_by: S.user.id,
          })
          .select()
          .single();
        sched = ns;
      }
      if (!sched) return;
      S.schedule.id = sched.id;
      await sb.from("assignments").delete().eq("schedule_id", sched.id);
      const rows = [];
      Object.entries(S.schedule).forEach(([date, shifts]) => {
        if (date === "id" || !shifts || typeof shifts !== "object") return;
        Object.entries(shifts).forEach(([shift, empIds]) => {
          // Scoped managers only write their own stations' shifts (RLS agrees).
          if (!writableShift(shift)) return;
          if (!Array.isArray(empIds)) return;
          const unique = [...new Set(empIds)];
          unique.forEach((empId) => {
            const row = { schedule_id: sched.id, employee_id: empId, date, shift };
            const rid = S.assignRoles?.[date + "|" + shift + "|" + empId];
            if (rid) row.role_id = rid;
            rows.push(row);
          });
        });
      });
      if (rows.length)
        await sb
          .from("assignments")
          .upsert(rows, { onConflict: "schedule_id,employee_id,date,shift" });
      logAction("auto_schedule", {
        week_start:
          weekDates[0].getFullYear() +
          "-" +
          String(weekDates[0].getMonth() + 1).padStart(2, "0") +
          "-" +
          String(weekDates[0].getDate()).padStart(2, "0"),
        count: Object.keys(newSched).length,
      });
      // Compute distribution stats — surface them so the user sees whether the balance is fair.
      const counts = Object.values(totalCount).filter((c) => c > 0);
      const minC = counts.length ? Math.min(...counts) : 0;
      const maxC = counts.length ? Math.max(...counts) : 0;
      const spread = maxC - minC;
      const fairnessMsg =
        spread <= 1
          ? "שיבוץ אוטומטי — חלוקה מאוזנת ✓"
          : spread <= 2
            ? "שיבוץ אוטומטי (פער " + spread + " משמרות) ✓"
            : "שיבוץ אוטומטי — פער " + spread + " משמרות ⚠";
      toast(fairnessMsg);
      if (gaps.length)
        uiAlert({
          title:
            "⚠ " + gaps.length + (gaps.length === 1 ? " משמרת נשארה ריקה" : " משמרות נשארו ריקות"),
          message: "לא נמצא מי שיכול לעבוד בהן:\n\n" + gaps.join("\n\n"),
        });
    } catch (err) {
      console.error("auto-schedule save failed:", err);
      captureError(err, { where: "runSmartSchedule.save" });
      toast("שמירת השיבוץ האוטומטי נכשלה — " + friendlyError(err), "err");
    }
  })();
  render();
}
