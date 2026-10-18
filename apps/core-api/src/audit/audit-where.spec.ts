import { ROUTINE_AUDIT_TARGET_SUFFIXES, auditWhere } from './audit-query.service';

describe('auditWhere routine filter (specs/20261018-ui-overhaul, research R7)', () => {
  it('without routine keeps today\'s tenant-scoped query', () => {
    expect(auditWhere('t1', {})).toEqual({ tenantId: 't1' });
    expect(auditWhere('t1', { outcome: 'denied' })).toEqual({ tenantId: 't1', outcome: 'denied' });
  });

  it('routine=hide leaves out every routine path but keeps rows with no target', () => {
    const where = auditWhere('t1', { routine: 'hide' });
    expect(where.tenantId).toBe('t1');
    expect(where.OR).toEqual([
      { targetId: null },
      { NOT: ROUTINE_AUDIT_TARGET_SUFFIXES.map((suffix) => ({ targetId: { endsWith: suffix } })) },
    ]);
  });

  it('names the heartbeat, presence, poll, widget refresh and monitor ping paths, and not token issuance', () => {
    for (const p of [
      '/edge/heartbeat',
      '/edge/presence/heartbeat',
      '/edge/presence/leave',
      '/widgets/data',
      '/agents/v1/heartbeat',
      '/agents/v1/poll',
      '/oncall/schedule-resolution',
      '/ping',
    ]) {
      expect(ROUTINE_AUDIT_TARGET_SUFFIXES).toContain(p);
    }
    expect(ROUTINE_AUDIT_TARGET_SUFFIXES).toHaveLength(8);
    expect(ROUTINE_AUDIT_TARGET_SUFFIXES.some((s) => s.includes('token'))).toBe(false);
  });

  it('combines with the other filters', () => {
    const where = auditWhere('t1', { routine: 'hide', actorId: 'u1', outcome: 'allowed' });
    expect(where).toMatchObject({ tenantId: 't1', actorId: 'u1', outcome: 'allowed' });
    expect(where.OR).toHaveLength(2);
  });
});
