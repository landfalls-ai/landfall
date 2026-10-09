# Senior design review (2026-10-03)

Reviewer: Claude Fable 5.1 (more capable than the plan's author, as the constitution requires), checking
every claim against `dev` at `788f8276` and the CLI at `8f112bc5`. All findings were applied to `spec.md`
and `plan.md` the same day.

| # | Severity | Finding | Resolution |
|---|---|---|---|
| 1 | must-fix | The GitHub repository list coverage relied on does not exist; verify stores only a count | Verify returns up to 200 repositories into `nonSecrets`; above that, unknown |
| 2 | must-fix | Findings had no origin field, so "admitted finding with an origin" could never fire | `capturedFrom` on widget, finding and note, in server and CLI |
| 3 | must-fix | The MCP Apps canvas does not render agent snapshot cards at all | Phase 1 folds `edge.widget` into the hosted reader and labels it |
| 4 | must-fix | The route fix listed four types; five more `agent.widget.*` types exist, `executed` the dangerous one; one test posts it through the route | Refuse `edge.widget` and the `agent.widget.` prefix; move the fixture |
| 5 | must-fix | Nothing pushes "now connected" to the room; `integration.connected` is bus-only | New server-only `connection.covered` timeline event |
| 6 | must-fix | An improvement holds one incident; "seen in 3 incidents" had nowhere to live | Migration 0071 adds `evidence`, `last_seen_at`, dismissal reason and name |
| 7 | should-fix | Store the AWS account through the existing `HealthResult.data` merge; the lazy backfill would call AWS on our own initiative | Done; backfill removed |
| 8 | should-fix | `connection-inference` has one consumer whose behaviour changes | Its own test |
| 9 | should-fix | No generic append-once helper; restart loses bus events | Change-card pattern, dedupe and cap in one re-read; backstop on next contribution and coverage read |
| 10 | should-fix | Beacon's scope is built in two places (run and chat) | One shared helper for both |
| 11 | should-fix | A refused query names a source, not an account | Provider-level suggestion with its own key (FR-014a) |
| 12 | should-fix | The widget mapper would print an empty line; the routine set hides events from agents | A mapper case; `SUBSTANTIVE_TYPES` |
| 13 | should-fix | The three-card cap contradicted "overflow goes to the org list" | "and N more" on the third card; no unbacked org rows |
| 14 | should-fix | Verdict lacked `displayName`; no reopen path | Both added |
| 15 | should-fix | View model fields, failure stage, pixel baseline, coverage route path | All named in the plan |
| 16 | should-fix | Wrong CLI file paths | Corrected |
| notes | note | SC-006 is a manual gate; retention of the origin; guest label; cite drift | Applied |
