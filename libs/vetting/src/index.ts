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
