# Weekly Penetration Test — 2026-12-13 (Engagement 2026-W50)

Automated weekly PT run.

- **Posture grade:** B (unchanged from 2026-12-06).
- **Findings:** 0 Critical, 0 High, 0 Medium, 2 Low, 6 INFO (all carryovers).
- **Live DAST:** blocked by scheduled-task environment egress policy — see MSH-202650-008.
- **Headline positive:** the deleted-user lockout migration (`20261210185617_deleted_users_lockout`) ships this week; soft-deleted profiles now lose all business access at the RLS-helper layer and cannot self-undelete.

See `mishmert-pt-report-2026-12-13.pdf` for the full report and `findings.json`
for the machine-readable register.
