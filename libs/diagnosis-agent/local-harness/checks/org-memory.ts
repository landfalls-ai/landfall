// checks/org-memory.ts — User Story 5 (feature 119, T033-T035): contribute an
// org-memory entry after a first investigation (deterministic — the admin
// endpoint, not automatic extraction, per spec.md Assumptions), then run a
// SECOND investigation of the SAME scenario in the SAME org (data-model.md's
// Run.orgSlug reuse) and verify a real citation via the real API.
import { api } from '../bootstrap';
import { makeCheck, type Check } from '../report';

interface RunOneInvestigation {
  (scenarioKey: string, orgSlug: string): Promise<{ incidentId: string; entityId: string; rootCause: string }>;
}

/** T033: contribute an org-memory entry from the first run, tagged to overlap the
 * scenario's own vocabulary (research.md R6) so the second run's query_org_memory
 * tag-overlap match has something real to find. */
async function contributeEntry(
  accessToken: string,
  orgSlug: string,
  entityId: string,
  rootCause: string,
): Promise<string> {
  const res = await api(`/o/${orgSlug}/memory`, {
    method: 'POST',
    token: accessToken,
    body: {
      subjectType: 'service',
      subjectKey: entityId,
      title: `Known root cause: ${entityId}`,
      summary: rootCause,
    },
  });
  if (!res.ok) throw new Error(`org-memory entry creation failed: ${res.status} ${await res.text()}`);
  const body = (await res.json()) as { id?: string };
  if (!body.id) throw new Error(`org-memory entry creation did not return an id: ${JSON.stringify(body)}`);
  return body.id;
}

async function getCitations(
  accessToken: string,
  orgSlug: string,
  entryId: string,
): Promise<Array<{ citingIncidentId: string; citedAt: string }>> {
  const res = await api(`/o/${orgSlug}/memory/${entryId}/citations`, { token: accessToken });
  if (!res.ok) throw new Error(`citations read failed: ${res.status} ${await res.text()}`);
  const body = (await res.json()) as { citations: Array<{ citingIncidentId: string; citedAt: string }> };
  return body.citations;
}

/**
 * T033-T035: the full US5 two-run sequence, within one harness invocation
 * (`/speckit-analyze` finding I1 — SC-001 still requires a single command).
 * `runOneInvestigation` is injected so this module doesn't duplicate index.ts's
 * scenario-materialize-and-investigate orchestration.
 */
export async function runOrgMemorySequence(
  accessToken: string,
  orgSlug: string,
  scenarioKey: string,
  runOneInvestigation: RunOneInvestigation,
): Promise<[Check, Check]> {
  const start = Date.now();

  const first = await runOneInvestigation(scenarioKey, orgSlug);
  let entryId: string;
  try {
    entryId = await contributeEntry(accessToken, orgSlug, first.entityId, first.rootCause);
  } catch (err) {
    const fail = makeCheck({
      id: 'org-memory-cited',
      verdict: 'fail',
      evidence: {},
      shortfall: `entry contribution after first run failed: ${String(err)}`,
      durationMs: Date.now() - start,
      genuineEvidence: false,
    });
    return [fail, { ...fail, id: 'org-memory-citation-visible' }];
  }

  const second = await runOneInvestigation(scenarioKey, orgSlug);

  const deadline = Date.now() + 60_000;
  let citations: Array<{ citingIncidentId: string; citedAt: string }> = [];
  while (Date.now() < deadline) {
    citations = await getCitations(accessToken, orgSlug, entryId);
    if (citations.some((c) => c.citingIncidentId === second.incidentId)) break;
    await new Promise((r) => setTimeout(r, 3_000));
  }

  const matched = citations.find((c) => c.citingIncidentId === second.incidentId);
  const durationMs = Date.now() - start;

  if (!matched) {
    const fail = makeCheck({
      id: 'org-memory-cited',
      verdict: 'fail',
      evidence: {},
      shortfall: `no citation linking incident ${second.incidentId} back to entry ${entryId} within 60s — the second investigation's query_org_memory call may not have matched this entry's tags`,
      durationMs,
      genuineEvidence: false,
    });
    return [fail, { ...fail, id: 'org-memory-citation-visible' }];
  }

  // FR-018 (T034): genuine only if the matched citation's entryId is really
  // T033's own created entry (not merely that some citation row exists for the
  // tenant) — enforced by construction here (getCitations is scoped to entryId).
  const cited = makeCheck({
    id: 'org-memory-cited',
    verdict: 'pass',
    evidence: { dbRow: { table: 'org_memory_citations', id: `${entryId}:${second.incidentId}` } },
    shortfall: null,
    durationMs,
    genuineEvidence: true,
  });
  const visible = makeCheck({
    id: 'org-memory-citation-visible',
    verdict: 'pass',
    evidence: { dbRow: { table: 'org_memory_citations', id: `${entryId}:${second.incidentId}` } },
    shortfall: null,
    durationMs,
    genuineEvidence: true,
  });
  return [cited, visible];
}
