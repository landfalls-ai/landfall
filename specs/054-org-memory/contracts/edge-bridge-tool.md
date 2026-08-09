# Contract: Edge Bridge (team-member local-agent) access (Story 7)

**This is a cross-repo contract.** The server-side endpoints below live in this monorepo and are usable —
and testable — the moment they exist. The CLI-side tool/client wiring lives in the separate, public
`landfalls-ai/landfall-cli` repository (feature 050 extracted it there) and requires its own PR, tag, and
release there, per R13. This monorepo's pinned `landfall-cli` devDependency version is bumped only when the
integration suite needs to exercise the new tool end-to-end — it is not a precondition for the server-side
half to ship.

---

## Server-side: `GET /o/:slug/incidents/:incidentId/memory`

History relevant to the currently-joined incident's subject(s) — same data and confidence rules as
`get_org_history` (`contracts/mcp-tool.md`), reachable this time via the incident-scoped guard chain Edge
Bridge already uses:

```
@Controller('o/:slug/incidents/:incidentId/memory')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
```

Same edge-claim pinning as every existing Edge Bridge route (`libs/auth/src/policies.guard.ts`) — an edge
session token only works against the exact `slug`+`incidentId` it was minted for.

**Response 200** — identical shape to `get_org_history`'s result (`{ entries: [...] }`), empty array when
nothing is on record (FR-016 reuses FR-008's "empty, never an error" contract).

## Server-side: `GET /o/:slug/memory/summary`

Organization-wide, **not** incident-scoped (FR-017) — a new route shape for this surface (R14), member-gated
the same way, but without the `:incidentId` segment:

```
@Controller('o/:slug/memory')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
```

**Response 200:**

```jsonc
{
  "totalEntries": 14,
  "bySubjectType": { "service": 9, "dependency": 3, "vendor": 2 },
  "byStatus": { "active": 11, "downgraded": 2, "conflicted": 1 },
  "mostRecentUpdateAt": "2026-08-05T12:00:00.000Z"
}
```

Computed on read from `data-model.md`'s "Organization Memory Summary" (not stored) — mirrors
`libs/org-metrics`'s `computeOrgMetrics()` pattern (R14).

No write route exists on either path — by omission, not by a shared read-only gate (R13's noted asymmetry
from Story 4). Neither route distinguishes an admin session from a regular member's (FR-018): both get
identical read access, and neither can reach correct/delete, which stays exclusively on `admin-api.md`'s
routes.

---

## `landfall-cli` side (tracked, not yet built — separate repo)

Two new tools appended to `buildBridgeTools()`'s array (`src/tools.mjs`), each a thin wrapper calling a new
`EdgeBridgeClient` method:

```js
{ name: 'get_org_memory', description: "Organizational history relevant to this incident, if any is on record.", ... }
{ name: 'get_org_memory_summary', description: "Organization-wide summary of what memory contains.", ... }
```

`get_org_memory` reuses the client's existing incident-scoped `#base`. `get_org_memory_summary` requires a
new, sibling org-scoped base builder in `EdgeBridgeClient` (`/o/${slug}/memory/summary`, no incident segment)
— the one genuinely new structural piece on the CLI side (R14).
