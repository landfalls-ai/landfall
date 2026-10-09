// checks/org-memory.ts — User Story 5 (feature 119, T033-T035): contribute an
// org-memory entry after a first investigation, then run a SECOND
// investigation of the SAME scenario in the SAME org (data-model.md's
// Run.orgSlug reuse) and verify a real citation via the real API.
//
// specs/20261002-second-brain-learning-cycle: memory is learned without an
// accept step. Between 2026-09-21 and that feature this sequence waited for a
// `memory.proposed` event and accepted its first fact as a person would. The
// product no longer proposes: resolving the incident runs the learning pass,
// which writes what the incident taught and appends ONE `memory.learned` row
// naming the entries. So this sequence now resolves the first incident, waits
// for `memory.learned`, takes the entry of its first lesson, and then runs the
// second investigation and checks its citation exactly as before.
//
// A citation of the second incident can now come from two places: Beacon's
// `query_org_memory` call matching the entry (the original meaning of this
// check), or the belief being offered when the second room opened
// (`related.suggested.beliefs`, recorded as `room-open`). Either one is the
// brain's lesson reaching the next incident, which is what the check is for.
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

interface LearnedLesson {
  entryId: string;
  title: string;
  lens: string;
  outcome: string;
}

interface MemoryEntrySummary {
  id: string;
  subjectKey: string;
  sourceIncidentIds?: string[];
}

/** The first `memory.learned` event that names at least one lesson, and that
 * lesson. Pure over an already-fetched timeline, same shape as
 * `run-progress.ts`'s `firstStepInsideRun`. */
export function firstLearnedLesson(timeline: TimelineEvent[]): { seq: number; lesson: LearnedLesson } | undefined {
  const learned = timeline.find((e) => {
    if (e.type !== 'memory.learned') return false;
    const lessons = (e.payload as { lessons?: unknown[] } | undefined)?.lessons;
    return Array.isArray(lessons) && lessons.length > 0;
  });
  if (!learned || typeof learned.seq !== 'number') return undefined;
  const lessons = (learned.payload as { lessons: LearnedLesson[] }).lessons;
  return { seq: learned.seq, lesson: lessons[0] };
}

/** The entry whose `sourceIncidentIds` names `incidentId`. Pure over an
 * already-fetched entry list. */
export function findWrittenEntry(entries: MemoryEntrySummary[], incidentId: string): MemoryEntrySummary | undefined {
  return entries.find((e) => (e.sourceIncidentIds ?? []).includes(incidentId));
}

/** Resolve the incident — `status.changed { status: 'resolved' }` — which is
 * `OrgMemoryExtractionService`'s own trigger for the learning pass (it reacts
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

/** Wait for the `memory.learned` row the learning pass appends, asynchronously,
 * off the `status.changed` this sequence just posted. The deadline has to
 * cover the pass's one model turn (up to two minutes, then the fallback). */
async function waitForLearned(
  accessToken: string,
  orgSlug: string,
  incidentId: string,
  deadlineMs: number,
): Promise<{ seq: number; lesson: LearnedLesson } | undefined> {
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    const timeline = await getTimeline(accessToken, orgSlug, incidentId);
    const found = firstLearnedLesson(timeline);
    if (found) return found;
    await new Promise((r) => setTimeout(r, 3_000));
  }
  return undefined;
}

/** The entry the learning pass wrote, found by `sourceIncidentIds` naming the
 * incident, for the case where the `memory.learned` row named a lesson whose
 * entry cannot be read back. Polled via the same admin listing the Grandbo
 * explorer reads. */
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
 * T033-T035: the full US5 two-run sequence, within one harness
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

    const learned = await waitForLearned(accessToken, orgSlug, first.incidentId, 180_000);
    if (!learned) {
      throw new Error(
        `no memory.learned event with a lesson landed on incident ${first.incidentId} within 180s of resolution`,
      );
    }

    // The row names the entry; the listing confirms it is really there.
    const written = await waitForWrittenEntry(accessToken, orgSlug, first.incidentId, 30_000);
    if (!written) {
      throw new Error(`memory.learned named lesson "${learned.lesson.title}" but no memory entry rests on incident ${first.incidentId}`);
    }
    entryId = learned.lesson.entryId || written;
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
  // the entry the learning pass produced (not merely that some citation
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
