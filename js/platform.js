// platform.js — the platform owner's screen (profiles.is_super_admin).
//
// Four tabs, all through SECURITY DEFINER functions gated on
// is_platform_admin() (super admin + AAL2). Business METADATA only — no
// schedules, employee names, stations or settings of any business.
//   סקירה      — KPIs, estimated monthly revenue, what needs attention
//   עסקים      — every business: plan, status, size; manual plan changes
//                (platform_businesses / platform_set_plan)
//   פתיחת עסק  — one-time links to open a new business
//                (platform_create_biz_invite / platform_biz_invites /
//                 platform_revoke_biz_invite) → /?biz_invite=<token>
//   פעילות     — plan changes, invites, businesses opened (platform_activity)

"use strict";

import { S } from "./state.js";
import { sb } from "./sb.js";
import { e, btn, toast, friendlyError, pageHero, uiConfirm } from "./utils.js";
import { render } from "./main.js";
import { ic } from "./icons.js";
import { APP_URL } from "./email.js";
import { loadPlans, planByCode, billingState, fmtDate } from "./billing.js";

const DAY = 86400000;
const TABS = [
  ["overview", "chart-column", "סקירה"],
  ["businesses", "building-2", "עסקים"],
  ["invites", "mail", "הזמנת עסקים"],
  ["activity", "history", "פעילות"],
];

let _d = null; // { biz, invites, activity }
let _loading = false;
let _tab = "overview";
let _filter = "all";
let _lastLink = null; // the link just created, shown until the tab changes

export function platformTab() {
  return S.profile?.is_super_admin ? [{ id: "platform", icon: "globe", label: "פלטפורמה" }] : [];
}

async function load() {
  _loading = true;
  await loadPlans();
  const [b, i, a] = await Promise.all([
    sb.rpc("platform_businesses"),
    sb.rpc("platform_biz_invites"),
    sb.rpc("platform_activity", { p_limit: 150 }),
  ]);
  const err = b.error || i.error || a.error;
  if (err) toast("טעינה נכשלה — " + friendlyError(err), "err");
  _d = { biz: b.data || [], invites: i.data || [], activity: a.data || [] };
  _loading = false;
  render();
}
const reload = () => {
  _d = null;
  render();
};

const fmtDT = (iso) => {
  if (!iso) return "—";
  const d = new Date(iso);
  return (
    fmtDate(iso) +
    " " +
    String(d.getHours()).padStart(2, "0") +
    ":" +
    String(d.getMinutes()).padStart(2, "0")
  );
};
const daysUntil = (iso) => (iso ? Math.ceil((new Date(iso).getTime() - Date.now()) / DAY) : null);
const inviteLink = (token) => APP_URL + "?biz_invite=" + token;

// paying = an active/past_due subscription on a priced plan
const isPaying = (r) =>
  (r.subscription_status === "active" || r.subscription_status === "past_due") &&
  (planByCode(r.plan)?.price_ils || 0) > 0;
const isTrial = (r) => r.subscription_status === "trialing" && r.plan !== "comp";

function kind(r) {
  if (!r.billing_ok) return "blocked";
  if (r.plan === "comp") return "comp";
  if (isTrial(r)) return "trial";
  if (isPaying(r)) return "paying";
  return "other";
}
const KIND = {
  blocked: ["חסום", "bad"],
  comp: ["ללא חיוב", "mute"],
  trial: ["ניסיון", "warn"],
  paying: ["משלם", "ok"],
  other: ["פעיל", "ok"],
};

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("הועתק");
  } catch {
    toast("ההעתקה נכשלה — סמנו והעתיקו ידנית", "err");
  }
}

