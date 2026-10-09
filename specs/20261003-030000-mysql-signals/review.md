# Senior design review (2026-10-03)

Reviewer: Claude Fable 5.1, against `dev` at `2f846d5e` and upstream pages fetched the same day. All findings
applied the same day.

| # | Severity | Finding | Resolution |
|---|---|---|---|
| M1 | must-fix | An incident from a service's errors names no database, so the agent could never match | Trigger hint `DBInstanceIdentifier`, architecture edges, local env-host correlation checked against the offer, by hand |
| M2 | must-fix | "Modular agent" broke the cluster plan's token, liveness and identity; container mode had no identity | One agent connection; database targets as children with per-target state; a persisted agent id for containers |
| M3 | must-fix | Lock waits and sessions would leak literals and row keys | `DIGEST_TEXT` only; samples, `SQL_TEXT`, `LOCK_DATA`, defaults and comments never leave |
| M4 | must-fix | `schema.changed` had no producer | A reactor in the worker, the change-card pattern, a new card |
| M5 | must-fix | Layer 0 needs new IAM actions and fails the read-only audit | A `rds` policy addon and tier; the audit regex extended on purpose; SDK packages |
| M6 | must-fix | Database Insights is not supported on db.t4g.small | The lab uses db.t4g.medium with `performance_schema=1` |
| S1 to S12 | should-fix | `changes` shape scope; operation names and a duplicate; no permission-error mapping; grant check misses roles; three kinds of counter reset; `sqlqueryreceiver` stability; `performance_schema` default; Database Insights modes; Aurora, replicas, TLS; snapshot budget; secrets and rotation; missing stories | All applied |
| S13 | should-fix | The flagship can ship without any agent through the DDL audit log | Phase 1 is now that |
