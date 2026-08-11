# Contract: Alert-Source Surface

No new HTTP endpoint. This feature changes the response shape of one existing endpoint and adds a
web-only client wrapper over another existing endpoint that today has no UI caller.

## `GET /o/:slug/integrations` (existing, response extended)

Each entry in `providers[]` gains `canOpenIncident: boolean` (data-model.md). Every existing field
is untouched — this is a pure additive change, verified by a regression assertion that the
existing `integrations.integration-spec.ts` cases pass with an unmodified `git diff` on their own
assertions.

## `POST /o/:slug/triggers/ingest-token` (existing, unchanged — new UI caller only)

Owner/admin-gated (`RequirePermission('admin', ...)`), already audited as
`trigger.ingest_token.issued`. This feature adds no change to this route's behavior — only a web
client function (`issueIngestToken`) and a UI panel that calls it for the first time.

## Web: `AlertSourcePanel` (new component)

- Renders, per provider, the `canOpenIncident` indicator from the extended `listProviders()`
  response.
- On "connect an alert source," shows the computed webhook URL (research.md R3) and a "Generate
  token" action calling `issueIngestToken(slug)`.
- Displays the raw token exactly once with explicit "cannot be shown again" copy; no client-side
  persistence of the value beyond the open panel state.
- Re-issue (rotation) requires an explicit confirm step whose copy states the consequence
  (existing providers stop working until updated) before the request fires.
- Renders nothing containing a raw tenant id, organization id, or UUID anywhere in the panel
  (FR-008) — asserted by a component test that scans rendered text against a UUID-shaped regex and
  fails if one is found.

## Shared invariant test

1. A provider with a registered ingest normalizer shows `canOpenIncident: true`; one without shows
   `false` — cross-checked against the real registry content, not a fixture list.
2. Minting a token via the panel, then posting a real provider-shaped payload to the exact URL
   string the panel rendered, with that token, is accepted by `POST /triggers` (SC-003) — an
   end-to-end proof, not an inspection of the URL string alone.
3. A non-admin session cannot reach the mint/rotate action; the underlying request (if attempted
   directly) is refused by the existing `RequirePermission('admin', ...)` guard and produces an
   audit entry.
4. The rendered panel, scanned as plain text, contains no UUID-shaped substring anywhere.
