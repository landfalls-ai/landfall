// org-memory-extraction.service.spec.ts — feature 20260904-095747 (D6, T035).
// The reactor over an in-memory timeline and a mocked repository, no
// containers: (1) only claims IN THE MAIN CONTEXT at close become candidates
// (FR-017); (2) each candidate's subject is derived from its claim's origin,
// never from statement words (FR-018); (3) the completion marker is per close,
// so a reopen-and-close re-runs and REVISES rather than duplicating, and a
// plain redelivery of the same close writes nothing.
//
// The admission composition is the real one (`projectClaims` / `classifyClaims`
// over real `claim.*` events built by @landfall/vetting's own builders); only
// I/O is faked.
import { ConflictException } from '@nestjs/common';
import type { TimelineEvent } from '@landfall/contracts';
import { admittedEvent, stagedEvent } from '@landfall/vetting';
import type { MemoryWrite, ExistingEntryForExtraction } from '@landfall/org-memory';
import { OrgMemoryExtractionService } from './org-memory-extraction.service';

jest.mock('@landfall/persistence', () => ({
  PrismaService: class {},
  orgByTenantId: jest.fn(async () => ({ slug: 'acme' })),
  withTenant: jest.fn(),
}));

const TENANT = '00000000-0000-7000-8000-000000000001';
const INCIDENT = '11111111-2222-4333-8444-555555555555';
const T0 = Date.parse('2026-09-04T10:00:00.000Z');
const at = (n: number): string => new Date(T0 + n * 1000).toISOString();
const DANA = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' as const };
const LEE = { humanActorId: 'u-lee', agentInstanceId: '', displayName: 'Lee SRE', kind: 'member' as const };

interface Harness {
  service: OrgMemoryExtractionService;
  timeline: TimelineEvent[];
  writes: MemoryWrite[];
  existing: ExistingEntryForExtraction[];
  deliver: () => Promise<void>;
  append: (type: string, payload: Record<string, unknown>) => number;
}

function harness(): Harness {
  const timeline: TimelineEvent[] = [];
  const writes: MemoryWrite[] = [];
  const existing: ExistingEntryForExtraction[] = [];
  const append = (type: string, payload: Record<string, unknown>): number => {
    const seq = timeline.length;
    timeline.push({ seq, type, actorType: 'human', actorId: 'u-dana', occurredAt: at(seq), payload } as TimelineEvent);
    return seq;
  };
  let handler: ((e: unknown) => Promise<void>) | undefined;
  const config = { runsBackgroundRole: () => true };
  const bus = { subscribe: jest.fn(async (_s: string, h: (e: unknown) => Promise<void>) => { handler = h; }) };
  const incidents = {
    getTimeline: jest.fn(async () => [...timeline]),
    appendSystemEvent: jest.fn(async (_slug: string, _id: string, ev: { type: string; expectedSeq: number; payload: Record<string, unknown> }) => {
      if (ev.expectedSeq !== timeline.length) throw new ConflictException('seq');
      timeline.push({ seq: ev.expectedSeq, type: ev.type, actorType: 'system', actorId: 'system:extraction', occurredAt: at(ev.expectedSeq), payload: ev.payload } as TimelineEvent);
    }),
  };
  const admission = { effectiveGate: jest.fn(async () => ({ gateEnabled: true, mode: 'on' })) };
  const repo = {
    listExistingForExtraction: jest.fn(async () => existing.map((e) => ({ ...e }))),
    applyWrite: jest.fn(async (_t: string, w: MemoryWrite) => { writes.push(w); }),
  };
  const service = new OrgMemoryExtractionService(config as never, bus as never, incidents as never, {} as never, admission as never, repo as never);
  const deliver = async (): Promise<void> => {
    if (!handler) await service.onModuleInit();
    await handler!({ streamKey: `incident:${INCIDENT}`, type: 'status.changed', tenantId: TENANT, payload: { status: 'resolved' } });
  };
  return { service, timeline, writes, existing, deliver, append };
}

