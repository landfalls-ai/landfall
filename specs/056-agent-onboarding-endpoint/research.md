# Phase 0 Research: Agent-Led Onboarding Endpoint

Seven decisions. Each records what was chosen, why, and what was rejected. Findings marked
**verified** were established by reading the code, not assumed.

---

## D1 — Where the public surface is served from

**Decision**: `core-api`, as a new `OnboardingKitModule` registering one controller. Fronted by a
Caddy route so the address people say aloud is `landfalls.ai/onboard`, not the raw API host.

**Rationale**: It is the only origin that can serve a manifest reflecting the currently released
CLI version without a rebuild, and it already carries the middleware this route needs (helmet,
global `ThrottlerGuard` at 300/60s, CORS). Adding an unauthenticated route is a well-trodden path
here — **verified**: there is no global auth guard and no `@Public()` decorator in this codebase;
authentication is opt-in per controller via `@UseGuards(SessionAuthGuard)`. `EdgeJoinController`
and the PagerDuty/SNS webhook routes are existing deliberately-unguarded precedents.

**Alternatives rejected**:
- *`apps/marketing` or `apps/landing`* — **verified** these are static Vite SPAs on S3+CloudFront.
  Every content change is a rebuild and redeploy, and they cannot answer `/onboard.json` truthfully.
- *GitHub raw* — version-pinned, unbranded, breaks if the repo moves. Acceptable as a mirror, not
  as the canonical address.
- *A new deployable service* — flatly against the repo's own standing lesson: `apps/gateway` and
  `apps/billing` were scaffolds that shipped and were health-checked in every environment while
  serving essentially nothing. "Do not reintroduce a service without a route."

---

## D2 — How the checklist learns this machine's harness state

**Decision**: Extract the read each harness adapter *already performs* into a non-mutating
`inspect()` returning `configured` | `conflict` | `not-configured`, and have the existing
`install()` call it. No new detection logic anywhere.

**Rationale**: This is the single most important finding of the research pass, and it inverts the
expected cost. Every one of the six adapters already determines its state by **reading**, never by
attempting a write and observing failure — **verified** by reading all six:

| Adapter | How state is already read | Write mechanism |
|---|---|---|
| Claude Code | `planInstall()` over `~/.claude.json` | `claude mcp add-json` |
| Codex CLI | literal regex over `~/.codex/config.toml` text | `codex mcp add` |
| Cursor | `planInstall()` over `~/.cursor/mcp.json` | JSON merge |
| VS Code | `planInstall()` over the profile `mcp.json` | `code --add-mcp`, else merge |
| Claude Desktop | `planInstall()` over `claude_desktop_config.json` | JSON merge |
| Windsurf | `planInstall()` over `mcp_config.json` | JSON merge |

