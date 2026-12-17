# דוח תחזוקה שבועי — 2026-12-17

_מופק אוטומטית ע"י agent התחזוקה. השבוע הקודם: [2026-12-10](../2026-12-10/REPORT.md)._

## TL;DR

- פרוד מעודכן: HEAD של main = last deploy = `ca5ffb2` (2026-12-14 17:09Z). אין קוד לא פרוס.
- Supabase בלי דלתא: Security 4 advisors / 26 findings, Performance 3 / 31 — זהה לשבוע שעבר ולשבוע שלפניו.
- `elitehadaroz@gmail.com` — אדמין יחיד עדיין בלי MFA factor מאומת (4 שבועות רצופים). grace פג 2026-11-26 (21 יום בפיגור).
- 20 אירועי audit בשבוע האחרון (עיקר: 18 drag_drop_move על הסידור), 0 פריטים תקועים (חופשות / swaps / swap_requests).
- 3 PRs של דפנדנסי שבועי עדיין פתוחים (#3, #6, #8). חבילות נוספות זזו — נפתח PR חדש והישנים הפכו superseded.

## נדרשת פעולה

| פריט | פרטים | דחיפות |
| --- | --- | --- |
| MAINT-2026-11-26-001 (חוזר שבוע 4) | `elitehadaroz@gmail.com` עדיין בלי MFA factor מאומת. grace פג 2026-11-26 (21 יום בפיגור). הטריגר חוסם self-extend — האדמין מוגבל עד שהמנהל הראשי יריץ את זרימת האיפוס (provision MFA → `admin---reset---mfa`). | MED |
| MAINT-2026-12-17-001 | 3 PRs של דפנדנסי שבועי צבורים ופתוחים (#3, #6, #8). PR חדש השבוע (#9) יוצר superseded ל-#8 בדיוק כמו ש-#8 יצר ל-#6. מומלץ למזג את החדש ולסגור את שלושת הקודמים. | LOW |
| MAINT-2026-12-03-001 (חוזר שבוע 3) | `cross-spawn` critical (GHSA-ghv9-86vm-4v8m + 2 נוספים). dev-only, Linux prod — אין runtime risk. פתרון: `"overrides": { "cross-spawn": "^7.1.1" }` ב-package.json. | LOW |
| MAINT-2026-11-26-002 (חוזר שבוע 4) | `public.prevent_self_mfa_grace_extension()` עדיין חשוף ל-RPC מ-anon ו-authenticated. דרוש `REVOKE EXECUTE`. (MSH-202648-NEW-02 ב-PT report — בוצע, אבל ה-advisor עדיין מדווח? לבדוק עם סריקת PT הבאה) | LOW |
| MAINT-2026-11-26-003 (חוזר שבוע 4) | `vite` 7.3.8 → 8.4.4 major. דורש בדיקה ידנית (breaking changes). | LOW |
| MAINT-2026-12-17-002 | `cron.job_run_details` גדל מ-7.4 MB ל-9.4 MB (+2 MB בשבוע, 52,047 שורות מאז 2026-07-19). קצב של ~8 MB/חודש. לשקול `pg_cron` retention או cleanup job. | INFO |
| CSP drift check | `mishmert.com` חסום ברשת ה-agent (403 מ-proxy, גם `mishmert.github.io`). אומת דרך evidence file אחרון `security/live-headers/2026-12-13.txt` — CSP זהה ל-baseline. | INFO |

## שינויים מהשבוע הקודם

- **ללא שינוי**: אדמין ב-grace (1), DB cleanliness (0 תקועים), Supabase advisors (4+3 ללא דלתא), npm vulnerabilities (1 critical + 1 low, אותם שניים).
- **חדש השבוע**: בלי advisories חדשים ב-Supabase או ב-npm.
- **חבילות שזזו**: `@playwright/test` 1.65 → 1.66, `@sentry/browser` 11.17 → 11.28, `acorn` 8.19.0 → 8.19.2 (הופיע לראשונה השבוע), `eslint` 10.15 → 10.17, `globals` 17.14 → 17.15, `lint-staged` 17.6.2 → 17.7.0, `prettier` 3.10.1 → 3.10.3. הכל בטווח wanted — PR אוטומטי נפתח.
- **בעלייה**: `cron.job_run_details` 7.4 MB → 9.4 MB (+2 MB). קצב יציב.
- **פעילות**: 20 audit events (ל-10 בשבוע שעבר 3), בעיקר drag_drop_move. פיצ'ר weekend-rotation נפרס (2026-12-12 + 2026-12-14).
- **PRs**: #8 מהשבוע שעבר עדיין פתוח ו-superseded ע"י PR השבוע.

## Sentry (7 ימים אחרונים)

לא נבדק — אין `SENTRY_AUTH_TOKEN` זמין ל-agent (ה-DSN מגיע ל-build מ-GitHub secret `VITE_SENTRY_DSN`, אבל ללא auth token כדי לשאול את ה-API). ללא שינוי מהשבועות הקודמים.

## Supabase Advisors

**Security (4 advisors, 26 findings — ללא שינוי מ-2026-12-10)**:

- `rls_enabled_no_policy` (INFO, 1): `public.platform_events` — מכוון, נגיש רק דרך SECURITY DEFINER.
- `anon_security_definer_function_executable` (WARN, 2): `validate_business_invite_token`, `validate_invitation_token` — מכוון (invite flow ללא login).
- `authenticated_security_definer_function_executable` (WARN, 22): כולן מכוונות (helpers ל-RLS, platform admin, billing, consume_invitation וכו').
- `auth_leaked_password_protection` (WARN, 1): MSH-202648-005 — out-of-scope (דורש Pro, הבעלים החליט לא להפעיל).

**Performance (3 advisors, 31 findings — ללא שינוי מ-2026-12-10)**:

- `unindexed_foreign_keys` (INFO, 14): ללא שינוי. 6 שרדו במכוון מ-MSH-202648-007, 8 על טבלאות multi-tenant חדשות.
- `unused_index` (INFO, 10): ללא שינוי. רובן על טבלאות multi-tenant שלא בשימוש פעיל (העסק היחיד soc לא משתמש בעמדות).
- `multiple_permissive_policies` (WARN, 7): ללא שינוי. בעיקר manager-vs-employee policies.

## בריאות DB

- **MFA grace מסכן**: 1 משתמש (`elitehadaroz@gmail.com`, grace פג 2026-11-26, אדמין). ללא שינוי — שבוע 4 רצוף.
- **חופשות pending מעל 7 ימים**: 0 ✓
- **Swaps תקועים (`swaps` מעל 3 ימים)**: 0 ✓
- **`swap_requests` תקועים מעל 3 ימים**: 0 ✓
- **Audit events ב-7 ימים אחרונים**: 20 (drag_drop_move=18, auto_schedule=1, schedule_published_initial=1, schedule_published_final=1)
- **גדלי טבלאות (top 10)**:
  - `cron.job_run_details`: 9.4 MB (+2 MB מ-7.4 MB בשבוע שעבר) — ממשיך לצבור. 52,047 שורות מאז 2026-07-19.
  - `auth.audit_log_entries`: 2.8 MB
  - `auth.refresh_tokens`: 1.7 MB
  - `public.schedules`: 752 KB
  - `public.audit_log`: 608 KB
  - `public.assignments`: 504 KB
  - `auth.users`: 272 KB
  - `supabase_migrations.schema_migrations`: 232 KB
  - `public.availability_submissions`: 152 KB
  - `auth.mfa_factors`: 144 KB

## תלויות (npm)

- **Security advisories**: 1 critical + 1 low (זהה לשבוע שעבר):
  - `cross-spawn` 7.0.6 — critical + 2 high (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f). dev-only transitive via eslint. Fix: package.json override.
  - `minimatch` 11.0.6 — low (GHSA-3924-r96c-gp9w). dev-only transitive.
- **Patch/minor updates available (safe, within wanted)**: 7 packages — `@playwright/test` 1.65.1→1.66.0, `@sentry/browser` 11.17.0→11.28.0, `acorn` 8.19.0→8.19.2, `eslint` 10.15.0→10.17.0, `globals` 17.14.0→17.15.0, `lint-staged` 17.6.2→17.7.0, `prettier` 3.10.1→3.10.3. PR אוטומטי יפתח השבוע.
- **Major updates NOT auto-applied**: `vite` 7.3.8 → 8.4.4 (ידני).

## CI

- 7 ימים אחרונים: ~9 workflow runs, 100% הצלחה (0 כשלונות).
- 5 deploys של פיצ'רים/תיקונים + 2 live-headers evidence + 1 PT report + 1 maintenance report מהשבוע שעבר.
- ריצת deploy אחרונה: `ca5ffb2` ב-2026-12-14 17:09Z.

## CSP

- `mishmert.com` חסום ברשת ה-agent (403). ההשוואה מתבצעת מול `security/live-headers/2026-12-13.txt` (אחרון).
- **ללא drift**: ה-CSP ב-Cloudflare זהה ל-baseline (default-src, script-src, style-src, font-src, img-src, connect-src עם Supabase + fonts + cdnjs + jsdelivr + cloudflareinsights + Sentry ingest, frame-ancestors none, base-uri self, form-action self).
- ה-meta CSP ב-`index.html` תקין: `base-uri 'self'; form-action 'self'; object-src 'none';`.
- Live-headers evidence workflow ממשיך לרוץ שבועית (אחרון 2026-12-13).

## מצב deploy

- **Last deploy**: 2026-12-14T17:09Z, SHA `ca5ffb2`
- **HEAD main**: `ca5ffb2`
- **ללא drift** — פרוד מסונכרן עם main.
