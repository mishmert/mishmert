// billing.js — subscription UI.
//
//  • billingCard()     — "💳 מנוי" card in Settings → account (owner sees plans
//                         and how to subscribe; other managers see the status).
//  • billingBanner()   — strip at the top of the app when the trial is ending or
//                         the subscription lapsed (managers only).
//  • viewPlatform()    — the platform owner's screen (profiles.is_super_admin):
//                         business METADATA only, via platform_businesses(), and
//                         manual plan activation via platform_set_plan().
//
// Billing state lives on businesses (plan, subscription_status, trial_ends_at,
// plan_expires_at); only the service role / platform functions may change it,
// and has_perm() turns managers read-only once business_billing_ok() is false.
// A payment provider plugs in later by writing those same columns from a
// webhook; until then plans are activated manually from viewPlatform().

"use strict";

import { S } from "./state.js";
import { sb } from "./sb.js";
import { e, div, btn, toast, friendlyError, pageHero } from "./utils.js";
import { render } from "./main.js";
import { isManager, isOwner } from "./roles.js";
import { CONTACT_EMAIL } from "./landing.js";

const DAY = 86400000;
const fmtDate = (iso) => {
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
const planByCode = (c) => (_plans || []).find((p) => p.code === c);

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

// ── Platform owner ─────────────────────────────────────────────────────
let _platform = null;
let _platformLoading = false;
async function loadPlatform() {
  _platformLoading = true;
  await loadPlans();
  const { data, error } = await sb.rpc("platform_businesses");
  if (error) {
    toast("טעינה נכשלה — " + friendlyError(error), "err");
    _platform = [];
  } else _platform = data || [];
  _platformLoading = false;
  render();
}

async function setPlan(row, form) {
  const plan = form.querySelector("[name=plan]").value;
  const status = form.querySelector("[name=status]").value;
  const until = form.querySelector("[name=until]").value;
  const { error } = await sb.rpc("platform_set_plan", {
    p_biz: row.id,
    p_plan: plan,
    p_status: status,
    p_until: until ? new Date(until + "T23:59:59").toISOString() : null,
  });
  if (error) return toast("שמירה נכשלה — " + friendlyError(error), "err");
  toast("עודכן ✓");
  loadPlatform();
}

export function viewPlatform() {
  const wrap = e("div", { class: "pl-wrap" });
  wrap.appendChild(
    pageHero({
      icon: "🌐",
      title: "פלטפורמה",
      sub: "עסקים ומנויים — פרטי מנוי בלבד, בלי נתוני העסקים",
      accent: "#3B82F6",
    })
  );
  if (!S.profile?.is_super_admin) {
    wrap.appendChild(e("div", { class: "card" }, "אין הרשאה"));
    return wrap;
  }
  if (_platform === null) {
    if (!_platformLoading) loadPlatform();
    wrap.appendChild(e("div", { class: "card" }, "טוען…"));
    return wrap;
  }
  const active = _platform.filter((r) => r.billing_ok).length;
  wrap.appendChild(
    e("div", { class: "pl-kpis" }, [
      e("div", { class: "kpi" }, [
        e("div", { class: "kpi-val" }, String(_platform.length)),
        e("div", "עסקים"),
      ]),
      e("div", { class: "kpi" }, [
        e("div", { class: "kpi-val" }, String(active)),
        e("div", "פעילים"),
      ]),
      e("div", { class: "kpi" }, [
        e(
          "div",
          { class: "kpi-val" },
          String(_platform.reduce((n, r) => n + (r.employees || 0), 0))
        ),
        e("div", "משתמשים"),
      ]),
    ])
  );
  const planOpts = (_plans || []).map((p) => p.code);
  _platform.forEach((r) => {
    const st = billingState(r);
    const form = e("div", { class: "pl-form" });
    form.append(
      e(
        "select",
        { class: "fi", name: "plan" },
        planOpts.map((c) =>
          e(
            "option",
            { value: c, selected: c === r.plan ? "selected" : null },
            planByCode(c)?.name || c
          )
        )
      ),
      e(
        "select",
        { class: "fi", name: "status" },
        [
          ["trialing", "ניסיון"],
          ["active", "פעיל"],
          ["past_due", "תשלום בעיכוב"],
          ["canceled", "בוטל"],
        ].map(([s, l]) =>
          e("option", { value: s, selected: s === r.subscription_status ? "selected" : null }, l)
        )
      ),
      e("input", {
        class: "fi",
        type: "date",
        name: "until",
        value: (r.plan_expires_at || r.trial_ends_at || "").slice(0, 10),
      }),
      btn("btn-sm btn-sm-blue", "שמירה", () => setPlan(r, form))
    );
    wrap.appendChild(
      e("div", { class: "card pl-row" }, [
        e("div", { class: "pl-head" }, [
          e("div", [
            e("div", { class: "pl-name no-tr" }, r.name || "—"),
            e(
              "div",
              { class: "se-hint no-tr" },
              (r.owner_email || "") + " · נפתח " + fmtDate(r.created_at)
            ),
          ]),
          e(
            "span",
            { class: "pl-badge " + (r.billing_ok ? "ok" : "bad") },
            r.billing_ok ? "פעיל" : "חסום"
          ),
        ]),
        e("div", { class: "pl-meta" }, [
          e("span", "חבילה: " + (planByCode(r.plan)?.name || r.plan)),
          e("span", "עובדים: " + r.employees),
          e("span", r.onboarded ? "הוגדר" : "באשף"),
          st.kind === "trial" ? e("span", "ניסיון עד " + fmtDate(r.trial_ends_at)) : null,
          r.plan_expires_at ? e("span", "מנוי עד " + fmtDate(r.plan_expires_at)) : null,
        ]),
        form,
      ])
    );
  });
  return wrap;
}

export function platformTab() {
  return S.profile?.is_super_admin ? [{ id: "platform", icon: "🌐", label: "פלטפורמה" }] : [];
}
