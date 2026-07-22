// @landfall/edge-consolidation — actor model + timeline projections for
// consolidating multiple members' edge agents into one shared incident room
// (feature 006). Pure TS: no NestJS, no DB, no transport — the core semantics
// are functions over the event log, so they are exhaustively unit-testable.
export * from './types';
export * from './events';
export * from './projections';
