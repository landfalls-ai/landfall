// org-memory.repository.ts — DEPRECATED facade (pluggable-core T072).
//
// Since research.md R15 the real implementations are `PostgresMemoryStore`
// (postgres-memory-store.ts) and `PostgresMemoryRetriever`
// (postgres-memory-retriever.ts), and every production caller injects the
// backend-neutral ports through the `MEMORY_STORE` / `MEMORY_RETRIEVER`
// tokens (memory.tokens.ts) — never this class. It is kept for one release as
// a thin delegate so the two integration suites that still resolve it from
// the DI container (org-memory.integration-spec.ts,
// mcp-connector.integration-spec.ts) keep working unchanged; it adds no
// behaviour of its own and will be deleted with them migrated. New code must
// not inject it: when `ORG_MEMORY_BACKEND` is not `postgres` this facade
// still talks to Postgres, which is exactly the coupling the ports remove.
import { Injectable } from '@nestjs/common';
import type {
  ExistingEntryForExtraction,
  ManualEntryInput,
  MemoryCitation,
  MemoryEntry,
  MemoryWrite,
  SourceClaimRef,
} from '@landfall/org-memory';
import { PostgresMemoryRetriever } from './postgres-memory-retriever';
import { PostgresMemoryStore } from './postgres-memory-store';

export { MAX_VECTOR_DISTANCE } from './postgres-memory-retriever';

/** @deprecated inject `MEMORY_STORE` / `MEMORY_RETRIEVER` instead (see file header). */
@Injectable()
export class OrgMemoryRepository {
  constructor(
    private readonly store: PostgresMemoryStore,
    private readonly retriever: PostgresMemoryRetriever,
  ) {}

  listExistingForExtraction(tenantId: string): Promise<ExistingEntryForExtraction[]> {
    return this.store.listExistingForExtraction(tenantId);
  }
  listActiveSourceClaimRefs(tenantId: string): Promise<Array<{ entryId: string; refs: SourceClaimRef[] }>> {
    return this.store.listActiveSourceClaimRefs(tenantId);
  }
  listAll(tenantId: string): Promise<MemoryEntry[]> {
    return this.store.listAll(tenantId);
  }
  listVisible(tenantId: string): Promise<MemoryEntry[]> {
    return this.store.listVisible(tenantId);
  }
  listActive(tenantId: string): Promise<MemoryEntry[]> {
    return this.store.listActive(tenantId);
  }
  findRelevantByEmbedding(tenantId: string, queryEmbedding: readonly number[], candidatePool: number): Promise<string[]> {
    return this.retriever.findRelevantByEmbedding(tenantId, queryEmbedding, candidatePool);
  }
  getById(tenantId: string, entryId: string): Promise<MemoryEntry | null> {
    return this.store.getById(tenantId, entryId);
  }
  applyWrite(tenantId: string, write: MemoryWrite, actor: string): Promise<void> {
    return this.store.applyWrite(tenantId, write, actor);
  }
  downgrade(tenantId: string, entryId: string, opts?: { reason?: string; actor?: string; actorName?: string }): Promise<void> {
    return this.store.downgrade(tenantId, entryId, opts);
  }
  correct(tenantId: string, entryId: string, actorUserId: string, patch: { title?: string; summary?: string }): Promise<MemoryEntry> {
    return this.store.correct(tenantId, entryId, actorUserId, patch);
  }
  delete(tenantId: string, entryId: string, actorUserId: string): Promise<void> {
    return this.store.delete(tenantId, entryId, actorUserId);
  }
  createManual(tenantId: string, input: ManualEntryInput, actorUserId: string, actorName: string): Promise<MemoryEntry> {
    return this.store.createManual(tenantId, input, actorUserId, actorName);
  }
  recordCitation(tenantId: string, entryId: string, citingIncidentId: string, offeredVia?: 'query' | 'room-open'): Promise<void> {
    return this.store.recordCitation(tenantId, entryId, citingIncidentId, offeredVia);
  }
  listCitations(tenantId: string, entryId: string): Promise<MemoryCitation[]> {
    return this.store.listCitations(tenantId, entryId);
  }
}
