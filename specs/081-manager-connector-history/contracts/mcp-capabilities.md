# Contract: Connector Capability Additions (feature 081)

Extends feature 042's `contracts/mcp-capabilities.md`. Everything there stays true;
this document lists only the delta. The single catalog in
`libs/mcp-gateway/src/tools.ts` remains the one place capabilities exist.

## Invariants (unchanged, re-asserted)

1. A session's advertised catalog = reads its scopes allow (+ ack iff `mcp:ack`,
   + aliases iff compat flag). The three new reads join `READ_TOOLS` and follow the
   same rule.
2. **The write gate does not widen**: `isReadOnlyTool` returns true for the three new
   names; the non-read-only set is exactly `{ acknowledge_incident }` before and after.
3. No raw identifier in any response; refusal shapes byte-identical to existing ones.

## New capabilities (all `mcp:read`, all read-only)

### `list_closed_incidents`

```json
{
  "name": "list_closed_incidents",
  "description": "List this organization's PAST incidents — closed or resolved investigations — newest first, optionally within a time window such as the last 30 days. For what is happening right now, use list_incidents instead.",
  "inputSchema": {
    "type": "object",
    "properties": {
      "days": { "type": "integer", "minimum": 1, "maximum": 365, "description": "Look back this many days from now (by close time). Default 90." },
      "from": { "type": "string", "description": "Optional ISO start of an explicit close-time range. Use instead of days, not with it." },
      "to": { "type": "string", "description": "Optional ISO end of an explicit close-time range." },
      "includeArchived": { "type": "boolean", "description": "Also include archived synthetic/demo incidents, labeled as such. Default false." }
    },
    "additionalProperties": false
  }
}
```

Result: `ClosedIncidentListView` (data-model.md). At most 20 entries;
`moreBeyondBound: true` + note when more exist. Incident-scoped grants see at most
their pinned incident.

### `query_org_memory`

```json
{
  "name": "query_org_memory",
  "description": "Ask the organization's accumulated incident memory about a topic — a service, dependency, vendor, or recurring problem — with no incident needed. Answers 'have we seen this before?' from past, closed investigations. Entries carry confidence labels; working-theory entries are NOT established facts.",
  "inputSchema": {
    "type": "object",
    "properties": {
      "topic": { "type": "string", "description": "The service, system, vendor, or problem to look up, e.g. 'payments-api' or 'CDN errors'." }
    },
    "required": ["topic"],
    "additionalProperties": false
  }
}
```

Result: `{ topic, entries: MemoryMatchView[], note? }`. Empty and store-failure are the
same honest `note` (FR-010). **Refused for incident-scoped grants** with the fixed
text `not permitted: this connection is scoped to one incident` (research D5).

### `get_org_memory_summary`

```json
{
  "name": "get_org_memory_summary",
  "description": "A short overview of what this organization's incident memory contains — how much is on record and about which subjects. Not a dump of entries; ask query_org_memory about a specific topic for content.",
  "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false }
}
```

Result: 054's `OrgMemorySummary` verbatim. Same incident-scoped-grant refusal as
`query_org_memory`.

## Changed behavior on existing capabilities

### `get_manager_brief` / `fetch` — outcome-first for non-ongoing incidents

When the resolved incident's lifecycle is `resolved`, `closed`, or `archived`, the
brief's **first** section is:

```json
"outcome": { "lifecycle": "closed", "closedAt": "…", "how": "…" }
```

sourced from the existing deterministic resolution extraction. All other sections
follow unchanged, same confidence classes. Ongoing incidents: byte-identical to today.

### `list_incidents` — defect fix only

`archived` incidents no longer appear (they were classified `ongoing`). No contract
shape change.

### `search` alias (compat flag on) — merged kinds

```json
{ "results": [
  { "kind": "incident", "incident": "Acme 42", "title": "…", "lifecycle": "closed" },
  { "kind": "memory", "subjectKey": "payments-api", "title": "…", "confidence": "established" }
] }
```

Incident half: existing lookup, unchanged. Memory half: `query_org_memory` projection
of the same query string, only for org-wide grants (incident-scoped: incident half
only, as today). `fetch` unchanged in shape (gains outcome-first via the brief).
Compat flag off: both aliases refuse exactly as today.

## Presentation rules (appended)

One line joins the existing `PRESENTATION_RULES`:

```
Memory entries describe PAST incidents — never present them as the cause of a current one; they are leads, not findings.
```
