# Weekly PT Report — 2026-11-29 (Engagement 2026-W48)

**Executive summary.** 11 open findings (0 Critical, 0 High, 2 Medium, 6 Low, 3 Info) vs. last week's 13. Two findings fully resolved since 2026-11-25: the legacy Supabase anon JWT is now disabled (`MSH-202646-004` closed) and all 3 production admins now have verified MFA factors — zero in grace, zero without a factor (`MSH-202646-012` closed). One additional item (HIBP leaked-password protection) moved to **accepted risks** per owner decision — see `security/accepted-risks.md`. No Critical/High open.

## Posture: **B−** (was **C+** last week)

A grade improvement. Last week's single open HIGH (`MSH-202646-001`) is still closed at the trigger level AND now reinforced operationally — every admin has MFA, so no one is relying on the grace window that the HIGH exploited. The remaining open items are two Mediums (one carryover CORS wildcard, one newly-identified TRUNCATE grant surface) and six Lows.

## Highest severity open

| ID                    | Sev  | CVSS | Title                                                                                                 | Fix in |
| --------------------- | ---- | ---- | ----------------------------------------------------------------------------------------------------- | ------ |
| `MSH-202648-002`      | MED  | 5.9  | No HTTP security response headers (unverified live — egress blocked)                                  | 30d    |
| `MSH-202648-003`      | MED  | 4.3  | Live `admin---reset---mfa` v4 still uses CORS `*`; hardened sibling v3 exists but isn't called        | 30d    |
| `MSH-202648-NEW-01`   | MED  | 4.0  | `anon`/`authenticated` hold TRUNCATE on all `public.*` tables (defense-in-depth; not yet exploitable) | 30d    |

## Accepted risks (not counted above)

| Fingerprint      | Was ID              | Would-be sev | Accepted by  | Date       | Reason                     |
| ---------------- | ------------------- | ------------ | ------------ | ---------- | -------------------------- |
| `b411:hibp:off`  | `MSH-202648-005`   | MED (4.7)    | Raz (owner)  | 2026-11-29 | Paid Supabase add-on; cost does not justify the risk at current tenant size. Future PT runs **must** consult `security/accepted-risks.md` and classify matching fingerprints as `accepted_risks`, not `findings`. |

## Engagement constraint this week (unchanged)

Live DAST against `mishmert.com` could not run — the scheduled-task execution environment still denies HTTPS egress to the production hostname (`HTTP/1.1 403 Forbidden (agent proxy: no rule or network setting allows this host)`), and `WebFetch` via subagent returned `PROVENANCE_REQUIRED`. Three carryover findings (HTTP headers, password minimum, DAST) remain `open_unverified` / `informational`. See `MSH-202648-013`.

## Files

- `mishmert-pt-report-2026-11-29.pdf` — full report, A4, ≈ 530 KB
- `findings.json` — machine-readable findings register (next week's diff source)

## Resolved since 2026-11-25 (2)

- `MSH-202646-004` — legacy Supabase anon JWT key verified disabled (`get_publishable_keys` → `disabled:true`)
- `MSH-202646-012` — all 3 admins have verified MFA factors (0 in grace, 0 without factor; was 4/4 last week)

## Accepted this week (1, owner decision)

- `MSH-202648-005` — HIBP leaked-password protection. Owner declined (cost); recorded in `security/accepted-risks.md`. Will not appear in open findings in future PT runs unless the re-open conditions in that file are triggered.

## New this week (3)

- `MSH-202648-NEW-01` (MED, CVSS 4.0) — `anon`/`authenticated` hold TRUNCATE on every `public.*` table. Not exploitable via PostgREST today, but any future `SECURITY INVOKER` RPC that touches TRUNCATE would inherit the privilege and bypass RLS.
- `MSH-202648-NEW-02` (LOW, CVSS 3.1) — the trigger function `prevent_self_mfa_grace_extension()` (added last week to close MSH-202646-001) is also exposed as an anon-callable RPC. Calling it via RPC errors immediately (trigger functions need trigger context), but it inflates the Supabase advisor noise. Drop public EXECUTE.
- `MSH-202648-NEW-08` (LOW, CVSS 2.4) — `rapid-action.check_rate_limit()` is keyed on client-supplied `X-Forwarded-For`. Practical exposure is nil today (Supabase platform strips the header), but defense-in-depth suggests re-keying on `auth.userId` for authenticated calls.

## Carryover, unchanged

`MSH-202648-002`, `-005`, `-003`, `-006`, `-007`, `-008`, `-009`, `-010`, `-013` — technical detail unchanged from 2026-11-25; see the prior report for full write-ups. Updates here are limited to status deltas.
