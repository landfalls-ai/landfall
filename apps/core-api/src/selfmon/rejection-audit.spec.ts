// rejection-audit.spec.ts (T022/T017) — FR-009 without an amplifier.
//
// The property under test is FR-012's SECOND-ORDER BRAKE (research.md Decision
// 9.4), and it is the one that is easy to miss: a forged-request flood that
// emitted one audit row and one log line each would inflate CloudWatch Logs
// ingest and fire `landfall-*-log-ingest-daily` — the very alarm this feature
// ingests. A causal loop needing no legitimate alert at all, driven entirely by
// an unauthenticated attacker.
import { SelfMonRejectionAudit, MAX_BUCKETS } from './rejection-audit';

interface Recorded {
  action: string;
  metadata: Record<string, unknown>;
}

function makeAudit() {
  const entries: Recorded[] = [];
  const service = new SelfMonRejectionAudit({
    record: async (entry: { action: string; metadata?: unknown }) => {
      entries.push({
        action: entry.action,
        metadata: (entry.metadata ?? {}) as Record<string, unknown>,
      });
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any);
  return { service, entries };
}

describe('SelfMonRejectionAudit — cheap rejections are AGGREGATED', () => {
  it('emits ONE entry for a burst from the same (ip, reason)', async () => {
    const { service, entries } = makeAudit();
    for (let i = 0; i < 500; i += 1) {
      await service.record('malformed_body', '203.0.113.5');
    }
    expect(entries).toHaveLength(1);
    expect(entries[0].action).toBe('selfmon.rejected');
    expect(entries[0].metadata['count']).toBe(1);
  });

  it('carries { count, firstAt, lastAt } so probing stays visible as a PATTERN', async () => {
    const { service, entries } = makeAudit();
    await service.record('malformed_body', '203.0.113.5'); // flushes count 1
    await service.record('malformed_body', '203.0.113.5'); // accumulates
    await service.record('malformed_body', '203.0.113.5'); // accumulates
    expect(entries).toHaveLength(1);
    expect(entries[0].metadata).toMatchObject({
      reason: 'malformed_body',
      sourceIp: '203.0.113.5',
      count: 1,
    });
    expect(typeof entries[0].metadata['firstAt']).toBe('string');
    expect(typeof entries[0].metadata['lastAt']).toBe('string');
  });

  it('keeps DIFFERENT reasons and DIFFERENT IPs in separate buckets', async () => {
    const { service, entries } = makeAudit();
    await service.record('malformed_body', '203.0.113.5');
    await service.record('missing_header', '203.0.113.5');
    await service.record('malformed_body', '198.51.100.9');
    expect(entries).toHaveLength(3);
  });

  it('is bounded — a rotating-IP flood cannot grow the bucket map without limit', async () => {
    const { service } = makeAudit();
    for (let i = 0; i < MAX_BUCKETS + 500; i += 1) {
      await service.record('malformed_body', `10.0.${Math.floor(i / 256)}.${i % 256}`);
    }
    expect(service.bucketCount).toBeLessThanOrEqual(MAX_BUCKETS);
  });
});

describe('SelfMonRejectionAudit — signature rejections are INDIVIDUAL', () => {
  it.each([
    'cert_url_rejected',
    'cert_fetch_failed',
    'signature_invalid',
    'subscribe_url_rejected',
  ] as const)('never aggregates %s — each one means attempted forgery', async (reason) => {
    const { service, entries } = makeAudit();
    for (let i = 0; i < 5; i += 1) {
      await service.record(reason, '203.0.113.5');
    }
    expect(entries).toHaveLength(5);
    expect(entries.every((e) => e.action === 'selfmon.rejected.signature')).toBe(true);
  });

  it('records tenantId-free context, matching IngestTokenGuard\'s shape', async () => {
    const { service, entries } = makeAudit();
    await service.record('signature_invalid', '203.0.113.5', { messageType: 'Notification' });
    expect(entries[0].metadata).toMatchObject({
      reason: 'signature_invalid',
      sourceIp: '203.0.113.5',
      messageType: 'Notification',
    });
  });
});

describe('SelfMonRejectionAudit — an audit failure never breaks the response', () => {
  it('swallows an AuditService error rather than turning a 401 into a 500', async () => {
    const service = new SelfMonRejectionAudit({
      record: async () => {
        throw new Error('database is down');
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    await expect(service.record('signature_invalid', '203.0.113.5')).resolves.toBeUndefined();
  });
});
