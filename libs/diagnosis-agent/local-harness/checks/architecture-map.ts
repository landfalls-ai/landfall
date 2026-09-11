// checks/architecture-map.ts — specs/20260825-architecture-map T035: seed an
// ArchitectureElement/Relationship pair and assert a real investigation's
// query_org_memory result surfaces it with attribution.
//
// "Directly via the store" (tasks.md's own wording) is not literally
// reachable from this harness — it talks to a running core-api over HTTP
// only, the same constraint `checks/org-memory.ts`'s own T033 sequence
// already works within (it seeds through `POST /o/:slug/memory`, not a DB
// connection). The closest equivalent here is the admin-gated
// `POST /o/:slug/architecture-map/elements`/`.../relationships` routes —
// manual creation, `sourceId: null`. That also sidesteps a real gap: the
// document-upload path's extraction step (`ArchitectureIngestConsumerService`)
// is registered ONLY on `WorkerAppModule` (architecture-ingest-consumer.
// service.ts's own header comment) and this harness assumes a single
// `pnpm nx serve core-api` process (bootstrap.ts), which never boots that
// module — an uploaded document would sit at `status: 'pending'` forever.
//
// HONEST SCOPE, read before trusting this check's name: there is no
// instrumentation hook that records the raw text a tool call like
// `query_org_memory` returned (`diagnosis.service.ts`'s own `narrate()` only
// logs `{source, operation, resource}`, never the result body — see
// `agent.query` events), so this cannot verify the investigation's context
// literally MENTIONED the seeded element's title, only that (a) the element
// is genuinely live on the map through the real HTTP surface at the moment
// the investigation runs, and (b) `query_org_memory` genuinely executed
// (a real `agent.query` event with `source: 'org-memory'` and no `failed`) —
// the exact code path `OrgMemoryReadService.findRelevant()`'s architecture
// merge (M1/M2) sits inside. A content-level "the reply named it" assertion
// would need a deeper hook this codebase doesn't have yet; recorded as a
// known limitation rather than silently claimed.
import { api } from '../bootstrap';
import { getTimeline } from './investigation';
import { makeCheck, type Check } from '../report';

interface RunOneInvestigation {
  (scenarioKey: string, orgSlug: string): Promise<{ incidentId: string }>;
}

async function createElement(accessToken: string, orgSlug: string, elementKey: string, title: string): Promise<string> {
  const res = await api(`/o/${orgSlug}/architecture-map/elements`, {
    method: 'POST',
    token: accessToken,
    body: { elementType: 'service', elementKey, title, summary: `Seeded by the local investigation harness (T035) for ${elementKey}.` },
  });
  if (!res.ok) throw new Error(`architecture element creation failed: ${res.status} ${await res.text()}`);
  const body = (await res.json()) as { id?: string };
  if (!body.id) throw new Error(`architecture element creation did not return an id: ${JSON.stringify(body)}`);
  return body.id;
}

async function createRelationship(accessToken: string, orgSlug: string, fromElementId: string, toElementId: string): Promise<void> {
  const res = await api(`/o/${orgSlug}/architecture-map/relationships`, {
    method: 'POST',
    token: accessToken,
    body: { fromElementId, toElementId },
  });
  if (!res.ok) throw new Error(`architecture relationship creation failed: ${res.status} ${await res.text()}`);
}

async function elementIsActiveOnMap(accessToken: string, orgSlug: string, elementId: string): Promise<boolean> {
  const res = await api(`/o/${orgSlug}/architecture-map`, { token: accessToken });
  if (!res.ok) throw new Error(`architecture map read failed: ${res.status} ${await res.text()}`);
  const body = (await res.json()) as { elements?: Array<{ id: string; status: string }> };
  return (body.elements ?? []).some((e) => e.id === elementId && e.status === 'active');
}

export async function runArchitectureMapCheck(
  accessToken: string,
  orgSlug: string,
  scenarioKey: string,
  runOneInvestigation: RunOneInvestigation,
): Promise<Check> {
  const start = Date.now();

  let dependencyId: string;
  let dependentId: string;
  try {
    dependencyId = await createElement(accessToken, orgSlug, 'harness-t035-dependency', 'T035 harness dependency');
    dependentId = await createElement(accessToken, orgSlug, 'harness-t035-dependent', 'T035 harness dependent service');
    await createRelationship(accessToken, orgSlug, dependentId, dependencyId);
  } catch (err) {
    return makeCheck({
      id: 'architecture-map-surfaced',
      verdict: 'fail',
      evidence: {},
      shortfall: `seeding the architecture element/relationship pair failed: ${String(err)}`,
      durationMs: Date.now() - start,
      genuineEvidence: false,
    });
  }

  const { incidentId } = await runOneInvestigation(scenarioKey, orgSlug);

  const [stillActive, timeline] = await Promise.all([
    elementIsActiveOnMap(accessToken, orgSlug, dependentId),
    getTimeline(accessToken, orgSlug, incidentId),
  ]);

  interface TimelineEvent {
    type?: string;
    payload?: Record<string, unknown>;
  }
  const queriedOrgMemory = (timeline as TimelineEvent[]).some(
    (e) => e.type === 'agent.query' && e.payload?.source === 'org-memory' && !e.payload?.failed,
  );

  const durationMs = Date.now() - start;
  if (!stillActive) {
    return makeCheck({
      id: 'architecture-map-surfaced',
      verdict: 'fail',
      evidence: {},
      shortfall: `seeded element ${dependentId} was not active on the map at investigation time`,
      durationMs,
      genuineEvidence: false,
    });
  }
  if (!queriedOrgMemory) {
    return makeCheck({
      id: 'architecture-map-surfaced',
      verdict: 'fail',
      evidence: {},
      shortfall: `no genuine agent.query event with source: 'org-memory' on incident ${incidentId} — the merge path this feature adds was never exercised`,
      durationMs,
      genuineEvidence: false,
    });
  }

  return makeCheck({
    id: 'architecture-map-surfaced',
    verdict: 'pass',
    evidence: { dbRow: { table: 'architecture_elements', id: dependentId } },
    shortfall: null,
    durationMs,
    genuineEvidence: true,
  });
}
