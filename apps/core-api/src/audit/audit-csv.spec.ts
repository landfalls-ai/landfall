import { AUDIT_CSV_COLUMNS, toCsv } from './audit-csv';

describe('toCsv (audit export, feature 20260904-091743)', () => {
  it('writes the header and one row per entry with RFC 4180 quoting', () => {
    const csv = toCsv([
      { occurredAt: '2026-09-04T09:00:00.000Z', actorType: 'human', actorId: 'u-1', actorDisplayName: 'Dana "Ops"', action: 'sso.configured', targetType: 'organization', targetId: 't-1', outcome: 'allowed', incidentId: undefined },
      { occurredAt: '2026-09-04T09:01:00.000Z', actorType: 'system', actorId: 'datadog', action: 'trigger.ingested', outcome: 'allowed', incidentId: 'inc, 1' },
    ]);
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe(AUDIT_CSV_COLUMNS.join(','));
    expect(lines[1]).toBe('2026-09-04T09:00:00.000Z,human,u-1,"Dana ""Ops""",sso.configured,organization,t-1,allowed,');
    expect(lines[2]).toBe('2026-09-04T09:01:00.000Z,system,datadog,,trigger.ingested,,,allowed,"inc, 1"');
    expect(lines[3]).toBe('');
  });

  it('is just the header for no rows', () => {
    expect(toCsv([])).toBe(`${AUDIT_CSV_COLUMNS.join(',')}\r\n`);
  });
});
