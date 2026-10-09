# Senior design review (2026-10-03)

Reviewer: Claude Fable 5.1, against `dev`, the live AWS account (read-only calls) and AWS, k3s and Traefik docs
fetched the same day. All findings applied the same day.

| # | Severity | Finding | Resolution |
|---|---|---|---|
| M1 | must-fix | The production account is on AWS's Free plan ($65 credits, closes 2027-01-30 unless upgraded); an Organization upgrades it now | Decision 2 states it; option A does the upgrade deliberately; option B recorded |
| M2 | must-fix | Database Insights is not supported on db.t4g.small | db.t4g.medium |
| M3 | must-fix | The host assuming roles through the lab profile is role chaining: one-hour cap, no console session length | Roles trust the host's IAM user directly; 5-hour maximum |
| M4 | must-fix | `ViewOnlyAccess` reads user data, Lambda environment (the ingest token) and CloudTrail | No secrets in user data; token from SSM; explicit denies; scoped log reads; opaque session names; a leak-check criterion |
| M5 | must-fix | "Prepared fix jobs only" is not expressible in RBAC | No operator role in v1 |
| M6 | must-fix | Cluster-wide `view` shows `kube-system`; password placement unspecified | Namespace RoleBindings; `secretKeyRef` only; Flyway never prints its URL |
| M7 | must-fix | No API resets a demo organization's architecture view | A fresh organization per demo cycle (decision 3) |
| S1 to S12 | should-fix | Costs (about $1 to $1.50 per demo, about $9 idle); budget is a slow backstop; the existing budget and trail become org-wide; DNS provider wiring; SCP details; no ACME or ECR pull in v1; the real alert path; the per-address limit is hard; revoke details; the live-session kit's lessons; page delivery and reissue; testable criteria and missing stories | All applied |
| note | note | A faster first demo | Phase 2 is a first demo with one scenario |
