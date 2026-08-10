# Research: Make the invalidation contract structural

## R1 — A real overlap found by reading the tree, not assumed: story #291 already builds most of FR-004–FR-006

**Finding**: Sibling story #291 ("Widen the structural shared-credential guard past the telemetry
directories," `specs/085-credential-guard-widen/`, epic #289) — read directly off its own
unmerged branch `085-credential-guard-widen` — widens the existing
`apps/core-api/src/signals/no-env-credentials.spec.ts` to scan all of `libs`+`apps` (inverting
`TELEMETRY_DIRS` from an allowlist to an exempt-list) for exactly the same underlying defect class
this story's FR-004–FR-006 describe: a production path constructing a credentialed cloud/SaaS
client from process-wide configuration instead of the tenant-scoped resolver. Its own research.md
(R1/R3) targets the **identical concrete violation** this story's issue body names —
`apps/core-api/src/remediation/remediation.service.ts` building `AwsRemediationAdapter` from
`this.config.aws` — and its own SC-001/SC-002 already encode the identical before/after-#290
behavior this story's FR-005/FR-006 ask for (must fail before #290 lands, must pass after).

Story #291's own FR-001 states plainly: *"The existing structural credential check MUST be
extended, not duplicated — no second, separate check covering the same concern may be
introduced."* Building a second, independent structural test in this story that re-detects the
same `this.config.aws` construction in `remediation.service.ts` would violate that story's own
stated constraint the moment both land, and would be exactly the kind of duplicated engineering
effort Principle I warns against — two tests asserting the same fact, doubling maintenance for
zero additional coverage.

**Decision**: This story's FR-004–FR-006 (the resolver-bypass detector) are satisfied by **depending
on and building additively onto story #291's widened `no-env-credentials.spec.ts`**, not by
authoring a second file. Concretely, once #291 lands, this story adds one small, additive
`describe` block to that SAME file — not a new one — asserting the complementary, POSITIVE
framing FR-004 actually asks for that #291's own scope doesn't already cover: that the specific,
enumerated set of credential-resolving call sites (today: `TenantCredentialResolver` itself, and
its consumers) are the ONLY places `ConfigStore`/`SecretsBackend` are read for resolution
purposes. This mirrors a precedent already living in this exact directory: feature 046 ships BOTH
`sc010-no-bespoke-wiring.spec.ts` (a POSITIVE assertion — these five paths DO reach the provider
through the shared registry, with tenant context) and `no-env-credentials.spec.ts` (a NEGATIVE
assertion — nothing reads a raw credential directly) as two complementary structural proofs of the
SAME design guarantee. This story's addition is the same shape of complementary pairing, for the
same underlying property, one epic later.

**What this changes about scope**: This story's actual net-new engineering effort is smaller than
the source issue's prose suggested in isolation — FR-001–FR-003 (the `ConfigStore`
mutation-derivation check) remain fully this story's own, novel contribution (no sibling story
touches them). FR-004–FR-006 are discharged by a small, additive assertion layered on top of
#291's landed widened guard, sequenced to depend on #291 having merged first (`[BLOCKED: #291]` in
tasks.md) rather than racing it with parallel, redundant coverage.

**Alternatives considered**:
- **Ignore the overlap and build a second independent check anyway.** Rejected: directly
  contradicts #291's own explicit FR-001, and produces two structural tests a future reader would
  have to reconcile by hand every time either one's coverage changes — the opposite of "derived,
  not hand-maintained."