function stage(h: Harness, statement: string, provenance: Array<{ sourceType: 'finding' | 'hypothesis' | 'telemetry' | 'chat'; sourceSeq: number; quote: string }>, actor = DANA): number {
  const b = stagedEvent({ claimClass: 'causal', statement, provenance, actor }, at(h.timeline.length));
  return h.append(b.type, b.payload);
}
function admit(h: Harness, claimSeq: number): void {
  const b = admittedEvent({ claimSeq, trigger: 'bar-met', actor: LEE }, at(h.timeline.length));
  h.append(b.type, b.payload);
}
function close(h: Harness): number {
  return h.append('status.changed', { status: 'resolved' });
}

describe('OrgMemoryExtractionService.extract — admitted only, real subjects (FR-017/FR-018)', () => {
  it('extracts ONLY the claims in the main context at close, each under the subject its origin names', async () => {
    const h = harness();
    h.append('incident.triggered', { source: 'datadog', title: 'CPU high on checkout', entity: { kind: 'service', id: 'checkout-api' } });
    const finding = h.append('agent.finding', { text: 'connection pool exhausted', resource: 'checkout-api' });
    const c1 = stage(h, 'checkout-api pool exhaustion caused the 5xx', [{ sourceType: 'finding', sourceSeq: finding, quote: 'pool exhausted' }]);
    admit(h, c1);
    const c2 = stage(h, 'checkout-api retries amplified the database load', [{ sourceType: 'finding', sourceSeq: finding, quote: 'pool exhausted' }]);
    admit(h, c2);
    stage(h, 'WAITING-THEORY the cache was the real cause', [{ sourceType: 'finding', sourceSeq: finding, quote: 'pool exhausted' }]); // never corroborated
    close(h);

    await h.deliver();

    expect(h.writes).toHaveLength(2);
    for (const w of h.writes) {
      expect(w.kind).toBe('create');
      expect(w).toMatchObject({ subjectType: 'service', subjectKey: 'checkout-api', confidence: 'established', sourceIncidentId: INCIDENT });
    }
    expect(h.writes.map((w) => w.sourceClaimRef.seq).sort()).toEqual([c1, c2]);
    // the waiting claim is not on record under ANY label
    expect(JSON.stringify(h.writes)).not.toContain('WAITING-THEORY');
    // subject keys are never statement words
    expect(JSON.stringify(h.writes.map((w) => (w as { subjectKey: string }).subjectKey))).not.toMatch(/exhaustion|retries|caused/);
    // the marker carries the close it ran for
    const completed = h.timeline.find((e) => e.type === 'memory.extraction.completed')!;
    expect(completed.payload).toMatchObject({ closeSeq: h.timeline.find((e) => e.type === 'status.changed')!.seq });
  });

  it('falls back to the incident as the subject when the claim cites nothing structured (AS5)', async () => {
    const h = harness();
    h.append('incident.opened', { title: 'declared by hand' });
    const c = stage(h, 'something we agreed on in chat', []);
    admit(h, c);
    close(h);
    await h.deliver();
    expect(h.writes).toEqual([expect.objectContaining({ kind: 'create', subjectType: 'other', subjectKey: `incident-${INCIDENT}` })]);
  });

  it('an incident where nothing entered the main context writes nothing and still completes', async () => {
    const h = harness();
    const finding = h.append('agent.finding', { text: 'x', resource: 'svc' });
    stage(h, 'never corroborated', [{ sourceType: 'finding', sourceSeq: finding, quote: 'x' }]);
    close(h);
    await h.deliver();
    expect(h.writes).toEqual([]);
    expect(h.timeline.some((e) => e.type === 'memory.extraction.completed')).toBe(true);
  });
});

