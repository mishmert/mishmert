# דוח תחזוקה שבועי — 2026-12-31

_מופק אוטומטית ע"י agent התחזוקה. השבוע הקודם: [2026-12-24](../2026-12-24/REPORT.md)._

## TL;DR

- פרוד מסונכרן: HEAD של main = last deploy = `2c0c191` (2026-12-28 14:44Z, deploy success 14:48Z). אין קוד לא פרוס.
- 4 פיצ'רים/תיקונים נפרסו השבוע — כולל **תפקיד "צפייה בלבד"** ו**תאריך סיום העסקה** (שתי תוספות משמעותיות ל-roles.js וטריגרים חדשים ב-DB).
- Supabase Security: 4 advisors / **27** findings (היה 26 — **NEW this week**: `public.is_viewer()` נוסף לרשימת ה-SD functions שה-`authenticated` יכול להריץ, צפוי מהפיצ'ר החדש).
- Supabase Performance: 3 advisors / 31 findings — ללא שינוי.
- **בשורה טובה**: `prevent_self_mfa_grace_extension` **כבר לא** מופיע ב-SD advisor — MSH-202646-002 (חזרנו עליו 5 שבועות) **נסגר בפועל**.
- אדמין יחיד (user id `510c36dd…`) עדיין בלי MFA factor מאומת (שבוע 6 רצוף). grace פג 2026-11-26 (35 יום בפיגור).
- **נפתח בפרוד**: `@isaacs/nonrecursive-glob-match` moderate (GHSA-69rp-mmxg-f33g). `minimatch` עלה מ-low ל-moderate עם 2 advisories חדשות. 3 חולשות npm פתוחות (היו 2).
- 6 אירועי audit בשבוע (↓↓ מ-46 שבוע שעבר — שבוע שקט, חופש חגים).
- PR אוטומטי חדש: **#14** `chore/deps-weekly-2026-12-31` (`@sentry/browser` 11.29→11.30 הדלתא היחידה מ-#12). **5 PRs** צבורים עכשיו ברשימה: #3, #6, #8, #10, #12, #14.

## נדרשת פעולה

| פריט | פרטים | דחיפות |
| --- | --- | --- |
| MAINT-2026-11-26-001 (חוזר שבוע 6) | אדמין יחיד (user id `510c36dd…`) עדיין בלי MFA factor מאומת. grace פג 2026-11-26 (35 יום בפיגור). הטריגר חוסם self-extend — האדמין מוגבל עד שהמנהל הראשי יריץ את זרימת האיפוס (provision MFA → `admin---reset---mfa`). ראה דוחות PT קודמים לזיהוי החשבון המדויק. | MED |
| MAINT-2026-12-31-001 (חדש) | `@isaacs/nonrecursive-glob-match` moderate (GHSA-69rp-mmxg-f33g, DFA cache eviction bypass). Transitive dev-only. `minimatch` עלה מ-low ל-moderate עם 2 advisories חדשות (GHSA-p9q2-3w37-w9wr superlinear compile, GHSA-49wm-jrhm-7jr8 cache poisoning). שתיהן fixAvailable — אפשר לנסות `npm audit fix` אבל כנראה דורש `overrides` כמו cross-spawn. | LOW |
| MAINT-2026-12-17-001 (חוזר שבוע 3) | 5 PRs של דפנדנסי שבועי צבורים ופתוחים (#3, #6, #8, #10, #12). PR חדש השבוע (#14) יוצר superseded לכולם. **ממליצים למזג את #14 ולסגור את חמשת הקודמים** — הערימה גדלה כל שבוע ללא פעולה. | LOW |
| MAINT-2026-12-03-001 (חוזר שבוע 5) | `cross-spawn` critical (GHSA-ghv9-86vm-4v8m + 2 נוספים). dev-only, Linux prod — אין runtime risk. פתרון: `"overrides": { "cross-spawn": "^7.1.1" }` ב-package.json. דורש ידני (אין npm install אוטומטי ל-overrides). | LOW |
| MAINT-2026-11-26-003 (חוזר שבוע 6) | `vite` 7.3.8 → 8.4.6 major. דורש בדיקה ידנית (breaking changes). ללא שינוי מ-8.4.6 בשבוע שעבר. | LOW |
| MAINT-2026-12-17-002 (חוזר שבוע 3) | `cron.job_run_details` גדל מ-11 MB ל-13 MB (+2 MB בשבוע, 74,969 שורות מאז 2026-07-19). קצב של ~7-8 MB/חודש. לשקול `pg_cron` retention או cleanup job. | INFO |
| CSP drift check | `mishmert.com` חסום ברשת ה-agent (403 מ-proxy). אומת דרך evidence file `security/live-headers/2026-12-26.txt` — CSP זהה ל-baseline. | INFO |

## נסגר רשמית מהרשימה

- **MAINT-2026-11-26-002** (6 שבועות ברשימה) — `prevent_self_mfa_grace_extension` **כבר לא** מופיע ב-SD advisor. ה-REVOKE EXECUTE של MSH-202648-NEW-02 נתפס סוף סוף ע"י ה-linter. אין צורך לפעולה נוספת.

## שינויים מהשבוע הקודם

- **חדש השבוע**: 2 פיצ'רים בפרוד — `feat: read-only "viewer" role` ו-`feat: end of employment date`. 2 תיקוני bugs — drag-end crash (text node), blocks shape tolerance ×2.
- **חדש ב-advisors**: `public.is_viewer()` נוסף ל-authenticated SD advisor (צפוי מהפיצ'ר החדש). ספירה 22 → 23.
- **נסגר ב-advisors**: `prevent_self_mfa_grace_extension` ירד מרשימת ה-anon SD advisor (MSH-202646-002 נסגר).
- **חדש ב-npm**: `@isaacs/nonrecursive-glob-match` moderate (לא היה בשבוע שעבר). `minimatch` עלה מ-low ל-moderate (2 advisories חדשות). סה"כ 3 vulnerabilities (היה 2).
- **חבילות שזזו**: רק `@sentry/browser` 11.29.0 → 11.30.0. שאר ה-8 חבילות זהות ל-PR #12. השבוע הכי "שקט" בעדכוני npm מאז שהריצה האוטומטית התחילה.
- **בעלייה**: `cron.job_run_details` 11 MB → 13 MB (+2 MB, +11,496 שורות). קצב דומה לשבועות הקודמים.
- **פעילות**: 6 audit events (↓↓ מ-46 שבוע שעבר), בעיקר drag_drop_move (3) + auto_schedule + publish. שבוע שקט — חופש חג המולד/שנה אזרחית.
- **פיצ'רים שנפרסו (4 פריסות ביום אחד, 2026-12-28)**: `fix(blocks): tolerate object-shaped slots`, `fix(db): auto-applied default blocks use the slots array shape`, `feat: end of employment date`, `feat: read-only "viewer" role`.
- **PRs**: ערימה גדלה שוב. עכשיו **6 PRs פתוחים** בסך הכל (5 deps + 2 פיצ'רים ישנים מיוני).

## Sentry (7 ימים אחרונים)

לא נבדק — אין `SENTRY_AUTH_TOKEN` זמין ל-agent. ללא שינוי מהשבועות הקודמים.

## Supabase Advisors

**Security (4 advisors, 27 findings — +1 מ-26 בשבוע שעבר)**:

- `rls_enabled_no_policy` (INFO, 1): `public.platform_events` — מכוון.
- `anon_security_definer_function_executable` (WARN, 2): `validate_business_invite_token`, `validate_invitation_token` — מכוון (invite flow ללא login). `prevent_self_mfa_grace_extension` **ירד מהרשימה** השבוע.
- `authenticated_security_definer_function_executable` (WARN, **23**, +1): נוסף `public.is_viewer()` — מכוון (helper לרול viewer החדש).
- `auth_leaked_password_protection` (WARN, 1): MSH-202648-005 — out-of-scope (דורש Pro, הבעלים החליט לא להפעיל).

**Performance (3 advisors, 31 findings — ללא שינוי)**:

- `unindexed_foreign_keys` (INFO, 14): ללא שינוי.
- `unused_index` (INFO, 10): ללא שינוי.
- `multiple_permissive_policies` (WARN, 7): ללא שינוי.

## בריאות DB

- **MFA grace מסכן**: 1 משתמש (אדמין, grace פג 2026-11-26). ללא שינוי — שבוע 6 רצוף.
- **חופשות pending מעל 7 ימים**: 0 ✓
- **Swaps תקועים (`swaps` מעל 3 ימים)**: 0 ✓
- **`swap_requests` תקועים מעל 3 ימים**: 0 ✓
- **Audit events ב-7 ימים אחרונים**: 6 (drag_drop_move=3, auto_schedule=1, schedule_published_final=1, schedule_published_initial=1) — שבוע שקט, חופש חגים.
- **Postgres errors ב-24 שעות אחרונות**: 0 ✓
- **גדלי טבלאות (top 10)**:
  - `cron.job_run_details`: 13 MB (+2 MB מ-11 MB בשבוע שעבר) — 74,969 שורות (`start_time` 2026-07-19 → 2026-12-31).
  - `auth.audit_log_entries`: 3,128 KB
  - `auth.refresh_tokens`: 1,760 KB
  - `public.schedules`: 784 KB
  - `public.audit_log`: 664 KB
  - `public.assignments`: 520 KB
  - `auth.users`: 272 KB
  - `supabase_migrations.schema_migrations`: 240 KB
  - `public.availability_submissions`: 160 KB
  - `auth.one_time_tokens`: 144 KB (חדש ב-top-10, דחף את `auth.mfa_factors` החוצה)

## תלויות (npm)

- **Security advisories (3, היה 2)**:
  - `cross-spawn` 7.0.6 — critical + 2 high (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f). dev-only transitive via eslint. Fix: package.json override.
  - `minimatch` 11.0.6 — **moderate** (עלה מ-low): GHSA-3924-r96c-gp9w (low) + **GHSA-p9q2-3w37-w9wr (moderate, superlinear compile DoS)** + **GHSA-49wm-jrhm-7jr8 (low, cache poisoning via optionsKey)**. dev-only transitive.
  - **NEW**: `@isaacs/nonrecursive-glob-match` 1.0.1 — **moderate** (GHSA-69rp-mmxg-f33g, DFA cache eviction bypass causes excessive memory retention). dev-only transitive.
- **Patch/minor updates auto-applied (within wanted)**: 8 חבילות ב-PR #14 — שאותן 8 חבילות כמו #12, רק `@sentry/browser` זז 11.29→11.30. השאר זהה.
- **Major updates NOT auto-applied**: `vite` 7.3.8 → 8.4.6 (ידני).

## CI

- 7 ימים אחרונים: 8 workflow runs, 100% הצלחה (0 כשלונות).
- פירוט: 4 deploys של פיצ'רים (viewer role, employment end, 2× block fixes), 1 deploy של drag fix, 1 PT report, 1 live-headers evidence, 1 maintenance report.
- ריצת deploy אחרונה: `2c0c191` ב-2026-12-28 14:44Z (success ב-14:48Z) — `feat: read-only "viewer" role`.

## CSP

- `mishmert.com` חסום ברשת ה-agent (403 מ-proxy). ההשוואה מתבצעת מול `security/live-headers/2026-12-26.txt` (אחרון, מוקלט ע"י workflow אוטומטי).
- **ללא drift**: ה-CSP ב-Cloudflare זהה ל-baseline — `connect-src 'self' https://zszlqoisokjgvplrcbic.supabase.co wss://zszlqoisokjgvplrcbic.supabase.co https://fonts.googleapis.com https://fonts.gstatic.com https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://static.cloudflareinsights.com https://*.ingest.sentry.io https://*.ingest.de.sentry.io`.
- ה-meta CSP ב-`index.html` תקין.
- Live-headers evidence workflow ממשיך לרוץ שבועית (אחרון 2026-12-26).

## מצב deploy

- **Last deploy**: 2026-12-28T14:44:18Z → status success 14:48:04Z, SHA `2c0c191` (feat: viewer role)
- **HEAD main**: `2c0c191`
- **ללא drift** — פרוד מסונכרן עם main.
