# Weekly Penetration Test — 2026-12-20 (Engagement 2026-W51)

Partial run — **no PDF delivered this cycle**.

## Why no PDF

The sandbox container running the scheduled task stopped responding mid-run:
`bash` output went flaky, `WebFetch` lost provenance for the public endpoints,
and the DAST toolchain (gitleaks / nuclei / trufflehog) finished installing
only after a long delay. The engagement's hard rule says a shorter report is
better than a fabricated one, so the live-DAST half of the methodology was
dropped rather than guessed, and no PDF was built on top of thin evidence.

Tracked as **MSH-202651-009** (environmental, new this cycle — different root
cause from MSH-202650-008 / MSH-202649-008 which were egress-policy blocks).

## Headline

- **Posture grade:** B (unchanged from 2026-12-13).
- **Findings:** 0 Critical, 0 High, 0 Medium, 2 Low, 7 INFO.
- **New this week:** none that are product defects. One scanner-noise item
  (`MSH-202651-008`) is now explicit in the register for diff clarity; one
  environmental item (`MSH-202651-009`) replaces last cycle's environmental
  item.
- **Regressions:** none. Every previously closed finding
  (MSH-202646-001/004/011/012, MSH-202648-001/003/006/007/008/010/NEW-01/02/08)
  still verified patched in the live Edge-Function source and the live DB
  state this run.

## What was verified this run (read-only, no writes to production)

1. Supabase security advisors — 3 lints, none are new, all are either intended
   design (invite-token validators, platform/billing SECURITY DEFINER RPCs) or
   explicitly out-of-scope per owner (HIBP).
2. RLS matrix — all 27 public tables have RLS enabled. `platform_events` is
   deliberately 0-policy (admin-only read via SECURITY DEFINER wrapper).
3. `search_path = ""` on all 51 SECURITY DEFINER functions in `public`.
4. Edge Functions — `rapid-action@48`, `admin---reset---mfa@6`,
   `admin-reset-mfa@4` all match the hardened source documented in CLAUDE.md
   and the W48/W50 reports. Composite rate-limit key, URL allowlist, CORS
   allowlist, AAL2 gate, cron-only INTERNAL_TYPES — all present.
5. Frontend secrets — only the `sb_publishable_*` key is embedded client-side;
   no service-role token, Resend key, or VAPID private key leaked.
6. `pg_cron` — 3 active jobs, all SECURITY DEFINER over localhost.

## What was NOT verified this run

See `findings.json` → `not_re_verified_this_run`. The carryover LOW items
(`MSH-202651-001` cross-spawn, `MSH-202651-002` minimatch) were not
re-checked with `npm audit` this cycle; they are kept as
`open_carryover_unverified`, not silently closed. The CF header response
wasn't freshly captured either — last evidence is
`security/live-headers/2026-12-19.txt`, two days old.

## Next cycle

Next Sunday's scheduled run starts in a fresh container and should complete
normally. Recommended one-line mitigation: pre-install the DAST toolchain in
the scheduled-task prompt so the install never races the session timeout
again.

See `findings.json` for the machine-readable register used by next week's
diff.
