// @landfall/dual-track — the pure core of dual-track remediation (feature 027).
// Two propose-only lanes (fast-stabilization + production-mitigation) projected
// from the incident timeline, honest builders, and a single live widget. No
// NestJS, no real writes: each track proposal is an ordinary feature-007 proposal
// carrying a `track` tag, so approval/dry-run/execute are reused unchanged. All
// state is a projection of the event timeline (Constitution IV).
export * from './types';
export * from './events';
export * from './proposal-builder';
export * from './tracks';
export * from './widget';