describe('OrgMemoryExtractionService — the completion marker is per close (research R5)', () => {
  /** Mirror what the repository would now hold, so the second run sees the
   * first run's entries (with their source claims) as `existing`. */
  function persist(h: Harness): void {
    for (const w of h.writes) {
      if (w.kind !== 'create') continue;
      h.existing.push({
        id: `entry-${w.sourceClaimRef.seq}`,
        subjectType: w.subjectType,
        subjectKey: w.subjectKey,
        status: 'active',
        confidence: w.confidence,
        title: w.title,
        summary: w.summary,
        sourceClaimRefs: [w.sourceClaimRef],
        sourceIncidentIds: [w.sourceIncidentId],
      });
    }
    h.writes.length = 0;
  }

  it('a redelivery of the SAME close is a no-op: the marker is already there', async () => {
    const h = harness();
    const finding = h.append('agent.finding', { text: 'x', resource: 'checkout-api' });
    const c = stage(h, 'checkout-api pool exhaustion caused the 5xx', [{ sourceType: 'finding', sourceSeq: finding, quote: 'x' }]);
    admit(h, c);
    close(h);
    await h.deliver();
    expect(h.writes).toHaveLength(1);
    persist(h);

    await h.deliver(); // redelivered, nothing new on the timeline
    expect(h.writes).toEqual([]);
    expect(h.timeline.filter((e) => e.type === 'memory.extraction.started')).toHaveLength(1);
  });

  it('a reopen-and-close RE-RUNS: the new admitted claim revises the existing entry, unchanged entries are left alone, nothing duplicates', async () => {
    const h = harness();
    const finding = h.append('agent.finding', { text: 'x', resource: 'checkout-api' });
    const c1 = stage(h, 'checkout-api pool exhaustion caused the 5xx', [{ sourceType: 'finding', sourceSeq: finding, quote: 'x' }]);
    admit(h, c1);
    const firstClose = close(h);
    await h.deliver();
    expect(h.writes).toEqual([expect.objectContaining({ kind: 'create', sourceClaimRef: { incidentId: INCIDENT, seq: c1 } })]);
    persist(h);

    // reopened, a fuller claim about the same service admitted, closed again
    h.append('status.changed', { status: 'investigating' });
    const c2 = stage(h, 'checkout-api pool exhaustion caused the 5xx. Root cause: pool size misconfigured after the deploy.', [{ sourceType: 'finding', sourceSeq: finding, quote: 'x' }]);
    admit(h, c2);
    const secondClose = close(h);
    expect(secondClose).toBeGreaterThan(firstClose);
    await h.deliver();

    expect(h.writes).toEqual([
      expect.objectContaining({ kind: 'revise', entryId: `entry-${c1}`, sourceClaimRef: { incidentId: INCIDENT, seq: c2 } }),
    ]);
    const markers = h.timeline.filter((e) => e.type === 'memory.extraction.completed');
    expect(markers.map((m) => (m.payload as { closeSeq: number }).closeSeq)).toEqual([firstClose, secondClose]);
  });

  it('a second resolved transition with nothing new re-runs but proposes no write (the revision does not creep)', async () => {
    const h = harness();
    const finding = h.append('agent.finding', { text: 'x', resource: 'checkout-api' });
    const c = stage(h, 'checkout-api pool exhaustion caused the 5xx', [{ sourceType: 'finding', sourceSeq: finding, quote: 'x' }]);
    admit(h, c);
    close(h);
    await h.deliver();
    persist(h);

    close(h); // a second `resolved` append, as the integration suite's idempotency case does
    await h.deliver();
    expect(h.writes).toEqual([]);
  });

  it('a completion marker written before this feature (no closeSeq) still counts for the close it followed', async () => {
    const h = harness();
    const finding = h.append('agent.finding', { text: 'x', resource: 'checkout-api' });
    const c = stage(h, 'checkout-api pool exhaustion caused the 5xx', [{ sourceType: 'finding', sourceSeq: finding, quote: 'x' }]);
    admit(h, c);
    close(h);
    h.append('memory.extraction.started', { at: at(99) });
    h.append('memory.extraction.completed', { at: at(99) }); // legacy shape
    await h.deliver();
    expect(h.writes).toEqual([]);
  });
});
