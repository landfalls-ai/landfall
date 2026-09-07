// resolve-memory-backend.spec.ts — pluggable-core T074: the ORG_MEMORY_BACKEND
// resolver, unit-tested without the DI graph (plugin-contract §3): fail-closed
// selection, the ZEP_API_KEY companion, the in-memory production refusal, and
// the FR-025 embedding-dimension check.
import type { EmbeddingProvider, MemoryRetriever, MemoryStore } from '@landfall/org-memory';
import { resolveMemoryBackend, type MemoryBackendDeps } from './resolve-memory-backend';
import type { PostgresMemoryRetriever } from './postgres-memory-retriever';
import type { PostgresMemoryStore } from './postgres-memory-store';

function fakePostgres(dimensions: number): MemoryBackendDeps['postgres'] {
  const caps = { embeddingDimensions: dimensions, temporal: false, extractsItself: false };
  const store = { name: 'postgres', capabilities: () => caps } as unknown as PostgresMemoryStore;
  const retriever = { name: 'postgres', capabilities: () => caps } as unknown as PostgresMemoryRetriever;
  return { store, retriever };
}

const provider = (dimensions: number): EmbeddingProvider => ({ dimensions, embed: async () => null });

function config(backend: string, zepApiKey = ''): Parameters<typeof resolveMemoryBackend>[0] {
  return { orgMemoryBackend: { backend: backend as 'postgres', zepApiKey } };
}

describe('resolveMemoryBackend', () => {
  it("'postgres' (the default) returns the injected Postgres pair unchanged", () => {
    const postgres = fakePostgres(1024);
    const r = resolveMemoryBackend(config('postgres'), { embeddingProvider: provider(1024), postgres });
    expect(r.store).toBe(postgres.store);
    expect(r.retriever).toBe(postgres.retriever);
  });

  it("'memory' builds one in-memory pair sharing state, and refuses under NODE_ENV=production", () => {
    const r = resolveMemoryBackend(config('memory'), { embeddingProvider: provider(1024), postgres: fakePostgres(1024), nodeEnv: 'test' });
    expect(r.store.name).toBe('memory');
    expect(r.retriever.name).toBe('memory');
    expect(r.store.capabilities().embeddingDimensions).toBeNull();
    expect(() => resolveMemoryBackend(config('memory'), { embeddingProvider: provider(1024), postgres: fakePostgres(1024), nodeEnv: 'production' })).toThrow(/must never be used in production/);
  });

  it("'zep' requires ZEP_API_KEY and names both variables when it is missing", () => {
    expect(() => resolveMemoryBackend(config('zep'), { embeddingProvider: provider(1024), postgres: fakePostgres(1024), zep: () => ({}) as never })).toThrow(/ORG_MEMORY_BACKEND=zep requires ZEP_API_KEY/);
  });

  it("'zep' hands the key and the Postgres store (citation side table) to the supplied factory", () => {
    const postgres = fakePostgres(1024);
    const zep = jest.fn((_key: string, _citations: PostgresMemoryStore) => {
      const caps = { embeddingDimensions: null, temporal: true, extractsItself: true };
      return { store: { name: 'zep', capabilities: () => caps } as unknown as MemoryStore, retriever: { name: 'zep', capabilities: () => caps } as unknown as MemoryRetriever };
    });
    const r = resolveMemoryBackend(config('zep', 'z_key'), { embeddingProvider: provider(1024), postgres, zep });
    expect(zep).toHaveBeenCalledWith('z_key', postgres.store);
    expect(r.store.name).toBe('zep');
  });

  it('an unknown value fails closed naming the variable and the accepted values', () => {
    expect(() => resolveMemoryBackend(config('pinecone'), { embeddingProvider: provider(1024), postgres: fakePostgres(1024) })).toThrow(/ORG_MEMORY_BACKEND=pinecone is not supported; accepted values: postgres, memory, zep/);
  });

  it('FR-025: a store whose vector width differs from the embedding provider\'s throws MemoryBackendMismatchError naming both', () => {
    expect(() => resolveMemoryBackend(config('postgres'), { embeddingProvider: provider(1536), postgres: fakePostgres(1024) })).toThrow(/'postgres' persists 1024-dimensional embeddings but EMBEDDING_PROVIDER produces 1536-dimensional/);
    expect(() => resolveMemoryBackend(config('postgres'), { embeddingProvider: provider(1536), postgres: fakePostgres(1024) })).toThrow(expect.objectContaining({ name: 'MemoryBackendMismatchError' }));
  });

  it('FR-025 does not apply to a backend that embeds on its own (embeddingDimensions null)', () => {
    expect(() => resolveMemoryBackend(config('memory'), { embeddingProvider: provider(1536), postgres: fakePostgres(1024), nodeEnv: 'test' })).not.toThrow();
  });
});
