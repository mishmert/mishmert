// roles-card.js — "👷 תפקידים" (Settings → משמרות ושעות), shown when the
// business turned on job roles (🧩 תכונות). A role is a population such as
// מאבטח / בודק: employees get roles in their profile, each shift sets a
// minimum per role in the shift editor, and the auto-scheduler fills those
// first. Removing a role = active=false (no DELETE).

"use strict";

import { S } from "./state.js";
import { sb } from "./sb.js";
import { e, div, btn, toast, friendlyError, uiConfirm } from "./utils.js";
import { render } from "./main.js";
import { logAction } from "./audit.js";
import { invalidateMemo } from "./memo.js";
import { JOB_ROLES, loadShiftConfig } from "./shift-config.js";

const PALETTE = ["#3B82F6", "#F59E0B", "#10B981", "#EC4899", "#8B5CF6", "#14B8A6", "#F97316"];

async function reload() {
  S.shiftEditor = null; // the shift editor re-reads role minimums
  await loadShiftConfig(sb, S.business);
  invalidateMemo();
  render();
}

async function addRole(input) {
  const name = input.value.trim();
  if (!name) return toast("כתבו שם לתפקיד", "err");
  if (JOB_ROLES.some((r) => r.name === name)) return toast("כבר יש תפקיד בשם הזה", "err");
  const { error } = await sb.from("job_roles").insert({
    business_id: S.profile.business_id,
    name,
    color: PALETTE[JOB_ROLES.length % PALETTE.length],
    sort_order: JOB_ROLES.length,
  });
  if (error) return toast("שמירה נכשלה — " + friendlyError(error), "err");
  logAction("job_role_added", { name });
  toast("התפקיד נוסף");
  reload();
}

async function updateRole(r, patch) {
  const { error } = await sb.from("job_roles").update(patch).eq("id", r.id);
  if (error) return toast("שמירה נכשלה — " + friendlyError(error), "err");
  Object.assign(r, patch);
  reload();
}

export function rolesCard() {
  const card = div("card", [e("div", { class: "card-title" }, "👷 תפקידים")]);
  card.dataset.settingsCat = "shifts";
  card.appendChild(
    e(
      "div",
      { class: "se-hint", style: "margin-bottom:12px" },
      "סוגי העובדים בעסק, למשל מאבטח ובודק. מסמנים לכל עובד את התפקידים שלו (בכרטיס העובד), ובכל משמרת קובעים כמה צריך מכל תפקיד."
    )
  );
  const list = e("div", { class: "rl-list" });
  JOB_ROLES.forEach((r) => {
    const n = (S.employees || []).filter(
      (emp) => !emp.is_deleted && (emp.job_role_ids || []).includes(r.id)
    ).length;
    list.appendChild(
      e("div", { class: "rl-row", style: "--rc:" + r.color }, [
        e("input", {
          type: "color",
          class: "se-color",
          value: r.color,
          "aria-label": "צבע",
          onchange: (ev) => updateRole(r, { color: ev.target.value }),
        }),
        e("input", {
          class: "fi no-tr",
          value: r.name,
          maxlength: "40",
          onchange: (ev) => {
            const v = ev.target.value.trim();
            if (v && v !== r.name) updateRole(r, { name: v });
          },
        }),
        e("span", { class: "rl-count" }, n + " עובדים"),
        btn(
          "se-icon se-del",
          "🗑️",
          async () => {
            const ok = await uiConfirm({
              title: "להסיר את התפקיד " + r.name + "?",
              message: "הדרישה לתפקיד תוסר מהמשמרות. העובדים נשארים.",
              tone: "warn",
              okLabel: "הסר",
            });
            if (ok) updateRole(r, { active: false });
          },
          { title: "הסר תפקיד" }
        ),
      ])
    );
  });
  if (!JOB_ROLES.length)
    list.appendChild(e("div", { class: "se-hint" }, "עוד אין תפקידים. הוסיפו את הראשון:"));
  card.appendChild(list);
  const input = e("input", {
    class: "fi",
    placeholder: "שם תפקיד חדש, למשל: בודק",
    maxlength: "40",
    onkeydown: (ev) => {
      if (ev.key === "Enter") addRole(input);
    },
  });
  card.appendChild(
    e("div", { class: "rl-add" }, [input, btn("btn-add", "+ הוסף", () => addRole(input))])
  );
  return card;
}
