# Implementation Plan: One coherent Landfall address for the shipped CLI

**Branch**: `092-cli-instance-address` | **Date**: 2026-08-10 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/092-cli-instance-address/spec.md`

## Summary

The published CLI cannot reach Landfall. Its shipped `v0.2.0` carries four separate,
mutually inconsistent answers to "where is Landfall": two point at a monorepo developer's
laptop, and two point at hostnames that resolve nowhere. The documented onboarding path
(`brew install landfall`, then `landfall login`) therefore fails for every customer, which
is how the operator hit it.

The fix collapses those four into **one instance notion** covering sign-in, the service,
and documentation links, defaulting to a reachable hosted address, with local development
and self-hosting preserved as explicit overrides rather than as the default. Per the
operator's Q1 decision (option A), the default is a set of **prod-shaped hostnames
provisioned as aliases onto today's single live environment**, so the shipped binary
hardcodes no environment name and a future production cutover becomes a DNS change instead
of a CLI release every user must take.

Three repositories are involved, in a strict order: infrastructure first (the hostnames
must exist and serve), then the CLI, then the operator-gated release that actually
delivers it. Research established that the infrastructure step is far smaller than
expected, because the Terraform module already supports multiple aliases and is already
doing exactly this for `www.landfalls.ai`.

## Technical Context

**Language/Version**: Node.js (ESM, `.mjs`) for the CLI, matching its existing style; HCL/Terraform for infrastructure; TypeScript/React for the docs site
**Primary Dependencies**: **None added.** The CLI keeps its single runtime dependency (`socket.io-client`); everything this feature needs is Node built-ins already imported by the files being changed (research R6)
**Storage**: Two small files under `~/.config/landfall/` (honouring `XDG_CONFIG_HOME`): the existing `credentials.json` at mode `0600`, plus a new non-secret `config.json` for the nominated instance
**Testing**: `node --test` in the CLI repo (its existing runner, already covering `connect`, `install`, `hooks` and a monorepo-decoupling guard); `nx typecheck`/`build` for the docs site; `terraform plan` as the infrastructure gate
**Target Platform**: macOS and Linux developer/responder workstations for the CLI; AWS (Route53, ACM, CloudFront, EC2 with Caddy) for infrastructure
**Project Type**: Public CLI plus supporting infrastructure and documentation, spanning three repositories
**Performance Goals**: Sign-in completes in under 3 minutes end to end (SC-002); the added reachability preflight bounded to roughly 3 seconds so it never dominates that budget
**Constraints**: The default hostname ships inside every installed copy and can only be changed by a new release plus a user upgrade, so it must not name an environment; Caddy obtains certificates over HTTP-01 and therefore requires DNS to resolve before it is asked to serve a name, which fixes the task order
**Scale/Scope**: Roughly 5 source files in the CLI, 3 Terraform touchpoints, 1 docs page, and 1 manual release runbook execution

## Constitution Check

*GATE: evaluated before Phase 0 research, re-evaluated after Phase 1 design. Both passes recorded.*

| Principle | Assessment | Verdict |
|---|---|---|
| **I. Buy/Adopt Over Build** | No new dependency in either repo. A config library and a URL-validation library were both evaluated and rejected in favour of roughly thirty lines of Node built-ins, because this program is installed with elevated trust and supply-chain surface is the cost being avoided (research R6). Infrastructure reuses existing Terraform modules; no new provider or module. | **PASS** |
| **II. Security & Multi-Tenant Isolation** | No change to how anyone proves who they are, and no change to the authorization surface. The credential file keeps mode `0600`; the new nomination file holds no secret and is deliberately kept separate from it. One security improvement is added rather than assumed: recording which instance a session was minted against means a credential can never be silently presented to a different instance than the one that issued it. | **PASS** |
| **III. Scale & Statelessness** | No server-side state is added. The infrastructure change is additive DNS aliasing onto an existing deployment; no new compute, no new single-node assumption. | **PASS** |
| **IV. Event-Sourced Truth & Auditability** | No incident state, no timeline events, no projections touched. Out of scope by construction. | **PASS (N/A)** |
| **V. Human-in-the-Loop** | Nothing here executes a state-changing action against a tenant. The one irreversible-feeling step, cutting the public release, stays a deliberate human action under the existing manual runbook and is never automated by this feature. | **PASS** |
| **VI. Monorepo & Framework Discipline** | The CLI lives in a separate public repository, which this principle does not permit on its face. This is spec 050's **already-recorded** deviation, inherited rather than created: a publicly installable artifact cannot be served from a repository that must stay private. Re-recorded in Complexity Tracking below for traceability. No new deviation. | **PASS with recorded deviation** |
| **VII. Spec-Driven, Test-Backed Delivery** | Full SDD artifact set. Every functional requirement maps to an acceptance scenario; the two headline success criteria are expressed as counts with their current failing values stated (addresses that resolve: 50% today; distinct notions of "where Landfall is": 4 today), so the fix is measurable rather than asserted. | **PASS** |
| **Integration documentation (v1.1.0)** | The public setup guide is updated as part of this feature, not after it: correcting the stale version reference it currently prints and documenting how to nominate a non-default instance (FR-011, FR-012). | **PASS** |

**Post-Phase-1 re-evaluation**: unchanged. The design added no dependency, no server
endpoint, no stored secret, and no new deviation. The single recorded deviation is
inherited from spec 050.

## Project Structure

### Documentation (this feature)

```text
specs/092-cli-instance-address/
├── plan.md              # This file
├── spec.md              # Feature specification (Q1 resolved: option A)
├── research.md          # Phase 0 output
├── data-model.md        # Phase 1 output
├── quickstart.md        # Phase 1 output
├── contracts/
│   └── cli-instance-interface.md   # Phase 1 output: the user-facing contract
├── checklists/
│   └── requirements.md
└── tasks.md             # Phase 2 output (/speckit-tasks, NOT created here)
```

### Source Code (three repositories)

```text
# Repository 1: landfalls-ai/landfall-cli (public, spec 050 deviation)
src/
├── instance.mjs         # NEW: the single instance notion, precedence, persistence
├── auth.mjs             # CHANGED: web address from instance.mjs; preflight before browser
├── connect/
│   ├── commands.mjs     # CHANGED: drop its own DEFAULT_API and docs address
│   └── aws.mjs          # CHANGED: docs address from instance.mjs
└── hooks/
    └── declare.mjs      # CHANGED: drop its own DEFAULT_BASE_URL
