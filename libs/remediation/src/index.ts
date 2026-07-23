// @landfall/remediation — the approval-gated remediation executor's pure core
// (feature 007). State machine + guard + event builders + the WriteAdapter port +
// a dry-run simulation adapter. No NestJS, no real writes: the safety property
// (nothing executes without an explicit human approval bound to the exact proposal
// version) is a pure, exhaustively-tested function.
export * from './types';
export * from './events';
export * from './state-machine';
export * from './guard';
export * from './adapter';
export * from './simulation-adapter';
export * from './aws-plan';
export * from './endpoint-guard';
