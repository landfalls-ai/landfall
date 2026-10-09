// @landfall/remediation — the remediation SUGGESTION model's pure core (feature
// 007, redefined by 20260903-223324 suggest-only remediation). Types, the
// proposal event builder and the timeline reducer. No NestJS, no writes of any
// kind: Landfall never approves or runs a remediation (constitution v2.0.0,
// Principle V); the executor core that used to live here (guard, adapters, AWS
// plan, endpoint guard) is gone.
export * from './types';
export * from './events';
export * from './state-machine';
// pluggable-core T109 (research R20): the RemediationAdapter port — describe /
// dryRun / capabilities only, never execute — and its in-memory echo.
export * from './adapter';
export * from './in-memory-adapter';
