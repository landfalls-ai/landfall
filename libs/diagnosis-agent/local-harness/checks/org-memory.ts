// checks/org-memory.ts — User Story 5 (feature 119, T033-T035): contribute an
// org-memory entry after a first investigation, then run a SECOND
// investigation of the SAME scenario in the SAME org (data-model.md's
// Run.orgSlug reuse) and verify a real citation via the real API.
//
// specs/20260921-101054-war-room-chat-context (T058a, User Story 4): memory is
// no longer written directly at resolution. `OrgMemoryExtractionService` now
// proposes candidate facts as a `memory.proposed` timeline event and
// `MemoryProposalService` writes an entry only once a human appends
// `memory.proposal.decided {proposedSeq, factKey, decision: 'accepted'}` for
// that fact — so this sequence now resolves the first incident (the
// extraction reactor's trigger), waits for the proposal, accepts its first
// fact as a real human decision would, and only then looks for the entry the
// acceptance produced, before running the second investigation and checking
// its citation exactly as before.
import { api } from '../bootstrap';
import { getTimeline } from './investigation';
import { makeCheck, type Check } from '../report';

interface RunOneInvestigation {
  (scenarioKey: string, orgSlug: string): Promise<{ incidentId: string; entityId: string; rootCause: string }>;
}

interface TimelineEvent {
  seq?: number;
  type?: string;
  payload?: Record<string, unknown>;
}

interface ProposedFact {
  key: string;
  title: string;
  summary: string;
  subjectType: string;
  subjectKey: string;
}

interface MemoryEntrySummary {
  id: string;
  subjectKey: string;
  sourceIncidentIds?: string[];
}

/** The first `memory.proposed` event carrying at least one fact, and that
 * fact. Pure over an already-fetched timeline, same shape as
 * `run-progress.ts`'s `firstStepInsideRun`. */
export function firstProposedFact(timeline: TimelineEvent[]): { seq: number; fact: ProposedFact } | undefined {
  const proposed = timeline.find((e) => {
    if (e.type !== 'memory.proposed') return false;
    const facts = (e.payload as { facts?: unknown[] } | undefined)?.facts;
    return Array.isArray(facts) && facts.length > 0;
  });
  if (!proposed || typeof proposed.seq !== 'number') return undefined;
  const facts = (proposed.payload as { facts: ProposedFact[] }).facts;
  return { seq: proposed.seq, fact: facts[0] };
}

/** The entry whose `sourceIncidentIds` names `incidentId`. Pure over an
 * already-fetched entry list. */
export function findWrittenEntry(entries: MemoryEntrySummary[], incidentId: string): MemoryEntrySummary | undefined {
  return entries.find((e) => (e.sourceIncidentIds ?? []).includes(incidentId));
}

/** Resolve the incident — `status.changed { status: 'resolved' }` — which is
 * `OrgMemoryExtractionService`'s own trigger for raising a proposal (it reacts
 * to a `status.changed` transition into a resolved-like status, not to the
 * investigation's own terminal event). Retries once on a 409, the same
 * optimistic-concurrency pattern every other harness append uses
 * (research.md R2, mirrored in `checks/chat.ts`). */
async function resolveIncident(accessToken: string, orgSlug: string, incidentId: string): Promise<void> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const timeline = await getTimeline(accessToken, orgSlug, incidentId);
    const expectedSeq = timeline.reduce((max, e) => Math.max(max, e.seq ?? 0), 0) + 1;
    const res = await api(`/o/${orgSlug}/incidents/${incidentId}/events`, {
      method: 'POST',
      token: accessToken,
      body: { type: 'status.changed', expectedSeq, payload: { status: 'resolved' } },
    });
    if (res.ok) return;
    if (res.status === 409 && attempt === 0) continue;
    throw new Error(`status.changed (resolved) post failed: ${res.status} ${await res.text()}`);
  }
}

/** Wait for a `memory.proposed` event carrying at least one fact — the
 * extraction reactor's output, appended asynchronously off the `status.
 * changed` this sequence just posted. */
async function waitForProposal(
  accessToken: string,
  orgSlug: string,
  incidentId: string,
  deadlineMs: number,
): Promise<{ seq: number; fact: ProposedFact } | undefined> {
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    const timeline = await getTimeline(accessToken, orgSlug, incidentId);
    const found = firstProposedFact(timeline);
    if (found) return found;
    await new Promise((r) => setTimeout(r, 3_000));
  }
  return undefined;
}

/** T058a: append an `accepted` decision for the proposal's first fact — the
 * human step `memory.proposal.decided` requires before `MemoryProposalService`
 * writes anything. Retries once on a 409. */
async function acceptFirstFact(
  accessToken: string,
  orgSlug: string,
  incidentId: string,
  proposedSeq: number,
  factKey: string,
): Promise<void> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const timeline = await getTimeline(accessToken, orgSlug, incidentId);
    const expectedSeq = timeline.reduce((max, e) => Math.max(max, e.seq ?? 0), 0) + 1;
    const res = await api(`/o/${orgSlug}/incidents/${incidentId}/events`, {
      method: 'POST',
      token: accessToken,
      body: {
        type: 'memory.proposal.decided',
        expectedSeq,
        payload: { proposedSeq, factKey, decision: 'accepted' },
      },
    });
    if (res.ok) return;
    if (res.status === 409 && attempt === 0) continue;
    throw new Error(`memory.proposal.decided post failed: ${res.status} ${await res.text()}`);
  }
}

/** The entry `MemoryProposalService` wrote for the accepted decision, found by
 * `sourceIncidentIds` naming the incident the proposal came from (accepting no
 * longer returns an entry id directly — the write happens in a reactor, off
 * the append). Polled via the same admin listing the Grandbo explorer reads. */
async function waitForWrittenEntry(
  accessToken: string,
  orgSlug: string,
  incidentId: string,
  deadlineMs: number,
): Promise<string | undefined> {
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    const res = await api(`/o/${orgSlug}/memory`, { token: accessToken });
    if (res.ok) {
      const body = (await res.json()) as { entries?: MemoryEntrySummary[] };
      const hit = findWrittenEntry(body.entries ?? [], incidentId);
      if (hit) return hit.id;
    }
    await new Promise((r) => setTimeout(r, 3_000));
  }
  return undefined;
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
 * T033-T035, T058a: the full US5 two-run sequence, within one harness
 * invocation (`/speckit-analyze` finding I1 — SC-001 still requires a single
 * command). `runOneInvestigation` is injected so this module doesn't
 * duplicate index.ts's scenario-materialize-and-investigate orchestration.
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
    await resolveIncident(accessToken, orgSlug, first.incidentId);

    const proposal = await waitForProposal(accessToken, orgSlug, first.incidentId, 60_000);
    if (!proposal) {
      throw new Error(
        `no memory.proposed event with a fact landed on incident ${first.incidentId} within 60s of resolution`,
      );
    }

    await acceptFirstFact(accessToken, orgSlug, first.incidentId, proposal.seq, proposal.fact.key);

    const written = await waitForWrittenEntry(accessToken, orgSlug, first.incidentId, 30_000);
    if (!written) {
      throw new Error(
        `accepting the proposal's fact "${proposal.fact.key}" did not produce a memory entry within 30s`,
      );
    }
    entryId = written;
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
  // the entry the accepted proposal produced (not merely that some citation
  // row exists for the tenant) — enforced by construction here (getCitations
  // is scoped to entryId).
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
