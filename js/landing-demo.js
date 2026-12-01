// landing-demo.js — the animated "how it works" walkthrough on the landing page.
// Four short scenes played like a video (employee blocks days → auto-schedule →
// swap → publish + push). All motion is CSS; each scene's timing is the length
// of its chapter's progress-bar animation, and `animationend` on that bar moves
// to the next scene. Pausing = `animation-play-state: paused` on everything, so
// the scene and the bar stop together. Text is static (no live text changes),
// so the i18n observer translates it once like any other page text.

"use strict";

import { e } from "./utils.js";
import { ic } from "./icons.js";

const SCENES = [
  { title: "העובד מגיש חסימות", cap: "מהנייד, בכמה נגיעות: מתי לא יכול, חופשות ומילואים." },
  { title: "שיבוץ אוטומטי", cap: "לחיצה אחת — הסידור מתמלא לפי החסימות, המנוחה והחוקים של העסק." },
  { title: "חילוף משמרות", cap: "עובד מבקש להחליף, המנהל מאשר, והסידור מתעדכן לבד." },
  { title: "פרסום והתראה", cap: "מפרסמים — וכל עובד מקבל התראה עם המשמרות שלו." },
];

const NAMES = ["דנה", "יוסי", "מאיה", "רון", "אבי"];
const ROWS = [
  { label: "בוקר", color: "#F59E0B" },
  { label: "ערב", color: "#10B981" },
  { label: "לילה", color: "#6366F1" },
];
const DAYS = ["א׳", "ב׳", "ג׳", "ד׳", "ה׳"];

const cursor = () => e("div", { class: "dm-cur" }, ic("mouse-pointer-2", 22));

// ── Scene 1: phone, employee marks days ────────────────────────────────────
function sceneBlocks() {
  const days = ["ראשון", "שני", "שלישי", "רביעי", "חמישי"];
  // which (day, shift) chips get blocked, in order
  const marks = { "1-2": 1, "2-0": 2, "2-1": 3, "4-2": 4 };
  return e("div", { class: "dm-sc dm-s1" }, [
    e("div", { class: "dm-phone" }, [
      e("div", { class: "dm-notch" }),
      e("div", { class: "dm-ph-h" }, "החסימות שלי · שבוע הבא"),
      ...days.map((d, di) =>
        e("div", { class: "dm-ph-row" }, [
          e("span", { class: "dm-ph-d" }, d),
          ...ROWS.map((r, si) => {
            const k = marks[di + "-" + si];
            return e(
              "span",
              {
                class: "dm-chip" + (k ? " dm-x" : ""),
                style: "--mc:" + r.color + (k ? ";--k:" + k : ""),
                "data-aim": k || null,
              },
              r.label
            );
          }),
        ])
      ),
      e("div", { class: "dm-ph-send", "data-aim": "5" }, [ic("send", 14), e("span", "שליחה")]),
      e("div", { class: "dm-ph-ok" }, [ic("circle-check", 16), e("span", "החסימות נשלחו למנהל")]),
    ]),
    e("div", { class: "dm-tap" }),
  ]);
}

// ── Scene 2: manager grid fills ────────────────────────────────────────────
const FILL = [
  ["דנה", "יוסי", "מאיה", "דנה", "רון"],
  ["רון", "דנה", "אבי", "מאיה", "יוסי"],
  ["אבי", "רון", "יוסי", "אבי", "מאיה"],
];
function grid(cls, cell) {
  return e("div", { class: "dm-grid " + cls }, [
    e("div"),
    ...DAYS.map((d) => e("div", { class: "dm-day" }, d)),
    ...ROWS.flatMap((r, ri) => [
      e("div", { class: "dm-lbl", style: "color:" + r.color }, r.label),
      ...DAYS.map((_, di) => cell(r, ri, di)),
    ]),
  ]);
}
function sceneAuto() {
  return e("div", { class: "dm-sc dm-s2" }, [
    e("div", { class: "dm-win" }, [
      e("div", { class: "dm-win-bar" }, [
        e("span", { class: "dm-win-t" }, "סידור שבועי"),
        e("span", { class: "dm-auto", "data-aim": "1" }, [
          ic("zap", 14),
          e("span", "שיבוץ אוטומטי"),
        ]),
      ]),
      grid("", (r, ri, di) =>
        e(
          "div",
          {
            class: "dm-cell no-tr",
            style: "--mc:" + r.color + ";--i:" + (di * 3 + ri),
          },
          FILL[ri][di]
        )
      ),
      e("div", { class: "dm-badges" }, [
        e("span", { class: "dm-badge" }, [ic("circle-check", 13), e("span", "כל החסימות נשמרו")]),
        e("span", { class: "dm-badge" }, [ic("scale", 13), e("span", "לילות מחולקים בהוגנות")]),
      ]),
    ]),
    cursor(),
  ]);
}

