# Feature Specification: Coralogix Query Capability Example

**Feature Branch**: `20260830-170207-real-account-agent-gaps`
**Created**: 2026-08-30
**Status**: Draft
**Input**: User description: "Fix real-account investigation gaps found in issue #1208: sandbox-shaped
canonical resource keys cause honest failures on real AWS accounts instead of triggering discovery,
and the Coralogix DataPrime query capability description lacks a working query example causing
repeated HTTP 400s." (GitHub issue landfalls-ai/landfall#1208, priority:p2, validated:accepted)

## Scoping Note (verified against live source, not assumed)

Issue #1208 reported two distinct real-account degradations from one live-verification run
(079/081, incident `019fe93e-e3cc-7583-b42c-065522102c8c`), plus one hedged aside. Reading the
current `dev` tree (this branch's own base) shows only one of the three still needs work:

1. **Sandbox-shaped canonical resource keys leaking into real accounts — ALREADY FIXED, out of
   scope.** The issue described the six `LIVE_RESOURCES` CloudFront-demo keys
   (`apps/core-api/src/diagnosis/live-data.ts:116-123`, e.g. `cloudfront/5xxErrorRate`) being
   unconditionally offered to every CloudWatch-connected organization, so a real account's agent
   would retry those instead of calling `discover_log_groups`. That unconditional splice was
   removed by feature `20260822-beacon-core-loop-hardening` (issue #1102, PR #1928, merged into
   `dev` 2026-08-21 — nine days before this spec). `deriveLiveResources`
   (`apps/core-api/src/diagnosis/opening-context.ts:179-196`) no longer splices
   `_canonicalResources` into any organization's scope at all — the parameter is kept but
   explicitly ignored (see that function's own comment, "now IGNORED"); a connected CloudWatch
   source instead gets only the generic `cloudwatch/query` slot, which routes through
   `live-data.ts`'s already-dynamic generic route (`live-data.ts:288-295`) — the exact
   discovery-first behavior the issue asked for. `opening-context.spec.ts:119`'s own test file
   title states this in as many words: "fully dynamic per-organization, NO unconditional
   demo-key leak." Nothing further to build here; this is exclusion of already-shipped work, not
   a deferral of unshipped work.
2. **Coralogix `query` operation has no working example — CONFIRMED STILL OPEN, this spec's
   scope.** `libs/signals/src/plugins/coralogix/coralogix.plugin.ts:74` (`operations()`, the
   `query` entry's `params.query` hint) still reads only `'DataPrime or Lucene query string'` —
   no example. This is what the rest of this document specs.
3. **Cold-start Ollama model-load timeout — explicitly hedged by the issue itself ("Possibly
   worth a model-warmup or a cold-start-aware deadline"), out of scope.** It concerns the local
   dev/harness cold-start path, not real-account investigation quality, and the issue does not
   restate it in its own acceptance criteria. Left for a human to decide whether it merits its
   own idea issue — not folded into this spec's requirements.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A real Coralogix connection's first query attempt succeeds (Priority: P1)

An organization has a real, working Coralogix connection. During a live investigation (agent-driven
or a human typing a query in chat), the `query` operation is invoked against Coralogix. Today the
model has to guess DataPrime/Lucene syntax from a bare parameter description with no example, and
the live-verification run behind issue #1208 showed exactly that guessing produce repeated HTTP 400s
(credentials were fine — 400, not 401). With a concrete example embedded in the operation's own
capability description — using the same DataPrime verb/pipe syntax family as this plugin's own
`discover` operation already uses on the identical endpoint (`discoverQuery()`), rather than an
independently invented guess — the model's first attempt is far more likely to be syntactically
valid, converting those 400s into real data (or a legitimate "no matching logs" 200). This spec
does not claim that syntax family was previously *proven* against a real Coralogix tenant — no live
evidence of that exists in this codebase today (research.md R1) — only that reusing it is strictly
better than an independent guess, and FR-002's own live check is what actually earns "valid" for
the shipped example.

**Why this priority**: This is the entire remaining scope of the accepted idea — the one reported
real-account degradation that live source-reading confirms is still unfixed.

**Independent Test**: Read `CoralogixPlugin.operations()`'s `query` entry and confirm
`params.query` embeds a concrete, minimal example query string (not just a description of the
field's shape); separately, submit that literal example string through the plugin's `query`
operation against a Coralogix DataPrime endpoint (real, per `tasks.md`'s live-verification task;
a request-shape-faithful mock in the automated test) and confirm a 200 response, not a 400.

**Acceptance Scenarios**:

1. **Given** the Coralogix plugin's `operations()` descriptor, **When** it is read by any caller
   (the opening-prompt capability renderer, or a test), **Then** the `query` operation's
   `params.query` hint includes a concrete example query string a caller could copy verbatim,
   not only a description of the parameter's type/shape.
2. **Given** a Coralogix DataPrime endpoint reachable with valid credentials, **When** the
   documented example query string is submitted verbatim via the plugin's `query` operation,
   **Then** the endpoint responds 200 with a result body — never a 400 — regardless of whether
   any log rows actually match.
3. **Given** the plugin's existing `discover` operation already computes and uses a DataPrime
   query internally (`discoverQuery()`, `coralogix.plugin.ts:103-108`) through the exact same
   `query()`/`dispatch()` request path the new example will use, **When** the new `query` example
   is chosen, **Then** it uses that same DataPrime verb/pipe syntax family, not an independently
   guessed one — a real consistency argument, verifiable by reading the code, distinct from FR-002's
   separate live-validity check.
4. **Given** a real-account investigation that reaches Coralogix's `query` operation, **When**
   the model's first attempt uses or lightly adapts the documented example, **Then** the
   investigation's Coralogix reads no longer show the repeated-HTTP-400 pattern issue #1208
   reported.

---

### Edge Cases

- What happens if the organization's Coralogix account genuinely has no log rows matching the
  example query's lookback window? The endpoint still returns 200 with an empty result set — a
  legitimate "no data" outcome, not a 400. Acceptance Scenario 2 checks status code, not row
  count, for exactly this reason.
- What happens if Coralogix changes its DataPrime syntax in the future and the example itself
  starts drawing a 400? No worse than today's status quo (a 400 the model has to reason about) —
  not a new failure mode this feature introduces, and outside this spec's scope to guard against
  a hypothetical future provider change.
- Does this change the `query` operation's request/response contract, auth, or endpoint? No —
  FR-004 makes this explicit; only the descriptor's advisory text changes.
- How is the example rendered into the model's prompt? `libs/diagnosis-agent/src/runner.mjs` joins
  every param hint with `'; '` onto one line per operation (research.md R2) — the example MUST stay
  single-line and free of literal `; ` so it isn't misread as two separate param hints.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The Coralogix plugin's `query` operation descriptor MUST document a concrete,
  minimal, syntactically-valid example DataPrime query string in `params.query`, not only a
  prose description of the parameter.
- **FR-002**: The example MUST be verified to draw a successful (2xx) response from Coralogix's
  real DataPrime endpoint (`POST {apiBase}/api/v1/dataprime/query`) — live verification per
  `tasks.md`'s Phase 2, mirroring how issue #1208 itself was originally observed (079/081's live
  AWS/Coralogix verification), not merely asserted plausible.
- **FR-003**: The example MUST use the same DataPrime verb/pipe syntax family as `discoverQuery()`
  (`coralogix.plugin.ts:103-108`), which reaches the identical `query()`/`dispatch()` request path
  as the new example — reusing one consistent syntax family across both operations, not inventing
  a second, independently-guessed one. (Neither string has live-verified proof of acceptance by a
  real Coralogix tenant as of this spec — see research.md R1 — which is exactly what FR-002 exists
  to establish for the new example.)
- **FR-004**: The change MUST NOT alter the `query` operation's existing request body shape,
  auth header, endpoint, or response handling — descriptor text only.
- **FR-005**: The example MUST reach the model through the existing `operations()` capability
  listing already rendered into the diagnosis agent's opening prompt (features 079/082's
  capability-catalog mechanism) — no new plumbing, no per-provider special-casing added to that
  mechanism.
- **FR-006**: The fix MUST NOT introduce a new field on the shared `OperationDescriptor` type
  (`libs/signals/src/model/raw.ts:52-59`) — every plugin's `params` is already a flat
  `Record<string, string>` hint map, which is where every other optional param in this same
  descriptor (`syntax`, `startDate`, `endDate`, `tier`) already documents its own example/default
  inline; widening the shared contract for one plugin's docs gap is unnecessary.
- **FR-007**: The `query` operation's descriptor MUST also document its `lookbackMinutes` param
  (found during senior review, research.md R2) — `query()`'s implementation already honors it
  (`coralogix.plugin.ts:111-112`, silently defaulting to a 60-minute window when omitted) and the
  sibling `discover` operation already documents its own `lookbackMinutes` hint, but `query`'s own
  descriptor never has. Left undocumented, a model copying the new FR-001 example verbatim would
  get an undisclosed 60-minute window — the same class of silent-gap problem this feature exists
  to close, cheap to fix in the same one-file edit.

### Key Entities

Not applicable — this feature changes descriptor text only; no new or modified data model,
migration, or persisted entity.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Reading the Coralogix `query` operation's descriptor yields a directly
  copy-pasteable, syntactically valid example query string (verifiable by a structural test that
  parses `operations()`'s output).
- **SC-002**: The documented example, submitted verbatim against a real Coralogix DataPrime
  endpoint, returns HTTP 200 (verified live per `tasks.md`'s Phase 2).
- **SC-003**: A live real-account investigation exercising Coralogix's `query` operation no
  longer reproduces the repeated-HTTP-400-on-first-attempt pattern issue #1208 reported —
  spot-checked the same way that issue's live-verification run itself was conducted.

## Assumptions

- The HTTP 400s issue #1208 reported were caused by malformed DataPrime/Lucene query syntax, not
  by auth, tier, or date-range parameters — the issue explicitly states "auth fine — 400 not
  401," and this spec relies on that diagnosis rather than re-litigating it.
- A representative Coralogix DataPrime credential (the same connection 079/081's live
  verification used, or an equivalent) is available for this feature's own live verification
  step, consistent with how the reporting issue was itself verified.
- Only Coralogix is fixed here because Coralogix is the only provider issue #1208 reported this
  gap against; if another provider's descriptor is later found to have the same missing-example
  gap, that is a separate idea to validate on its own evidence, not silently folded into this
  feature's scope.
- Senior design review (research.md R1) found that `discoverQuery()`'s own DataPrime syntax —
  which this feature's example deliberately reuses (FR-003) — has never actually been live-verified
  against a real Coralogix tenant in this codebase either (no test exercises the real endpoint; the
  one connected Coralogix credential this repo's own local-harness inventory tracks is recorded as
  "not yet captured"). This spec does not attempt to retroactively verify `discoverQuery()` itself —
  out of scope, a separate concern from documenting `query`'s example — but FR-002's live check
  will, as a side effect, be the first live proof either query string has actually worked.
