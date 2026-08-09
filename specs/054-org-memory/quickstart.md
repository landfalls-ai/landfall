# Quickstart: Org Memory (feature 054)

How to drive extraction → retrieval → downgrade → admin correction locally.

---

## 1. Bring the stack up

```bash
pnpm install
pnpm dev:up                                  # Postgres (pgvector image), Redis, NATS
pnpm nx run persistence:db:generate
pnpm nx run persistence:db:migrate           # applies 0030_org_memory
pnpm nx serve core-api
```

No feature flag gates this on/off — unlike 040/051, Org Memory has no external-egress or sensitive-media
posture that warrants a kill switch; it reads only Landfall's own already-corroborated incident data and
writes to its own tenant-scoped tables. It is present the moment `0030_org_memory` is applied.

## 2. Produce a memory entry

1. Run an incident to a corroborated finding (any existing scenario/fixture works — see
   `libs/testing`/`SCENARIO` fixtures used by the diagnosis-agent tests).
2. Transition the incident to closed (`status.changed` → `resolved`/`closed`).
3. Confirm the extraction listener ran:
   ```bash
   psql "$DATABASE_URL" -c "select event_type, source_incident_id from org_memory_events order by created_at desc limit 5;"
   ```
   Expect a `memory.entry.created` row pointing at the incident just closed, and a
   `memory.extraction.completed` marker appended to *that incident's own* timeline (query the incident's
   events endpoint, not this table, to see it).
4. Confirm a working-theory (never-corroborated) claim from the same incident did **not** produce an
   `established`-confidence entry, and any quarantined content from that incident produced no entry at all.

## 3. Verify the investigating agent never blocks on it

1. Stop Postgres (or otherwise make `org_memory_events`/`org_memory_entries` unreachable) mid-test.
2. Open a new incident and confirm diagnosis proceeds and completes exactly as before this feature —
   no error surfaced, no added latency beyond `ORG_MEMORY_QUERY_TIMEOUT_MS`. This is the concrete check for
   FR-008.

## 4. Verify a downgrade

1. Vote to quarantine the specific chat/finding content that fed a memory entry created in step 2, on the
   now-closed incident (029's existing flag/vote flow works on closed incidents).
2. Confirm the entry transitions to `status: "downgraded"` (via `GET /o/:slug/memory`) — **not deleted**,
   full prior content still visible.

## 5. Verify the admin surface

```bash
curl -s $API/o/{slug}/memory -H "Authorization: Bearer $ADMIN_TOKEN" | jq
curl -s -X PATCH $API/o/{slug}/memory/{entryId} -H "Authorization: Bearer $ADMIN_TOKEN" \
  -d '{"title":"corrected title","summary":"corrected summary"}'
curl -s -X DELETE $API/o/{slug}/memory/{entryId} -H "Authorization: Bearer $ADMIN_TOKEN"
```

Repeat the `PATCH`/`DELETE` calls with a non-admin member's token and confirm `403`.

## 6. Verify tenant isolation

Repeat step 2 in a second organization, then confirm `GET /o/:slug/memory` for organization A never returns
organization B's entries, and that `ports.orgMemory.query()` invoked with organization A's tenant context
cannot surface organization B's content — this is the adversarial check every RLS-protected table in this
codebase carries (see 043's battery for the pattern to reuse).

## 7. Verify MCP exposure

Call `get_org_history` through the existing MCP client integration test harness
(`apps/core-api/test/integration/mcp-connector.integration-spec.ts` is the precedent to extend) and confirm
a write attempt through the gateway against this tool is refused by the existing scope/read-only gate, not
new code.

## 8. Verify Edge Bridge access (Story 7 — server side; CLI side lives in `landfall-cli`)

Before the separate `landfall-cli` release exists, verify the monorepo-side endpoints directly:

```bash
curl -s $API/o/{slug}/incidents/{incidentId}/memory -H "Authorization: Bearer $EDGE_TOKEN" | jq
curl -s $API/o/{slug}/memory/summary -H "Authorization: Bearer $EDGE_TOKEN" | jq
```

Confirm both require only the existing incident-join grant (no admin distinction — FR-018), and that
neither route accepts a write. Once `landfall-cli` ships the two new tools (`get_org_memory`,
`get_org_memory_summary` — R13/R14), re-verify end to end via `apps/core-api/test/integration/mcp-bridge.ts`'s
existing pattern for driving the real external binary.

## 9. Verify the marketing section (Story 8)

No backend verification applies — this is a content/design review against `contracts/marketing-section.md`:
confirm the new `apps/marketing` section introduces no color, font, or component not already used elsewhere
on the site, and reads in the same voice as the existing vetting-feature section it's modeled on.
