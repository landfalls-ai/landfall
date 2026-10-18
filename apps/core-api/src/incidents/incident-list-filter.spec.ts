import { ENDED_INCIDENT_STATUSES } from '@landfall/contracts';
import { incidentListWhere } from './incident-list-filter';

describe('incidentListWhere (specs/20261018-ui-overhaul, research R8)', () => {
  it('without filters is today\'s query: tenant, plus the cursor when given', () => {
    expect(incidentListWhere('t1', {})).toEqual({ tenantId: 't1' });
    expect(incidentListWhere('t1', { cursorNumber: 40 })).toEqual({ tenantId: 't1', number: { lt: 40 } });
    expect(incidentListWhere('t1', { status: 'all' })).toEqual({ tenantId: 't1' });
  });

  it('closed matches every ended status, ignoring case', () => {
    const where = incidentListWhere('t1', { status: 'closed' });
    const or = (where.AND as Array<{ OR: unknown[] }>)[0].OR;
    expect(or).toEqual(ENDED_INCIDENT_STATUSES.map((s) => ({ status: { equals: s, mode: 'insensitive' } })));
    expect(ENDED_INCIDENT_STATUSES).toEqual(['resolved', 'closed', 'mitigated', 'recovered', 'done', 'archived']);
  });

  it('open is a null status or none of the ended ones', () => {
    const where = incidentListWhere('t1', { status: 'open' });
    expect(where.AND).toEqual([
      {
        OR: [
          { status: null },
          { NOT: ENDED_INCIDENT_STATUSES.map((s) => ({ status: { equals: s, mode: 'insensitive' } })) },
        ],
      },
    ]);
  });

  it('q searches the title, and the number when it is all digits', () => {
    expect(incidentListWhere('t1', { q: '  checkout ' }).AND).toEqual([{ title: { contains: 'checkout', mode: 'insensitive' } }]);
    expect(incidentListWhere('t1', { q: '188' }).AND).toEqual([
      { OR: [{ title: { contains: '188', mode: 'insensitive' } }, { number: 188 }] },
    ]);
  });

  it('adds the number arm only when the digits fit the INT4 column', () => {
    const titleOnly = (q: string) => [{ title: { contains: q, mode: 'insensitive' } }];
    expect(incidentListWhere('t1', { q: '2147483647' }).AND).toEqual([
      { OR: [{ title: { contains: '2147483647', mode: 'insensitive' } }, { number: 2147483647 }] },
    ]);
    // one past INT4, 11 digits, and 20 digits (past Number.MAX_SAFE_INTEGER): title only
    for (const q of ['2147483648', '99999999999', '12345678901234567890']) {
      expect(incidentListWhere('t1', { q }).AND).toEqual(titleOnly(q));
    }
  });

  it('keeps the tenant predicate top-level and combines every filter with the cursor', () => {
    const where = incidentListWhere('t1', { cursorNumber: 12, status: 'closed', q: 'db' });
    expect(where.tenantId).toBe('t1');
    expect(where.number).toEqual({ lt: 12 });
    expect(where.AND).toHaveLength(2);
  });
});
