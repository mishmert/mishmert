// landing.js — the public front page (mishmert.com for a visitor with no
// session and no link parameters). "כניסה" switches to the login view; links
// from emails / invites / resets never see this page (router decides).

"use strict";

import { S } from "./state.js";
import { e, div, btn } from "./utils.js";
import { render } from "./main.js";
import { ic } from "./icons.js";
import { applyLang, cachedLang } from "./i18n.js";
import { demoSection } from "./landing-demo.js";

export const CONTACT_EMAIL = "hello@mishmert.com";
// Public price list on the front page. Off until the prices in the `plans`
// table are approved; turning it on needs no other change.
const SHOW_PRICING = false;
let _pubPlans = null;

const FEATURES = [
  {
    icon: "zap",
    title: "שיבוץ אוטומטי והוגן",
    text: "בלחיצה אחת: מאזן משמרות, סופי שבוע ושעות בין העובדים, ומכבד חופשות, חסימות ומנוחה בין משמרות.",
  },
  {
    icon: "smartphone",
    title: "העובדים מגישים מהנייד",
    text: "חסימות, חופשות, מילואים ומבחנים — העובד מגיש, המנהל מאשר, והסידור מתעדכן לבד.",
  },
  {
    icon: "repeat",
    title: "חילופים בלי טלפונים",
    text: "עובד מבקש להחליף או למסור משמרת, העמית מאשר, המנהל מאשר — ובלי התנגשויות.",
  },
  {
    icon: "building-2",
    title: "עמדות, מחלקות וסניפים",
    text: "לכל עמדה משמרות משלה. אפשר לתת לעמדה שם אחר שהעובדים רואים, כשהשם האמיתי רגיש.",
  },
  {
    icon: "shield-check",
    title: "הרשאות לכל מנהל",
    text: "מנהל ראשי קובע מה כל מנהל יכול לעשות ובאילו עמדות. אימות דו-שלבי חובה למנהלים.",
  },
  {
    icon: "languages",
    title: "עברית, English, Русский",
    text: "כל עובד בוחר את השפה שלו. עובד כאפליקציה בנייד, עם התראות ועם יומן.",
  },
];

const STEPS = [
  {
    n: "1",
    title: "מגדירים את העסק",
    text: "אשף של כמה דקות: ימים, שעות, משמרות, עמדות וחוקים — מותאם לתחום שלכם.",
  },
  {
    n: "2",
    title: "מזמינים עובדים",
    text: "קישור הזמנה במייל. כל עובד נכנס, בוחר שפה ומגיש מתי הוא לא יכול.",
  },
  {
    n: "3",
    title: "מפרסמים סידור",
    text: "שיבוץ אוטומטי, תיקונים בגרירה, פרסום — וכולם מקבלים התראה.",
  },
];

const TRUST = [
  { icon: "lock", text: "הפרדה מלאה בין עסקים ברמת מסד הנתונים" },
  { icon: "key-round", text: "אימות דו-שלבי חובה לכל מנהל" },
  { icon: "scroll-text", text: "יומן פעולות לכל שינוי" },
  { icon: "search", text: "בדיקות אבטחה אוטומטיות כל שבוע" },
];

const FAQ = [
  {
    q: "זה מתאים לעסק שלי?",
    a: "משמרת מתאימה לכל עסק שעובד במשמרות: אבטחה, מוקדים, בריאות, מסעדות, חנויות, מפעלים ומחסנים. האשף מתאים את המשמרות, הימים והחוקים לעסק שלכם.",
  },
  {
    q: "העובדים צריכים להתקין משהו?",
    a: "לא. נכנסים מהדפדפן בנייד או במחשב, ואפשר להוסיף למסך הבית כמו אפליקציה.",
  },
  {
    q: "מי רואה את המידע של העסק?",
    a: "רק המשתמשים של העסק, לפי ההרשאות שלהם. לצוות משמרת אין מסך שמציג נתוני עסקים, והגישה הטכנית לתשתית מוגבלת לתחזוקה ואבטחה.",
  },
  {
    q: "איך מצטרפים?",
    a: "כתבו לנו ונחזור אליכם עם קישור הצטרפות אישי. 14 יום ניסיון חינם, בלי כרטיס אשראי.",
  },
];

const icn = (name, size = 22) => e("span", { class: "ld-ic" }, ic(name, size));

