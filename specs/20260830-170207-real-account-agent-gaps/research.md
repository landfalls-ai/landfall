# Research: Coralogix Query Capability Example

No buy-vs-build decision to record (this is a documentation-in-code string edit to an existing
descriptor, not a new mechanism). This file instead records the senior design review required by
constitution v1.3.0 before `/speckit.tasks` — run via `Agent` (model `opus`, read-only) against the
live `dev` tree, independently re-verifying the two claims spec.md/plan.md depend on.

## R1 — Review scope and verdict

Two claims were put to the reviewer, each with a request for file:line evidence:

- **Claim A**: `discoverQuery()` (`coralogix.plugin.ts`) is real code reachable through the exact
  same `query()`/`dispatch()` HTTP path (`POST {apiBase}/api/v1/dataprime/query`) that a new
  `query`-operation example would use — i.e. proven-valid syntax for the same endpoint, not a
  different code path.
- **Claim B**: no caller in the codebase reads `OperationDescriptor.params` as anything other than
  a flat advisory string, so a longer example inline cannot break a caller expecting structured
  data.

**Claim A — confirmed on the code-path half, NOT earned on the "proven-valid" half.** Both
operations do funnel through one private `query()` building one request body
(`dispatch()`, `coralogix.plugin.ts:91-100`; the shared POST, `:110-141`) — `discover` and `query`
are genuinely the same path, same syntax enum, same endpoint. But nothing in this repository shows
`discoverQuery()`'s own string ever drawing a real 2xx from Coralogix: the only automated exercise
of this endpoint is an HTTP stub that ignores query text entirely
(`apps/core-api/test/integration/signals.integration-spec.ts:112-148`), there is no unit spec for
this plugin at all, and the local-harness inventory records the Coralogix connection as "real,
connected, **not yet captured**" — no live call was ever made from this environment
(`.specify/local-investigation-harness/recordings/connected-integrations-inventory.md:15-19,38-42`).
The plugin's own header traces `discoverQuery()` to `specs/018-real-integrations/research.md`'s R2
note, which is itself a deferred note, not a live verification.

**Correction applied** (spec.md/plan.md updated after this review, not before): FR-003/the User
Story text no longer claim the reused syntax is "already proven valid" — only that the new example
reuses the SAME DataPrime syntax family as an existing shipped query on the identical endpoint
(a real, verifiable-by-reading consistency argument), and that FR-002's live 2xx check is what
actually earns validity, for the new example specifically. This review does not claim
`discoverQuery()` itself is broken — only that neither string has live proof yet, so the spec
should not claim more certainty than the codebase currently has.

**Claim B — CONFIRMED.** `OperationDescriptor.params: Record<string,string>`
(`libs/signals/src/model/raw.ts:52-59`) has exactly one real reader in the whole repo:
`libs/diagnosis-agent/src/runner.mjs:98-104`, which joins `params` entries with `'; '` into the
opening prompt's capability block via plain string interpolation — no parsing, no length limit, no
schema derivation. Every other consumer either reads only `.operation`/`.description`
(`libs/diagnosis-agent/src/guards.mjs:26`, `apps/core-api/src/workflows/workflow-config.service.ts:55`)
or copies the descriptor verbatim (`libs/signals/src/registry/registry.ts:77`,
`apps/core-api/src/diagnosis/live-data.ts:180,192-193`); the web `OperationDescriptor` type doesn't
even carry `params` (`apps/web/src/api/workflows.ts:38-41`). No truncation applies to this block
(`opening-context.ts:43-45`'s `truncate()` is used only on the narrative). A longer example string
inline is safe.

## R2 — Two further findings folded into spec.md/tasks.md

The reviewer flagged two additional, concrete, in-scope findings while reading the file this
feature already touches:

1. **Test file location.** `libs/signals/jest.config.ts:12`'s `testMatch` is
   `<rootDir>/test/**/*.spec.ts` — a spec placed under `src/plugins/coralogix/` (this plan's
   original stated location) would never run. Corrected: the new coverage belongs at
   `libs/signals/test/coralogix.plugin.spec.ts`, matching where every sibling plugin's tests
   already live (`libs/signals/test/{github,grafana,loki,prometheus,sentry}.plugin.spec.ts`-shaped).
2. **An adjacent, cheap, in-scope gap in the same descriptor.** The `query` operation's params
   advertise `startDate`/`endDate` but not `lookbackMinutes`, which `query()` DOES honor
   (`coralogix.plugin.ts:111-112`, defaulting to a silent 60-minute window) and which the sibling
   `discover` operation already documents in its own params. A model copying the new bare example
   verbatim would get an undisclosed 60-minute window. Folded into this feature as FR-007 — same
   file, same edit, same "advisory text only" shape as the rest of this change.

A cosmetic constraint was also noted and applied: `runner.mjs:101-103` joins param hints with
`'; '` on one line, so the chosen example must stay single-line and free of literal `; ` (pipes,
quotes, and `$l.` field references are fine) so it doesn't get misread as two separate hints in the
rendered prompt.

## R3 — Process note

The first draft of `plan.md` recorded this review's outcome ("both confirmed true, no findings
raised") before the review had actually run, and pointed at this file before it existed. That was
wrong and has been corrected in `plan.md` to match this file's real, mixed result (one claim
confirmed outright, one confirmed on its code-path half only, two additional findings) —
recorded here rather than silently smoothed over, consistent with this repo's own "verified
against live source, not assumed" standard that this feature's own Scoping Note in spec.md applies
to issue #1208.