// ── KPI tile ─────────────────────────────────────────────────────────────
function kpi(icon, val, lbl, color) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  return e(
    "div",
    {
      class: "kpi",
      style: `--kpi-glow:rgba(${r},${g},${b},0.22);--kpi-accent:rgba(${r},${g},${b},0.7);border-color:rgba(${r},${g},${b},0.2)`,
    },
    [
      e("div", { class: "kpi-icon", style: "color:" + color }, [ic(icon, 20)]),
      e("div", { class: "kpi-val no-tr", style: "color:" + color }, String(val)),
      e("div", { class: "kpi-lbl" }, lbl),
    ]
  );
}

// ── Overview ─────────────────────────────────────────────────────────────
function overview() {
  const { biz, invites } = _d;
  const paying = biz.filter(isPaying);
  const trials = biz.filter((r) => isTrial(r) && r.billing_ok);
  const blocked = biz.filter((r) => !r.billing_ok);
  const mrr = paying.reduce((n, r) => n + (planByCode(r.plan)?.price_ils || 0), 0);
  const users = biz.reduce((n, r) => n + (r.employees || 0), 0);
  const pendingInv = invites.filter((i) => i.status === "pending");

  const out = [
    e("div", { class: "kpi-grid pl-kpis" }, [
      kpi("building-2", biz.length, "עסקים", "#3B82F6"),
      kpi("credit-card", paying.length, "משלמים", "#10B981"),
      kpi("hourglass", trials.length, "בניסיון", "#F59E0B"),
      kpi("users", users, "משתמשים", "#8B5CF6"),
    ]),
    e("div", { class: "card pl-mrr" }, [
      e("div", [
        e("div", { class: "pl-mrr-l" }, "הכנסה חודשית משוערת"),
        e(
          "div",
          { class: "pl-mrr-v no-tr" },
          mrr.toLocaleString("he-IL", {
            style: "currency",
            currency: "ILS",
            maximumFractionDigits: 0,
          })
        ),
        e("div", { class: "se-hint" }, "לפני מע״מ, לפי מחירון החבילות, מעסקים עם מנוי פעיל"),
      ]),
      e(
        "div",
        { class: "pl-mrr-plans" },
        ["small", "medium", "large", "enterprise"].map((c) => {
          const n = paying.filter((r) => r.plan === c).length;
          return e("div", { class: "pl-mrr-p" }, [
            e("b", { class: "no-tr" }, String(n)),
            e("span", planByCode(c)?.name || c),
          ]);
        })
      ),
    ]),
  ];

  // What needs attention
  const att = [];
  trials
    .filter((r) => daysUntil(r.trial_ends_at) !== null && daysUntil(r.trial_ends_at) <= 7)
    .forEach((r) =>
      att.push([
        "hourglass",
        "warn",
        r.name,
        "הניסיון נגמר " +
          (daysUntil(r.trial_ends_at) <= 0
            ? "היום"
            : "בעוד " + daysUntil(r.trial_ends_at) + " ימים"),
      ])
    );
  blocked.forEach((r) => att.push(["ban", "bad", r.name, "חסום — המנוי או הניסיון נגמרו"]));
  biz
    .filter((r) => !r.onboarded && Date.now() - new Date(r.created_at).getTime() > 3 * DAY)
    .forEach((r) =>
      att.push(["triangle-alert", "warn", r.name, "נפתח לפני יותר מ-3 ימים ועדיין לא סיים את האשף"])
    );
  pendingInv
    .filter((i) => daysUntil(i.expires_at) <= 3)
    .forEach((i) =>
      att.push([
        "mail",
        "mute",
        i.email,
        "קישור לפתיחת עסק פג בעוד " + Math.max(daysUntil(i.expires_at), 0) + " ימים ולא נוצל",
      ])
    );

  out.push(
    e("div", { class: "card" }, [
      e("div", { class: "card-title pl-h" }, [
        ic("triangle-alert", 18),
        e("span", "דורש תשומת לב"),
      ]),
      att.length
        ? e(
            "div",
            { class: "pl-list" },
            att.map(([icon, tone, who, what]) =>
              e("div", { class: "pl-li" }, [
                e("span", { class: "pl-dot " + tone }, [ic(icon, 15)]),
                e("div", [
                  e("div", { class: "pl-li-t no-tr" }, who),
                  e("div", { class: "pl-li-s" }, what),
                ]),
              ])
            )
          )
        : e("div", { class: "pl-empty" }, [ic("circle-check", 18), e("span", "הכל תקין")]),
    ])
  );

  // Latest signups
  const latest = [...biz].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, 5);
  out.push(
    e("div", { class: "card" }, [
      e("div", { class: "card-title pl-h" }, [ic("sparkles", 18), e("span", "עסקים אחרונים")]),
      e(
        "div",
        { class: "pl-list" },
        latest.map((r) => {
          const [lbl, tone] = KIND[kind(r)];
          return e("div", { class: "pl-li" }, [
            e("span", { class: "pl-dot " + tone }, [ic("building-2", 15)]),
            e("div", { style: "flex:1" }, [
              e("div", { class: "pl-li-t no-tr" }, r.name || "—"),
              e(
                "div",
                { class: "pl-li-s" },
                "נפתח " + fmtDate(r.created_at) + " · " + r.employees + " משתמשים"
              ),
            ]),
            e("span", { class: "pl-badge " + tone }, lbl),
          ]);
        })
      ),
    ])
  );
  return out;
}

