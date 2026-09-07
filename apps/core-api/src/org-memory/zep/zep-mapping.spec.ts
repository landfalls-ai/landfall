// zep-mapping.spec.ts — pluggable-core T077: the pure Landfall ↔ Zep mapping
// on a recorded fixture (fixtures/graph-search.json, shaped by the installed
// SDK's own `Zep.Episode`/`Zep.EntityEdge`/`Zep.GraphSearchResults` typings).
// No key, no network: the fixture stands in for what `graph.episode
// .getByGraphId` and `graph.search({ scope: 'edges' })` return.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Zep } from '@getzep/zep-cloud';
import type { MemoryEntry } from '@landfall/org-memory';
import { ZEP_DOCUMENT_KIND, edgesToRanked, entryToEpisode, foldEpisodes, graphIdFor, parseEpisode } from './zep-mapping';

const fixture = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'graph-search.json'), 'utf8')) as {
  episodes: Zep.Episode[];
  search: Zep.GraphSearchResults;
};

describe('zep-mapping (recorded fixture)', () => {
  it('graphIdFor prefixes the tenant id (one graph per tenant)', () => {
    expect(graphIdFor('11111111-1111-1111-1111-111111111111')).toBe('landfall-11111111-1111-1111-1111-111111111111');
  });

  it('parseEpisode reads a Landfall JSON episode and ignores a foreign one', () => {
    const mine = parseEpisode(fixture.episodes[0]);
    expect(mine).not.toBeNull();
    expect(mine!.uuid).toBe('ep-0001');
    expect(mine!.document.kind).toBe(ZEP_DOCUMENT_KIND);
    expect(mine!.document.entry).toMatchObject({ id: 'e1', revision: 1, status: 'active' });
    expect(mine!.document.sourceClaimRefs).toEqual([{ incidentId: 'inc-1', seq: 7 }]);
    expect(parseEpisode(fixture.episodes[4])).toBeNull();
    expect(parseEpisode({ uuid: 'x', content: '{"kind":"something-else"}' })).toBeNull();
  });

  it('foldEpisodes keeps the latest revision per entry and every episode uuid that carried it', () => {
    const folded = foldEpisodes(fixture.episodes);
    expect([...folded.keys()].sort()).toEqual(['e1', 'e2', 'e3']);
    const e1 = folded.get('e1')!;
    expect(e1.entry.revision).toBe(2);
    expect(e1.entry.sourceIncidentIds).toEqual(['inc-1', 'inc-2']);
    expect(e1.sourceClaimRefs).toEqual([
      { incidentId: 'inc-1', seq: 7 },
      { incidentId: 'inc-2', seq: 3 },
    ]);
    expect(e1.episodeUuids).toEqual(['ep-0001', 'ep-0002']);
    expect(folded.get('e3')).toMatchObject({ createdByUserId: 'user-42', entry: { createdByName: 'Ada Admin', status: 'active' } });
    expect(folded.get('e2')!.entry.status).toBe('downgraded');
  });

  it('foldEpisodes is order-independent (a later revision listed first still wins)', () => {
    const reversed = [...fixture.episodes].reverse();
    expect(foldEpisodes(reversed).get('e1')!.entry.revision).toBe(2);
  });

  it('edgesToRanked maps edges to ACTIVE entries best-first, dedupes an entry reached by several edges, and carries valid_at/invalid_at', () => {
    const folded = foldEpisodes(fixture.episodes);
    const ranked = edgesToRanked(fixture.search, folded, 10);
    expect(ranked.map((r) => r.entry.id)).toEqual(['e1', 'e3']); // e2 is downgraded; ep-9999 is foreign; edge-d re-hits e1
    expect(ranked[0]).toMatchObject({ score: 0.91, lexical: false, vector: true, validFrom: '2026-09-01T10:00:00.000Z' });
    expect(ranked[0].validTo).toBeUndefined();
    expect(ranked[0].entry.revision).toBe(2); // the folded (latest) entry, even though edge-a also cites rev 1's episode
    // edge-c has no validAt: the window falls back to the entry's own createdAt
    expect(ranked[1]).toMatchObject({ score: 0.62, validFrom: '2026-08-28T15:45:00.000Z' });
  });

  it('edgesToRanked honours the limit and an edge with no score gets a rank-derived one', () => {
    const folded = foldEpisodes(fixture.episodes);
    expect(edgesToRanked(fixture.search, folded, 1).map((r) => r.entry.id)).toEqual(['e1']);
    const unscored = { edges: fixture.search.edges!.map(({ score: _s, ...e }) => e) };
    const ranked = edgesToRanked(unscored, folded, 10);
    expect(ranked[0].score).toBe(1);
    expect(ranked[1].score).toBeCloseTo(1 / 3);
  });

  it('an invalidated edge yields a validTo (temporal model) when its entry is active', () => {
    const folded = foldEpisodes(fixture.episodes);
    const active = { ...folded.get('e2')!, entry: { ...folded.get('e2')!.entry, status: 'active' as const } };
    folded.set('e2', active);
    const ranked = edgesToRanked({ edges: [fixture.search.edges![1]] }, folded, 5);
    expect(ranked[0]).toMatchObject({ entry: { id: 'e2' }, validFrom: '2026-08-20T12:00:00.000Z', validTo: '2026-09-02T09:00:00.000Z' });
  });

  it('entryToEpisode builds the graph.add request: JSON type, the entry document as data, createdAt = the entry\'s createdAt', () => {
    const entry: MemoryEntry = foldEpisodes(fixture.episodes).get('e1')!.entry;
    const req = entryToEpisode('landfall-t1', { kind: ZEP_DOCUMENT_KIND, entry, sourceClaimRefs: [{ incidentId: 'inc-1', seq: 7 }] });
    expect(req).toMatchObject({ graphId: 'landfall-t1', type: 'json', createdAt: '2026-09-01T10:00:00.000Z' });
    expect(JSON.parse(req.data)).toMatchObject({ kind: ZEP_DOCUMENT_KIND, entry: { id: 'e1', revision: 2 } });
    // round-trip: what we write is what we read back
    expect(parseEpisode({ uuid: 'new', content: req.data })!.document.entry).toEqual(entry);
  });
});
