// embedding.ts — 20260823-grandbo-memory-architecture. A pure interface only:
// this library stays framework-free (no NestJS, no DB, no network — its own
// existing discipline, restated in this file's header comment in relevance.ts)
// per research.md R8's correction. The REAL implementations (Bedrock in
// production, Ollama locally) live in apps/core-api/src/org-memory/
// org-memory-embedding.provider.ts, where NestJS DI and this app's own AWS/
// HTTP clients already exist — duplicating the provider-selection branch
// `model.mjs` already has for the chat model, deliberately, rather than
// reaching back into this framework-free library for it (research.md R8;
// `diagnosis.service.ts`'s own `agentModelLabel()` + drift-guard test is this
// codebase's established precedent for that kind of tested duplication).

/**
 * Turns free text into a semantic-similarity vector, or signals graceful
 * degradation. `null` — never a thrown error — is how an implementation
 * reports "could not embed this" (provider down, timeout, no model pulled
 * locally): FR-007 requires the caller to fall back to lexical-only matching
 * on the read side, and to leave an entry's `embedding` column NULL
 * (eligible for later backfill) on the write side — never to lose the entry
 * itself or fail the caller's own request over an embedding failure.
 */
export interface EmbeddingProvider {
  /**
   * The width of every vector `embed` returns (pluggable-core T068, FR-025):
   * 1024 for Titan Embed v2 and for `mxbai-embed-large`. `resolveMemoryBackend`
   * compares this with the selected `MemoryStore`'s
   * `capabilities().embeddingDimensions` at boot, so a store whose vector
   * column is a different width fails startup with both numbers named rather
   * than failing the first `UPDATE ... ::vector` at runtime.
   */
  readonly dimensions: number;
  /**
   * `opts.tenantId` (specs/20261010-cost-guardrails) names the organization the text belongs to, so a
   * metered implementation can count the call against that organization's daily embedding cap and
   * record it in the usage ledger. Optional and ignorable: an implementation that does not meter (a
   * local model, a test double) takes one argument, exactly as before. A call a cap refuses answers
   * `null`, the contract's own "could not embed this".
   */
  embed(text: string, opts?: { tenantId?: string }): Promise<number[] | null>;
}
