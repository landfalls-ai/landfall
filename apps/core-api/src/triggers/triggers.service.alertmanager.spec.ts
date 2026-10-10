// triggers.service.alertmanager.spec.ts — M2 regression (senior design review, specs/20260910-
// 222116-maintenance-suppression-windows, epic #201).
//
// THE BUG THIS PINS: `ingestAlertmanager` unconditionally returned `outcome: 'opened'` after
// calling the private `ingest()` core, regardless of what `ingest()` actually decided — a
// suppressed call would have reported `outcome: 'opened'` with an empty `incidentId` and a
// malformed `workspaceUrl` ending `/incidents/`. The fix branches on the real outcome.
import { TriggersService } from './triggers.service';
import type { NormalizedTrigger } from './triggers.types';
import type { TriggerOrg } from './ingest-token.guard';
import type { ExternalTriggerRef } from '@landfall/contracts';

const ORG: TriggerOrg = { id: '99999999-9999-7999-8999-999999999999', slug: 'acme' };
const EXTERNAL_REF: ExternalTriggerRef = { system: 'alertmanager', id: 'groupkey-1', deliveryId: 'groupkey-1:fingerprint-1' };

function normalized(): NormalizedTrigger {
  return {
    source: 'alertmanager',
    title: 'OtelCollectorDown',
    occurredAt: '2026-09-11T00:00:00.000Z',
    entityHints: ['service:otel-collector'],
    severityHints: { priority: 'critical' },
    rawSummary: 'OpenTelemetry Collector is not being scraped successfully',
    rawPayload: {},
  } as NormalizedTrigger;
}

function build() {
  const config = { webBaseUrl: 'https://app.test', diagnosisAutostart: false };
  const service = new TriggersService({} as never, {} as never, {} as never, config as never, {} as never, {} as never);
  jest.spyOn(service as unknown as { findAlertmanagerIncidentByGroupKey: () => Promise<string | null> }, 'findAlertmanagerIncidentByGroupKey').mockResolvedValue(null);
  return { service };
}

describe('TriggersService.ingestAlertmanager — M2 regression', () => {
  it('reports "opened" when the underlying ingest() call opens a new incident', async () => {
    const { service } = build();
    jest.spyOn(service as unknown as { ingest: (...a: unknown[]) => Promise<unknown> }, 'ingest').mockResolvedValue({
      outcome: 'opened', incidentId: 'inc-1', workspaceUrl: 'https://app.test/o/acme/incidents/inc-1',
    });
    const result = await service.ingestAlertmanager(normalized(), ORG, 'groupkey-1', EXTERNAL_REF);
    expect(result).toEqual({ outcome: 'opened', incidentId: 'inc-1', workspaceUrl: 'https://app.test/o/acme/incidents/inc-1' });
  });

  it('reports "suppressed" — never "opened" — when the underlying ingest() call is suppressed by a maintenance window', async () => {
    const { service } = build();
    jest.spyOn(service as unknown as { ingest: (...a: unknown[]) => Promise<unknown> }, 'ingest').mockResolvedValue({
      outcome: 'suppressed', incidentId: '', workspaceUrl: '',
    });
    const result = await service.ingestAlertmanager(normalized(), ORG, 'groupkey-1', EXTERNAL_REF);
    expect(result).toEqual({ outcome: 'suppressed', incidentId: '', workspaceUrl: '' });
    expect(result.outcome).not.toBe('opened');
  });
});

// A person closing a room ends it: the same alert firing again later opens a new room instead of
// attaching to the one from last week (the rule decideForExternalRef already applies to every
// other automated source). Exercises the real lookup against a recording stand-in for the
// transaction, since the rule lives in the SQL.
describe('TriggersService.ingestAlertmanager — attach lookup', () => {
  function withRecordedLookup(rows: Array<{ incident_id: string }>) {
    const queries: Array<{ sql: string; values: unknown[] }> = [];
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(0),
      $queryRaw: jest.fn().mockImplementation((q: { sql: string; values: unknown[] }) => {
        queries.push({ sql: q.sql, values: q.values });
        return Promise.resolve(rows);
      }),
    };
    const prisma = { $transaction: (fn: (t: typeof tx) => Promise<unknown>) => fn(tx) };
    const config = { webBaseUrl: 'https://app.test', diagnosisAutostart: false };
    const service = new TriggersService({} as never, prisma as never, {} as never, config as never, {} as never, {} as never);
    return { service, queries };
  }

  it('only attaches to a room that has not been resolved, closed or archived', async () => {
    const { service, queries } = withRecordedLookup([{ incident_id: 'inc-open' }]);
    const result = await service.ingestAlertmanager(normalized(), ORG, 'groupkey-1', EXTERNAL_REF);
    expect(result).toMatchObject({ outcome: 'attached', incidentId: 'inc-open' });
    const lookup = queries.find((q) => q.sql.includes("'alertmanager'"));
    expect(lookup?.sql).toContain('JOIN incidents i ON i.id = e.incident_id');
    expect(lookup?.sql).toMatch(/lower\(i\.status\) NOT IN/);
    expect(lookup?.values).toEqual(expect.arrayContaining(['archived', 'resolved', 'closed']));
  });
});
