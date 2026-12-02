// features-card.js — "🧩 תכונות" in Settings → כללי.
// Optional features per business (businesses.enabled_features, a key that is
// missing counts as on — see isFeatureEnabled). The business decides what it
// needs: e.g. qualifications (כשירות + system tags) matter to a SOC / control
// room and are off by default for new businesses. Saved immediately; the DB
// write is allowed by biz_update (has_perm('settings')).

"use strict";

import { S } from "./state.js";
import { sb } from "./sb.js";
import { e, div, toast, friendlyError } from "./utils.js";
import { render } from "./main.js";
import { can } from "./roles.js";
import { isFeatureEnabled } from "./helpers.js";
import { logAction } from "./audit.js";
import { isConfigV2, loadShiftConfig } from "./shift-config.js";
import { invalidateMemo } from "./memo.js";

const featureOn = (f) =>
  f.defaultOff ? S.business?.enabled_features?.[f.key] === true : isFeatureEnabled(f.key);

export const OPTIONAL_FEATURES = [
  {
    key: "job_roles",
    icon: "👷",
    title: "תפקידים בתוך משמרת",
    text: "לארגון עם כמה סוגי עובדים, למשל מאבטחים ובודקים: בכל משמרת קובעים כמה צריך מכל תפקיד, והשיבוץ האוטומטי מתחשב בזה.",
    defaultOff: true, // must be turned on explicitly
    needsV2: true,
  },
  {
    key: "qualifications",
    icon: "🎯",
    title: "כשירות ותגיות מערכות",
    text: "מעקב אחרי עובדים שהוסמכו למערכות או למשמרות, ומתי ההסמכה פגה. מתאים בעיקר למוקדים וחדרי בקרה.",
  },
  {
    key: "swaps",
    icon: "🔄",
    title: "חילופי משמרות",
    text: "עובדים מבקשים להחליף או למסור משמרת, והמנהל מאשר.",
  },
  {
    key: "calendar_export",
    icon: "📆",
    title: "ייצוא ליומן",
    text: "עובדים מוסיפים את המשמרות שלהם ליומן בטלפון.",
  },
  {
    key: "push_notifications",
    icon: "🔔",
    title: "התראות Push",
    text: "התראות לטלפון על סידור שפורסם, אישורים ובקשות.",
  },
];

async function setFeature(key, on) {
  const next = { ...(S.business.enabled_features || {}), [key]: on };
  const { error } = await sb
    .from("businesses")
    .update({ enabled_features: next })
    .eq("id", S.business.id);
  if (error) {
    toast("השמירה נכשלה — " + friendlyError(error), "err");
    render();
    return;
  }
  S.business.enabled_features = next;
  logAction("feature_toggled", { feature: key, enabled: on });
  if (key === "job_roles") {
    // roles are loaded with the shift config
    S.shiftEditor = null;
    await loadShiftConfig(sb, S.business);
    invalidateMemo();
  }
  toast(on ? "התכונה הופעלה" : "התכונה כובתה");
  render();
}

export function featuresCard() {
  const editable = can("settings");
  const card = div("card", [e("div", { class: "card-title" }, "🧩 תכונות")]);
  card.appendChild(
    e(
      "div",
      { class: "se-hint", style: "margin-bottom:12px" },
      "הפעילו רק את מה שהעסק שלכם צריך. תכונה כבויה נעלמת מהתפריט ומההגדרות, והנתונים שלה נשמרים."
    )
  );
  OPTIONAL_FEATURES.filter((f) => !f.needsV2 || isConfigV2()).forEach((f) => {
    const on = featureOn(f);
    card.appendChild(
      e("label", { class: "ft-row" + (on ? " on" : "") }, [
        e("span", { class: "ft-ic" }, f.icon),
        e("div", { class: "ft-txt" }, [e("b", f.title), e("span", f.text)]),
        e("input", {
          type: "checkbox",
          class: "ft-sw",
          checked: on ? "checked" : null,
          disabled: editable ? null : "disabled",
          onchange: (ev) => setFeature(f.key, ev.target.checked),
        }),
      ])
    );
  });
  return card;
}
