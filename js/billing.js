// billing.js — subscription UI.
//
//  • billingCard()     — "💳 מנוי" card in Settings → account (owner sees plans
//                         and how to subscribe; other managers see the status).
//  • billingBanner()   — strip at the top of the app when the trial is ending or
//                         the subscription lapsed (managers only).
//  The platform owner's screen lives in platform.js.
//
// Billing state lives on businesses (plan, subscription_status, trial_ends_at,
// plan_expires_at); only the service role / platform functions may change it,
// and has_perm() turns managers read-only once business_billing_ok() is false.
// A payment provider plugs in later by writing those same columns from a
// webhook; until then plans are activated manually from viewPlatform() (platform.js).

"use strict";

import { S } from "./state.js";
import { sb } from "./sb.js";
import { e, div, btn, toast, friendlyError, pageHero } from "./utils.js";
import { render } from "./main.js";
import { isManager, isOwner } from "./roles.js";
import { CONTACT_EMAIL } from "./landing.js";

const DAY = 86400000;
export const fmtDate = (iso) => {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.getDate() + "/" + (d.getMonth() + 1) + "/" + d.getFullYear();
};

let _plans = null;
let _plansPromise = null;
// One shared request; callers that need a re-render chain on the same promise.
export function loadPlans() {
  if (!_plansPromise) {
    _plansPromise = sb
      .from("plans")
      .select("code,name,max_employees,price_ils,sort_order,public")
      .order("sort_order")
      .then(({ data }) => (_plans = data || []));
  }
  return _plansPromise;
}
export const planByCode = (c) => (_plans || []).find((p) => p.code === c);

// What the business can do right now — mirrors business_billing_ok() in SQL.
export function billingState(b = S.business) {
  if (!b || b.subscription_status === undefined) return { ok: true, kind: "unknown" };
  const now = Date.now();
  const grace = 3 * DAY;
  if (b.plan === "comp") return { ok: true, kind: "comp" };
  if (b.subscription_status === "trialing") {
    const end = b.trial_ends_at ? new Date(b.trial_ends_at).getTime() : 0;
    const daysLeft = Math.ceil((end - now) / DAY);
    return { ok: end + grace > now, kind: "trial", daysLeft, end: b.trial_ends_at };
  }
  if (b.subscription_status === "active" || b.subscription_status === "past_due") {
    const end = b.plan_expires_at ? new Date(b.plan_expires_at).getTime() : null;
    const daysLeft = end ? Math.ceil((end - now) / DAY) : null;
    return {
      ok: end === null || end + grace > now,
      kind: b.subscription_status === "past_due" ? "past_due" : "active",
      daysLeft,
      end: b.plan_expires_at,
    };
  }
  return { ok: false, kind: "canceled" };
}

const contactLink = (planName) =>
  "mailto:" +
  CONTACT_EMAIL +
  "?subject=" +
  encodeURIComponent("מנוי למשמרת — " + (S.business?.name || "")) +
  "&body=" +
  encodeURIComponent(
    "שם העסק: " +
      (S.business?.name || "") +
      "\nחבילה מבוקשת: " +
      (planName || "") +
      "\nמזהה עסק: " +
      (S.business?.id || "")
  );

export function billingBanner() {
  if (!isManager() || !S.business) return null;
  const st = billingState();
  if (st.kind === "unknown" || st.kind === "comp") return null;
  let text = null,
    tone = "warn";
  if (!st.ok) {
    text = "המנוי לא פעיל — המערכת במצב צפייה בלבד. לחידוש: הגדרות ← חשבון ← מנוי";
    tone = "danger";
  } else if (st.kind === "trial" && st.daysLeft <= 5) {
    text =
      st.daysLeft > 0
        ? "תקופת הניסיון מסתיימת בעוד " + st.daysLeft + " ימים"
        : "תקופת הניסיון הסתיימה — עוד כמה ימי חסד לבחירת חבילה";
  } else if (st.kind === "past_due") {
    text = "יש בעיה בתשלום האחרון — כדאי לעדכן אמצעי תשלום";
  } else if (st.kind === "active" && st.daysLeft !== null && st.daysLeft <= 5) {
    text = "המנוי מסתיים בעוד " + Math.max(0, st.daysLeft) + " ימים";
  }
  if (!text) return null;
  return e("div", { class: "bl-banner " + tone, role: "status" }, [
    e("span", text),
    isOwner()
      ? btn("bl-banner-btn", "למנוי", () => {
          S.view = "settings";
          S.settingsTab = "account";
          render();
        })
      : null,
  ]);
}

