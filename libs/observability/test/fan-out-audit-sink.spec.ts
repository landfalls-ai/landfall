// fan-out-audit-sink.spec.ts — FanOutAuditSink (pluggable-core T114/T115, spec
// US5 scenario 4): the primary's result is returned, every sink receives the
// entry, and a failing secondary is logged, never thrown.
import { Logger } from '@nestjs/common';
import type { AuditEntryInput, AuditSink } from '../src/audit/audit-sink';
import { FanOutAuditSink } from '../src/audit/fan-out-audit-sink';
import { InMemoryAuditSink } from '../src/audit/in-memory-audit-sink';

const entry: AuditEntryInput = { tenantId: 't-1', actorType: 'human', actorId: 'u-1', action: 'fan.out', outcome: 'allowed' };

function recording(name: string, fail?: Error): AuditSink & { received: AuditEntryInput[] } {
  const received: AuditEntryInput[] = [];
  return {
    name,
    received,
    capabilities: () => ({ hashChained: false, verifiable: false }),
    async record(e) {
      received.push(e);
      if (fail) throw fail;
    },
  };
}

describe('FanOutAuditSink', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => warn.mockRestore());

  it('names itself after every member and reports the primary\'s capabilities', () => {
    const primary = new InMemoryAuditSink();
    const fan = new FanOutAuditSink(primary, [recording('a'), recording('b')]);
    expect(fan.name).toBe('fan-out(memory+a+b)');
    expect(fan.capabilities()).toEqual({ hashChained: true, verifiable: true });
  });

  it('every sink receives the entry and the primary\'s result is returned', async () => {
    const primary = new InMemoryAuditSink();
    const a = recording('a');
    const b = recording('b');
    const fan = new FanOutAuditSink(primary, [a, b]);
    await expect(fan.record(entry)).resolves.toBeUndefined();
    expect(primary.readChain('t-1')).toHaveLength(1);
    expect(a.received).toEqual([entry]);
    expect(b.received).toEqual([entry]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('a secondary failure is logged, not thrown, and the other secondaries still receive the entry', async () => {
    const primary = new InMemoryAuditSink();
    const broken = recording('broken', new Error('disk full'));
    const fine = recording('fine');
    const fan = new FanOutAuditSink(primary, [broken, fine]);
    await expect(fan.record(entry)).resolves.toBeUndefined();
    expect(fine.received).toEqual([entry]);
    expect(primary.readChain('t-1')).toHaveLength(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('secondary audit sink "broken" failed');
    expect(String(warn.mock.calls[0][0])).toContain('disk full');
  });

  it('a primary failure IS thrown and no secondary is written', async () => {
    const primary = recording('primary', new Error('primary down'));
    const secondary = recording('secondary');
    const fan = new FanOutAuditSink(primary, [secondary]);
    await expect(fan.record(entry)).rejects.toThrow('primary down');
    expect(secondary.received).toEqual([]);
  });
});
