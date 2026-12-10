# דוח תחזוקה שבועי — 2026-12-10

_מופק אוטומטית ע"י agent התחזוקה. השבוע הקודם: [2026-12-03](../2026-12-03/REPORT.md)._

## TL;DR

- שבוע שקט מאוד: 5 ריצות CI (100% הצלחה), 3 אירועי audit בלבד, 0 פריטים תקועים (חופשות / swaps / swap_requests).
- פרוד מעודכן: HEAD של main = last deploy = `13f4869` (2026-12-07 09:53Z). אין קוד לא פרוס.
- אין advisories חדשים ב-Supabase (Security 4/26, Performance 3/31 — זהה לשבוע שעבר).
- `elitehadaroz@gmail.com` — אדמין יחיד שעדיין בלי MFA factor מאומת. grace פג כבר (2026-11-26). ללא שינוי מהשבוע הקודם.
- נפתח PR #8 עם 6 patch bumps + bumps בטוחים בטווח (`@sentry/browser` 11.17→11.25, `lint-staged` 17.6.2→17.7.0). PR #6 מהשבוע שעבר עדיין פתוח ומיושן — מומלץ לסגור לטובת #8.

## נדרשת פעולה

| פריט | פרטים | דחיפות |
| --- | --- | --- |
| MAINT-2026-11-26-001 (חוזר שבוע 3) | `elitehadaroz@gmail.com` עדיין בלי MFA factor מאומת. grace פג 2026-11-26 (14 יום בפיגור). הטריגר חוסם self-extend, אז האדמין נמצא בגישה מוגבלת עד איפוס ידני. דרוש: המנהל הראשי להתחבר, ל-provision MFA למשתמש, ולהריץ `admin---reset---mfa`. | MED |
| MAINT-2026-12-03-001 (חוזר) | `cross-spawn` 7.0.6 critical + 2 advisories נוספים (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f). dev-only; אין סיכון runtime. פתרון: `"overrides": { "cross-spawn": "^7.0.7" }` ב-package.json. | LOW |
| MAINT-2026-12-10-001 | סקירה והחלטה על PR #8 (patch bumps). ב-PR #6 מהשבוע שעבר נותרו גרסאות ישנות יותר של אותם packages — מומלץ לסגור את #6 ולהחליט אם למזג את #8. | LOW |
| MAINT-2026-11-26-002 (חוזר שבוע 3) | `public.prevent_self_mfa_grace_extension()` עדיין חשוף ל-RPC מ-anon ו-authenticated. צריך `REVOKE EXECUTE`. | LOW |
| MAINT-2026-11-26-003 (חוזר שבוע 3) | `vite` 7.3.8 → 8.4.2 major. דורש בדיקה ידנית. | LOW |
| CSP drift check | `mishmert.com` חסום ברשת ה-agent (403 מ-proxy). לא ניתן לאמת live. ה-meta ב-`index.html` תקין וללא שינוי. ה-live-headers evidence workflow עדיין רץ שבועית — אחרון 2026-12-05. | INFO |

## שינויים מהשבוע הקודם

- **ללא שינוי**: אדמין ב-grace (1), DB cleanliness (0 תקועים), Supabase advisors (4+3 ללא דלתא).
- **חדש**: `minimatch` low (GHSA-3924-r96c-gp9w, dev-only transitive) — חדש השבוע ב-`npm audit`.
- **בעלייה**: `cron.job_run_details` 5.3 MB → 7.4 MB (+2.1 MB בשבוע). ממשיך לצבור; לשקול TTL retention אם ימשיך קצב דומה.
- **ירידה**: audit events 20 → 3, CI runs 44 → 5. שבוע עם מעט עבודה בפרויקט (הקוד האחרון ב-main הוא refactor של auto-schedule מ-2026-12-07).

## Sentry (7 ימים אחרונים)

לא נבדק — אין `SENTRY_AUTH_TOKEN` זמין ל-agent (אין `.env*` בפרויקט, ואין הרשאה לרשימת secrets של GitHub Actions דרך ה-proxy). ללא שינוי מהשבועות הקודמים.

## Supabase Advisors

**Security (4 advisors, 26 findings — ללא שינוי)**:

- `rls_enabled_no_policy` (INFO, 1): `public.platform_events` — מכוון, נגיש רק דרך SECURITY DEFINER.
- `anon_security_definer_function_executable` (WARN, 2): `validate_business_invite_token`, `validate_invitation_token` — מכוון (invite flow ללא login).
- `authenticated_security_definer_function_executable` (WARN, 22): כולן מכוונות (helpers ל-RLS, platform admin, billing).
- `auth_leaked_password_protection` (WARN, 1): MSH-202648-005 — out-of-scope (דורש Pro).