// ── Businesses ───────────────────────────────────────────────────────────
function planForm(r) {
  const form = e("div", { class: "pl-form" });
  form.append(
    e(
      "select",
      { class: "fi", name: "plan" },
      _plansList().map((p) =>
        e("option", { value: p.code, selected: p.code === r.plan ? "selected" : null }, p.name)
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
      title: "בתוקף עד",
      value:
        (r.subscription_status === "trialing" ? r.trial_ends_at : r.plan_expires_at || "")?.slice?.(
          0,
          10
        ) || "",
    }),
    btn("btn-sm btn-sm-blue", "שמירה", () => setPlan(r, form))
  );
  return form;
}
const _plansList = () =>
  ["trial", "small", "medium", "large", "enterprise", "comp"].map(planByCode).filter(Boolean);

async function setPlan(row, form) {
  const plan = form.querySelector("[name=plan]").value;
  const status = form.querySelector("[name=status]").value;
  const until = form.querySelector("[name=until]").value;
  const ok = await uiConfirm({
    title: "לעדכן מנוי?",
    message: (row.name || "") + " ← " + (planByCode(plan)?.name || plan),
    okLabel: "עדכון",
    tone: "info",
  });
  if (!ok) return;
  const { error } = await sb.rpc("platform_set_plan", {
    p_biz: row.id,
    p_plan: plan,
    p_status: status,
    p_until: until ? new Date(until + "T23:59:59").toISOString() : null,
  });
  if (error) return toast("שמירה נכשלה — " + friendlyError(error), "err");
  toast("המנוי עודכן");
  load();
}

