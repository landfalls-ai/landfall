// @landfall/context-frame — the war-room context frame projection (feature 116).
// Pure TS: no NestJS, no DB, no transport — mirrors @landfall/edge-consolidation's
// own discipline. Composes existing judgments from @landfall/vetting,
// @landfall/mcp-gateway, and @landfall/dual-track; never re-derives them.
export * from './types';
export * from './brief';
export * from './delta';
// specs/20261017-103618-handoff-brief: the pure catch-up projection.
export * from './catch-up';
// Feature 20260921-101054: the room-scope projections (attachments,
// listening, steering) the brief and the server's RunScope both fold from.
export * from './attachments';
// 2026-09-29: people's decisions in the room (a ❌ on a lead, the resolve
// note, the lifecycle rows) as the delta and the brief read them.
export * from './room-decisions';
// Landfall Edge T084/T086: the relevance router and FR-020's interrupt ceiling.
// Here rather than in core-api because the decision must be PURE — recomputed
// per (event, participant) with `now` injected, so a scripted scenario doubles
// as a deterministic eval (Principle VII). The SERVICE that reads the timeline,
// resolves the gate, spends the budget and publishes is core-api's
// `edge-routing.service.ts`; policy that needs a database is not policy this
// library can hold.
export * from './interrupt-policy';
export * from './route';
