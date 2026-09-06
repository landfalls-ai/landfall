// in-memory-audit-sink.conformance.spec.ts — runs the shared AuditSink
// conformance battery (../conformance/audit-sink-conformance.ts) against
// InMemoryAuditSink, plus the in-memory specifics and the resolver's rules.
import { randomUUID } from 'node:crypto';
import { InMemoryAuditSink } from '../src/audit/in-memory-audit-sink';
import { resolveAuditSink } from '../src/audit/resolve-audit-sink';
import { FanOutAuditSink } from '../src/audit/fan-out-audit-sink';
import { AuditService } from '../src/audit/audit.service';
import { verifyAuditEntries } from '../src/audit/audit.verify';
import { runAuditSinkConformance, type AuditSinkConformanceHarness } from '../conformance/audit-sink-conformance';

const sink = new InMemoryAuditSink();
const harness: AuditSinkConformanceHarness = {
  sink,
  freshTenant: () => randomUUID(),
  readChain: (tenantId) => sink.readChain(tenantId),
};

runAuditSinkConformance(() => harness);

describe('InMemoryAuditSink specifics', () => {
  it('refuses to construct under NODE_ENV=production', () => {
    expect(() => new InMemoryAuditSink({ nodeEnv: 'production' })).toThrow(/must never be used in production/);
    expect(() => new InMemoryAuditSink({ nodeEnv: 'test' })).not.toThrow();
  });

  it('keeps the platform chain (no tenant) separate and verifiable', async () => {
    const s = new InMemoryAuditSink();
    await s.record({ actorType: 'system', actorId: 'cron', action: 'platform.sweep', outcome: 'allowed' });
    await s.record({ tenantId: null, actorType: 'system', actorId: 'cron', action: 'platform.sweep', outcome: 'allowed' });
    await s.record({ tenantId: 't-1', actorType: 'system', actorId: 'cron', action: 'tenant.sweep', outcome: 'allowed' });
    const platform = s.readChain(null);
    expect(platform).toHaveLength(2);
    expect(platform.every((r) => r.tenantId === null)).toBe(true);
    expect(verifyAuditEntries(platform)).toEqual({ ok: true });
    expect(s.readChain('t-1')).toHaveLength(1);
    expect(s.entries()).toHaveLength(3);
    s.clear();
    expect(s.entries()).toHaveLength(0);
  });

  it('readChain returns copies: mutating the result does not tamper the sink', async () => {
    const s = new InMemoryAuditSink();
    await s.record({ tenantId: 't', actorType: 'human', actorId: 'u', action: 'a', outcome: 'allowed' });
    const rows = s.readChain('t');
    rows[0].action = 'tampered';
    expect(s.readChain('t')[0].action).toBe('a');
  });
});

describe('AuditService delegates to its sink', () => {
  it('record() is the sink\'s record(), and sinkName reports the sink', async () => {
    const s = new InMemoryAuditSink();
    const service = new AuditService(s);
    await service.record({ tenantId: 't', actorType: 'human', actorId: 'u', action: 'x', outcome: 'allowed' });
    expect(service.sinkName).toBe('memory');
    expect(s.readChain('t').map((r) => r.action)).toEqual(['x']);
  });
});

describe('resolveAuditSink', () => {
  const postgres = { name: 'postgres', capabilities: () => ({ hashChained: true, verifiable: true }), record: jest.fn(async () => undefined) };

  it('defaults to the provided Postgres sink with no fan-out', () => {
    const resolved = resolveAuditSink({ auditSink: { primary: 'postgres', fanout: [] } }, postgres as never);
    expect(resolved).toBe(postgres);
  });

  it('memory builds an InMemoryAuditSink', () => {
    expect(resolveAuditSink({ auditSink: { primary: 'memory', fanout: [] } }, null)).toBeInstanceOf(InMemoryAuditSink);
  });

  it('a non-empty fan-out wraps the primary in a FanOutAuditSink', () => {
    const resolved = resolveAuditSink({ auditSink: { primary: 'postgres', fanout: ['memory'] } }, postgres as never);
    expect(resolved).toBeInstanceOf(FanOutAuditSink);
    expect(resolved.name).toBe('fan-out(postgres+memory)');
    expect((resolved as FanOutAuditSink).primary).toBe(postgres);
  });

  it('an unknown primary or fan-out entry fails naming the variable', () => {
    expect(() => resolveAuditSink({ auditSink: { primary: 'kafka', fanout: [] } }, postgres as never)).toThrow(/AUDIT_SINK="kafka"/);
    expect(() => resolveAuditSink({ auditSink: { primary: 'postgres', fanout: ['kafka'] } }, postgres as never)).toThrow(/AUDIT_SINK_FANOUT entry "kafka"/);
  });

  it('postgres without a Postgres sink is an AuditSinkUnavailableError', () => {
    expect(() => resolveAuditSink({ auditSink: { primary: 'postgres', fanout: [] } }, null)).toThrow(/audit sink "postgres" unavailable/);
  });
});
