# Contract: MCP gateway + manager brief exposure (Story 4)

## New read tool: `get_org_history`

One new entry in `READ_TOOLS` (`libs/mcp-gateway/src/tools.ts`), dispatched by one new `case` in
`dispatchTool()`'s switch (`libs/mcp-gateway/src/mapping.ts:119-209`) — the existing catalog/scope/
read-only gates in `dispatchTool` apply unmodified, so this tool is refused for any write attempt, any
caller lacking the required scope, and any caller outside the token's pinned tenant/incident, by machinery
that already exists (R9).

```ts
{
  name: 'get_org_history',
  description: 'Relevant organizational memory for this incident\'s subject(s), if any is on record.',
  requiredScope: 'incident:read',   // same scope as get_incident_status / get_manager_brief
  readOnly: true,
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
}
```

**Result shape** (empty array, not an error, when nothing is on record — FR-008's "nothing on record beats
an error" contract extends here too):

```jsonc
{
  "entries": [
    {
      "subjectKey": "checkout-api",
      "title": "checkout-api intermittent 5xx under load",
      "summary": "…",
      "confidence": "established",
      "sourceIncidentIds": ["…"]
    }
  ]
}
```

Only `status: "active"` entries are ever returned through this tool — `conflicted`/`downgraded`/`deleted`
never reach an external caller (only the admin surface in `admin-api.md` sees those).

## New `IncidentReader` method

```ts
getOrgHistory(scope: McpScope, incident: IncidentRef): Promise<{ entries: OrgMemoryBriefEntry[] }>;
```

## Manager brief field (feature 042)

One new named, typed property on `BriefInput` (`libs/mcp-gateway/src/brief.ts`) — consistent with the
brief's existing allow-list-only design (every field traces to a named input; there is no generic context
blob):

```ts
interface BriefInput {
  // ...existing fields (claims, ownership, attention, …)
  orgHistory?: OrgMemoryBriefEntry[];
}
```

`buildManagerBrief()` renders it as a distinctly labeled, attributed section (FR-010) only when
`orgHistory` is non-empty; absent or empty renders a brief byte-identical to today's (mirrors this
codebase's established "absence changes nothing" convention, e.g. feature 042's own gate-disabled
handling).
