// resolve-memory-backend.ts — the ORG_MEMORY_BACKEND resolver (pluggable-core
// T074, contracts/plugin-contract.md §3, contracts/config-selectors.md). A
// plain function over `AppConfigService` and the already-constructed defaults,
// unit-testable without the DI graph. Fails closed: an unknown value, a
// recognised value missing its companion, or a store whose vector width
// disagrees with the embedding provider's (FR-025) all throw at boot with the
// variable and the accepted values named. Never falls back silently.
import { assertNotProduction, type AppConfigService } from '@landfall/config';
import {
  InMemoryMemoryRetriever,
  InMemoryMemoryStore,
  MemoryBackendMismatchError,
  type EmbeddingProvider,
  type MemoryRetriever,
  type MemoryStore,
} from '@landfall/org-memory';
import type { PostgresMemoryRetriever } from './postgres-memory-retriever';
import type { PostgresMemoryStore } from './postgres-memory-store';

export const ACCEPTED_MEMORY_BACKENDS = ['postgres', 'memory', 'zep'] as const;

export interface MemoryBackend {
  store: MemoryStore;
  retriever: MemoryRetriever;
}

export interface MemoryBackendDeps {
  embeddingProvider: EmbeddingProvider;
  postgres: { store: PostgresMemoryStore; retriever: PostgresMemoryRetriever };
  /**
   * Builds the Zep pair from an API key. Injected rather than imported so the
   * SDK is only loaded when `zep` is selected and a unit test can substitute
   * a fake; the module supplies the real `ZepMemoryStore`/`ZepMemoryRetriever`.
   */
  zep?: (apiKey: string, citations: PostgresMemoryStore) => MemoryBackend;
  nodeEnv?: string;
}

export function resolveMemoryBackend(config: Pick<AppConfigService, 'orgMemoryBackend'>, deps: MemoryBackendDeps): MemoryBackend {
  const { backend, zepApiKey } = config.orgMemoryBackend;
  let resolved: MemoryBackend;
  switch (backend) {
    case 'postgres':
      resolved = deps.postgres;
      break;
    case 'memory': {
      assertNotProduction('ORG_MEMORY_BACKEND=memory', deps.nodeEnv ?? process.env.NODE_ENV);
      const store = new InMemoryMemoryStore({ nodeEnv: deps.nodeEnv });
      resolved = { store, retriever: new InMemoryMemoryRetriever(store, { nodeEnv: deps.nodeEnv }) };
      break;
    }
    case 'zep': {
      if (!zepApiKey) throw new Error('ORG_MEMORY_BACKEND=zep requires ZEP_API_KEY to be set (Zep Cloud API key)');
      if (!deps.zep) throw new Error('ORG_MEMORY_BACKEND=zep is selected but no Zep implementation was supplied to resolveMemoryBackend');
      resolved = deps.zep(zepApiKey, deps.postgres.store);
      break;
    }
    default:
      throw new Error(`ORG_MEMORY_BACKEND=${String(backend)} is not supported; accepted values: ${ACCEPTED_MEMORY_BACKENDS.join(', ')}`);
  }

  // FR-025: a store that persists vectors must persist the width the
  // provider produces. `null` (Zep, in-memory) means the store has no vector
  // column of its own and the check does not apply.
  const dims = resolved.store.capabilities().embeddingDimensions;
  if (typeof dims === 'number' && dims !== deps.embeddingProvider.dimensions) {
    throw new MemoryBackendMismatchError(resolved.store.name, dims, deps.embeddingProvider.dimensions);
  }
  return resolved;
}
