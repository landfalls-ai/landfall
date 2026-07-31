// @landfall/dashboard-engine — the dynamic dashboard engine (feature 003).
//
// The differentiated core that safely runs agent-generated code to produce a
// per-incident dynamic dashboard: a build-time boundary (compile agent WAT →
// validate imports against an allowlist → check the export ABI → bound memory →
// sha256 → sign a scoped manifest → publish to a signed registry) and a runtime
// sandbox host (verify the artifact hash → run the module in a worker with hard
// limits → enforce the credential wall → fetch RAW data via feature-002's proxy
// → shape it with the module's transform → audit with provenance).
//
// Derived from the team's reference engine (WorkSpacePrivate/dashboard-engine/
// realtime-engine). This module ships US1 (safe server-side WASM execution);
// US2-US5 (self-debug, typed canvas, realtime, versioned artifact) build on it.

export * from './abi/abi';
export * from './ports/ports';
export * from './ports/stub-generator';
export * from './codegen/template-generator';
export * from './widget-plan/widget-plan';
export * from './widget-plan/error-budget-widget';
export * from './execution/types';
export * from './manifest/manifest';
export * from './signing/signing';
export * from './registry/registry';
export * from './build-pipeline/build-pipeline';
export * from './self-debug/self-debug';
export * from './contracts/widget-contracts';
export * from './refresh/refresh';
export * from './artifact/artifact';
export * from './build-pipeline/wasm-inspect';
export * from './host/host';
export * from './host/worker-runner';
export * from './host/isolation';
export * from './proxy/signals-data-proxy';
