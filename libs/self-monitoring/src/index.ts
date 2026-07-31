// @landfall/self-monitoring — the pure core of feature 040: CloudWatch alarms on
// LANDFALL'S OWN infrastructure become real incidents inside Landfall.
//
// Everything here is pure and dependency-free (zod + node:crypto only), which is
// what lets the security boundary be tested exhaustively in-process: every
// rejection class in SC-004 is verified by ATTEMPTING it against the same code
// that runs in production. There is deliberately no `NODE_ENV === 'test'` bypass
// anywhere in the verification path.
//
// The Nest-facing half (guard, controller, service, reconcile sweep, the
// enumerated alarm set) lives in `apps/core-api/src/selfmon/`.
export * from './envelope';
export * from './events';
export * from './canonical';
export * from './cert-url';
export * from './cert';
export * from './verify';
export * from './allowlist';
export * from './normalize';
export * from './episode';
export * from './reconcile';
