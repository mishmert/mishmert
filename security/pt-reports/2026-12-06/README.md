# Weekly PT — 2026-12-06 (Engagement 2026-W49)

- **Overall posture**: **B** (up from **C+** at 2026-W48 — net −4 findings, zero
  High, zero Medium this cycle).
- **Open findings**: 9 total — 0 Critical, 0 High, 0 Medium, 3 LOW, 6 INFO.
- **Resolved this week**: 8 prior findings closed, most notably MSH-202646-012
  confirmed closed (3/3 production admins now hold a verified MFA factor;
  0 on grace).

## Files in this folder

- `mishmert-pt-report-2026-12-06.pdf` — 35-page corporate PT report
  (SHA-256 `ce096713b6f3a3a60ba57cd9b307657a54fcaf18fdf820f0e0154b8224d1e3e2`).
- `findings.json` — machine-readable summary used by next week's diff pass.
- `README.md` — this file.

## Headlines

- **MSH-202646-012 closed.** All 3 admins have a verified MFA factor; zero
  are on grace. Grace-extension trigger (`trg_prevent_self_mfa_grace_extension`)
  remains active.
- **Edge-Function parity.** Both admin-reset-MFA slugs (`admin---reset---mfa`
  v6 + `admin-reset-mfa` v4) carry byte-identical, hardened logic — closes
  MSH-202646-003.
- **New LOW (effective).** `cross-spawn@7.0.3` dev dep carries a critical
  Windows CVE. Project runs Linux CI with no Windows developers, so effective
  severity is LOW. `npm audit fix` resolves it.
- **New LOW.** `public.swaps` lacks a `CHECK (giver_id <> taker_id)`
  constraint — data-hygiene hardening, no security impact.
- **New INFO.** Cloudflare Transform Rule concatenates response-header tokens
  into the `Strict-Transport-Security` value (cosmetic; browsers parse
  correctly from the dedicated headers that are also emitted separately).

## Permanently out-of-scope (per owner)

- **HIBP leaked-password protection** — requires Supabase Pro tier; owner
  declined to upgrade. Acknowledged in Appendix D of the report with status
  `out_of_scope_per_owner`; not raised as a finding.

## Compared to engagement 2026-W48

| Metric | 2026-W48 | 2026-W49 | Δ |
|--------|---------|---------|---|
| Open findings total | 13 | 9 | −4 |
| HIGH | 1 | 0 | −1 |
| MEDIUM | 4 | 0 | −4 |
| LOW | 5 | 3 | −2 |
| INFO | 3 | 6 | +3 (reclassified carryovers) |
| Posture grade | C+ | B | ▲1 |
| Admins with verified MFA | 3/3 | 3/3 | stable |

## Live DAST status

Live DAST (ZAP active scan, Nuclei, Nikto, testssl, gitleaks install) remains
blocked by the scanning environment's egress policy — same as every prior
engagement. The GitHub-Actions header-capture job
(`security/live-headers/<date>.txt`) continues to be the live-evidence of
record for CSP/HSTS/TLS/DNS; current cycle uses the 2026-12-05 snapshot.
