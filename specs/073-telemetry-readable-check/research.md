# Research: Telemetry Integration Readable-Source Honesty

## R1 — Where readability is computed

**Decision**: Compute `readable` inside `IntegrationsService.listProviders()`, by importing the
already-exported `INTEGRATION_TO_SOURCE` reverse map from
`apps/core-api/src/signals/tenant-credential-resolver.ts`. A provider is readable iff its `id` is
a key of `INTEGRATION_TO_SOURCE` (i.e. some source resolves to it via `SOURCE_TO_INTEGRATION`).

**Rationale**: `INTEGRATION_TO_SOURCE` is already the single derived-from-`SOURCE_TO_INTEGRATION`
reverse map (`tenant-credential-resolver.ts:51-54`) — it is the existing, real "which providers
have a working read plugin" answer. Reusing it means the readability check can never drift from
the mapping the diagnosis agent's own capability resolution actually uses, by construction.

**Alternatives considered**:
- *A new, separately maintained list of "known unreadable providers"* — rejected outright; this
  is exactly the anti-pattern the story's own design constraints forbid ("a hand-maintained list
  ... reproduces the same drift one layer up").
- *Compute inside `libs/signals`* (e.g. as a method on `PluginRegistry`) — rejected: readability
  here is a property of a *provider definition* (does a source exist that maps to it), not of a
  *tenant's configured registry* (which sources a specific organization has connected). Computing
  it per-tenant would require constructing a real, credentialed plugin registry inside a listing
  endpoint that `listProviders()`'s own doc comment (FR-017, feature 041) requires stay
  Postgres-only so it survives a secrets-manager outage — that constraint would be violated.

## R2 — How the standing regression test derives its two sets without duplication

**Decision**: Extract `IntegrationsService`'s inline adapter-registration list (currently the
`.register(new X())` chain in its class field initializer) into an exported factory,
`createIntegrationRegistry(awsAdapter: AwsIntegrationAdapter): IntegrationRegistry`, in
`libs/integrations/src/registry.ts`. `IntegrationsService` calls it with its injected
`AwsIntegrationAdapter`; the new structural test (`telemetry-readable.spec.ts`) calls it with a
bare `new AwsIntegrationAdapter()` (its constructor takes no required arguments — confirmed
against existing usages in `libs/integrations/test/aws-adapter.spec.ts` and
`apps/core-api/src/signals/tenant-plugin-registry.spec.ts`), so the test always exercises the
exact production adapter set with zero copy-pasted provider list.

**Rationale**: This is what makes FR-010's "derive both sets from their actual definitions" true
of the *test* too, not just the production code path — a test that hand-lists provider ids would
itself become the next hand-maintained list to drift.

**Alternatives considered**:
- *Instantiate `IntegrationsService` itself inside the test via Nest's testing module* — rejected
  as needless weight (real `PrismaService`, `ConfigStore`, `MailerService`, `AppConfigService`
  dependencies) for a check that only needs the registry's `describe()` output.
- *Hand-list the provider ids expected to declare `telemetry`* — rejected; it is the exact
  anti-pattern named in the story and would not fail when a new adapter is added without a
  plugin, since the hardcoded list simply wouldn't include the new adapter either.

## R3 — API surface shape

**Decision**: Add two optional fields to each entry in `GET /o/:slug/integrations`'s `providers`
array:
- `readable?: boolean` — present only when the provider's `capabilities` includes `'telemetry'`;
  absent (not `false`) for every other provider, so "not applicable" and "known not readable" are
  never conflated.
- `readableReason?: string` — present only when `readable === false`; a short, human-actionable
  sentence (e.g. "Connected and verified, but no read integration exists yet for this source —
  the incident investigator cannot query it.").

**Rationale**: Additive, optional fields are backward compatible with any client that doesn't yet
read them (today's `apps/web` build simply ignores unknown JSON keys), and the `undefined` vs.
`false` distinction is what lets the frontend render "connected and readable" (no badge),
"connected, not readable" (new badge + reason), and "N/A, not a telemetry provider" (no badge) as
three genuinely different states rather than collapsing the first and third.

**Alternatives considered**:
- *A single `status` enum replacing `configured`/`lastHealthStatus`* — rejected; it would touch
  every existing consumer of those two fields for a change whose acceptance criteria only ask for
  an additive distinction, and would risk colliding with FR-012's requirement that "not readable"
  (no plugin) and "failing health check" (bad credential) stay visibly separate.

## R4 — Correcting the load-bearing comment

**Decision**: Rewrite the two-clause comment at `tenant-credential-resolver.ts:43-45` to state
only what the map actually guarantees post-fix: it names the sources with a *working read
plugin*; a provider can legitimately declare `telemetry` and be configurable without appearing in
this map, and that gap is exactly what `IntegrationsService.listProviders()`'s new `readable`
field reports to the operator (with a forward pointer in the comment to where the honest surfacing
lives, so a future reader isn't left with an unexplained asymmetry).

**Rationale**: FR-009 requires the comment to be true of the shipped code. The epic's own root
cause was that a future reader would trust the old comment instead of re-deriving the guarantee;
leaving a comment that is merely "less wrong" would reproduce the same failure mode this story
exists to close.

**Alternatives considered**: Deleting the comment's second clause with no replacement — rejected;
the comment's job (telling a future reader what is and isn't guaranteed here) is still needed,
just needs to state the corrected guarantee rather than none at all.
