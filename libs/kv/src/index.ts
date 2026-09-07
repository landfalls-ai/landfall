// @landfall/kv — the Redis triad as ports (pluggable-core Phase 1, research.md
// R9): KeyValueStore, DistributedLock, PubSub, their Symbol tokens, the
// in-memory implementations, and the implementation-agnostic conformance suite.
// The Redis implementations live in apps/core-api/src/kv (they need ioredis and
// the shared REDIS_CLIENT provider); this lib stays pure.
export * from './ports';
export * from './clock';
export * from './in-memory/kv';
export * from './in-memory/lock';
export * from './in-memory/pubsub';
// The conformance suite is deliberately NOT re-exported from this barrel: it
// references jest globals, and any lib that imports @landfall/kv without jest
// types in its lib tsconfig would fail to typecheck. Import it from
// '@landfall/kv/conformance' (path alias) or relatively from a spec.
