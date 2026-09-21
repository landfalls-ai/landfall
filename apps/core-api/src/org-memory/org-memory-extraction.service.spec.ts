// org-memory-extraction.service.spec.ts — feature 20260904-095747 (D6, T035),
// rewritten for specs/20260921-101054-war-room-chat-context (T052a, FR-028):
// the reactor over an in-memory timeline and a mocked repository, no
// containers. Since T052a this service no longer writes org memory directly
// — it appends `memory.proposed` (≤ 3 facts, `origin: 'resolution'`) on
// resolution, computed from the SAME `classifyClaims` fold as before: (1)
// only claims IN THE MAIN CONTEXT at close become facts (FR-017); (2) each
// fact's subject is derived from its claim's origin, never from statement
// words (FR-018); (3) the completion marker is per close, still guaranteeing
// AT MOST ONE `memory.proposed` per close.
//
// The admission composition is the real one (`projectClaims` / `classifyClaims`
// over real `claim.*` events built by @landfall/vetting's own builders); only
// I/O is faked.
import { ConflictException } from '@nestjs/common';
import type { TimelineEvent } from '@landfall/contracts';
import { admittedEvent, stagedEvent } from '@landfall/vetting';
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

interface ProposedFactAssertion {
  key: string;
  title: string;
  summary: string;
  subjectType: string;
  subjectKey: string;
  sourceClaimRefs: Array<{ seq: number }>;
}

interface Harness {
  service: OrgMemoryExtractionService;
  timeline: TimelineEvent[];
  deliver: () => Promise<void>;
  append: (type: string, payload: Record<string, unknown>) => number;
  proposedEvents: () => TimelineEvent[];
}