export function billingCard() {
  const card = div("card bl-card", [e("div", { class: "card-title" }, "💳 מנוי")]);
  card.dataset.settingsCat = "account";
  card.dataset.personal = "1";
  if (!_plans) {
    if (!_plansPromise) loadPlans().then(() => render());
    card.appendChild(e("div", { class: "se-hint" }, "טוען…"));
    return card;
  }
  const b = S.business || {};
  const st = billingState();
  const plan = planByCode(b.plan);
  const used = (S.employees || []).filter((p) => !p.is_deleted).length;
  const limit = plan?.max_employees;

  const status =
    st.kind === "comp"
      ? "חשבון ללא חיוב"
      : st.kind === "trial"
        ? st.daysLeft > 0
          ? "ניסיון חינם · נשארו " + st.daysLeft + " ימים"
          : "הניסיון הסתיים"
        : st.kind === "active"
          ? "פעיל" + (st.end ? " · עד " + fmtDate(st.end) : "")
          : st.kind === "past_due"
            ? "תשלום בעיכוב"
            : "לא פעיל";
  card.appendChild(
    e("div", { class: "bl-status " + (st.ok ? "ok" : "bad") }, [
      e("div", [
        e("div", { class: "bl-plan" }, plan && plan.public ? "חבילה " + plan.name : status),
        plan && plan.public ? e("div", { class: "se-hint" }, status) : null,
      ]),
      e("div", { class: "bl-usage" }, [
        e("b", String(used)),
        e("span", { class: "se-hint" }, limit ? "מתוך " + limit + " עובדים" : "עובדים"),
      ]),
    ])
  );

  if (st.kind === "comp" || !isOwner()) {
    if (!isOwner() && st.kind !== "comp")
      card.appendChild(e("div", { class: "se-hint" }, "את המנוי מנהל המנהל הראשי."));
    return card;
  }

  card.appendChild(e("div", { class: "se-sub" }, "החבילות"));
  const pub = _plans.filter((p) => p.public);
  card.appendChild(
    e(
      "div",
      { class: "bl-plans" },
      pub.map((p) => {
        const current = p.code === b.plan && st.kind !== "trial";
        const tooSmall = p.max_employees != null && used > p.max_employees;
        return e("div", { class: "bl-p" + (current ? " cur" : "") }, [
          e("div", { class: "bl-p-name" }, p.name),
          e("div", { class: "bl-p-price" }, p.price_ils != null ? "₪" + p.price_ils : "בהצעת מחיר"),
          e("div", { class: "se-hint" }, p.price_ils != null ? "לחודש + מע״מ" : " "),
          e(
            "div",
            { class: "bl-p-lim" },
            p.max_employees != null ? "עד " + p.max_employees + " עובדים" : "ללא הגבלה"
          ),
          current
            ? e("div", { class: "bl-p-cur" }, "החבילה שלכם")
            : tooSmall
              ? e("div", { class: "se-hint" }, "קטנה מדי לצוות הנוכחי")
              : e(
                  "a",
                  { class: "btn-sm btn-sm-blue bl-p-btn", href: contactLink(p.name) },
                  "בחירה"
                ),
        ]);
      })
    )
  );
  card.appendChild(
    e(
      "div",
      { class: "se-hint", style: "margin-top:8px" },
      "בחירת חבילה פותחת פנייה אלינו במייל; נחזור אליכם עם פרטי התשלום ונפעיל את המנוי. תשלום מקוון בכרטיס אשראי — בקרוב."
    )
  );
  return card;
}
