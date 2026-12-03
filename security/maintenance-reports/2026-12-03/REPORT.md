# דוח תחזוקה שבועי — 2026-12-03

_מופק אוטומטית ע"י agent התחזוקה. השבוע הקודם: [2026-11-26](../2026-11-26/REPORT.md)._

## TL;DR

- **פגיעות critical חדשה ב-npm**: `cross-spawn 7.0.6` (GHSA-ghv9-86vm-4v8m, command injection ב-Windows בעת spawn של batch files). זו תלות transitive של `eslint`, dev-only ולא רצה בפרודקשן Linux — אין סיכון runtime בפועל, אבל `npm audit` ממשיך לדגל critical.
- אדמין אחד (`elitehadaroz@gmail.com`) עדיין בלי MFA factor מאומת. חלון ה-grace שלו **פג ב-2026-11-26** — אם הטריגר הודק נכון, הוא כבר חסום מלהאריך עצמית; צריך איפוס ידני ע"י המנהל הראשי דרך `admin---reset---mfa` אחרי שיירשם ל-MFA. (ירידה מ-2 אדמינים ל-1 מהשבוע הקודם — galpeer3 תוקן.)
- 6 עדכוני npm patch זמינים — נפתח PR אוטומטי (#6, draft).
- בריאות DB תקינה: 0 חופשות או swaps תקועים.
- CI יציב: 43/44 ריצות הצליחו ב-7 ימים (97.7%) — שיפור מ-85% בשבוע שעבר.
- פעילות תקינה בשבוע: 13 drag-drop, 2 publish, 1 auto-schedule, 1 admin MFA reset.

## נדרשת פעולה

| פריט | פרטים | דחיפות |
| --- | --- | --- |
| MAINT-2026-11-26-001 (חוזר) | `elitehadaroz@gmail.com` עדיין בלי MFA factor מאומת. grace_until = 2026-11-26 (פג). צריך להסדיר רישום MFA ואיפוס. galpeer3 תוקן השבוע. | MED |
| MAINT-2026-12-03-001 | `cross-spawn 7.0.6` critical (GHSA-ghv9-86vm-4v8m). dev-only; אין סיכון runtime. פתרון מומלץ: להוסיף `"overrides": { "cross-spawn": "^7.0.7" }` ב-`package.json`. לא נכלל ב-PR האוטומטי (זה config change, לא patch bump). | LOW |
| MAINT-2026-11-26-002 (חוזר) | `public.prevent_self_mfa_grace_extension()` עדיין חשוף ל-RPC מ-anon ו-authenticated. צריך `REVOKE EXECUTE`. ממתין משבוע שעבר. | LOW |
| MAINT-2026-11-26-003 (חוזר) | `vite` 7.3.8 → 8.4.1 major — דורש בדיקה ידנית. לא נכלל ב-PR האוטומטי. | LOW |
| CSP drift check | `mishmert.com` חסום ברשת ה-agent (403 מה-proxy), כמו שבוע שעבר. לא ניתן לאמת את ה-CSP שמוגש מ-Cloudflare live. ה-meta ב-`index.html` תקין. | INFO |

## שינויים מהשבוע הקודם

- **הצטמצם**: אדמינים ב-grace: 2 → 1 (galpeer3 הושלם).
- **חדש**: cross-spawn critical (dev-only). לא היה בדוח הקודם.
- **ללא שינוי** (backlog): MAINT-2026-11-26-002 (REVOKE EXECUTE על prevent_self_mfa_grace_extension), MAINT-2026-11-26-003 (vite major).
- **ירידה בכשלי CI**: 9 → 1 (97.7% success). רוב הכשלים של שבוע שעבר היו מרפקטור Phase 7; יציב כעת.
- **גדלי טבלאות**: `cron.job_run_details` גדל מ-3.2MB ל-5.3MB — לשקול רוטציה אם ממשיך לצבור.

## Sentry (7 ימים אחרונים)

לא נבדק — אין `SENTRY_AUTH_TOKEN` זמין ל-agent. כדי להפעיל: להוסיף secret `SENTRY_AUTH_TOKEN` (read-only על פרויקט `mishmert`) ולזרים דרך environment של ה-trigger.

## Supabase Advisors

**Security (4 advisors, 26 findings)**:

- `rls_enabled_no_policy` (INFO, 1): `public.platform_events` יש RLS ללא policies. זה מכוון — הטבלה נגישה רק דרך SECURITY DEFINER functions (`platform_activity`), אין צורך ב-policies.
- `anon_security_definer_function_executable` (WARN, 2): `validate_business_invite_token`, `validate_invitation_token` — מכוון (invite flow ללא login).
- `authenticated_security_definer_function_executable` (WARN, 22): 22 פונקציות — כולן מכוונות (helper functions ל-RLS, platform admin, billing). רובן תוכננו להיות נגישות.
- `auth_leaked_password_protection` (WARN, 1): MSH-202648-005 — out-of-scope, דורש Supabase Pro.

**Performance (3 advisors, 31 findings)**:

- `unindexed_foreign_keys` (INFO, 14): FKs ללא covering index. 6 נשארו מכוונת מ-MSH-202648-007. 8 חדשות נובעות מטבלאות multi-tenant חדשות (shift_types, employee_stations, business_invitations).
- `unused_index` (INFO, 10): 10 אינדקסים לא בשימוש. חלקם על טבלאות חדשות של multi-tenant (`shift_types_station_idx`, `employee_stations_station_idx` וכו׳) — צפוי כי העסק היחיד (soc) לא משתמש בעמדות עדיין.
- `multiple_permissive_policies` (WARN, 7): מדיניות RLS כפולה על `authenticated` לאותו action. חלקן נובעות מ-manager-vs-employee policies (`avail_insert` + `avail_insert_manager`) שעובדות נכון אבל אפשר לאחד.

## בריאות DB

- **MFA grace מסכן**: 1 משתמש (`elitehadaroz@gmail.com`, grace פג 2026-11-26). היה 2 בשבוע שעבר.
- **חופשות pending מעל 7 ימים**: 0 ✓
- **Swaps תקועים (`swaps` + `swap_requests` מעל 3 ימים)**: 0 ✓
- **גדלי טבלאות (top 10)**:
  - `cron.job_run_details`: 5.3 MB (גדל מ-3.2 → 5.3 MB בשבוע; לשקול TTL retention)
  - `auth.audit_log_entries`: 2.6 MB (מנוהל ע"י Supabase)
  - `auth.refresh_tokens`: 1.7 MB
  - `public.schedules`: 752 KB
  - `public.audit_log`: 592 KB
  - `public.assignments`: 496 KB
  - `auth.users`: 272 KB
  - `supabase_migrations.schema_migrations`: 232 KB
  - `auth.mfa_factors`: 144 KB
  - `public.availability_submissions`: 144 KB
- **פעילות audit (7 ימים)**: 13 drag_drop_move, 2 schedule_published_final, 1 auto_schedule, 1 availability_submitted_on_behalf, 1 admin_reset_mfa, 1 schedule_preview_sent, 1 schedule_published_initial. פעילות תקינה.

## תלויות (npm)

- **Security advisories**: 1 critical (dev-only transitive):
  - **cross-spawn 7.0.6** ← eslint 10.16.0. GHSA-ghv9-86vm-4v8m (Windows batch file command injection). לא רץ בפרודקשן.
- **Patch updates נפתחו ב-PR #6 (draft)**:
  - `@playwright/test`: 1.65.1 → 1.65.2
  - `@sentry/browser`: 11.17.0 → 11.23.0
  - `eslint`: 10.15.0 → 10.16.0
  - `globals`: 17.14.0 → 17.15.0
  - `lint-staged`: 17.6.2 → 17.6.3
  - `prettier`: 3.10.1 → 3.10.2
  - Build אומת ירוק מקומית לפני דחיפה.
- **Major updates (manual)**:
  - `vite`: 7.3.8 → 8.4.1

## CI

- **סה"כ ריצות deploy.yml 2026-11-26 → 2026-12-03**: 44
- **success**: 43 (97.7%)
- **failure**: 1 (`f8c55f6`, 2026-12-01 15:23 — "landing page, privacy policy + terms, security gaps closed". תוקן בריצות הבאות.)
- **Deploy אחרון מוצלח**: `b946097` ב-2026-12-02 04:21:53Z — זהה ל-HEAD של `main` → פרוד מעודכן.

## CSP

- **meta tag ב-`index.html`**: `base-uri 'self'; form-action 'self'; object-src 'none';` — ללא שינוי מ-baseline.
- **CSP ראשי (Cloudflare header)**: לא אומת live — `mishmert.com` חסום ברשת ה-agent (403 מ-proxy, כמו שבוע שעבר). ה-live-headers evidence workflow ברפו (הוסף 2026-11-30) הוא דרך אלטרנטיבית לתיעוד; מומלץ להוסיף אותו גם ל-agent התחזוקה בשבוע הבא.

## מצב deploy

- **Last successful deploy**: 2026-12-02 04:21:53Z
- **Last deployed SHA**: `b946097` ("Job roles everywhere: exports, emails, home screen, swaps")
- **HEAD of main**: `b946097` (identical) → פרוד מעודכן.
