// managers-card.js — "🛡️ מנהלים והרשאות" settings card.
//
// The owner (מנהל ראשי) sees every manager with a toggle per permission, can
// promote an employee to manager and turn a manager back into an employee.
// Other managers see who the owner is and what they themselves may do.
// All of it is enforced in the DB (has_perm / restrict_role_permission_changes);
// this card is only the UI.

"use strict";

import { S } from "./state.js";
import { sb } from "./sb.js";
import { e, div, btn, toast, friendlyError, uiConfirm } from "./utils.js";
import { render } from "./main.js";
import { logAction } from "./audit.js";
import { loadEmployees } from "./data.js";
import { PERMS, can, isOwner } from "./roles.js";
import { STATIONS, stationsEnabled, stWord } from "./shift-config.js";

const isMgr = (p) => p.role === "admin" || p.role === "manager";
const permsOf = (p) => {
  const out = {};
  PERMS.forEach((x) => (out[x.id] = p.permissions == null ? true : p.permissions[x.id] === true));
  return out;
};

async function savePerms(emp, next) {
  const { error } = await sb.from("profiles").update({ permissions: next }).eq("id", emp.id);
  if (error) {
    toast("שמירה נכשלה — " + friendlyError(error), "err");
    return render();
  }
  emp.permissions = next;
  logAction("manager_permissions_updated", { employee_id: emp.id, permissions: next });
  toast("ההרשאות עודכנו ✓");
  render();
}

async function setRole(emp, role) {
  const name = emp.name || "";
  const ok = await uiConfirm(
    role === "admin"
      ? {
          title: "להפוך את " + name + " למנהל?",
          message: "תוכל לבחור מיד אחר כך מה מותר לו לעשות.",
          tone: "warn",
          okLabel: "הפוך למנהל",
        }
      : {
          title: "להחזיר את " + name + " לעובד?",
          message: "כל ההרשאות שלו כמנהל יוסרו.",
          tone: "warn",
          okLabel: "החזר לעובד",
        }
  );
  if (!ok) return;
  // A new manager starts with no permissions; the owner turns on what's needed.
  const patch = role === "admin" ? { role, permissions: {} } : { role, permissions: null };
  const { error } = await sb.from("profiles").update(patch).eq("id", emp.id);
  if (error) return toast("שמירה נכשלה — " + friendlyError(error), "err");
  logAction("manager_role_changed", { employee_id: emp.id, role });
  await loadEmployees();
  toast(role === "admin" ? "נוסף מנהל ✓" : "הוחזר לעובד ✓");
  render();
}

async function saveScope(emp, next) {
  const { error } = await sb.from("profiles").update({ manage_station_ids: next }).eq("id", emp.id);
  if (error) {
    toast("שמירה נכשלה — " + friendlyError(error), "err");
    return render();
  }
  emp.manage_station_ids = next;
  logAction("manager_stations_updated", { employee_id: emp.id, stations: next });
  toast("ה" + stWord(true) + " עודכנו");
  render();
}

// Which stations a manager may schedule. null = all.
function scopeChips(emp, editable) {
  const scope = Array.isArray(emp.manage_station_ids) ? emp.manage_station_ids : null;
  const all = scope === null;
  const wrap = e("div", { class: "mc-scope" }, [
    e("div", { class: "mc-perm-l" }, "באילו " + stWord(true)),
    e("div", { class: "mc-hint" }, "מגביל עריכת סידור ל" + stWord(true) + " שנבחרו"),
  ]);
  const chips = e("div", { class: "se-days", style: "margin-top:6px" });
  chips.appendChild(
    e(
      "button",
      {
        type: "button",
        class: "se-day" + (all ? " on" : ""),
        style: "padding:0 12px",
        disabled: editable ? null : "disabled",
        onclick: () => saveScope(emp, all ? STATIONS.slice(0, 1).map((x) => x.id) : null),
      },
      "כל ה" + stWord(true)
    )
  );
  STATIONS.forEach((st) => {
    const on = !all && scope.includes(st.id);
    chips.appendChild(
      e(
        "button",
        {
          type: "button",
          class: "se-day no-tr" + (on ? " on" : ""),
          style: "padding:0 12px",
          disabled: editable && !all ? null : "disabled",
          onclick: () => {
            const next = on ? scope.filter((x) => x !== st.id) : [...scope, st.id];
            saveScope(emp, next.length ? next : null);
          },
        },
        st.name
      )
    );
  });
  wrap.appendChild(chips);
  return wrap;
}

