# Phase 1 Data Model: Agent-Led Onboarding Endpoint

**Nothing here is persisted.** No Prisma model, no migration, no Redis key, no timeline event. One
entity is a compile-time constant, one is derived per-invocation, and the rest are shapes on the
wire. That is the point: the public surface must be answerable without reading tenant data
(FR-007 / SC-009), and the checklist must be a fresh observation rather than a cache that can go
stale against the machine it describes.

---

## OnboardingManifest

The single authored source. A checked-in TypeScript constant in `libs/onboarding-kit/src/manifest.ts`.
Every public artifact — markdown, JSON, and each harness-native file — is a rendering of this
object, which is what makes FR-031 and SC-008 mechanical rather than aspirational.

| Field | Type | Notes |
|---|---|---|
| `minCliVersion` | semver string | The floor the bootstrap procedure checks against. Also the runtime half of the FR-035 release gate — an older CLI is told to upgrade rather than failing obscurely. |
| `installRoutes` | `InstallRoute[]` | Ordered; first match wins. |
| `steps` | `BootstrapStep[]` | The ordered procedure rendered into the markdown. |
| `prohibitions` | `string[]` | The credential rules (FR-021–FR-025). Rendered into **every** artifact — the shared source is what stops one format being more permissive than another. |
| `harnesses` | `HarnessMatrixEntry[]` | Mirrors the CLI's registry; see the invariant below. |

**Validation**: `minCliVersion` must parse as semver. `prohibitions` must be non-empty — an
artifact rendered without them is a bug, not a variant, so rendering asserts this rather than
tolerating it.

**Invariant, deliberately not enforced by a type**: `harnesses[].id` must match the CLI's
`HARNESSES[].id`. It cannot be a shared type — the two live in different repos and different
languages (TypeScript vs plain ESM). It is enforced by the drift check in D7 instead. Recording
this as a checked invariant rather than pretending the type system covers it.

---

## InstallRoute

One way to get the CLI onto a machine. Ordered; the agent takes the first whose `condition` holds.

| Field | Type | Notes |
|---|---|---|
| `condition` | string | Human-and-agent readable, e.g. "`brew` is on PATH". Deliberately prose, not a predicate — the *agent* evaluates it on the machine, the server cannot. |
| `command` | string | The exact command to run. |
| `verifyWith` | string | Always a version check. FR-013 forbids proceeding on an unverified install. |

The terminal route has no `command` and instead carries a `stopReason` — the actionable message
for a machine with no supported route (FR-012 / SC-006). Modelling "stop" as a route rather than a
special case is what stops the renderer from ever emitting a procedure that just trails off.

---

## HarnessMatrixEntry

| Field | Type | Notes |
|---|---|---|
| `id` | string | Stable; matches the CLI registry. |
| `displayName` | string | |
| `artifactPath` | string \| null | Where this harness's native artifact is served. Non-null for the three with a native format (`claude-code`, `codex`, `cursor`); `null` for the other three (`vscode`, `claude-desktop`, `windsurf`), which use the plain markdown. |
| `mechanism` | string | How registration happens, for the human reading the matrix. Descriptive only; **the CLI, not this field, performs registration** (FR-029). |

---

## OnboardingChecklist

Derived, never stored. Computed fresh by `landfall onboard --status` on every invocation, because
a cached answer about a machine's configuration is a plausible-looking wrong answer.

| Field | Type | Source |
|---|---|---|
| `cliVersion` | string | Local — the running binary. |
| `signedIn` | boolean | Local — `getCachedAccessToken()`. No network call. |
| `organizations` | `{slug, name}[]` | `GET /me/organizations`. Empty when signed out; never fetched in that case. |
| `harnesses` | `HarnessStatus[]` | Local — `inspect()` per adapter. |
| `integrations` | `IntegrationStatus[]` \| `null` | `null` when not visible (signed out, no org, or a `403` because the person is not an admin — D4). `null` means *unknown*, and is never rendered as "none configured". |
| `next` | `NextAction` \| `null` | Resolved by the CLI. **The agent never computes this** (FR-015). |