- **Have this story fully replace/absorb #291's scope instead of depending on it.** Rejected: #291
  is scoped more broadly (any egress-performing directory, not only credential-resolution
  bypasses) and is further along in a separate, already-planned epic (#289); re-scoping it out from
  under that epic mid-flight is a bigger, unrequested change than this story's own issue asks for.

## R2 — Deriving the must-invalidate `ConfigStore` operation set (FR-001–FR-003)

**Finding, verified against `libs/integrations/src/config-store.ts`**: The `ConfigStore` interface
has exactly five methods: `save`, `get`, `list`, `remove`, `recordHealth`. Of these, `save` and
`remove` change credential-relevant stored state (a row's `secrets`/`nonSecrets`, or the row's
existence at all); `get`/`list` are pure reads; `recordHealth` mutates only
`lastHealthCheckAt`/`lastHealthStatus` — operational metadata about a connection's last verify
outcome, never a secret or non-secret configuration value. A health-check sweep runs far more
often than a configuration change (`apps/core-api/src/integrations/` already runs periodic health
checks), so forcing `recordHealth` into the must-invalidate set would needlessly defeat the
resolver's whole 60-second cache on every routine health poll — a real cost, not a hypothetical
one — for a call that changes nothing a resolution outcome depends on.

**Decision**: Derive the must-invalidate set from the interface as **"every method whose name is
not one of a short, explicitly justified, in-code exclusion list"** — defaulting new methods IN,
mirroring #291's own R4 "invert the list" finding (an exempt-list fails safe on a new addition; an
allow-list fails silently). The exclusion list is `{get, list, recordHealth}`, each with a
one-line comment stating why: `get`/`list` are reads, and `recordHealth` is documented as
"operational metadata, not credential-relevant state" — directly citing this research note so a
future reader does not have to re-derive the reasoning. A new mutating method added later to
`ConfigStore` is, by construction, in the must-invalidate set the moment it is added, with zero
edit to this story's test required — satisfying FR-002 exactly.

**Mechanism**: A structural (source-text) test, following this codebase's own established
precedent (`sc010-no-bespoke-wiring.spec.ts`, `no-env-credentials.spec.ts`) rather than a runtime
reflection trick — TypeScript interfaces do not exist at runtime, so "derive from the interface"
necessarily means reading `config-store.ts`'s source text, extracting the `ConfigStore` interface's
method names via a narrow regex bounded to that interface block, and asserting the derived set
minus the three exclusions is exactly `{save, remove}` (a **canary assertion** — if a sixth method
is later added to the interface and not excluded, this assertion documents the new expectation
explicitly rather than silently expanding scope with no test ever having to change). The actual
"does it invalidate" proof runs against `IntegrationsService.configure()`/`.removeConnection()` —
the two real call sites of `store.save()`/`store.remove()` — asserting each contains a call to the
injected invalidator immediately following the store call, the same "read the actual call site"
technique `sc010-no-bespoke-wiring.spec.ts` already uses for a different guarantee.

**Alternatives considered**:
- **A hand-maintained list of "operations that must invalidate."** Rejected outright — this is
  exactly the shape of gap #307 (the epic) exists to close one level down; restating the problem
  one layer higher would not satisfy FR-002.
- **True runtime reflection (e.g., a decorator or Proxy wrapping every `ConfigStore` call).**
  Rejected: would require either modifying `ConfigStore`'s production implementation to route
  every call through instrumentation (a production behavior change this story's FR-009 explicitly
  forbids) or building a parallel mock-based harness whose fidelity to the real interface is itself
  unverifiable without... reading the interface's source, which is what the structural approach
  does directly.

## R3 — Proving both checks can fail (FR-010)

**Decision**: Implementation includes a documented, deliberate local verification step (recorded
in the PR description, not committed as a permanent test) — temporarily comment out the
`invalidate()` call in `IntegrationsService.removeConnection()` (once #308 has landed and that
call exists) and confirm the R2 mechanism fails; temporarily point the R1/#291-dependent check's
one exception file (`remediation.service.ts`) at a second, fabricated bypass and confirm it flags
it. This mirrors the exact proof method story #085 (`#291`)'s own quickstart already specifies
("run the widened check against the codebase as it stood right before issue #290's fix landed"),
so this story's own quickstart follows the same shape rather than inventing a new one.

## Buy-vs-build record (Principle I)

No new infrastructure, dependency, or tool. Both checks are plain `jest`/`node --test` source-text
assertions, in the same style and directory as the four existing structural specs already in
`apps/core-api/src/signals/` (`no-env-credentials.spec.ts`, `sc010-no-bespoke-wiring.spec.ts`,
`tenant-isolation.spec.ts`, `tenant-plugin-registry.spec.ts`). No AST-parsing library is added —
every existing structural test in this codebase uses plain regex-over-source-text, and this story
follows the same convention rather than introducing `ts-morph` or similar for a narrower need than
those tools solve.