// Business types the hero cycles through — each with its own shifts, so the
// page speaks to every kind of shift-based business, not only 24/7 ones.
const INDUSTRIES = [
  {
    word: "למסעדות",
    name: "מסעדות",
    icon: "utensils",
    rows: [
      ["בוקר", "#F59E0B"],
      ["צהריים", "#EF4444"],
      ["ערב", "#8B5CF6"],
    ],
  },
  {
    word: "לחנויות",
    name: "חנויות",
    icon: "shopping-bag",
    rows: [
      ["פתיחה", "#10B981"],
      ["סגירה", "#3B82F6"],
    ],
  },
  {
    word: "למרפאות",
    name: "מרפאות",
    icon: "hospital",
    rows: [
      ["בוקר", "#06B6D4"],
      ["אחה״צ", "#8B5CF6"],
    ],
  },
  {
    word: "לבתי קפה",
    name: "בתי קפה",
    icon: "coffee",
    rows: [
      ["פתיחה", "#F59E0B"],
      ["אמצע", "#EC4899"],
      ["סגירה", "#6366F1"],
    ],
  },
  {
    word: "למוקדים",
    name: "מוקדים",
    icon: "headphones",
    rows: [
      ["בוקר", "#F59E0B"],
      ["ערב", "#10B981"],
      ["לילה", "#6366F1"],
    ],
  },
  {
    word: "למפעלים",
    name: "מפעלים",
    icon: "factory",
    rows: [
      ["משמרת א׳", "#3B82F6"],
      ["משמרת ב׳", "#F97316"],
    ],
  },
];
const PEOPLE = ["דנה", "יוסי", "מאיה", "רון", "אבי", "נועה", "עמית"];
const CYCLE_MS = 4800;
let _ind = 0;

function mockGrid(ind) {
  const days = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳"];
  const n = ind.rows.length;
  return [
    e("div"),
    ...days.map((d) => e("div", { class: "ld-mock-day" }, d)),
    ...ind.rows.flatMap(([label, color], ri) => [
      e("div", { class: "ld-mock-lbl", style: "color:" + color }, label),
      ...days.map((_, ci) =>
        e(
          "div",
          { class: "ld-mock-cell no-tr", style: "--mc:" + color + ";--i:" + (ci * n + ri) },
          PEOPLE[(ci * 2 + ri * 3 + _ind) % PEOPLE.length]
        )
      ),
    ]),
  ];
}

// The hero: headline word + illustrated weekly grid, switching business type
// every few seconds (cells pop in, "published", next business). One timer,
// stopped once the page is gone; static under reduced motion.
function heroRotator() {
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const word = e("span", { class: "ld-grad ld-word" }, INDUSTRIES[_ind].word);
  const badgeIc = e("span", { class: "ld-mock-ind-ic" }, ic(INDUSTRIES[_ind].icon, 14));
  const badgeTx = e("span", INDUSTRIES[_ind].name);
  const grid = e("div", { class: "ld-mock-grid" }, mockGrid(INDUSTRIES[_ind]));
  const mock = e("div", { class: "ld-mock go" }, [
    e("div", { class: "ld-mock-bar" }, [
      e("span"),
      e("span"),
      e("span"),
      e("b", { class: "ld-mock-ind" }, [badgeIc, badgeTx]),
      e("b", { class: "ld-mock-auto" }, [ic("zap", 13), e("span", "שיבוץ אוטומטי")]),
    ]),
    grid,
    e("div", { class: "ld-mock-toast" }, [ic("circle-check", 15), e("span", "הסידור פורסם")]),
  ]);
  const show = (i) => {
    _ind = i % INDUSTRIES.length;
    const ind = INDUSTRIES[_ind];
    word.textContent = ind.word;
    badgeIc.replaceChildren(ic(ind.icon, 14));
    badgeTx.textContent = ind.name;
    grid.replaceChildren(...mockGrid(ind));
    [mock, word].forEach((el) => el.classList.remove("go"));
    void mock.offsetWidth; // restart the CSS animations
    [mock, word].forEach((el) => el.classList.add("go"));
  };
  if (!reduce) {
    const t = setInterval(() => {
      if (!mock.isConnected) return clearInterval(t);
      if (document.hidden) return;
      show(_ind + 1);
    }, CYCLE_MS);
  }
  const visual = e("div", { class: "ld-mock-wrap", "aria-hidden": "true" }, [
    mock,
    e("div", { class: "ld-float ld-float-a" }, [
      ic("bell", 15),
      e("span", "דנה הגישה חסימות לשבוע הבא"),
    ]),
    e("div", { class: "ld-float ld-float-b" }, [ic("repeat", 15), e("span", "החילוף אושר")]),
  ]);
  return { word, visual };
}

