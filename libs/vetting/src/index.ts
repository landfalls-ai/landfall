// @landfall/vetting — the pure core of confidence & context vetting (feature 029).
// Any participant (human, guest, or agent) can FLAG a chat message or finding as
// wrong; humans + agents VOTE concur/dissent; a corroborated down-vote (or a
// self-retraction, or a human override) QUARANTINES the item. Quarantine is a
// projection filter applied at the agent-context-assembly boundaries + the room
// feed — HIDE-NOT-DELETE, reversible, and it never turns context into an
// instruction (votes change visibility/ingestion only; context stays untrusted
// data). Path/hypothesis confidence (US3) is a separate steering signal that
// never quarantines. All state is a pure projection of the incident timeline
// (Constitution IV) — no new tables, only new event types.
export * from './types';
export * from './events';
export * from './statement';
export * from './quorum';
export * from './policy';
export * from './vetting';
export * from './confidence';
export * from './summary';

// Feature 034 — the ADMISSION gate, added INSIDE this lib rather than as a
// sibling `libs/context-fabric` (research.md D1): the brief's own top risk was
// promotion and quarantine drifting apart, and two libs guarantee two quorum
// implementations. `decideAdmission` therefore lives beside `decideQuarantine`
// and both call the same `quorum.ts`. Admission is the gate IN; 029's quarantine
// remains, unchanged, the escape hatch OUT.
export * from './kinds';
export * from './admission';
export * from './claims';
export * from './appendix';

// 2026-09-29: the one answer to "may this agent read this claim's words?",
// shared by the brief and the attention projection so the admission gate
// cannot leak through one of them while the other holds.
export * from './claim-visibility';

// Story #203 / task #250 — the PER-PARTICIPANT attention projection. It derives
// entirely from `projectVetting` + `projectClaims` above and owns no quorum,
// admission or decay rule of its own, so "does this still need my vote?" can
// never disagree with the gate that decides it.
export * from './attention';

// Feature 20260812-010632 (US4, T039/T040) — the divergence projection. Derives
// entirely from `projectClaims` above and owns no admission rule of its own,
// the same discipline `attention.ts` documents for itself. Stateless by
// construction — see the file header for why "per session" does not mean
// mutable server memory here.
export * from './divergence';

// Landfall Edge US4 (T102-T104) — Proposal / Agent Signal / Human Vote. Hosted
// HERE, beside `claims.ts` and `policy.ts`, for exactly the reason lines 19-24
// record for feature 034: two libs guarantee two quorum implementations, and
// this is a THIRD counting rule in the same product. It reuses `voterKey`,
// `isAgentActor` and `tallyPositions` verbatim and deliberately does NOT reuse
// `meetsCorroborationQuorum`, whose rule ("≥1 human AMONG the supporters", with
// agents counting toward the total) is not FR-025's rule ("agents do not count
// at all"). See `proposals.ts`'s header for why parameterizing that function
// instead would have recreated the drift `quorum.ts` was extracted to prevent.
export * from './proposals';

// Landfall Edge US7 (T181) — the post-incident record's `decisions` section.
// The same owning-lib rule `appendix.ts` established for feature 034: the domain
// lives here, so its close-out view is built here and `libs/scribe` only folds
// it. It counts nothing — it REPLAYS what `decideProposal` already decided, from
// the denominator snapshot stamped on `proposal.decided`.
export * from './decisions';

export * from './governance';