// ── Scene 3: swap request ──────────────────────────────────────────────────
function sceneSwap() {
  return e("div", { class: "dm-sc dm-s3" }, [
    e("div", { class: "dm-win dm-win-sm" }, [
      grid("dm-grid-static", (r, ri, di) => {
        const swapA = ri === 2 && di === 2; // יוסי → רון
        const swapB = ri === 2 && di === 1; // רון → יוסי
        const base = FILL[ri][di];
        if (swapA || swapB)
          return e("div", { class: "dm-cell dm-swp no-tr", style: "--mc:" + r.color }, [
            e("span", { class: "dm-swp-a" }, base),
            e("span", { class: "dm-swp-b" }, swapA ? "רון" : "יוסי"),
          ]);
        return e("div", { class: "dm-cell no-tr", style: "--mc:" + r.color }, base);
      }),
    ]),
    e("div", { class: "dm-req" }, [
      e("div", { class: "dm-req-h" }, [ic("repeat", 16), e("span", "בקשת חילוף")]),
      e("div", { class: "dm-req-t" }, [
        e("b", { class: "no-tr" }, "יוסי"),
        e("span", " מבקש להחליף את הלילה ביום ג׳ עם "),
        e("b", { class: "no-tr" }, "רון"),
      ]),
      e("div", { class: "dm-req-btns" }, [
        e("span", { class: "dm-req-no" }, "דחייה"),
        e("span", { class: "dm-req-ok", "data-aim": "1" }, "אישור"),
      ]),
      e("div", { class: "dm-req-done" }, [ic("circle-check", 16), e("span", "החילוף אושר")]),
    ]),
    cursor(),
  ]);
}

// ── Scene 4: publish + notification ────────────────────────────────────────
function scenePublish() {
  return e("div", { class: "dm-sc dm-s4" }, [
    e("div", { class: "dm-pub", "data-aim": "1" }, [
      ic("megaphone", 18),
      e("span", "פרסום הסידור"),
    ]),
    e("div", { class: "dm-phone dm-lock" }, [
      e("div", { class: "dm-notch" }),
      e("div", { class: "dm-clock no-tr" }, "16:20"),
      e("div", { class: "dm-date" }, "יום חמישי"),
      e("div", { class: "dm-push" }, [
        e("img", { src: "logo-favicon.png", alt: "", width: "26", height: "26" }),
        e("div", [
          e("div", { class: "dm-push-t" }, "הסידור לשבוע הבא פורסם"),
          e("div", { class: "dm-push-s" }, "המשמרת הבאה שלך: ראשון, בוקר 07:00"),
        ]),
      ]),
      e("div", { class: "dm-push dm-push2" }, [
        e("img", { src: "logo-favicon.png", alt: "", width: "26", height: "26" }),
        e("div", [
          e("div", { class: "dm-push-t" }, "החילוף שלך אושר"),
          e("div", { class: "dm-push-s" }, "יום שלישי, לילה"),
        ]),
      ]),
    ]),
    cursor(),
  ]);
}

export function demoSection() {
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const scenes = [sceneBlocks(), sceneAuto(), sceneSwap(), scenePublish()];
  let cur = 0;
  let userPaused = !!reduce;
  let visible = false;

  const playBtn = e("button", { type: "button", class: "dm-play", "aria-label": "הפעלה / עצירה" });
  const caps = SCENES.map((s, i) =>
    e("div", { class: "dm-cap" }, [e("b", i + 1 + ". " + s.title), e("span", s.cap)])
  );
  const chaps = SCENES.map((s, i) =>
    e(
      "button",
      {
        type: "button",
        class: "dm-chap",
        onclick: () => {
          userPaused = false;
          go(i);
        },
      },
      [e("span", { class: "dm-chap-t" }, s.title), e("span", { class: "dm-bar" }, e("i"))]
    )
  );

  const root = e("div", { class: "ld-demo" }, [
    e("div", { class: "dm-screen" }, scenes),
    e("div", { class: "dm-caps" }, caps),
    e("div", { class: "dm-ctrl" }, [playBtn, e("div", { class: "dm-chaps" }, chaps)]),
  ]);

  function setPaused() {
    const p = userPaused || !visible;
    root.classList.toggle("paused", p);
    playBtn.replaceChildren(ic(userPaused ? "play" : "pause", 18));
  }
  // The pointer (cursor / finger) moves to the real on-screen position of each
  // [data-aim] target, so it lines up on any layout: --x1/--y1… in px from the
  // scene's corner, measured while no scene is animating.
  function aim() {
    scenes.forEach((sc) => {
      const box = sc.getBoundingClientRect();
      sc.querySelectorAll("[data-aim]").forEach((t) => {
        const r = t.getBoundingClientRect();
        const n = t.getAttribute("data-aim");
        sc.style.setProperty("--x" + n, Math.round(r.left - box.left + r.width / 2) + "px");
        sc.style.setProperty("--y" + n, Math.round(r.top - box.top + r.height / 2) + "px");
      });
    });
  }
  function go(i) {
    cur = (i + SCENES.length) % SCENES.length;
    [scenes, caps, chaps].forEach((list) => list.forEach((el) => el.classList.remove("on")));
    void root.offsetWidth; // restart the CSS animations
    if (root.isConnected) aim();
    scenes[cur].classList.add("on");
    caps[cur].classList.add("on");
    chaps[cur].classList.add("on");
    chaps.forEach((c, k) => c.classList.toggle("done", k < cur));
    setPaused();
  }
  chaps.forEach((c, i) =>
    c.querySelector(".dm-bar i").addEventListener("animationend", () => {
      if (i === cur && root.isConnected) go(cur + 1);
    })
  );
  playBtn.onclick = () => {
    userPaused = !userPaused;
    setPaused();
  };

  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver(
      (ents) => {
        if (!root.isConnected) return io.disconnect();
        visible = ents[0].isIntersecting;
        setPaused();
      },
      { threshold: 0.35 }
    );
    io.observe(root);
  } else visible = true;

  go(0);
  // first measure once the page is attached and laid out
  requestAnimationFrame(() => requestAnimationFrame(() => root.isConnected && aim()));
  return e("section", { class: "ld-sec ld-rv", id: "demo" }, [
    e("h2", "ראו איך זה עובד"),
    e("p", { class: "ld-sub" }, "מהגשת החסימות ועד סידור מפורסם — בפחות מדקה."),
    root,
  ]);
}