function industriesSection() {
  return e("section", { class: "ld-sec" }, [
    e("h2", { class: "ld-rv" }, "מתאים לכל עסק שעובד במשמרות"),
    e(
      "p",
      { class: "ld-sub ld-rv" },
      "המשמרות, השעות, הימים והחוקים — הכל מוגדר לפי העסק שלכם. בלי לילות? בלי סופ״ש? אין בעיה."
    ),
    e(
      "div",
      { class: "ld-inds" },
      INDUSTRIES.map((ind, i) =>
        e("div", { class: "ld-ind ld-rv", style: "--d:" + i * 70 + "ms" }, [
          icn(ind.icon, 20),
          e("b", ind.name),
          e(
            "div",
            { class: "ld-ind-sh" },
            ind.rows.map(([l, c]) => e("span", { style: "--mc:" + c }, l))
          ),
        ])
      )
    ),
  ]);
}

function langSwitch() {
  const cur = cachedLang();
  return e(
    "div",
    { class: "ld-lang no-tr" },
    [
      ["he", "עב"],
      ["en", "EN"],
      ["ru", "RU"],
    ].map(([code, l]) =>
      e(
        "button",
        {
          type: "button",
          class: cur === code ? "on" : "",
          onclick: () => {
            applyLang(code);
            render();
          },
        },
        l
      )
    )
  );
}

const toLogin = () => {
  S.view = "login";
  S.loginMode = "login";
  render();
  window.scrollTo(0, 0);
};

function pricingSection() {
  if (_pubPlans === null) {
    _pubPlans = [];
    import("./sb.js").then(({ sb }) =>
      sb
        .from("plans")
        .select("code,name,max_employees,price_ils,sort_order,public")
        .eq("public", true)
        .order("sort_order")
        .then(({ data }) => {
          _pubPlans = data || [];
          if (S.view === "landing") render();
        })
    );
  }
  if (!_pubPlans.length) return null;
  return e("section", { class: "ld-sec" }, [
    e("h2", "מחירים פשוטים, לפי גודל הצוות"),
    e("p", { class: "ld-sub" }, "14 יום ניסיון חינם, בלי כרטיס אשראי. אפשר לעבור חבילה בכל עת."),
    e(
      "div",
      { class: "ld-prices" },
      _pubPlans.map((p) =>
        e("div", { class: "ld-price" }, [
          e("h3", p.name),
          e("div", { class: "ld-price-n" }, p.price_ils != null ? "₪" + p.price_ils : "בהצעת מחיר"),
          e("div", { class: "ld-price-s" }, p.price_ils != null ? "לחודש + מע״מ" : "\u00a0"),
          e(
            "div",
            { class: "ld-price-l" },
            p.max_employees != null ? "עד " + p.max_employees + " עובדים" : "ללא הגבלה"
          ),
        ])
      )
    ),
  ]);
}

// Scroll-in reveal for elements marked .ld-rv. Hidden only when this runs
// (.ld.rv-on), so without IntersectionObserver / with reduced motion all
// content is simply visible.
function setupReveal(root) {
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  if (reduce || !("IntersectionObserver" in window)) return;
  root.classList.add("rv-on");
  const io = new IntersectionObserver(
    (ents) =>
      ents.forEach((en) => {
        if (en.isIntersecting) {
          en.target.classList.add("in");
          io.unobserve(en.target);
        }
      }),
    { threshold: 0.12, rootMargin: "0px 0px -40px 0px" }
  );
  root.querySelectorAll(".ld-rv").forEach((el) => io.observe(el));
}

const toDemo = () => document.getElementById("demo")?.scrollIntoView({ behavior: "smooth" });

export function viewLanding() {
  const root = landingPage();
  setupReveal(root);
  return root;
}

