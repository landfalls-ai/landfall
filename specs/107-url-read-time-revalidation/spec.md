# Feature Specification: Re-validate provider URLs at the moment of the outbound request

**Feature Branch**: `107-url-read-time-revalidation`
**Created**: 2026-08-11
**Status**: Draft
**Input**: GitHub issue #333 (Epic #331), "Validate at the moment of the request, not only at save time" — sibling of story #332 (`specs/106-url-ssrf-boundary/`)

## Clarifications

### Session 2026-09-11

- Q: This spec (written 2026-08-11) names exactly two `fetch`-shaped call sites in scope — `datadog.plugin.ts`'s SDK client and `mock-adapter.ts`'s direct `fetch` — and its own Assumptions section states "any other adapter later found to make a raw `fetch` call... is a new instance of this same class of gap, not silently covered by this feature." Re-verified against current `dev`: is that still the complete surface? → A: No, and this is a real gap, not a hypothetical one flagged for later. Four MORE signals plugins now make the identical read-time `fetch`-on-a-stored-URL call: Grafana (`grafana.plugin.ts:246`), Loki (`loki.plugin.ts`, `new URL` + `this.get`), Prometheus (`prometheus.plugin.ts`, same shape), and the generic MCP-server source (`mcp-source-plugin.ts:230`, via `StreamableHTTPClientTransport`'s `fetch` option) — all four postdate this spec (shipped 2026-08-19 through 2026-09-06+). Critically, all four (plus Datadog and the generic remote-source adapter) already share ONE generalized injection seam: `libs/signals/src/plugins/factory.ts`'s `FactoryDeps.fetchImpl`, threaded through `TenantCredentialResolver.deps()` (`apps/core-api/src/signals/tenant-credential-resolver.ts:~299-311`) into every factory's `create()`/`buildFrom()` — verified directly: `grafana/factory.ts`, `loki/factory.ts`, `prometheus/factory.ts`, and `mcp/factory.ts` all do `deps.fetchImpl ? new XPlugin(pluginConfig, deps.fetchImpl) : new XPlugin(pluginConfig)`, and `deps()` currently sets no `fetchImpl` at all — so all four default to raw, unguarded `globalThis.fetch` in production today, the same gap as Datadog/mock. This spec's scope widens to close that seam once, generically, rather than leaving it as a named-but-uncovered residual risk. FR-005/FR-012 and User Story 1 are corrected below; this is squarely within FR-001's own "every `fetch`-based provider read path" wording, which was already broader than the narrower "two call sites" framing in Design Constraints/Assumptions — the two were inconsistent, and this correction resolves that in favor of the FR-001 reading.
- Q: `DatadogHttpLibrary` (contracts/datadog-http-library.md) was speculatively designed against `@datadog/datadog-api-client@^1.28.0` with an explicit "verification note" flagging that its `Configuration.httpApi`/`HttpLibrary` shape needed confirming against the actually-installed version before implementation. Confirmed now — what does the installed version actually support? → A: The resolved/installed version is `1.60.0` (`node_modules/.pnpm/@datadog+datadog-api-client@1.60.0`, matching the plugin's own code comment). Read directly from its shipped `.d.ts`/`.js`: `Configuration.httpApi` is `readonly` (set only via the constructor `createConfiguration()` invokes, not assignable after construction — the originally-planned `configuration.httpApi = new DatadogHttpLibrary(...)` post-construction assignment would not work as designed). However, `createConfiguration()`'s `ConfigurationParameters` accepts a much simpler `fetch?: any` option, and its default `IsomorphicFetchHttpLibrary.executeRequest()` literally does `const fetchFunction = this.fetch || cross_fetch_1.fetch; ... yield fetchFunction(request.getUrl(), fetchOptions)` — i.e. the SDK already has a first-class "supply your own fetch" extension point that needs no custom `HttpLibrary` class at all. Corrected design: pass `fetch: (input, init) => guardedFetch(input, init, {allowInsecureHttp})` directly in `client.createConfiguration({...})`'s options, the same shape `oidc-client.factory.ts`'s `customFetch` wiring and this spec's own `guardedFetch` contract already use elsewhere. This removes the custom `DatadogHttpLibrary` class, its `RequestContext`/`ResponseContext` translation, and the documented fallback uncertainty entirely — `contracts/datadog-http-library.md` and `plan.md`/`data-model.md` are corrected below.

### Session 2026-09-11 (senior design review resolution)

- **E1 dependency** — the read-time guard reuses #332's per-provider `AddressPolicy` tier
  exactly: `prometheus`/`loki`/`grafana`/`remote-source` get `'allow-private'` at READ time too
  (not only at configure time) — necessary, since refusing a self-hosted provider's real query
  traffic under the strict tier would be a silent regression on the main investigation read path
  the moment this guard shipped. `apps/core-api/src/signals/tenant-credential-resolver.ts`'s
  `guardedFetchFor(source)` composes this tier with the SAME dev/CI loopback carve-out (M5/M6's
  fix, below) `checkUrlFields` composes.
- **M3 (Datadog SDK breaks under gzip)** — fixed: `client.createConfiguration({ fetch, httpConfig:
  { compress: false }, ... })` — `compress: false` makes the SDK send `Accept-Encoding: identity`
  instead of its default `gzip,deflate`, so `guardedFetch`'s zero-content-decoding read sees
  exactly the bytes it can parse. `libs/tenant-idp`'s (now `@landfall/net-policy`'s) existing
  `safeFetch` consumers are unaffected — this is a Datadog-plugin-local `httpConfig`, not a
  change to `safeFetch` itself.
- **M4 (MCP-server needs real streaming; the guard buffers)** — resolved by EXCLUSION, not by
  making the guard support streaming: MCP-server never receives `deps.fetchImpl` (excluded from
  `GUARDED_FETCH_SOURCES`). Instead, `McpSourceFactory.buildFrom` calls `resolveAndValidate` ONCE
  against the stored `url`, before the transport is ever constructed — closing the
  configure-to-read DNS-rebinding window this story exists for, without touching every
  individual `tools/call`/SSE response.
- **M5/M6 (defaults wrong for telemetry; seam reaches 8+ plugins, not 4)** — the full, audited
  list is 9 signals-lib plugins, not the 4 originally named: **7 already shared** the
  `deps.fetchImpl` seam before this story touched anything (Loki, Grafana, Prometheus, Coralogix,
  Sentry, GitHub, MCP-server — the plan's original 4-plugin list omitted Coralogix/Sentry/
  GitHub), plus **Datadog and remote-source needed new wiring** (M3/M7/M8). Resolved:
  `GUARDED_FETCH_SOURCES = {datadog, loki, prometheus, grafana, coralogix, sentry, remote}` (7,
  explicit allow-list) with generous, telemetry-shaped overrides (`maxBytes: 8 MiB`, `timeoutMs:
  30_000`s — matching remote-source's own pre-existing, already-judged-adequate
  `REMOTE_SOURCE_MAX_RESPONSE_BYTES`/`REMOTE_SOURCE_TIMEOUT_MS`, not `@landfall/net-policy`'s
  IdP-document-tuned `DEFAULTS`/`SIZE_CAPS`). `github` is explicitly EXCLUDED (dials a hardcoded,
  already-trusted host — guarding it buys zero SSRF protection while inheriting every byte/
  timeout constraint); `mcp-server` is excluded per M4 above.
- **M7 (remote-source's actual read path unguarded — highest-risk finding)** — fixed:
  `RemoteSourceFactory.buildFrom` now forwards `deps.fetchImpl` into the `RemotePluginConfig` it
  builds (it previously dropped it on the floor entirely, defaulting every real read to raw,
  unguarded `globalThis.fetch`, while ONLY the health-check probe path was guarded). The `grpc`
  transport is explicitly scoped OUT (documented in `remote/factory.ts`'s own header comment,
  not silently unguarded): it has no fetch call anywhere (native `@grpc/grpc-js` channel), so a
  fetch-based guard cannot apply; guarding it needs a different mechanism (address validation
  before opening the channel), tracked as a follow-up rather than attempted here.
- **M8 (Datadog's claimed threading location no longer exists)** — `plan.md`/`data-model.md`
  corrected: the construction moved to `libs/signals/src/plugins/datadog/factory.ts`'s
  `create()`/`buildFrom` during the pluggable-core refactor; `buildFrom`'s `deps` parameter was
  previously discarded (`_deps`) and is now the real seam.
- **S2 (`ctx.allowInsecureUrls` doesn't exist on `VerifyContext`)** — not introduced; the
  read-time guard's dev/CI carve-out is threaded through `FactoryDeps`/`guardedFetchFor`
  instead, never through `VerifyContext`.
- **S3 (file-tree claim)** — corrected: mock adapter tests remain in `integrations.spec.ts`, no
  `mock-adapter.spec.ts` was created.
- **S9 (cross-story sequencing with #335)** — both land together in this same PR: #335 gates
  `mock` out of the production registry, so the mock-adapter SSRF risk this story's US2 named is
  test/dev-only after this PR, not a production vector — restated here rather than left stale.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A read against a stored URL is refused if that URL now resolves somewhere forbidden (Priority: P1)

An organization's Datadog `apiBase` override, a Grafana/Loki/Prometheus `baseUrl`, a generic MCP-server source's `url`, or any other `fetch`-based provider URL passed the address-policy check when it was saved. Time passes. The DNS record behind that hostname changes — deliberately, by an attacker who controls the domain, or incidentally — so it now resolves to a loopback, private-network, or otherwise forbidden address. The next time an incident investigation reads from that provider, the read is refused at the moment of the network call, before any connection is opened, exactly as if the URL had never passed validation at all. (See Clarifications 2026-09-11: the in-scope surface widened from two named call sites to the full current `fetch`-based set once re-verified against `dev`.)

**Why this priority**: This is the property that makes story #332's save-time check honest rather than decorative. Without it, an administrator (or an attacker who later gains control of the DNS behind an already-configured hostname) has a five-month-wide window — the gap between when a value was validated and when it is actually dialled — during which the save-time check provides no protection at all.

**Independent Test**: Configure a Datadog `apiBase` pointing at a hostname that resolves to a permitted address at save time. Before the next read, change what that hostname resolves to (a forbidden address). Trigger a live Datadog read (e.g. during a diagnosis-agent investigation) and confirm the read is refused before any connection is made to the new address, and that no request reaches it.

**Acceptance Scenarios**:

1. **Given** a Datadog connection whose `apiBase` currently resolves to a forbidden address, **When** an investigation reads from Datadog, **Then** the read is refused before any connection is opened to that address.
2. **Given** a Datadog connection whose `apiBase` resolved to a permitted address at `configure` time and now resolves to a forbidden one, **When** the same URL is read again later, **Then** the second read is refused even though the first `configure` call succeeded — proving the check re-runs at read time rather than trusting the save-time result.
3. **Given** a Datadog connection whose `apiBase` still resolves to a permitted, public address, **When** an investigation reads from Datadog, **Then** the read proceeds exactly as it does today, with no behavior change for a working configuration.

---

### User Story 2 - The mock adapter's outbound fetch cannot be used to exfiltrate an organization's API key to an arbitrary host (Priority: P1)

The mock/test integration adapter makes a direct `fetch` call that carries the organization's own API key as a bearer token on the wire. Because this call is not currently routed through any address check, a `baseUrl` naming an internal or attacker-controlled host would cause that credential to be sent there. This story closes that specific, named risk by routing the mock adapter's fetch through the same guarded client every other `fetch`-based provider path uses.

**Why this priority**: Named explicitly in the epic evidence as the one path where the unguarded value is not merely "Landfall's process reaches an unintended host" but "an organization's own secret is placed on the wire to that host." It is P1 for the same reason story #332 treats credential-carrying paths as the primary risk.

**Independent Test**: Configure the mock adapter with a `baseUrl` naming a forbidden address and trigger the read/verify path that fires its `fetch` call. Confirm the call is refused before the request (and therefore the bearer token) leaves the process.

**Acceptance Scenarios**:

1. **Given** the mock adapter is configured with a `baseUrl` resolving to a forbidden address, **When** its guarded call fires, **Then** the request — including the Authorization header carrying the organization's API key — is never sent.
2. **Given** the mock adapter is configured with a `baseUrl` resolving to a permitted address, **When** its guarded call fires, **Then** the request proceeds and carries the same Authorization header it does today — no change to the working case.

---

### User Story 3 - A redirect cannot be used to reach a forbidden address after the initial hop passed (Priority: P2)

A `fetch`-based provider path follows a response that redirects to a different URL. Without per-hop re-validation, an initial permitted address could redirect to a loopback or private address on the second hop, defeating the entire address policy through a single extra round trip.

**Why this priority**: A known bypass class for exactly this kind of control (the same reasoning feature 043's `safeFetch` was already built to close for tenant-IdP provider calls). It is P2 relative to US1/US2 because it protects against an actively adversarial provider host rather than the default-case gap those two stories close, but leaving it out would make the read-time check only partially trustworthy.

**Independent Test**: Point a `fetch`-based provider path at a host that responds with a redirect to a forbidden address, and confirm the second hop is refused (or not followed) rather than connected to.

**Acceptance Scenarios**:

1. **Given** a provider host that redirects to a loopback address, **When** a `fetch`-based read follows that response, **Then** the redirect target is refused and no connection is made to it.
2. **Given** a provider host that redirects to another permitted, public address, **When** a `fetch`-based read follows that response, **Then** the redirect is followed exactly as it would be today.

---

### User Story 4 - A read-time refusal reads as "this source is unavailable," never as a crash (Priority: P2)

When a read is refused because the resolved address is forbidden, the investigator (human or agent) sees the same "this source is unavailable" outcome any other transient integration failure already produces — never an unhandled exception, a raw transport error, or a stack trace surfaced into the investigation.

**Why this priority**: Directly named in the story's own design constraints ("a refusal at read time is an integration failure, not a crash"). It is P2 because it is a presentation/error-handling concern layered on top of US1-US3's actual refusal behavior, not a distinct security control.

**Independent Test**: Trigger a read-time refusal (per US1) during a live diagnosis-agent investigation and confirm the agent/timeline sees the standard "source unavailable" outcome shape, not an unhandled exception.

**Acceptance Scenarios**:

1. **Given** a read-time refusal occurs during a live investigation, **When** the calling code (diagnosis agent, chat-reactive agent, live-metrics path, etc.) receives the outcome, **Then** it is the same shape as any other unavailable-source outcome, with no unhandled exception propagating.

---

### Edge Cases

- A hostname that resolves to a mix of permitted and forbidden addresses at read time is refused outright, matching story #332's "a partial pass is a refusal" rule.
- `VerifyContext.fetchImpl` — the existing seam adapters use to inject a fake fetch for tests — must keep working: adopting the guarded client as the network layer must not bypass or shadow this injection point, or every existing adapter test that relies on it breaks.
- The AWS/CloudWatch path is explicitly OUT OF SCOPE: it dials through the AWS SDK's own request handler, never `globalThis.fetch`, so nothing here touches it — that path is sibling story #334's job.
- A malformed/unparseable URL encountered at read time (e.g. a stored value that somehow became invalid, or a redirect Location header that doesn't parse) is refused, not passed through, mirroring the existing "cannot classify is not the same as safe" rule.
- The development exemption that lets AWS/Datadog reach LocalStack/mock hosts in dev and CI (story #332, `research.md` R2) must keep working here too — a `fetch`-based read against a permitted-in-dev loopback/private address must not become newly broken by this change.
- A read-time refusal must not leak the resolved forbidden address, a stack trace, or transport-level detail to the agent/investigator — only that the source is unavailable, mirroring story #332's own "resolved address is audit-log-only, never returned to the caller" rule.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST re-run address-policy validation at the moment of the outbound network call for every `fetch`-based provider read path, rather than relying solely on the value having passed validation when it was saved.
- **FR-002**: The system MUST refuse a read whose resolved address is forbidden even when the same URL passed validation at `configure` time, covering the case where DNS resolution changed between the two moments.
- **FR-003**: The system MUST connect to the specific address it validated for the request (preserving the correct `Host` header and TLS SNI for that address), so the validated-address guarantee is not lost in translation between the check and the actual connection.
- **FR-004**: The system MUST re-validate the address of each redirect hop before following it, or MUST NOT follow redirects at all.
- **FR-005**: The system MUST cover every current `fetch`-based provider read path, verified against `dev` at planning time (2026-09-11) rather than restated from this spec's original 2026-08-11 list: the Datadog `apiBase`-driven SDK client construction (`libs/signals/src/plugins/datadog/datadog.plugin.ts`), the mock adapter's direct `fetch` call (`libs/integrations/src/mock-adapter.ts`, including the bearer-token credential it carries), and the generalized `FactoryDeps.fetchImpl` seam (`libs/signals/src/plugins/factory.ts`, threaded through `apps/core-api/src/signals/tenant-credential-resolver.ts`'s `deps()`) that Grafana, Loki, Prometheus, and the generic MCP-server source plugins already read from but which currently supplies no guarded value in production. A newly added `fetch`-based plugin that honors `FactoryDeps.fetchImpl` (the established pattern every plugin added since this seam existed has followed) is covered by FR-005 automatically once the seam itself is guarded, without a further per-plugin change — this is the mechanism-driven parallel to story #332's schema-driven `findUrlFields`.
- **FR-006**: The system MUST NOT allow the mock adapter's Authorization header (or any credential riding on a guarded request) to leave the process when the resolved address is forbidden.
- **FR-007**: The system MUST preserve the existing `VerifyContext.fetchImpl` test-injection seam — adapters that inject a fake `fetchImpl` for testing MUST continue to work unchanged.
- **FR-008**: The system MUST present a read-time refusal through the same "source unavailable" outcome path every other integration failure already uses — never as an unhandled exception or a raw transport error surfaced to the diagnosis agent or any other caller.
- **FR-009**: The system MUST NOT change the behavior of a read against a URL that still resolves to a permitted address — an already-working configuration continues to work exactly as it does today.
- **FR-010**: The system MUST reuse the existing address-classification/guarded-fetch implementation (the library story #332 places at `@landfall/net-policy`) rather than introducing a second implementation of address-resolution-and-validation.
- **FR-011**: The system MUST NOT persist or return the resolved forbidden address, or any transport-level failure detail, to the caller on a refusal — only that the source is unavailable, mirroring story #332's audit-log-only treatment of resolved addresses.
- **FR-012**: The AWS/CloudWatch SDK read path is explicitly OUT OF SCOPE for this feature; it is not modified here.

### Key Entities

- No new persisted entity. This feature changes how an existing outbound `fetch` call is made (adopting the guarded client from `@landfall/net-policy` as the network layer for the two named call sites), not what is stored.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A stored provider URL that resolved to a permitted address at save time and now resolves to a forbidden one is refused at read time in 100% of trials, with zero outbound connections made to the forbidden address.
- **SC-002**: The mock adapter's bearer-token-carrying request is never sent when its `baseUrl` resolves to a forbidden address, verified by a test asserting no request left the process (not merely that the response was an error).
- **SC-003**: A crafted redirect to a forbidden address is refused (or not followed) in 100% of trials — no connection reaches the redirect target.
- **SC-004**: Every existing adapter test that injects `VerifyContext.fetchImpl` continues to pass unmodified.
- **SC-005**: A read-time refusal presents identically, from the calling code's perspective, to any other "this source is unavailable" outcome — asserted by a test that inspects what the diagnosis agent/live-read caller actually receives, not just what the guarded client returns internally.
- **SC-006**: A working Datadog configuration pointed at a real, public regional endpoint sees zero behavior change (same success path, same latency order of magnitude) after this change ships.

## Assumptions

- This feature depends on `@landfall/net-policy` (story #332 / `specs/106-url-ssrf-boundary/`) existing as the single shared implementation of address classification and guarded fetch; it does not reimplement or fork that logic. If story #332 has not yet merged when this feature is implemented, the implementation plan is expected to depend on that branch/library directly rather than duplicate it, per the epic's "exactly one implementation" success criterion.
- **Corrected 2026-09-11 (Clarifications)**: the two call sites originally named in the story (`datadog.plugin.ts`'s SDK client, `mock-adapter.ts`'s direct `fetch`) were NOT the complete `fetch`-shaped surface even at spec-writing intent (FR-001 was always written generically) and are no longer the complete surface in current `dev` regardless — Grafana, Loki, Prometheus, and the generic MCP-server source plugins are now also in scope, all covered by guarding the one shared `FactoryDeps.fetchImpl` seam rather than four more named, enumerated call sites. A future `fetch`-based plugin that honors that same seam (the established pattern) is covered without a further spec change; one that does NOT — inventing its own bespoke fetch wiring instead of using the seam every other signals plugin uses — is a new instance of this class of gap and a signal that plugin's wiring itself diverged from the established pattern, not a gap in this feature.
- The AWS SDK's own request-handler seam (sibling story #334) is a genuinely different mechanism (not `fetch`-based) and is out of scope here, per the epic's own scope split.
- "Refuse before connecting" is interpreted as "no TCP/TLS handshake is initiated to the forbidden address," not merely "the response is treated as an error after the fact" — this is what makes SC-002's assertion (no request left the process) meaningful.
- The existing per-adapter "unavailable source" outcome shape (already used for ordinary network failures, timeouts, and provider-side errors) is reused as-is for a read-time refusal; this feature does not invent a new outcome shape for the agent-facing side, only reuses the existing one for a new cause.
