# Phase 1 Data Model: Opsgenie Export Importer Spike

This spike produces no database schema (plan.md Constitution Check, Principle II/VI: N/A). This
document instead defines the shape of the spike's own deliverable artifacts, so `/speckit-tasks`
can generate concrete, checkable tasks against them.

## Export Fixture (one JSON file per Opsgenie concept area)

| Field | Type | Notes |
|---|---|---|
| (top-level) | `object` or `array` | Mirrors the actual shape Opsgenie's REST API documents for the resource (e.g. `schedules.json` is an array of schedule objects, each with nested `rotations`). |
| `_provenance` | `string` | A sibling metadata field (or a top-level comment, whichever reads more naturally per fixture) stating `"derived from Opsgenie public API documentation, <date>; no live account available"` — required by FR-002. |

Four fixtures required (spec.md FR-001):
- `users.json`
- `schedules.json` (including rotation layers and overrides nested within)
- `routing-rules.json`
- `escalation-policies.json`

## Mapping Table (`mapping-table.md`)

One Markdown table, one row per distinct Opsgenie concept found across all four fixtures.

| Column | Notes |
|---|---|
| Opsgenie Concept | e.g. "User", "Schedule", "Rotation Layer", "Override", "Routing Rule", "Escalation Policy Step" |
| Landfall Status | One of: `existing: <PrismaModelName>`, `planned: <name from Epic #202 scope>`, `no home yet` |
| Fidelity Risk / Note | Free text — required whenever the concept relates to the story's named "rebuilt-schedules-from-scratch" failure mode (FR-005) |
| Source Fixture | Which fixture file this concept was drawn from |

## Effort Estimate (`effort-estimate.md`)

| Area | Size (S/M/L/XL) | Cited Mapping-Table Row(s) | Reasoning |
|---|---|---|---|
| e.g. "Rotation & override modeling" | e.g. L | e.g. "Rotation Layer", "Override" | Free text tying the size directly to what the mapping table found |

Plus a closing section: "Deadline check" — the estimate's rough total against 2027-04-05, per
FR-008.
