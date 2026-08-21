// embedding-provider.token.ts — 20260823-grandbo-memory-architecture. The Nest
// DI token for `EmbeddingProvider` (`@landfall/org-memory`, an interface —
// mirrors `integrations/config-store.token.ts`'s established pattern for the
// same reason: an interface has no runtime value Nest can key a provider on).
export const EMBEDDING_PROVIDER = Symbol('EMBEDDING_PROVIDER');