**Performance (3 advisors, 31 findings — ללא שינוי)**:

- `unindexed_foreign_keys` (INFO, 14): ללא שינוי. 6 שרדו במכוון מ-MSH-202648-007, 8 על טבלאות multi-tenant חדשות.
- `unused_index` (INFO, 10): ללא שינוי. רובן על טבלאות multi-tenant שלא בשימוש פעיל (העסק היחיד soc לא משתמש בעמדות).
- `multiple_permissive_policies` (WARN, 7): ללא שינוי. בעיקר manager-vs-employee policies.

## בריאות DB

- **MFA grace מסכן**: 1 משתמש (`elitehadaroz@gmail.com`, grace פג 2026-11-26, אדמין). ללא שינוי מהשבוע הקודם.
- **חופשות pending מעל 7 ימים**: 0 ✓
- **Swaps תקועים (`swaps` מעל 3 ימים)**: 0 ✓
- **`swap_requests` תקועים מעל 3 ימים**: 0 ✓
- **גדלי טבלאות (top 10)**:
  - `cron.job_run_details`: 7.4 MB (+2.1 MB מהשבוע שעבר) — ממשיך לצבור, לשקול retention
  - `auth.audit_log_entries`: 2.7 MB (מנוהל ע"י Supabase)
  - `auth.refresh_tokens`: 1.7 MB
  - `public.schedules`: 752 KB
  - `public.audit_log`: 600 KB
  - `public.assignments`: 504 KB
  - `auth.users`: 272 KB
  - `supabase_migrations.schema_migrations`: 232 KB
  - `auth.mfa_factors`: 144 KB
  - `auth.one_time_tokens`: 144 KB
- **פעילות audit (7 ימים)**: 1 `auto_schedule`, 1 `schedule_published_final`, 1 `schedule_published_initial`. שבוע שקט במיוחד (20 → 3 בהשוואה לשבוע שעבר).

## תלויות (npm)

- **Security advisories**:
  - `cross-spawn` 7.0.6 **critical** × 3 advisories (GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f). dev-only transitive via `eslint`. לא רץ בפרודקשן (Linux; vuln ספציפי ל-Windows batch spawn).
  - `minimatch` 11.0.6 low (GHSA-3924-r96c-gp9w) — חדש השבוע. dev-only transitive.
- **Patch / safe updates נפתחו ב-PR #8 (draft)**:
  - `@playwright/test`: 1.65.1 → 1.65.2
  - `@sentry/browser`: 11.17.0 → 11.25.0
  - `eslint`: 10.15.0 → 10.16.0
  - `globals`: 17.14.0 → 17.15.0
  - `lint-staged`: 17.6.2 → 17.7.0
  - `prettier`: 3.10.1 → 3.10.2
  - Build אומת ירוק מקומית לפני דחיפה.
- **Major updates (manual)**:
  - `vite`: 7.3.8 → 8.4.2
- **PR קודם**: #6 (`chore/deps-weekly-2026-12-03`) עדיין פתוח כ-draft מהשבוע שעבר. #8 מחליף אותו עם גרסאות עדכניות יותר — מומלץ לסגור.

## CI

- **סה"כ ריצות deploy.yml 2026-12-03 → 2026-12-10**: 5
- **success**: 5 (100%)
- **failure**: 0
- **Deploy אחרון מוצלח**: `13f4869` ב-2026-12-07 09:53:30Z — זהה ל-HEAD של main → פרוד מעודכן.
- הערה: 5 ריצות בלבד — שבוע עם מעט שינויים (3 מתוכן refactor של auto-schedule).

## CSP

- **meta tag ב-`index.html`**: `base-uri 'self'; form-action 'self'; object-src 'none';` — ללא שינוי מ-baseline.
- **CSP ראשי (Cloudflare header)**: לא אומת live — `mishmert.com` חסום ברשת ה-agent (403 מ-proxy). ה-live-headers evidence workflow ברפו הוא הערוץ החלופי — ריצה אחרונה: 2026-12-05.

## מצב deploy

- **Last successful deploy**: 2026-12-07 09:53:30Z
- **Last deployed SHA**: `13f4869` ("Auto-schedule: many tries + hole repair → as few gaps as possible")
- **HEAD of main**: `13f4869` (זהה) → פרוד מעודכן.
