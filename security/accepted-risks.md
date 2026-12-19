# Accepted security risks — Mishmert

This file records security findings the owner has explicitly reviewed and accepted.
Weekly PT runs **MUST** consult this file before classifying any item as an "open
finding" — anything matching an entry below is reported under `accepted_risks` in
the week's `findings.json`, excluded from the open/severity counts, and summarized
briefly in the report rather than written up as a full finding every week.

Each entry carries: the finding fingerprint (stable across weeks), when/why the
owner accepted it, who accepted it, and the conditions that would re-open it.

---

## HIBP leaked-password protection (`b411:hibp:off`)

- **Finding IDs (all weeks):** MSH-202646-005, MSH-202647-009, MSH-202648-005 …
- **Severity if open:** MEDIUM (CVSS 4.7, CWE-521)
- **Accepted by:** Raz Barhum (owner), 2026-11-29
- **Reason:** paid Supabase add-on — cost does not justify the risk at current
  tenant size (~10 users, single business).
- **Compensating controls in place:** password minimum length (verified in
  earlier reviews), MFA now enforced for 3/3 admins (zero in grace), HaveIBeenPwned
  can be re-enabled at any time via the Supabase dashboard without code change.
- **Re-opens if:** (a) tenant expands materially (new businesses onboarded, user
  count &gt;50); (b) Supabase removes the paywall; (c) a credential-stuffing
  incident is observed in `audit_log`; (d) owner reverses the decision.
- **How to report:** do NOT list in the week's open findings. Include one line in
  the "Accepted risks snapshot" section with the entry above so the state is still
  visible. If any of the re-open conditions is observed in a run, escalate back
  to an open MEDIUM.

---

<!-- Template for future entries:

## Short title (`<fingerprint>`)

- **Finding IDs (all weeks):** MSH-NNNNNN-NNN …
- **Severity if open:** …
- **Accepted by:** <name>, YYYY-MM-DD
- **Reason:** …
- **Compensating controls in place:** …
- **Re-opens if:** …
- **How to report:** …

-->
