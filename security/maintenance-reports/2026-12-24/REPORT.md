# דוח תחזוקה שבועי — 2026-12-24

_מופק אוטומטית ע"י agent התחזוקה. השבוע הקודם: [2026-12-17](../2026-12-17/REPORT.md)._

## TL;DR

- פרוד מסונכרן: HEAD של main = last deploy = `7e43eaf` (2026-12-22 09:42Z, status success 09:45Z). אין קוד לא פרוס.
- Supabase בלי דלתא: Security 4 advisors / 26 findings, Performance 3 / 31 — זהה לשבוע שעבר (ולשבוע שלפניו).
- `elitehadaroz@gmail.com` — אדמין יחיד עדיין בלי MFA factor מאומת (שבוע 5 רצוף). grace פג 2026-11-26 (28 יום בפיגור).
- 46 אירועי audit בשבוע (↑↑ מ-20 שבוע שעבר), כולם סידור (43 drag_drop_move + publish/auto_schedule). 0 פריטים תקועים.
- PR אוטומטי חדש השבוע: **#12** `chore/deps-weekly-2026-12-24`, 8 חבילות (כולל `typescript` 7.0.2→7.1.2 חדש השבוע). ה-PRs #3/#6/#8/#10 עדיין פתוחים — superseded.

## נדרשת פעולה

