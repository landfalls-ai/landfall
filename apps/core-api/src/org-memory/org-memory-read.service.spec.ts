// org-memory-read.service.spec.ts — specs/20260825-architecture-map T033/T034.
//
// The M2 property this covers ("every backend gets architecture context
// identically") is a statement about WHERE the merge lives: above the
// `MemoryRetriever` port, in `OrgMemoryReadService.findRelevant()` itself, so
// it runs once regardless of which concrete retriever (postgres/in-memory/
// zep) is bound. That means the merge logic is exercised completely by
// mocking the `MemoryRetriever` port ONCE — a real three-backend
// Testcontainers matrix would re-run the SAME merge code three times against
// three different (already separately tested) retrievers, not add coverage
// of the merge itself. This is a fast unit test of exactly the code path the
// senior design review's M1/M2 findings were about, not a substitute for
// each retriever's own test suite (postgres/in-memory/zep already have one).
//
// No Nest DI container — hand-built port fakes, matching this codebase's
// established pattern (see chat-reaction.service.spec.ts's own header note).
import { CANDIDATE_POOL, type MemoryEntry, type MemoryRetriever, type MemoryStore, type RankedEntry } from '@landfall/org-memory';
import type { ArchitectureRelevancePort } from '@landfall/architecture-map';
import { OrgMemoryReadService } from './org-memory-read.service';

function makeEntry(id: string, overrides: Partial<MemoryEntry> = {}): MemoryEntry {
  return {
    id,
    subjectType: 'service',
    subjectKey: id,
    tags: [],
    title: id,
    summary: `summary for ${id}`,
    confidence: 'established',
    status: 'active',
    revision: 1,
    sourceIncidentIds: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

function ranked(entry: MemoryEntry, score: number): RankedEntry {
  return { entry, score, lexical: true, vector: false };
}

function makeStore(): MemoryStore {
  return {} as unknown as MemoryStore;
}

describe('OrgMemoryReadService.findRelevant — architecture merge (T033/T034)', () => {
  it('T033: merges org-memory and architecture pools, ranked by score and sliced to the caller limit, regardless of which MemoryRetriever backend is bound', async () => {
    const memEntries = [ranked(makeEntry('mem-low'), 0.2), ranked(makeEntry('mem-high'), 0.9)];
    const archEntries = [ranked(makeEntry('arch:element:1'), 0.95), ranked(makeEntry('arch:element:2'), 0.1)];

    const retriever = {
      name: 'fake-backend', // stands in for postgres/in-memory/zep — the merge code never inspects this
      findRelevant: jest.fn(async () => ({ entries: memEntries, degraded: false })),
    } as unknown as MemoryRetriever;
    const architecture = {
      findRelevant: jest.fn(async () => ({ entries: archEntries, degraded: false })),
    } as unknown as ArchitectureRelevancePort;

    const service = new OrgMemoryReadService(makeStore(), retriever, architecture);
    const result = await service.findRelevant('tenant-1', 'checkout', 2);

    // Highest two scores across BOTH pools, not the top two of either pool
    // alone — 'arch:element:2' (0.1) and 'mem-low' (0.2) are correctly
    // dropped even though they'd survive a per-pool-then-merge slice.
    expect(result.map((e) => e.id)).toEqual(['arch:element:1', 'mem-high']);
    expect(retriever.findRelevant).toHaveBeenCalledWith('tenant-1', 'checkout', { limit: CANDIDATE_POOL });
    expect(architecture.findRelevant).toHaveBeenCalledWith('tenant-1', 'checkout', CANDIDATE_POOL);
  });

  it('T033: with no ArchitectureRelevancePort bound (a deployment that never wired the module), behaves exactly as before — org-memory only, no merge attempted', async () => {
    const memEntries = [ranked(makeEntry('mem-1'), 0.5)];
    const retriever = { name: 'fake-backend', findRelevant: jest.fn(async () => ({ entries: memEntries, degraded: false })) } as unknown as MemoryRetriever;

    const service = new OrgMemoryReadService(makeStore(), retriever); // architecture port omitted — @Optional()
    const result = await service.findRelevant('tenant-1', 'checkout', 5);

    expect(result.map((e) => e.id)).toEqual(['mem-1']);
    expect(retriever.findRelevant).toHaveBeenCalledWith('tenant-1', 'checkout', { limit: 5 });
  });

  it('T034: an architecture pool timeout/rejection degrades to org-memory-only, never throws and never blocks the caller', async () => {
    const memEntries = [ranked(makeEntry('mem-1'), 0.4), ranked(makeEntry('mem-2'), 0.3)];
    const retriever = { name: 'fake-backend', findRelevant: jest.fn(async () => ({ entries: memEntries, degraded: false })) } as unknown as MemoryRetriever;
    const architecture = {
      findRelevant: jest.fn(async () => {
        throw new Error('architecture sub-query timed out');
      }),
    } as unknown as ArchitectureRelevancePort;

    const service = new OrgMemoryReadService(makeStore(), retriever, architecture);
    const result = await service.findRelevant('tenant-1', 'checkout', 5);

    // Same result the org-memory-only path would have produced — the
    // rejected architecture pool contributes nothing and is never re-thrown.
    expect(result.map((e) => e.id)).toEqual(['mem-1', 'mem-2']);
  });

  it('T034: an architecture pool that resolves with degraded:true (its own embedding failure) still merges its lexical-only entries normally', async () => {
    const memEntries = [ranked(makeEntry('mem-1'), 0.5)];
    const archEntries = [ranked(makeEntry('arch:element:9'), 0.6)];
    const retriever = { name: 'fake-backend', findRelevant: jest.fn(async () => ({ entries: memEntries, degraded: false })) } as unknown as MemoryRetriever;
    const architecture = { findRelevant: jest.fn(async () => ({ entries: archEntries, degraded: true })) } as unknown as ArchitectureRelevancePort;

    const service = new OrgMemoryReadService(makeStore(), retriever, architecture);
    const result = await service.findRelevant('tenant-1', 'checkout', 5);

    expect(result.map((e) => e.id)).toEqual(['arch:element:9', 'mem-1']);
  });
});
