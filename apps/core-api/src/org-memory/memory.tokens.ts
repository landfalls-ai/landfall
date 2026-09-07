// memory.tokens.ts — the Nest DI tokens for the MemoryStore / MemoryRetriever
// ports (pluggable-core T074, contracts/plugin-contract.md §2). The Symbols
// themselves live with the ports in `@landfall/org-memory` (framework-free);
// this file is the injection point core-api code imports, next to the wiring,
// the same way `embedding-provider.token.ts` sits next to the module.
export { MEMORY_RETRIEVER, MEMORY_STORE } from '@landfall/org-memory';

/** The resolved `{ store, retriever }` pair — one resolution per process, so
 * a backend whose two halves share state (in-memory, Zep's fold cache) gets
 * ONE instance of each; `MEMORY_STORE`/`MEMORY_RETRIEVER` are projected off it. */
export const MEMORY_BACKEND = Symbol('MEMORY_BACKEND');
