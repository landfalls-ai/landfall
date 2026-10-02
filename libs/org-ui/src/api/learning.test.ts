// learning.test.ts: the learning clients send exactly the routes in
// specs/20261002-second-brain-learning-cycle/contracts/rest.md. A second
// engineer builds the server against that same file, so a path or a verb that
// drifts here is a 404 nobody sees until the two branches meet.
import {
  getArchitectureElementWhy,
  getArchitecturePicture,
  getArchitectureRelationshipWhy,
  getIncidentLearningReview,
  getMemoryEntryDetail,
  listImprovements,
  retireMemoryEntry,
  updateImprovement,
} from './learning';

const calls: Array<{ url: string; method: string; body: unknown }> = [];
let answer: unknown = {};
const realFetch = globalThis.fetch;

beforeEach(() => {
  calls.length = 0;
  answer = {};
  globalThis.fetch = (async (url: string, init: { method: string; body?: string }) => {
    calls.push({ url: String(url), method: init.method, body: init.body ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
});
afterAll(() => {
  globalThis.fetch = realFetch;
});

const BASE = 'http://org-ui.test/o/acme';

describe('learning api clients (contracts/rest.md)', () => {
  it('reads one thought with everything behind it', async () => {
    await getMemoryEntryDetail('acme', 'e 1');
    expect(calls).toEqual([{ url: `${BASE}/memory/entries/e%201`, method: 'GET', body: undefined }]);
  });

  it('retires a thought with the reason in the body and returns the entry', async () => {
    answer = { entry: { id: 'e1', title: 'T' } };
    const entry = await retireMemoryEntry('acme', 'e1', 'no longer true');
    expect(calls).toEqual([{ url: `${BASE}/memory/e1/retire`, method: 'POST', body: { reason: 'no longer true' } }]);
    expect(entry).toEqual({ id: 'e1', title: 'T' });
  });

  it('reads the learning review of one incident', async () => {
    answer = { status: 'pending' };
    expect(await getIncidentLearningReview('acme', 'inc-1')).toEqual({ status: 'pending' });
    expect(calls[0]).toEqual({ url: `${BASE}/incidents/inc-1/learning`, method: 'GET', body: undefined });
  });

  it('reads the architecture picture and why an element or a dependency is in it', async () => {
    await getArchitecturePicture('acme');
    await getArchitectureElementWhy('acme', 'el-1');
    await getArchitectureRelationshipWhy('acme', 'rel-1');
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET ${BASE}/architecture-map/picture`,
      `GET ${BASE}/architecture-map/elements/el-1/why`,
      `GET ${BASE}/architecture-map/relationships/rel-1/why`,
    ]);
  });

  it('lists improvements, open by default, and unwraps the list', async () => {
    answer = { improvements: [{ id: 'i1' }] };
    expect(await listImprovements('acme')).toEqual([{ id: 'i1' }]);
    await listImprovements('acme', 'all');
    expect(calls.map((c) => c.url)).toEqual([`${BASE}/improvements?status=open`, `${BASE}/improvements?status=all`]);
  });

  it('an improvements answer with no list is an empty list', async () => {
    answer = {};
    expect(await listImprovements('acme', 'done')).toEqual([]);
  });

  it('patches an improvement and unwraps it', async () => {
    answer = { improvement: { id: 'i1', status: 'done' } };
    const out = await updateImprovement('acme', 'i1', { status: 'done', ownerName: null });
    expect(calls).toEqual([{ url: `${BASE}/improvements/i1`, method: 'PATCH', body: { status: 'done', ownerName: null } }]);
    expect(out).toEqual({ id: 'i1', status: 'done' });
  });
});