| פריט | פרטים | דחיפות |
| --- | --- | --- |
| MAINT-2026-11-26-001 (חוזר שבוע 5) | `elitehadaroz@gmail.com` עדיין בלי MFA factor מאומת. grace פג 2026-11-26 (28 יום בפיגור). הטריגר חוסם self-extend — האדמין מוגבל עד שהמנהל הראשי יריץ את זרימת האיפוס (provision MFA → `admin---reset---mfa`). | MED |
| MAINT-2026-12-17-001 (חוזר שבוע 2) | 4 PRs של דפנדנסי שבועי צבורים ופתוחים (#3, #6, #8, #10). PR חדש השבוע (#12) יוצר superseded לכולם בדיוק כמו שכל אחד מהם יצר superseded לקודמים. מומלץ למזג את #12 ולסגור את ארבעת הקודמים. | LOW |
| MAINT-2026-12-03-001 (חוזר שבוע 4) | `cross-spawn` critical (GHSA-ghv9-86vm-4v8m + 2 נוספים). dev-only, Linux prod — אין runtime risk. פתרון: `"overrides": { "cross-spawn": "^7.1.1" }` ב-package.json. דורש ידני (אין npm install אוטומטי ל-overrides). | LOW |
| MAINT-2026-11-26-002 (חוזר שבוע 5) | `public.prevent_self_mfa_grace_extension()` עדיין חשוף ל-RPC מ-anon ו-authenticated לפי ה-advisor. דרוש `REVOKE EXECUTE`. (MSH-202648-NEW-02 ב-PT report — בוצע, אבל ה-advisor עדיין מדווח? לבדוק עם סריקת PT הבאה) | LOW |
| MAINT-2026-11-26-003 (חוזר שבוע 5) | `vite` 7.3.8 → 8.4.6 major. דורש בדיקה ידנית (breaking changes). עלה מ-8.4.4 בשבוע שעבר ל-8.4.6 השבוע. | LOW |
| MAINT-2026-12-17-002 (חוזר שבוע 2) | `cron.job_run_details` גדל מ-9.4 MB ל-11 MB (+1.6 MB בשבוע, 63,473 שורות מאז 2026-07-19). קצב של ~7-8 MB/חודש. לשקול `pg_cron` retention או cleanup job. | INFO |
| CSP drift check | `mishmert.com` חסום ברשת ה-agent (403 מ-proxy). אומת דרך evidence file אחרון `security/live-headers/2026-12-19.txt` — CSP זהה ל-baseline. | INFO |

## שינויים מהשבוע הקודם

- **ללא שינוי**: אדמין ב-grace (1 — שבוע 5), DB cleanliness (0 תקועים), Supabase advisors (4+3 ללא דלתא), npm vulnerabilities (1 critical + 1 low, אותם שניים).
- **חדש השבוע**: בלי advisories חדשים ב-Supabase או ב-npm.
- **חבילות שזזו**: `@playwright/test` 1.66.0 → 1.66.1, `@sentry/browser` 11.28.0 → 11.29.0, `globals` 17.15.0 → 17.15.1, `lint-staged` 17.7.0 → 17.7.1, `typescript` 7.0.2 → 7.1.2 (הופיע לראשונה השבוע). השאר יציבים. PR אוטומטי #12 נפתח.
- **בעלייה**: `cron.job_run_details` 9.4 MB → 11 MB (+1.6 MB, +11,426 שורות). קצב דומה לשבוע שעבר.
- **פעילות**: 46 audit events (↑↑ מ-20 שבוע שעבר), בעיקר drag_drop_move (43). שבוע פעיל בסידור.
- **פיצ'רים חדשים שנפרסו**: `feat(blocks): weekend block quota can be one total for the whole weekend` (2026-12-21), `fix(nav): settings tab` (2026-12-22), `fix(db): mid-week change notifications` (2026-12-20).
- **PRs**: #10 מהשבוע שעבר עדיין פתוח ו-superseded ע"י #12 השבוע. ערימה גדלה: #3, #6, #8, #10.

## Sentry (7 ימים אחרונים)

לא נבדק — אין `SENTRY_AUTH_TOKEN` זמין ל-agent (ה-DSN מגיע ל-build מ-GitHub secret `VITE_SENTRY_DSN`, אבל ללא auth token כדי לשאול את ה-API). ללא שינוי מהשבועות הקודמים.

## Supabase Advisors

**Security (4 advisors, 26 findings — ללא שינוי מ-2026-12-17)**:

- `rls_enabled_no_policy` (INFO, 1): `public.platform_events` — מכוון, נגיש רק דרך SECURITY DEFINER.
- `anon_security_definer_function_executable` (WARN, 2): `validate_business_invite_token`, `validate_invitation_token` — מכוון (invite flow ללא login).
- `authenticated_security_definer_function_executable` (WARN, 22): כולן מכוונות (helpers ל-RLS, platform admin, billing, consume_invitation, publish_initial_schedule, set_initial_preview_until וכו').
- `auth_leaked_password_protection` (WARN, 1): MSH-202648-005 — out-of-scope (דורש Pro, הבעלים החליט לא להפעיל).

**Performance (3 advisors, 31 findings — ללא שינוי מ-2026-12-17)**:

- `unindexed_foreign_keys` (INFO, 14): ללא שינוי. 6 שרדו במכוון מ-MSH-202648-007, 8 על טבלאות multi-tenant חדשות.
- `unused_index` (INFO, 10): ללא שינוי. רובן על טבלאות multi-tenant שלא בשימוש פעיל (העסק היחיד soc לא משתמש בעמדות, swap-targets, approved_by indexes).
- `multiple_permissive_policies` (WARN, 7): ללא שינוי. בעיקר manager-vs-employee policies.

## בריאות DB

- **MFA grace מסכן**: 1 משתמש (`elitehadaroz@gmail.com`, grace פג 2026-11-26, אדמין). ללא שינוי — שבוע 5 רצוף.
- **חופשות pending מעל 7 ימים**: 0 ✓
- **Swaps תקועים (`swaps` מעל 3 ימים)**: 0 ✓
- **`swap_requests` תקועים מעל 3 ימים**: 0 ✓
- **Audit events ב-7 ימים אחרונים**: 46 (drag_drop_move=43, auto_schedule=1, schedule_published_initial=1, schedule_published_final=1) — יותר מפעיל מהרגיל.
- **גדלי טבלאות (top 10)**:
  - `cron.job_run_details`: 11 MB (+1.6 MB מ-9.4 MB בשבוע שעבר) — ממשיך לצבור. 63,473 שורות מאז 2026-07-19.
  - `auth.audit_log_entries`: 2.9 MB
  - `auth.refresh_tokens`: 1.7 MB
  - `public.schedules`: 752 KB
  - `public.audit_log`: 664 KB
  - `public.assignments`: 520 KB
  - `auth.users`: 272 KB
  - `supabase_migrations.schema_migrations`: 232 KB
  - `public.availability_submissions`: 152 KB
  - `auth.mfa_factors`: 144 KB

## תלויות (npm)

- **Security advisories**: 1 critical + 1 low (זהה לשבוע שעבר):
  - `cross-spawn` 7.0.6 — critical + 2 high (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f). dev-only transitive via eslint. Fix: package.json override (לא `npm install`).
  - `minimatch` 11.0.6 — low (GHSA-3924-r96c-gp9w). dev-only transitive.
- **Patch/minor updates auto-applied (within wanted)**: 8 חבילות ב-PR #12 — `@playwright/test` 1.65.1→1.66.1, `@sentry/browser` 11.17.0→11.29.0, `acorn` 8.19.0→8.19.2, `eslint` 10.15.0→10.17.0, `globals` 17.14.0→17.15.1, `lint-staged` 17.6.2→17.7.1, `prettier` 3.10.1→3.10.3, `typescript` 7.0.2→7.1.2.
- **Major updates NOT auto-applied**: `vite` 7.3.8 → 8.4.6 (ידני).
- **הערה**: `@sentry/browser` נשאר ב-`dependencies` (ולא זז ל-`devDependencies`) — שינוי סמנטי שמחוץ ל-scope של עדכון patch אוטומטי.

## CI

- 7 ימים אחרונים: 6 workflow runs, 100% הצלחה (0 כשלונות).
- פירוט: 2 maintenance/evidence runs + 4 deploys של פיצ'רים/תיקונים (nav fix, weekend quota, mid-week notifications, PT report partial).
- ריצת deploy אחרונה: `7e43eaf` ב-2026-12-22 09:42Z (success ב-09:45Z).

## CSP

- `mishmert.com` חסום ברשת ה-agent (403 מ-proxy, גם `mishmert.github.io`). ההשוואה מתבצעת מול `security/live-headers/2026-12-19.txt` (אחרון, מוקלט ע"י workflow אוטומטי).
- **ללא drift**: ה-CSP ב-Cloudflare זהה ל-baseline — `default-src 'self'; script-src 'self' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https://cdn.jsdelivr.net; connect-src 'self' https://zszlqoisokjgvplrcbic.supabase.co wss://zszlqoisokjgvplrcbic.supabase.co; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`.
- ה-meta CSP ב-`index.html` תקין: `base-uri 'self'; form-action 'self'; object-src 'none';`.
- Live-headers evidence workflow ממשיך לרוץ שבועית (אחרון 2026-12-19).

## מצב deploy

- **Last deploy**: 2026-12-22T09:42:04Z, SHA `7e43eaf`, state success
- **HEAD main**: `7e43eaf`
- **ללא drift** — פרוד מסונכרן עם main.