function toggle(on, onClick, disabled) {
  return e(
    "button",
    {
      type: "button",
      class: "mc-switch" + (on ? " on" : ""),
      role: "switch",
      "aria-checked": String(on),
      disabled: disabled ? "disabled" : null,
      onclick: onClick,
    },
    e("span", { class: "mc-knob" })
  );
}

function managerRow(emp, editable) {
  const owner = emp.id === S.business?.owner_id;
  const perms = permsOf(emp);
  const row = e("div", { class: "mc-row" }, [
    e("div", { class: "mc-head" }, [
      e("div", { class: "mc-name no-tr" }, emp.name || "—"),
      owner
        ? e("span", { class: "mc-badge owner" }, "👑 מנהל ראשי")
        : e("span", { class: "mc-badge" }, "מנהל"),
      editable && !owner ? btn("mc-demote", "החזר לעובד", () => setRole(emp, "employee")) : null,
    ]),
  ]);
  if (owner) {
    row.appendChild(e("div", { class: "mc-hint" }, "כל ההרשאות, כולל ניהול מנהלים והעברת בעלות"));
    return row;
  }
  PERMS.forEach((p) => {
    row.appendChild(
      e("div", { class: "mc-perm" }, [
        e("div", { class: "mc-perm-txt" }, [
          e("div", { class: "mc-perm-l" }, p.label),
          e("div", { class: "mc-hint" }, p.hint),
        ]),
        toggle(
          perms[p.id],
          () => editable && savePerms(emp, { ...perms, [p.id]: !perms[p.id] }),
          !editable
        ),
      ])
    );
  });
  if (stationsEnabled()) row.appendChild(scopeChips(emp, editable));
  return row;
}

export function managersCard() {
  const card = div("card mc-card", [e("div", { class: "card-title" }, "🛡️ מנהלים והרשאות")]);
  card.dataset.settingsCat = "account";
  const active = (S.employees || []).filter((p) => !p.is_deleted);
  const managers = active
    .filter(isMgr)
    .sort((a, b) => (a.id === S.business?.owner_id ? -1 : b.id === S.business?.owner_id ? 1 : 0));

  if (!isOwner()) {
    const owner = active.find((p) => p.id === S.business?.owner_id);
    card.appendChild(
      e(
        "div",
        { class: "mc-hint", style: "margin-bottom:10px" },
        "המנהל הראשי" + (owner ? " — " : "") + (owner?.name || "") + " קובע מה כל מנהל יכול לעשות."
      )
    );
    card.appendChild(e("div", { class: "se-sub" }, "ההרשאות שלך"));
    PERMS.forEach((p) =>
      card.appendChild(
        e("div", { class: "mc-mine" }, [e("span", can(p.id) ? "✅" : "⛔"), e("span", p.label)])
      )
    );
    return card;
  }

  card.appendChild(
    e(
      "div",
      { class: "mc-hint", style: "margin-bottom:12px" },
      "בחר מה כל מנהל יכול לעשות. רק אתה יכול לשנות הרשאות, להוסיף מנהלים ולהעביר את הניהול הראשי."
    )
  );
  managers.forEach((m) => card.appendChild(managerRow(m, true)));

  // Promote an employee
  const candidates = active.filter((p) => !isMgr(p));
  if (candidates.length) {
    const sel = e(
      "select",
      { class: "fi", id: "mc-promote" },
      [e("option", { value: "" }, "בחר עובד…")].concat(
        candidates.map((p) => e("option", { value: p.id, class: "no-tr" }, p.name || "—"))
      )
    );
    card.appendChild(
      e("div", { class: "mc-add" }, [
        sel,
        btn("btn-sm btn-sm-blue", "+ הוסף מנהל", () => {
          const id = document.getElementById("mc-promote")?.value;
          const emp = candidates.find((p) => p.id === id);
          if (!emp) return toast("בחר עובד", "err");
          setRole(emp, "admin");
        }),
      ])
    );
  }
  return card;
}
