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
