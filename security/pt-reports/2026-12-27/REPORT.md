# Mishmert — Weekly PT Report 2026-12-27 (ISO week 2026-W52)

**Posture grade:** A- (unchanged from prior week)
**Findings this week:** 13 total — 0 CRIT, 0 HIGH, 0 MED, 2 LOW, 11 INFO
**New this week:** 4 (all INFO)

- **MSH-202652-001** INFO — DMARC policy remains `p=none` (monitor-only)
- **MSH-202652-002** INFO — No CAA records for mishmert.com
- **MSH-202652-003** INFO — `profiles_full` view gates PII on `is_admin()` not `is_admin_aal2()`
- **MSH-202652-004** INFO — 5 historical assignments overlap approved full-day vacations (data hygiene)

Full report: [`mishmert-pt-report-2026-12-27.pdf`](mishmert-pt-report-2026-12-27.pdf)
Structured findings: [`findings.json`](findings.json)

### Carryover (unchanged)
MSH-202651-001/002 (dev-only npm vulns), MSH-202651-003 (self-swap CHECK), MSH-202651-004 (CF transform HSTS), MSH-202651-005 (SW SRI), MSH-202651-006/007/008 (open_by_design), MSH-202651-009 (live DAST blocked by agent sandbox).

### Positive verified this run
- All 27 public tables have RLS enabled; `platform_events` is deny-by-default by design
- All 51 SECURITY DEFINER functions pin `search_path=""`
- `rapid-action` Edge Function at v48; both `admin-reset-mfa` slugs in-source parity
- All 3 admins carry a verified MFA factor; all past `mfa_grace_until`
- 0 self-swaps, 0 self-approved vacations in last 30d
- No new dangerous DOM sinks in the week's diff

### Out of scope per owner
- `auth_leaked_password_protection` (Supabase HIBP, Pro-tier)

### Live DAST
Not performed. Agent sandbox egress policy refused mishmert.com and Supabase (same as 2026-12-20). Partial live evidence read from `security/live-headers/2026-12-26.txt`.