### HarnessStatus

`{ id, displayName, detected: boolean, state }` where `state` is one of:

| State | Meaning |
|---|---|
| `not-detected` | The harness isn't on this machine. Not a gap. |
| `not-configured` | Detected, no Landfall entry. **The only state that makes `next` = `install-harness`.** |
| `configured` | Detected, entry matches exactly what landfall would write. |
| `conflict` | Detected, an entry exists and **differs**. Reported, never overwritten (FR-019, inherited from 049). Does **not** block completion — someone who deliberately hand-configured their harness has not failed onboarding. |

### IntegrationStatus

`{ id, displayName, configured: boolean, configureUrl }` — one per integration the person can
actually see.

| Field | Notes |
|---|---|
| `id` / `displayName` | The provider, as the existing integrations surface already names it. |
| `configured` | Whether this organization has a working connection. |
| `configureUrl` | Where the **person** configures it, in their browser (FR-023). |

`configureUrl` is **composed by the CLI**, not returned by a new endpoint: the existing web base
URL plus the existing settings path for the person's one organization. Nothing server-side is
added to produce it.

Two consequences worth stating, because both are easy to get wrong:

- **It is an address, never a credential path.** It is the only thing this feature offers towards
  integration setup, and the agent's only permitted action with it is to open it. That is what
  makes FR-023's "in the browser" mechanical rather than an instruction to be trusted.
- **When the whole field is `null`, there is no URL either.** The settings surface is admin-gated
  exactly as the read is, so handing a non-admin a link would send them to the same 403 the `null`
  exists to avoid.

### NextAction

A closed set. Anything not in it is a bug in the resolver, not a hint for the agent to improvise.

| Value | Condition | What the agent does |
|---|---|---|
| `upgrade-cli` | `cliVersion < minCliVersion` | Re-run the install route. |
| `login` | `!signedIn` | `landfall login` — opens the browser, then **waits**. |
| `create-org` | signed in, `organizations` empty | Open the **web app root**, then wait (FR-028). No special URL is needed: `OnboardingFlow.resolveDestination()` already sends a signed-in caller with zero organizations straight to org creation, and this action only ever fires when `signedIn` is true. (`?start=create` is a *signed-out* affordance — it opens the register form for a first-time visitor — so naming it here would be wrong.) |
| `install-harness` | ≥1 harness `not-configured` | `landfall install`. |
| `null` | session + ≥1 org + ≥1 `configured` harness | Report and stop (FR-017). |

**Resolution order is the table order**, and it is total: every reachable combination of inputs
maps to exactly one value.

**Integrations never appear here** — that is D4, expressed in the type. They are not absent from
the checklist, though: they ride in the `integrations` array with their `configureUrl`, so the
agent can *offer* integration setup without it ever becoming a step that must be completed. The
distinction is the whole of how FR-018 and FR-023 coexist — visible and actionable, never
blocking.

---

## OnboardingArtifact

One harness-native rendering. `{ harnessId, contentType, filename, body }`, where `body` is
rendered from the manifest. Not persisted and not cached server-side; regenerated per request,
which is cheap because it is string assembly over a constant and keeps FR-004's byte-identity
trivially true.

---

## What is deliberately absent

- **No record of who onboarded, or when.** The public surface is unauthenticated; recording
  anything would mean attributing traffic that carries no identity, and would give the route a
  reason to touch a database that FR-007 says it must not have.
- **No server-side session or progress state.** Progress is re-derived from the machine and the
  person's real account on every call. A person who onboards on a second laptop is not "already
  done" — and a server-side flag would have told them they were.
- **No `landfall`-owned config file.** Idempotency comes from reading each harness's own config and
  comparing (feature 049's decision, unchanged here). A landfall-owned state file would be a second
  source of truth able to disagree with the thing it describes.