function businesses() {
  const FILTERS = [
    ["all", "הכל"],
    ["paying", "משלמים"],
    ["trial", "בניסיון"],
    ["blocked", "חסומים"],
    ["comp", "ללא חיוב"],
  ];
  const rows = _d.biz.filter((r) => _filter === "all" || kind(r) === _filter);
  const list = e("div", { class: "pl-bizlist" });
  rows.forEach((r) => {
    const [lbl, tone] = KIND[kind(r)];
    const st = billingState(r);
    const plan = planByCode(r.plan);
    const cap = plan?.max_employees;
    list.appendChild(
      e(
        "div",
        {
          class: "card pl-row",
          "data-q": ((r.name || "") + " " + (r.owner_email || "")).toLowerCase(),
        },
        [
          e("div", { class: "pl-head" }, [
            e("div", { class: "pl-avatar no-tr" }, (r.name || "?").trim().charAt(0)),
            e("div", { style: "flex:1;min-width:0" }, [
              e("div", { class: "pl-name no-tr" }, r.name || "—"),
              e("div", { class: "se-hint no-tr" }, r.owner_email || ""),
            ]),
            e("span", { class: "pl-badge " + tone }, lbl),
          ]),
          e("div", { class: "pl-meta" }, [
            e("span", [ic("credit-card", 13), e("span", plan?.name || r.plan)]),
            e("span", [
              ic("users", 13),
              e("span", r.employees + (cap ? " מתוך " + cap : "") + " משתמשים"),
            ]),
            e("span", [ic("calendar-days", 13), e("span", "נפתח " + fmtDate(r.created_at))]),
            e("span", [
              ic(r.onboarded ? "circle-check" : "hourglass", 13),
              e("span", r.onboarded ? "הוגדר" : "באשף"),
            ]),
            st.kind === "trial"
              ? e("span", [ic("hourglass", 13), e("span", "ניסיון עד " + fmtDate(r.trial_ends_at))])
              : null,
            r.plan_expires_at
              ? e("span", [
                  ic("calendar-range", 13),
                  e("span", "מנוי עד " + fmtDate(r.plan_expires_at)),
                ])
              : null,
          ]),
          cap
            ? e(
                "div",
                { class: "pl-cap" },
                e("i", {
                  style: "width:" + Math.min(100, Math.round((r.employees / cap) * 100)) + "%",
                })
              )
            : null,
          e("details", { class: "pl-edit" }, [e("summary", "שינוי מנוי"), planForm(r)]),
        ]
      )
    );
  });
  const search = e("input", {
    class: "fi pl-search",
    type: "search",
    placeholder: "חיפוש לפי שם עסק או מייל",
    oninput: (ev) => {
      const q = ev.target.value.trim().toLowerCase();
      list.querySelectorAll(".pl-row").forEach((el) => {
        el.style.display = !q || el.getAttribute("data-q").includes(q) ? "" : "none";
      });
    },
  });
  return [
    e("div", { class: "pl-tools" }, [
      e("div", { class: "pl-search-w" }, [ic("search", 16), search]),
      e(
        "div",
        { class: "pl-chips" },
        FILTERS.map(([k, l]) =>
          e(
            "button",
            {
              type: "button",
              class: "pl-chip" + (_filter === k ? " on" : ""),
              onclick: () => {
                _filter = k;
                render();
              },
            },
            [
              e("span", l),
              e(
                "b",
                { class: "no-tr" },
                String(k === "all" ? _d.biz.length : _d.biz.filter((r) => kind(r) === k).length)
              ),
            ]
          )
        )
      ),
    ]),
    rows.length ? list : e("div", { class: "card pl-empty" }, "אין עסקים בסינון הזה"),
  ];
}

// ── Open a business (invites) ────────────────────────────────────────────
async function createInvite(form) {
  const email = form.querySelector("[name=email]").value;
  const note = form.querySelector("[name=note]").value;
  const days = +form.querySelector("[name=days]").value;
  const { data, error } = await sb.rpc("platform_create_biz_invite", {
    p_email: email,
    p_note: note,
    p_days: days,
  });
  if (error) return toast("יצירה נכשלה — " + friendlyError(error), "err");
  const row = Array.isArray(data) ? data[0] : data;
  _lastLink = {
    email: email.trim().toLowerCase(),
    note,
    url: inviteLink(row.token),
    expires: row.expires_at,
  };
  toast("הקישור נוצר");
  load();
}

function shareButtons(link) {
  const msg =
    "שלום! זה הקישור לפתיחת העסק שלכם במשמרת:\n" +
    link.url +
    "\nהקישור אישי, לשימוש חד-פעמי, ובתוקף עד " +
    fmtDate(link.expires) +
    ". 14 יום ניסיון חינם.";
  return e("div", { class: "pl-share" }, [
    btn("btn-sm btn-sm-blue", "העתקת קישור", () => copy(link.url)),
    e(
      "a",
      {
        class: "btn-sm",
        href: "https://wa.me/?text=" + encodeURIComponent(msg),
        target: "_blank",
        rel: "noopener",
      },
      "וואטסאפ"
    ),
    e(
      "a",
      {
        class: "btn-sm",
        href:
          "mailto:" +
          encodeURIComponent(link.email) +
          "?subject=" +
          encodeURIComponent("פתיחת עסק במשמרת") +
          "&body=" +
          encodeURIComponent(msg),
      },
      "מייל"
    ),
  ]);
}

