# Research: Coralogix Source Plugin

## R1 — Coralogix's real query API (verified against current docs, not assumed)

**Decision**: Use `POST https://api.<domain>/api/v1/dataprime/query` — Coralogix's documented
DataPrime/Lucene query endpoint — as the plugin's query operation's backing call.

**Findings** (verified 2026-08-09 against Coralogix's public documentation):
- Endpoint: `POST /api/v1/dataprime/query` on the region API host (`https://api.<domain>`, the
  same host `coralogix-adapter.ts:26`'s `verify()` already calls for
  `/actions/actions/v2` — confirming the host-derivation approach transfers unchanged).
- Auth: `Authorization: Bearer <API_KEY>` — identical to `verify()`'s existing auth, so no new
  credential-handling code is needed.
- Request body (JSON): `{ query: string, metadata?: { tier, syntax, startDate, endDate } }`.
  `tier` ∈ `{TIER_ARCHIVE, TIER_FREQUENT_SEARCH}`; `syntax` ∈ `{QUERY_SYNTAX_DATAPRIME,
  QUERY_SYNTAX_LUCENE, ...}`; `startDate`/`endDate` are ISO 8601. Only `query` is required.
- Source: Coralogix Docs, "HTTP API queries" (`coralogix.com/docs/dataprime/API/api-queries/`,
  `.../direct-archive-query-http/`) and the DataPrime Query Service Swagger reference.

**Rationale**: This is a real, documented, stable endpoint — not invented. It supports both
DataPrime's own pipeline syntax and plain Lucene (`syntax: QUERY_SYNTAX_LUCENE`), which matches
what the story explicitly asks for ("Coralogix's query surface is DataPrime/Lucene").

**Alternatives considered**: The gRPC variant of the same query service (`direct-archive-query-
grpc`) — rejected; it would require a new gRPC client dependency for no benefit this feature
needs (Principle I), when the HTTP variant does the identical job and the codebase already uses
`fetch` for this provider.

## R2 — Discovery has no dedicated catalog endpoint (verified, not assumed)

**Decision**: Implement the "discovery" operation as a DataPrime query over the organization's
own recent log data (grouping by application/subsystem name over a recent time window) rather
than inventing or guessing at a separate metadata-catalog endpoint.

**Findings**: Deliberately searched for a dedicated Coralogix "list applications" / "list
subsystems" endpoint (the closest equivalent to AWS CloudWatch's real `ListMetrics`/
`DescribeLogGroups`, which is what `CloudWatchPlugin`'s existing "DISCOVER"-labeled operations
call). None exists in Coralogix's public API surface as of this research — applications and
subsystems are metadata *fields* on log records (used for filtering/grouping), not a queryable
catalog resource in their own right. DataPrime does support `groupby`/aggregation over these
fields (e.g. `source logs | groupby $m.applicationname, $m.subsystemname aggregate count() as
cnt`), per DataPrime's own language reference and query-assistance docs.

**Rationale**: The story is explicit that discovery must be "derived... not a fabricated separate
endpoint." Building discovery as a DataPrime query keeps the claim honest — it surfaces what's
*actually present* in the organization's data, the same epistemic guarantee CloudWatch's
discovery operations give, achieved through the mechanism Coralogix actually offers rather than
one this codebase would have to imagine.

**Alternatives considered**: A hardcoded, empty/no-op "discovery" operation that just documents
"ask your Coralogix admin what applications exist" — rejected; it would fail FR-004's requirement
that discovery be "derived from the organization's own live data," and would defeat the entire
point of feature 013 US1 (map what exists before querying).

**Flagged for implementation-time verification, not asserted with false confidence**: the exact
field-access prefix DataPrime uses for the built-in `applicationname`/`subsystemname` metadata
fields (`$m.` per the "Access Mechanisms" reference page, though some example snippets in
Coralogix's own docs show `$l.` for similar-looking fields) should be confirmed against the live
DataPrime language reference during implementation (T00x), rather than hardcoded from a
web-search summary that showed minor internal inconsistency. This is a one-line query-string
detail, not a design decision, and does not change the plugin's shape.

## R3 — API host derivation mirrors `datadogApiBase()`

**Decision**: Add `coralogixApiBase(config)` to `apps/core-api/src/signals/tenant-credential-
resolver.ts`, structured identically to the existing `datadogApiBase(config)`
(`tenant-credential-resolver.ts:63-69`): read `config.domain` (already collected by the
integrations wizard, `libs/integrations/src/coralogix-adapter.ts:17-22`) and return
`` `https://api.${domain}` ``.

**Rationale**: `coralogix-adapter.ts`'s own `verify()` already builds this exact URL shape
inline (`` `https://api.${domain}/actions/actions/v2` ``) — extracting the host-derivation into a
named helper (mirroring the Datadog precedent exactly) means the plugin and the adapter's
`verify()` agree on the host by construction, the same guarantee `datadogApiBase()` gives for
Datadog's `site`→`apiBase` derivation.

**Alternatives considered**: Store a computed `apiBase` on the connection at configure time (the
way Datadog's `apiBase` override field works) — rejected; unlike Datadog, Coralogix's `domain`
field is a closed enum (`DOMAINS` in `coralogix-adapter.ts`) with no override use case, so a
derived helper is simpler and has nothing to get out of sync.

## R4 — Isolation proof method

**Decision**: Extend `apps/core-api/src/signals/tenant-isolation.spec.ts`'s existing pattern
(intercept the outbound request layer of the credentialed client the plugin actually built, for
two different organizations, and assert on the URL/Authorization header that left the process)
with a `coralogix` case. Since `CoralogixPlugin` uses `fetch` rather than an AWS-SDK-style client
object, the interception point is an injected `fetchImpl` on the plugin's constructor — the same
injection seam `coralogix-adapter.ts`'s `verify()` already uses via `VerifyContext.fetchImpl`
(`libs/integrations/src/types.ts`), applied to the plugin instead of the adapter.

**Rationale**: This is the exact proof method feature 046 already established and the story asks
to reuse ("proven at the outbound request boundary, matching how feature 046 proves AWS
isolation") — no new isolation-testing pattern is invented.

## R5 — Structural test extension, not new test suites

**Decision**: Extend the three existing structural specs the story names
(`signals-readonly.integration-spec.ts`, `sc010-no-bespoke-wiring.spec.ts`,
`no-env-credentials.spec.ts`) by adding `coralogix` to their already-parameterized
`buildRegistry()`/provider-list fixtures, rather than writing parallel new suites.

**Rationale**: These specs are explicitly designed to be extended per-source (their own naming —
"tree-wide", "every connected plugin" — signals this); a new, separate `coralogix`-only version
of each would duplicate the exact assertions and risk drifting from the shared ones over time.
