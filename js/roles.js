"use strict";

// roles.js — the active-identity accessors and role predicates.
//
// A single source of truth for 'who is the app currently acting as?' — centralized
// here so impersonation ('test as employee' mode) flows through one code path.
//
// Contents:
//  - getActiveEmpId()      : impersonated employee's id, else the logged-in user's.
//  - getActiveProfile()    : full profile object for the active identity.
//  - isManager()           : true if the LOGGED-IN user is admin/manager AND not
//                            in test-as-employee mode (impersonation downgrades).
//  - isAdmin()             : strict admin check (manager returns false).
//
// Dependencies at call time: `S` (state.js).

// Returns the active acting employee ID:
// - In test-as-employee mode: the viewed employee's ID
// - Otherwise: the logged-in user's ID
import { S } from "./state.js";
export function getActiveEmpId() {
  return S.testAsEmployee && S.empViewId ? S.empViewId : S.user?.id;
}

// Returns the active acting profile object
export function getActiveProfile() {
  if (S.testAsEmployee && S.empViewId) {
    return S.employees.find((e) => e.id === S.empViewId) || S.profile;
  }
  return S.profile;
}

export function isManager() {
  if (S.testAsEmployee) return false;
  return S.profile?.role === "admin" || S.profile?.role === "manager";
}
// Read-only user ("צפייה בלבד"): sees published schedules, submits nothing,
// is never scheduled. The DB rejects their writes too (block_viewer_writes).
export function isViewer() {
  return S.profile?.role === "viewer";
}
// Employee-mode UI (employee or viewer).
export function isEmployeeRole() {
  return S.profile?.role === "employee" || S.profile?.role === "viewer";
}
export function isAdmin() {
  return S.profile?.role === "admin";
}

// The business owner ("מנהל ראשי") — always has every permission, and is the
// only one who changes roles / permissions (enforced in the DB as well).
export function isOwner() {
  return !!S.user && !!S.business?.owner_id && S.business.owner_id === S.user.id;
}
// Manager permissions. profiles.permissions NULL = everything (the default for
// managers who existed before permissions); otherwise only keys set to true.
export const PERMS = [
  {
    id: "schedule",
    label: "עריכת ופרסום סידור",
    hint: "שיבוץ, שיבוץ אוטומטי, פרסום, הגשת חסימות בשם עובד",
  },
  { id: "requests", label: "אישור חופשות וחילופים", hint: "אישור או דחייה של בקשות עובדים" },
  { id: "employees", label: "ניהול עובדים והזמנות", hint: "הוספה, עריכה, הזמנות, הגבלות וכשירות" },
  { id: "settings", label: "הגדרות העסק", hint: "משמרות, שעות, דדליינים, תגיות" },
];
export function can(perm) {
  if (!isManager()) return false;
  if (isOwner()) return true;
  const p = S.profile?.permissions;
  return p == null || p[perm] === true;
}