const INV_ST = {
  pending: ["ממתין", "warn"],
  used: ["נוצל", "ok"],
  revoked: ["בוטל", "mute"],
  expired: ["פג", "mute"],
};

function invites() {
  const form = e("div", { class: "pl-inv-form" }, [
    e("label", [
      e("span", "מייל של בעל העסק"),
      e("input", {
        class: "fi",
        type: "email",
        name: "email",
        dir: "ltr",
        placeholder: "owner@business.co.il",
      }),
    ]),
    e("label", [
      e("span", "הערה (לא חובה)"),
      e("input", { class: "fi", name: "note", placeholder: "למשל: מסעדה בתל אביב, 12 עובדים" }),
    ]),
    e("label", [
      e("span", "תוקף"),
      e(
        "select",
        { class: "fi", name: "days" },
        [
          [7, "7 ימים"],
          [14, "14 ימים"],
          [30, "30 ימים"],
        ].map(([v, l]) =>
          e("option", { value: String(v), selected: v === 14 ? "selected" : null }, l)
        )
      ),
    ]),
  ]);
  form.appendChild(btn("btn-primary pl-inv-btn", "יצירת קישור", () => createInvite(form)));

  const out = [
    e("div", { class: "card" }, [
      e("div", { class: "card-title pl-h" }, [ic("plus", 18), e("span", "קישור לפתיחת עסק חדש")]),
      e(
        "div",
        { class: "se-hint", style: "margin-bottom:12px" },
        "קישור אישי וחד-פעמי. בעל העסק נרשם דרכו, פותח את העסק ועובר את אשף ההגדרה. העסק מתחיל ב-14 יום ניסיון."
      ),
      form,
      _lastLink
        ? e("div", { class: "pl-new" }, [
            e("div", { class: "pl-new-h" }, [
              ic("circle-check", 16),
              e("span", "הקישור מוכן — שלחו אותו ל-"),
              e("b", { class: "no-tr" }, _lastLink.email),
            ]),
            e("div", { class: "pl-link no-tr", dir: "ltr" }, _lastLink.url),
            shareButtons(_lastLink),
          ])
        : null,
    ]),
  ];

  const list = _d.invites;
  out.push(
    e("div", { class: "card" }, [
      e("div", { class: "card-title pl-h" }, [ic("mail", 18), e("span", "קישורים שנשלחו")]),
      list.length
        ? e(
            "div",
            { class: "pl-list" },
            list.map((i) => {
              const [lbl, tone] = INV_ST[i.status] || [i.status, "mute"];
              return e("div", { class: "pl-li" }, [
                e("span", { class: "pl-dot " + tone }, [
                  ic(i.status === "used" ? "circle-check" : "mail", 15),
                ]),
                e("div", { style: "flex:1;min-width:0" }, [
                  e("div", { class: "pl-li-t no-tr" }, i.email),
                  e(
                    "div",
                    { class: "pl-li-s" },
                    [
                      i.note,
                      "נוצר " + fmtDate(i.created_at),
                      i.status === "used"
                        ? "נפתח: " + (i.business_name || "") + " (" + fmtDate(i.used_at) + ")"
                        : i.status === "pending"
                          ? "בתוקף עד " + fmtDate(i.expires_at)
                          : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  ),
                ]),
                e("span", { class: "pl-badge " + tone }, lbl),
                i.token
                  ? e("div", { class: "pl-li-act" }, [
                      btn("btn-sm", "העתקה", () => copy(inviteLink(i.token))),
                      btn("btn-sm btn-sm-red", "ביטול", async () => {
                        const ok = await uiConfirm({
                          title: "לבטל את הקישור?",
                          message: "הקישור ל-" + i.email + " יפסיק לעבוד.",
                          okLabel: "ביטול הקישור",
                          tone: "danger",
                        });
                        if (!ok) return;
                        const { error } = await sb.rpc("platform_revoke_biz_invite", {
                          p_id: i.id,
                        });
                        if (error) return toast("נכשל — " + friendlyError(error), "err");
                        toast("הקישור בוטל");
                        load();
                      }),
                    ])
                  : null,
              ]);
            })
          )
        : e("div", { class: "pl-empty" }, "עוד לא נוצרו קישורים"),
    ])
  );
  return out;
}

// ── Activity ─────────────────────────────────────────────────────────────
const ACT = {
  set_plan: ["credit-card", "ok", "עדכון מנוי"],
  biz_invite_created: ["mail", "warn", "נוצר קישור לפתיחת עסק"],
  biz_invite_revoked: ["ban", "mute", "בוטל קישור לפתיחת עסק"],
  business_opened: ["building-2", "ok", "נפתח עסק חדש"],
};
const STATUS_HE = {
  trialing: "ניסיון",
  active: "פעיל",
  past_due: "תשלום בעיכוב",
  canceled: "בוטל",
};

function activity() {
  const list = _d.activity;
  if (!list.length) return [e("div", { class: "card pl-empty" }, "אין עדיין פעילות")];
  return [
    e(
      "div",
      { class: "card pl-timeline" },
      list.map((a) => {
        const [icon, tone, lbl] = ACT[a.action] || ["history", "mute", a.action];
        const d = a.details || {};
        const extra =
          a.action === "set_plan"
            ? [
                planByCode(d.plan)?.name || d.plan,
                STATUS_HE[d.status] || d.status,
                d.until ? "עד " + fmtDate(d.until) : null,
              ]
            : [d.email];
        return e("div", { class: "pl-tl" }, [
          e("span", { class: "pl-dot " + tone }, [ic(icon, 15)]),
          e("div", { style: "flex:1;min-width:0" }, [
            e("div", { class: "pl-li-t" }, [
              e("span", lbl),
              a.business_name ? e("b", { class: "no-tr" }, " · " + a.business_name) : null,
            ]),
            e("div", { class: "pl-li-s no-tr" }, extra.filter(Boolean).join(" · ")),
          ]),
          e("span", { class: "pl-time no-tr" }, fmtDT(a.at)),
        ]);
      })
    ),
  ];
}

// ── Screen ───────────────────────────────────────────────────────────────
export function viewPlatform() {
  // Platform owner only (Hebrew) — kept out of the i18n translator.
  const wrap = e("div", { class: "pl-wrap no-tr" });
  wrap.appendChild(
    pageHero({
      icon: "globe",
      title: "ניהול פלטפורמה",
      sub: "עסקים, מנויים ופתיחת עסקים — מטא-דאטה בלבד, בלי נתוני העסקים",
      accent: "#3B82F6",
      side: btn("btn-sm", "רענון", reload),
    })
  );
  if (!S.profile?.is_super_admin) {
    wrap.appendChild(e("div", { class: "card" }, "אין הרשאה"));
    return wrap;
  }
  wrap.appendChild(
    e(
      "div",
      { class: "pl-tabs" },
      TABS.map(([id, icon, lbl]) =>
        e(
          "button",
          {
            type: "button",
            class: "pl-tab" + (_tab === id ? " on" : ""),
            onclick: () => {
              _tab = id;
              if (id !== "invites") _lastLink = null;
              render();
            },
          },
          [ic(icon, 16), e("span", lbl)]
        )
      )
    )
  );
  if (_d === null) {
    if (!_loading) load();
    wrap.appendChild(e("div", { class: "card pl-empty" }, "טוען…"));
    return wrap;
  }
  const body = { overview, businesses, invites, activity }[_tab]();
  wrap.appendChild(e("div", { class: "pl-body" }, body));
  return wrap;
}