The two CLI-driven adapters were the ones expected to be a problem — Claude Code's own header
already explains why they are not: *"Reading that same file to decide
already-installed/conflict/not-installed is safe (it's just an inspection, not a write) and lets
install/uninstall stay idempotent without depending on `claude mcp list`'s output format."*

So the extraction is a pure refactor. The check that it stayed pure is that the existing
`install()`/`uninstall()` unit tests pass **unmodified**.

**Alternatives rejected**:
- *A server-side detector* — FR-029. The server cannot see the machine; two implementations means
  one is wrong.
- *Reusing `hasEntry()`* — it exists and is non-mutating, but it collapses `configured` and
  `conflict` into one boolean (`planUninstall(...).action !== 'not-installed'`). The checklist must
  distinguish them, because a conflict is a thing to report and never silently overwrite.
- *Shelling out to `claude mcp list` / `codex mcp list`* — introduces a dependency on those
  commands' output formats, which the existing code deliberately avoids.

---

## D3 — Where the account half of the checklist comes from

**Decision**: `GET /me/organizations`, unchanged. No new endpoint.

**Rationale**: **Verified** — `MeController.listOrganizations()` exists, is guarded by
`SessionAuthGuard` only (no org policy, correctly, since the target is always the caller), and
resolves the internal user id before reading memberships. It returns exactly "the organizations
this person belongs to", which is the whole of what `next` needs to choose between `create-org`
and `install-harness`. `signedIn` is answered locally by `getCachedAccessToken()` with no network
call at all.

**Alternatives rejected**:
- *A new `/onboarding/status` API endpoint* — would put machine state (harnesses) on the server,
  which the server cannot know, and would duplicate D2.

---

## D4 — Integrations in the checklist, and the non-admin problem

**Decision**: Report integrations as **available, never required**. `next` becomes `null` once
there is a session, an organization, and at least one registered harness. A `403` from the
integrations read is treated as "not visible to this person", not an error.

**Rationale**: **Verified** — `IntegrationsController` is decorated
`@RequirePermission('admin', ...)`, so an ordinary member reading it gets a refusal. Making
integration setup a required checklist step would therefore end a non-admin's onboarding on a
403 they cannot resolve. SC-010 exists to catch exactly that.

This narrows the original ask slightly (integrations were named as an onboarding step) and the
narrowing is deliberate and recorded in the spec's Assumptions.

**Alternatives rejected**:
- *Required for admins, absent for members* — two different definitions of "done" is a worse
  contract than one, and the agent would need to know the person's role to interpret it.
- *Probing the role first* — an extra call to answer a question that does not change the outcome.

---

## D5 — Content negotiation and the "opened in a browser" case

**Decision**: One route, `Accept`-driven. Default and `Accept: text/markdown` or `*/*` → markdown.
An `Accept` naming `text/html` first → a minimal readable HTML rendering of the same content.
`/onboard.json` is a separate path rather than a content type, because agents fetching a manifest
should not have to negotiate.

**Rationale**: Agents fetch with default or wildcard `Accept` and want the text; a person pasting
the URL into a browser sends `text/html` first and should not get a raw dump. **Verified** that
`core-api` has no existing markdown or HTML response to copy — every current route returns JSON —
so this route sets its own `Content-Type` explicitly via `@Header`.

Both renderings come from the same manifest, so FR-004's byte-identity holds *per representation*.

**Alternatives rejected**:
- *`?format=` query parameter* — a query parameter that changes representation is exactly what
  `Accept` is for, and it invites the URL being shared in its non-default form.
- *Markdown only* — a person will paste this URL into a browser; serving them a wall of raw
  markdown source reads as broken.

---

## D6 — Default-OFF, and how

**Decision**: `ONBOARDING_KIT_ENABLED`, default `'false'`, checked in
`OnboardingKitModule.register()` so that **when off the controller is not registered and the routes
do not exist**. Not a guard returning 403 — no handler at all.

**Rationale**: This is the house pattern, **verified** against `SelfMonitoringModule` (feature 040)
whose header states the reasoning precisely: *"there is no handler to reach, no body to parse, and
no guard to get wrong."* `VOICE_AUDIO_ENABLED` (051), `MCP_GATEWAY_ENABLED` (030),
`ADMISSION_GATE_ENABLED` (034) and `TENANT_IDP_ENABLED` (043) all ship the same way. The flag is
declared in `libs/config`'s zod schema with a `'false'` default and read via
`process.env` directly at module-registration time, matching how 040 and 051 do it.

It is also the mechanism that enforces the release gate: the surface stays off until the CLI tag
and Homebrew formula catch up (FR-035).

**Alternatives rejected**:
- *Ship enabled* — would publish install instructions pointing at a Homebrew formula that installs
  a CLI without the `onboard` subcommand those instructions depend on.
- *A guard returning 403* — strictly weaker, and this route's whole security posture is "nothing
  reachable that does not need to be".

---

## D7 — Keeping two repos' copies of the content honest

**Decision**: Author once in `libs/onboarding-kit`'s manifest. The harness artifacts that must live
in the public `landfall-cli` repo are **generated and committed** as a step in that repo's existing
manual release runbook, plus a CI check in this repo that fails if the committed copy no longer
matches what the manifest renders.

**Rationale**: The endpoint needs the content at runtime inside a private repo; the Claude Code
plugin needs it at install time inside a public one. One copy is unavoidable. What is avoidable is
the copy drifting silently, so the check is the deliverable, not the discipline.

`RELEASING.md` in `landfall-cli` is already a deliberate manual runbook ("this file is the whole
process, not a summary of it") — adding one generation step to it matches feature 050's explicitly
accepted posture rather than introducing new automation.

**Alternatives rejected**:
- *`core-api` takes a runtime dependency on `landfall-cli`* — **verified** that 050 installs it as a
  git-pinned **devDependency** for one integration test. Promoting it to a production dependency, so
  that the public CLI ships inside the API's production install, to serve static text, is a real
  coupling for no benefit.
- *Fetch the artifacts from GitHub at request time* — puts an external network dependency on a route
  whose entire value is being trivially available, and reintroduces the tenant-independence risk
  D1 was careful to avoid.
- *Author in `landfall-cli` and copy into the monorepo* — same drift problem, but with the
  authoritative copy in the repo that has no CI check to enforce it.

---

## Open items carried into implementation

1. **The Homebrew formula lag is real and unresolved** (FR-035). Latest tag `v0.1.1`,
   `package.json` `0.2.0` — **verified** against the repo's tag list. Not a task; a release gate.

   **Resolved by the operator (2026-08-08): this feature ships in `v0.3.0`, and that single
   release also clears the lag.** There is deliberately **no separate `v0.2.0` tag** — the
   unreleased `landfall hooks` work currently sitting at `package.json` `0.2.0` rides along in
   `v0.3.0` rather than getting a tag of its own. `minCliVersion` is therefore `0.3.0`, exactly
   once, in `libs/onboarding-kit/src/manifest.ts`, and every other mention derives from it.

   The ordering is not negotiable: `v0.3.0` is cut **after** `landfall onboard` exists. Tagging it
   earlier would publish a release that fails its own `minCliVersion` contract — an agent would be
   told to upgrade to a version that still lacks the subcommand it was upgrading for.
2. **The Caddy route for `landfalls.ai/onboard`** is an infrastructure change in `deploy/aws`, not
   application code. The feature is fully functional on the raw API host without it; the pretty
   address is polish. Sequenced last so it cannot block anything.
3. **The drift check (D7) has no stated read mechanism.** `libs/onboarding-kit/test/drift.spec.ts`
   lives in this monorepo and must compare against files committed in the separate `landfall-cli`
   repo — but nothing yet says *how* it reads them. Three options, none chosen: the git-pinned
   devDependency feature 050 already installs (simplest — the files are on disk under
   `node_modules/`), a fetch from the public repo over HTTPS (needs network in CI), or checking a
   generated copy into this repo and diffing locally (no cross-repo read at all). This lands with
   the P3 artifacts (T052) and blocks nothing before then, but the decision must be made rather
   than discovered.
4. **`inspect()`'s conflict semantics for Codex** inherit feature 049's recorded uncertainty
   (research.md R3 there): the TOML match is deliberately literal, not a parse, so an unexpected
   rendering reports `conflict` rather than guessing. That is the right failure direction for a
   status read too, and needs no change — but the checklist's copy should say "differs from what
   landfall would write", not "misconfigured".