function landingPage() {
  const mail = "mailto:" + CONTACT_EMAIL + "?subject=" + encodeURIComponent("הצטרפות למשמרת");
  const hero = heroRotator();
  return e("div", { class: "ld" }, [
    e("div", { class: "ld-blobs", "aria-hidden": "true" }, [e("i"), e("i"), e("i")]),
    // Top bar
    e("header", { class: "ld-top" }, [
      e("div", { class: "ld-brand no-tr" }, [
        e("img", { src: "logo-favicon.png", alt: "", width: "28", height: "28" }),
        "משמרת",
      ]),
      e("div", { class: "ld-top-r" }, [langSwitch(), btn("ld-btn ld-btn-ghost", "כניסה", toLogin)]),
    ]),

    // Hero
    e("section", { class: "ld-hero" }, [
      e("div", { class: "ld-hero-txt" }, [
        e("h1", [e("span", "סידור משמרות"), e("br"), hero.word]),
        e(
          "p",
          { class: "ld-lead" },
          "בלי כאב ראש: משמרת בונה את הסידור השבועי בשבילכם — הוגן, לפי החסימות והחוקים של העסק — והעובדים מגישים, מחליפים ומקבלים עדכונים מהנייד."
        ),
        e("div", { class: "ld-cta" }, [
          e("a", { class: "ld-btn ld-btn-main", href: mail }, "התחילו בחינם"),
          e("button", { type: "button", class: "ld-btn ld-btn-ghost", onclick: toDemo }, [
            ic("play", 16),
            e("span", "צפו בהדגמה"),
          ]),
        ]),
        e("div", { class: "ld-note" }, "עברית מלאה · בנייד ובמחשב · אימות דו-שלבי"),
      ]),
      hero.visual,
    ]),

    demoSection(),

    industriesSection(),

    // Features
    e("section", { class: "ld-sec" }, [
      e("h2", { class: "ld-rv" }, "כל מה שצריך כדי לנהל משמרות"),
      e(
        "div",
        { class: "ld-feats" },
        FEATURES.map((f, i) =>
          e("div", { class: "ld-feat ld-rv", style: "--d:" + (i % 3) * 90 + "ms" }, [
            icn(f.icon),
            e("h3", f.title),
            e("p", f.text),
          ])
        )
      ),
    ]),

    // How it works
    e("section", { class: "ld-sec" }, [
      e("h2", { class: "ld-rv" }, "שלושה צעדים ואתם בפנים"),
      e(
        "div",
        { class: "ld-steps" },
        STEPS.map((s, i) =>
          e("div", { class: "ld-step ld-rv", style: "--d:" + i * 140 + "ms" }, [
            e("div", { class: "ld-step-n" }, s.n),
            e("h3", s.title),
            e("p", s.text),
          ])
        )
      ),
    ]),

    // Security & privacy
    e("section", { class: "ld-sec ld-trust ld-rv" }, [
      e("h2", "המידע של העסק נשאר של העסק"),
      e(
        "p",
        { class: "ld-sub" },
        "כל עסק מבודד משאר העסקים. רק המשתמשים שלכם רואים את הנתונים, לפי ההרשאות שהגדרתם."
      ),
      e(
        "div",
        { class: "ld-trust-list" },
        TRUST.map((t, i) =>
          e("div", { class: "ld-trust-i ld-rv", style: "--d:" + i * 80 + "ms" }, [
            icn(t.icon, 18),
            e("span", t.text),
          ])
        )
      ),
    ]),

    SHOW_PRICING ? pricingSection() : null,

    // FAQ
    e("section", { class: "ld-sec ld-rv" }, [
      e("h2", "שאלות נפוצות"),
      e(
        "div",
        { class: "ld-faq" },
        FAQ.map((f) => e("details", { class: "ld-faq-i" }, [e("summary", f.q), e("p", f.a)]))
      ),
    ]),

    // Final CTA
    e("section", { class: "ld-final ld-rv" }, [
      e("h2", "רוצים את משמרת לעסק שלכם?"),
      e("p", "14 יום ניסיון חינם. כתבו לנו ונשלח לכם קישור הצטרפות."),
      e("a", { class: "ld-btn ld-btn-main", href: mail }, "התחילו בחינם"),
    ]),

    e("footer", { class: "ld-foot" }, [
      e("span", { class: "no-tr" }, "© " + new Date().getFullYear() + " משמרת"),
      e("a", { href: "privacy.html" }, "מדיניות פרטיות"),
      e("a", { href: "terms.html" }, "תנאי שימוש"),
      e("a", { href: "mailto:" + CONTACT_EMAIL, class: "no-tr" }, CONTACT_EMAIL),
    ]),
  ]);
}