function harness(): Harness {
  const timeline: TimelineEvent[] = [];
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
  const service = new OrgMemoryExtractionService(config as never, bus as never, incidents as never, {} as never, admission as never);
  const deliver = async (): Promise<void> => {
    if (!handler) await service.onModuleInit();
    await handler!({ streamKey: `incident:${INCIDENT}`, type: 'status.changed', tenantId: TENANT, payload: { status: 'resolved' } });
  };
  const proposedEvents = (): TimelineEvent[] => timeline.filter((e) => e.type === 'memory.proposed');
  return { service, timeline, deliver, append, proposedEvents };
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

describe('OrgMemoryExtractionService.extract — proposes, never writes (T052a, FR-028)', () => {
  it('proposes ONLY the claims in the main context at close, each fact subjected from its origin, origin=resolution', async () => {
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

    const proposed = h.proposedEvents();
    expect(proposed).toHaveLength(1);
    const payload = proposed[0].payload as { facts: ProposedFactAssertion[]; origin: string };
    expect(payload.origin).toBe('resolution');
    expect(payload.facts).toHaveLength(2);
    for (const fact of payload.facts) {
      expect(fact).toMatchObject({ subjectType: 'service', subjectKey: 'checkout-api' });
    }
    expect(payload.facts.map((f) => f.sourceClaimRefs[0]!.seq).sort()).toEqual([c1, c2]);
    expect(payload.facts.map((f) => f.key)).toEqual(['f1', 'f2']);
    // the waiting claim is not on record under ANY label
    expect(JSON.stringify(payload)).not.toContain('WAITING-THEORY');
    // subject keys are never statement words
    expect(JSON.stringify(payload.facts.map((f) => f.subjectKey))).not.toMatch(/exhaustion|retries|caused/);
  });

  it('caps at 3 facts even when more than 3 claims are admitted', async () => {
    const h = harness();
    const finding = h.append('agent.finding', { text: 'x', resource: 'checkout-api' });
    for (let i = 0; i < 4; i++) {
      const c = stage(h, `checkout-api fact number ${i}`, [{ sourceType: 'finding', sourceSeq: finding, quote: 'x' }]);
      admit(h, c);
    }
    close(h);
    await h.deliver();

    const payload = h.proposedEvents()[0].payload as { facts: ProposedFactAssertion[] };
    expect(payload.facts).toHaveLength(3);
  });

  it('falls back to the incident as the subject when the claim cites nothing structured (AS5)', async () => {
    const h = harness();
    h.append('incident.opened', { title: 'declared by hand' });
    const c = stage(h, 'something we agreed on in chat', []);
    admit(h, c);
    close(h);
    await h.deliver();

    const payload = h.proposedEvents()[0].payload as { facts: ProposedFactAssertion[] };
    expect(payload.facts).toEqual([expect.objectContaining({ subjectType: 'other', subjectKey: `incident-${INCIDENT}` })]);
  });

  it('an incident where nothing entered the main context proposes nothing and still completes', async () => {
    const h = harness();
    const finding = h.append('agent.finding', { text: 'x', resource: 'svc' });
    stage(h, 'never corroborated', [{ sourceType: 'finding', sourceSeq: finding, quote: 'x' }]);
    close(h);
    await h.deliver();
    expect(h.proposedEvents()).toEqual([]);
    expect(h.timeline.some((e) => e.type === 'memory.extraction.completed')).toBe(true);
  });
});

describe('OrgMemoryExtractionService — the completion marker still guarantees at most one proposal per close', () => {
  it('a redelivery of the SAME close is a no-op: the marker is already there', async () => {
    const h = harness();
    const finding = h.append('agent.finding', { text: 'x', resource: 'checkout-api' });
    const c = stage(h, 'checkout-api pool exhaustion caused the 5xx', [{ sourceType: 'finding', sourceSeq: finding, quote: 'x' }]);
    admit(h, c);
    close(h);
    await h.deliver();
    expect(h.proposedEvents()).toHaveLength(1);

    await h.deliver(); // redelivered, nothing new on the timeline
    expect(h.proposedEvents()).toHaveLength(1);
    expect(h.timeline.filter((e) => e.type === 'memory.extraction.started')).toHaveLength(1);
  });

  it('a reopen-and-close RE-RUNS: a second, independent proposal is appended for the new close', async () => {
    const h = harness();
    const finding = h.append('agent.finding', { text: 'x', resource: 'checkout-api' });
    const c1 = stage(h, 'checkout-api pool exhaustion caused the 5xx', [{ sourceType: 'finding', sourceSeq: finding, quote: 'x' }]);
    admit(h, c1);
    const firstClose = close(h);
    await h.deliver();
    expect(h.proposedEvents()).toHaveLength(1);

    // reopened, a second claim about the same service admitted, closed again
    h.append('status.changed', { status: 'investigating' });
    const c2 = stage(h, 'checkout-api pool size was misconfigured after the deploy', [{ sourceType: 'finding', sourceSeq: finding, quote: 'x' }]);
    admit(h, c2);
    const secondClose = close(h);
    expect(secondClose).toBeGreaterThan(firstClose);
    await h.deliver();

    expect(h.proposedEvents()).toHaveLength(2);
    const secondPayload = h.proposedEvents()[1].payload as { facts: ProposedFactAssertion[] };
    // both admitted claims are IN the main context at the second close
    expect(secondPayload.facts.flatMap((f) => f.sourceClaimRefs.map((r) => r.seq)).sort()).toEqual([c1, c2]);
    const markers = h.timeline.filter((e) => e.type === 'memory.extraction.completed');
    expect(markers.map((m) => (m.payload as { closeSeq: number }).closeSeq)).toEqual([firstClose, secondClose]);
  });

  it('a second resolved transition with nothing new still re-proposes the same facts (no dedup against a prior proposal)', async () => {
    const h = harness();
    const finding = h.append('agent.finding', { text: 'x', resource: 'checkout-api' });
    const c = stage(h, 'checkout-api pool exhaustion caused the 5xx', [{ sourceType: 'finding', sourceSeq: finding, quote: 'x' }]);
    admit(h, c);
    close(h);
    await h.deliver();
    expect(h.proposedEvents()).toHaveLength(1);

    close(h); // a second `resolved` append, as the integration suite's idempotency case does
    await h.deliver();
    // a genuinely new close re-runs extraction and re-proposes — the OCC
    // marker's guarantee is "at most once PER close", not "ever".
    expect(h.proposedEvents()).toHaveLength(2);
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
    expect(h.proposedEvents()).toEqual([]);
  });
});
