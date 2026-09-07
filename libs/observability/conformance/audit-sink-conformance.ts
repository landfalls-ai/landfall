// audit-sink-conformance.ts — the AuditSink conformance battery (pluggable-core
// T115; contracts/phase-3-ports.md "AuditSink"; plugin-contract §5). One `it()`
// per required behavior. Runs against BOTH shipped sinks through two thin spec
// files: libs/observability/test/in-memory-audit-sink.conformance.spec.ts and
// core-api's test/integration/audit-sink-conformance.integration-spec.ts.
//
// Deliberately NOT re-exported from the lib barrel: it references Jest globals
// (`describe`/`it`/`expect`), which a production import must never pull in.
// Import from the concrete modules, never `../src/index.ts`.
//
// The port is `record` only (research.md R22), so the suite reads a sink's
// trail through the harness's `readChain` and walks it with the pure
// `verifyAuditEntries` — exactly what `verifyAuditChain` does over Postgres.
//
// Counts are BASELINE-RELATIVE (the CXI suite's own rule): a "fresh" tenant on
// a real backend is a real organization, and creating it may already have been
// audited under its own id. Every check reads the chain first and reasons
// about the rows this suite's own `record()` calls appended after that.
import type { AuditSink } from '../src/audit/audit-sink';
import { verifyAuditEntries, type AuditChainEntry } from '../src/audit/audit.verify';

export interface AuditSinkConformanceHarness {
  readonly sink: AuditSink;
  /** A tenant id this suite has not audited under yet — a NEW one per call.
   * For a sink with a real tenants table this must be a real tenant (FK + RLS). */
  freshTenant(): Promise<string> | string;
  /** The tenant's whole chain in append order: the rows `verifyAuditEntries` walks. */
  readChain(tenantId: string): Promise<AuditChainEntry[]> | AuditChainEntry[];
}

const ACTOR = '019fb74a-99e5-7c32-8ef5-3151b77c87c4';

