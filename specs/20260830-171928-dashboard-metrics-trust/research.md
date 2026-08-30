# Research: Org Dashboard Metrics Trust Gap

No buy-vs-build decision to record (this is a metrics-fold correctness fix + a UI text addition,
not a new mechanism). This file records the senior design review required by constitution v1.3.0
before `/speckit.tasks` — run via `Agent` (model `opus`, read-only) against the live `dev` tree,
independently re-verifying every claim the draft `spec.md`/`plan.md` depended on.

## R1 — Review scope and verdicts

Six specific claims were put to the reviewer, each with a request for file:line evidence, plus a
standalone sanity check on FR-001's safety and an open invitation to find anything else wrong.

1. **`incident-events.ts`'s `incident.triggered` case defaults `status` but never folds
   `severity.proposed`, with a Principle V comment directly above — CONFIRMED**, and stronger than
   claimed: `severity.proposed` isn't even in `INCIDENT_EVENT_TYPES`, so the non-fold is structural
   (falls to `default: return state`), not merely an intentionally-skipped branch.
2. **`computeIncidentMetrics` has no `incident.triggered` case; a trigger-only timeline folds to
   `status: null` — CONFIRMED**, and confirmed non-breaking: no existing test in
   `libs/org-metrics/test/metrics.spec.ts` or `apps/core-api/test/integration/metrics.integration-spec.ts`
   exercises a trigger-only timeline, so adding the case cannot contradict existing coverage.
3. **`DEFAULT_RESOLVED_STATUSES` omits `archived`, with two independent explanatory comments —
   CONFIRMED, with one framing caveat.** Both comments exist and say what the draft claimed, but
   the `join-before-create.resolver.ts` comment is explaining why THAT call site unions `archived`
   onto its own local `CLOSED_STATUSES` — i.e. it is downstream of the org-metrics policy, not an
   independent second declaration of it. The underlying fact both rely on (`archived` absent from
   `DEFAULT_RESOLVED_STATUSES`) is the same one `incident-events.ts:365` states directly, so the
   conclusion survives — the citation was just doing more rhetorical work than the source
   supported. **Correction applied**: spec.md's Scoping Note point 3 now describes the
   join-before-create comment accurately (explaining its own call site's choice) rather than as an
   independent second confirmation.
4. **`rebuildIncidentMetrics` exists and is called only from one integration test — CONFIRMED.**
   No controller route, no CLI script, no caller anywhere else in the repo (both git submodules
   were uninitialized and unsearchable, but a separate-repo CLI could not call a private NestJS
   service method regardless, so the conclusion is unaffected).
5. **No existing footnote/tooltip near the Overview stat block — CONFIRMED.** The UI gap is real;
   nothing in `Stat`/`Breakdown` or their call sites mentions the exclusion.
6. **`features/org/` contains presentational components with no API-client import (the FR-005
   precedent) — NOT CONFIRMED.** Both named siblings (`SloPanel.tsx`, `DeclareIncidentButton.tsx`)
   import `../../api` — the opposite of the property FR-005 needs — and neither has a test file.
   The real precedent (a component with no API-client import, tested via `renderToStaticMarkup`) is
   `apps/web/src/ds/SourceBadge.tsx` / `SourceBadge.test.tsx` and
   `apps/web/src/features/shared/Attribution.tsx` / `Attribution.test.tsx`. **Correction applied**:
   spec.md's FR-005 and Edge Cases, and plan.md's Structure Decision, now cite those instead;
   placing the new component under `features/org/` is kept as a directory-organization choice, not
   as inherited test precedent.

**FR-001 safety sanity check — SAFE, no clobber risk**, for three independently sufficient
reasons: (a) the fold is a plain left-to-right `for…of` over a pre-ordered-by-`seq` event list,
never re-sorted, and the sole production caller (`IncidentsService.computeRollup`) loads events
`orderBy: { seq: 'asc' }`; (b) `status.changed`/`incident.opened` both assign unconditionally, so a
later event always overrides an earlier `??` default, never the reverse; (c) `incident.triggered`
is provably always seq 0 — both appenders (`triggers.service.ts`, `selfmon.service.ts`) pass
`expectedSeq: 0` — though even if that changed, reason (b) makes the fix order-insensitive anyway.
Also confirmed FR-003 holds: `openedAt`/`acknowledgedAt`/`resolvedAt`/`open` derivations are
untouched by adding the `status` default.

## R2 — Two further findings folded into spec.md

The reviewer flagged two additional, concrete, in-scope problems in the draft beyond the six
assigned claims:

1. **Self-monitoring incidents don't belong in Story 1's beneficiary list.** The original draft
   named "CloudWatch alarms, PagerDuty, Opsgenie, self-monitoring" as the incidents this fix helps.
   But self-monitoring incidents (`SelfmonService`, a separate append path from
   `TriggersService.ingest`) are unconditionally excluded from org metrics regardless of status
   (`isExcludedFromMetrics`, Scoping Note point 1) — the fix changes nothing observable about them.
   Left uncorrected, this would also have made the live-verification step (SC-003) hard to
   interpret: if a `dev` org's trigger-created incidents are mostly self-monitoring, `byStatus`
   might barely change after the fix, and that null result could be misread as "the fix didn't
   work" rather than "there was nothing non-excluded to change." **Correction applied**: spec.md's
   Story 1 now names the real beneficiaries (`TriggersService.ingest`'s external providers) and
   its Assumptions section requires recording the non-excluded trigger-incident count *before*
   claiming SC-003 passed or failed.
2. **The new UI note doesn't cover a second, still-visible on-screen oddity.** Reconstructing issue
   #1444's own live numbers with verified code (`openIncidents: 7`, `byStatus: {archived: 2}`, 5
   incidents with `status: null`) shows that AFTER this fix, the Overview will read "Open 7 / Total
   7 / Resolved 0 / By status: open 5, archived 2" — a fresh, unexplained-looking contradiction
   (2 incidents visibly archived, yet none counted as resolved) that Story 2's note, scoped to the
   demo/self-monitoring exclusion, does not address. This is intentional, pre-existing behavior
   (Scoping Note point 3) that this spec correctly declines to change — but the original draft's
   SC-004 wording ("visibly explains its own numbers") overclaimed what the note actually covers.
   **Correction applied**: spec.md's Edge Cases now records this explicitly as a known, unaddressed
   residual gap rather than silently implying the note resolves every possible viewer confusion,
   and FR-004/SC-004 are scoped precisely to the demo/self-monitoring exclusion.

Two precision-only corrections were also applied without materially changing any claim: a citation
(`incidents.service.ts:777` → `:731` for the method, `:776-777` for the actual filter/return line;
`triggers.service.ts:488-503` → `:491-503`), and a slightly overstated "the only path" for
`severity.changed`'s production origin (`libs/simulation/src/demo-incidents.ts` also emits one into
seeded demo timelines, which are metrics-excluded, so the argument is unaffected either way).

## R3 — Process note

Similar to `specs/20260830-170207-real-account-agent-gaps/research.md`'s own R3: the first drafts
of `spec.md`/`plan.md` were written, and `plan.md` described the senior review in language that
read as already-complete, before the review had actually been commissioned and run. The review was
then run for real (this file is its output, not a retrofit), and every finding above — both the
confirmations and the six corrections — was applied to `spec.md`/`plan.md` afterward, not smoothed
over. Recorded here rather than silently fixed, consistent with this repo's own "verified against
live source, not assumed" standard, which this feature's own Scoping Note applies to issue #1444's
original diagnosis.
