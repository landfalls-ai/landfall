# Quickstart: Vendor Status Watch

## 1. Environment

Local stack as usual (`pnpm dev:up`, `pnpm nx serve core-api`, `pnpm nx serve web`). An org admin
account for configuring watches; a populated Architecture Map for that org (either the
`20260825-architecture-map` upload flow, or the auto-mapping sweep against a connected AWS/GitHub
integration) with at least one `external_dependency` element whose `title`/`elementKey` matches
one of the four v1 providers' aliases (e.g. an element titled "Cloudflare CDN").

**No real vendor credentials needed** (Definition-of-Done item 5) — the Statuspage.io schema is
public and unauthenticated. Set `VENDOR_STATUS_FIXTURE_MODE=1` to point the poller at local JSON
fixtures under `libs/signals/src/plugins/vendor-status/fixtures/` instead of the real
`https://<page>.statuspage.io` URLs; those fixtures are themselves a one-time, read-only capture
of a real vendor's `summary.json`/`incidents.json` (e.g. a genuine Cloudflare or GitHub advisory,
captured and replayed per constitution v1.4.0's local-runnability requirement) rather than a
hand-guessed shape.

## 2. User Story 1 — a vendor disruption that affects this org reaches the right people

1. As admin: `PUT /o/:slug/vendor-status/providers/cloudflare` with
   `{ responseLevel: 'auto-incident', severityThreshold: 'major' }`. `200`, and this is this
   tenant's first subscription, so a `vendor-status` connection is provisioned in the same
   transaction (data-model.md §3).
2. Confirm `GET /o/:slug/vendor-status/providers` now shows `subscription: { responseLevel:
   'auto-incident', severityThreshold: 'major', enabled: true }` for `cloudflare`.
3. Drop a fixture advisory (`impact: 'major'`, a component name aliasing the org's mapped
   "Cloudflare CDN" element) into `vendor_advisories` via `VENDOR_STATUS_FIXTURE_MODE`'s next poll
   cycle (or trigger `VendorStatusPollJob.run()` directly in a test).
4. Confirm an incident opens: its `incident.triggered` event's `source = 'vendor-status'`,
   `externalRef = { system: 'vendor-status', id: 'cloudflare:<providerAdvisoryId>', deliveryId:
   'cloudflare:<providerAdvisoryId>:<providerUpdatedAtIso>' }` (M3 — `deliveryId` is required), and
   its title/summary name the specific dependency and state the cause is external (FR-013).
5. Confirm the incident's timeline (or an incident detail field) states `elementConfidence` —
   `'unconfirmed'` if the dependency was auto-mapped, `'established'` if a human confirmed it
   (User Story 1 scenario 3) — and links the advisory's own `url` (scenario 2).
6. Replay the SAME fixture advisory with an updated `incident_updates[]` entry (a Statuspage.io
   "identified" → "monitoring" transition). Confirm NO second incident opens — the same room
   gains a `trigger.repeated`-shaped follow-up (scenario 4, FR-007).
7. Replay the fixture with `status: 'resolved'`. Confirm a `trigger.recovered` entry appears and
   the incident's own status is UNCHANGED (FR-015) — resolving it stays a human action.

## 3. User Story 2 — an irrelevant disruption stays quiet

1. Drop a fixture advisory for a component the org's map does not reference (e.g. a real
   Cloudflare "Registrar" component notice while the org's map only names "Cloudflare CDN").
   Confirm no match row is created and nothing is notified (scenario 1).
2. Drop a fixture advisory scoped to a region/component the org's map element does not cover but
   the SAME provider has another matching element for. Confirm only the genuinely matching
   element produces a `vendor_status_matches` row (scenario 2).
3. Drop a purely informational fixture (`impact: 'none'`, a scheduled-maintenance notice).
   Confirm no incident and no `'notified'` match (scenario 3).
4. Repeat §2's step against an org whose Architecture Map has ZERO elements. Confirm zero matches
   regardless of advisory volume (SC-006, FR-004).

## 4. User Story 3 — response level controls what happens

1. Configure `datadog` at `responseLevel: 'notify'` (no `severityThreshold`). Drop a matching
   fixture advisory. Confirm: no incident opens; `GET /o/:slug/vendor-status/matches?
outcome=notified` lists it with the match reasoning and the matched element's confidence
   (scenario 2, SC-003).
2. `POST /o/:slug/vendor-status/matches/:id/declare`. Confirm an incident opens exactly as in §2
   User Story 1, and the match row's `outcome` becomes `'incident-opened'`.
3. Configure `github` at `responseLevel: 'auto-incident', severityThreshold: 'critical'`. Drop a
   `major`-impact fixture (below the threshold). Confirm it notifies, does not auto-open
   (scenario 3).
4. Query `GET /o/:slug/vendor-status/providers` for a provider with NO row at all. Confirm the
   default is absent — no alert is possible until an explicit choice exists (scenario 4, FR-011).

## 5. User Story 4 — the room works the external-dependency problem

1. With an open vendor-disruption incident from §2, join it as the investigating agent (or via
   the local harness) and confirm a `query_signals` call against `vendor-status`
   (`getProviderStatus`) succeeds with no special-cased tool — the same `get_signal_catalog` call
   any other investigation makes lists it once the connection exists (§2 step 1).
2. Confirm the agent's proposed actions in this room are mitigation/failover/communication
   framed, not a request to diagnose the vendor's own systems (FR-017) — this is a prompt-shaping
   check, verified by reading the room's proposals, not a new tool call.
3. Confirm the org's own downstream services (via the Architecture Map's `depends_on` edges into
   the matched element) are named in the room (FR-016). **Known gap, recorded 2026-09-10 (T040)**:
   verified there is currently NO MCP-exposed read tool for the Architecture Map at all (checked
   `libs/mcp-gateway`/`apps/core-api/src/mcp-gateway` — nothing architecture-map-shaped is
   registered there), so FR-016's traversal is not yet reachable by the investigating agent through
   `query_signals` the way FR-018 requires for vendor status itself. This is a pre-existing gap in
   the Architecture Map feature (specs/20260825-architecture-map), not something introduced by this
   feature, and building a new MCP tool for it is out of this feature's own scope (P2, and a
   genuinely separate capability from watching vendor status) — tracked on issue #2029 as
   needs-human/follow-up rather than silently left unrecorded.

## 6. User Story 5 — premium gating

1. As an org WITHOUT the `vendor-status-watch` flag: `GET /o/:slug/vendor-status/providers`
   succeeds (`200`, `entitled: false` on every provider) — the capability is visible, not hidden
   (scenario 1).
2. `PUT /o/:slug/vendor-status/providers/cloudflare` on that org: `402
   { error: 'plan_upgrade_required', feature: 'vendor-status-watch' }`.
3. Grant the flag, subscribe, confirm a matching fixture advisory now alerts (§2). Revoke the
   flag. Drop the SAME kind of advisory again: confirm no new alert, and the incident opened
   before revocation is untouched (scenario 3).

## 7. Dead-watch detection (FR-003/SC-007)

1. Point `VENDOR_STATUS_FIXTURE_MODE` at a fixture path that 404s (or block network egress to
   one provider's real URL in a non-fixture run). Run `VendorStatusPollJob.run()` three times.
   Confirm `vendor_provider_health.blind_since` is set and an operational signal is recorded —
   check the audit log, not the customer-facing incidents list.
2. Restore the fixture/network path. Run the job once more. Confirm `blind_since` clears and
   `consecutive_failures` resets to 0, and that the OTHER three providers' polling was never
   delayed by the broken one (FR-021).