export function runAuditSinkConformance(
  getHarness: () => Promise<AuditSinkConformanceHarness> | AuditSinkConformanceHarness,
): void {
  const harness = async (): Promise<AuditSinkConformanceHarness> => getHarness();

  async function recordN(h: AuditSinkConformanceHarness, tenantId: string, n: number, prefix = 'conformance.step'): Promise<void> {
    for (let i = 0; i < n; i += 1) {
      await h.sink.record({
        tenantId,
        actorType: 'human',
        actorId: ACTOR,
        action: `${prefix}.${i}`,
        targetType: 'incident',
        targetId: `inc-${i}`,
        outcome: i % 2 === 0 ? 'allowed' : 'denied',
        metadata: { step: i, nested: { b: 1, a: [i, 'x'] } },
      });
    }
  }

  /** The chain, plus the rows appended since `baseline`. */
  async function appended(h: AuditSinkConformanceHarness, tenantId: string, baseline: AuditChainEntry[]) {
    const all = await h.readChain(tenantId);
    return { all, added: all.slice(baseline.length) };
  }

  describe('AuditSink conformance', () => {
    it('declares a name and capabilities', async () => {
      const { sink } = await harness();
      expect(typeof sink.name).toBe('string');
      expect(sink.name.length).toBeGreaterThan(0);
      const caps = sink.capabilities();
      expect(typeof caps.hashChained).toBe('boolean');
      expect(typeof caps.verifiable).toBe('boolean');
    });

    it('record() resolves and returns nothing (the AuditService surface)', async () => {
      const h = await harness();
      const tenantId = await h.freshTenant();
      await expect(
        h.sink.record({ tenantId, actorType: 'system', actorId: 'conformance', action: 'conformance.noop', outcome: 'allowed' }),
      ).resolves.toBeUndefined();
    });

    it('entries carry actor, action, target, tenant and outcome exactly as recorded', async () => {
      const h = await harness();
      if (!h.sink.capabilities().verifiable) return; // declared, honestly, as not readable back
      const tenantId = await h.freshTenant();
      const before = await h.readChain(tenantId);
      const occurredAt = new Date('2026-09-07T10:00:00.000Z');
      await h.sink.record({
        tenantId,
        actorType: 'agent',
        actorId: 'beacon',
        action: 'conformance.fields',
        targetType: 'widget',
        targetId: 'w-1',
        outcome: 'denied',
        metadata: { reason: 'scope' },
        occurredAt,
      });
      const { added } = await appended(h, tenantId, before);
      expect(added).toHaveLength(1);
      expect(added[0]).toMatchObject({
        tenantId,
        actorType: 'agent',
        actorId: 'beacon',
        action: 'conformance.fields',
        targetType: 'widget',
        targetId: 'w-1',
        outcome: 'denied',
        metadata: { reason: 'scope' },
      });
      expect(added[0].occurredAt.toISOString()).toBe(occurredAt.toISOString());
      expect(typeof added[0].id).toBe('string');
    });

    it('the chain verifies after N records (each entry links to the previous hash)', async () => {
      const h = await harness();
      const caps = h.sink.capabilities();
      if (!caps.hashChained || !caps.verifiable) return;
      const tenantId = await h.freshTenant();
      const before = await h.readChain(tenantId);
      await recordN(h, tenantId, 5);
      const { all, added } = await appended(h, tenantId, before);
      expect(added).toHaveLength(5);
      expect(added[0].prevHash).toBe(before.length ? before[before.length - 1].entryHash : null);
      for (let i = 1; i < added.length; i += 1) expect(added[i].prevHash).toBe(added[i - 1].entryHash);
      expect(verifyAuditEntries(all)).toEqual({ ok: true });
    });

    it('a tampered copy fails verification at the altered entry', async () => {
      const h = await harness();
      const caps = h.sink.capabilities();
      if (!caps.hashChained || !caps.verifiable) return;
      const tenantId = await h.freshTenant();
      const before = await h.readChain(tenantId);
      await recordN(h, tenantId, 4);
      const { all } = await appended(h, tenantId, before);
      const at = before.length + 2;
      const tampered = all.map((r) => ({ ...r }));
      tampered[at].outcome = tampered[at].outcome === 'allowed' ? 'denied' : 'allowed';
      expect(verifyAuditEntries(tampered)).toEqual({ ok: false, brokenAtId: all[at].id });
      // The untouched read still verifies: tampering the copy did not reach the sink.
      expect(verifyAuditEntries(await h.readChain(tenantId))).toEqual({ ok: true });
    });

    it('deleting an interior entry breaks the chain at its successor', async () => {
      const h = await harness();
      const caps = h.sink.capabilities();
      if (!caps.hashChained || !caps.verifiable) return;
      const tenantId = await h.freshTenant();
      const before = await h.readChain(tenantId);
      await recordN(h, tenantId, 4);
      const { all } = await appended(h, tenantId, before);
      const at = before.length + 1;
      const without = [...all.slice(0, at), ...all.slice(at + 1)];
      expect(verifyAuditEntries(without)).toEqual({ ok: false, brokenAtId: all[at + 1].id });
    });

    it('two tenants keep independent chains', async () => {
      const h = await harness();
      const caps = h.sink.capabilities();
      if (!caps.hashChained || !caps.verifiable) return;
      const a = await h.freshTenant();
      const b = await h.freshTenant();
      const beforeA = await h.readChain(a);
      const beforeB = await h.readChain(b);
      await recordN(h, a, 2, 'a');
      await recordN(h, b, 3, 'b');
      await recordN(h, a, 1, 'a-again');
      const A = await appended(h, a, beforeA);
      const B = await appended(h, b, beforeB);
      expect(A.added).toHaveLength(3);
      expect(B.added).toHaveLength(3);
      expect(A.all.every((r) => r.tenantId === a)).toBe(true);
      expect(B.all.every((r) => r.tenantId === b)).toBe(true);
      expect(verifyAuditEntries(A.all)).toEqual({ ok: true });
      expect(verifyAuditEntries(B.all)).toEqual({ ok: true });
      expect(A.added[2].prevHash).toBe(A.added[1].entryHash); // not B's tail
    });
  });
}