bin/
└── landfall.mjs         # CHANGED: drop the two inline localhost defaults; wire the flag
test/
├── instance.test.mjs    # NEW: precedence, persistence, classification
└── no-localhost-default.test.mjs  # NEW: structural guard (see below)

# Repository 2: pickjonathan/landfall (this monorepo)
deploy/aws/
├── envs/dev/main.tf                              # CHANGED: aliases + the api A record
└── modules/app_instance/templates/Caddyfile.tftpl # CHANGED: serve more than one API name
apps/docs/
├── src/pages/GettingStarted.tsx                  # CHANGED: stale version, nomination docs
└── index.html                                    # CHANGED: canonical moves to the stable host

# Repository 3: landfalls-ai/homebrew-landfall
Formula/landfall.rb    # CHANGED: new tag + checksum (manual runbook, operator-gated)
```

**Structure Decision**: no new project or service is created. The CLI gains exactly one new
module, `src/instance.mjs`, which becomes the only place that answers "where is Landfall";
every other file being changed is changed by *deleting* its private answer and importing
that one instead. This is what makes SC-004 (exactly one notion, currently four) structural
rather than a matter of discipline, and it is enforced by a test rather than by review.

## Implementation Ordering

The order is a hard dependency chain, not a preference. Research R5 established why: Caddy
obtains its certificate over HTTP-01, which cannot succeed until the hostname already
resolves to the box.

1. **Infrastructure**: add `app.` and `docs.` as aliases on the existing static sites, add
   the `api.` A record, then teach Caddy to serve the new API name. Verify all three
   resolve and serve before proceeding.
2. **CLI**: introduce `src/instance.mjs`, delete the four private defaults, add the
   preflight and the nomination mechanism, with tests.
3. **Docs**: correct the stale version reference, document nomination, move the docs
   canonical onto the now-real stable hostname.
4. **Release**: execute the existing manual runbook (tag, checksum, formula bump, verify).
   Operator-gated, and last, because it is what makes the fix real for customers (FR-013).

A reviewer should be able to stop after step 1 and confirm the hostnames work, or after
step 2 and confirm the CLI works against them, without step 4 having happened.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| The CLI lives outside the monorepo (Principle VI) | **Inherited from spec 050, not introduced here.** A publicly installable artifact, and its Homebrew tap, cannot be served from a repository that must remain private. | Keeping the CLI in the private monorepo would make `brew install landfall` impossible for the customers this entire feature exists to serve. Spec 050 evaluated and rejected a CI export/mirror pipeline as more permanent engineering than moving code already proven to have zero coupling. |
| A shipped binary hardcodes hostnames at all | A CLI has to reach *somewhere* by default, or the first-run experience this feature exists to repair requires configuration before it can work (spec Q1, option C). | Option A specifically avoids the worst version of this: the hardcoded names are environment-neutral aliases, so the value that ships never names an environment and can be repointed by DNS without a release. |
