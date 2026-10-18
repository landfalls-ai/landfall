import { ROUTINE_AUDIT_TARGET_SUFFIXES, auditWhere } from './audit-query.service';

describe('auditWhere routine filter (specs/20261018-ui-overhaul, research R7)', () => {
  it('without routine keeps today\'s tenant-scoped query', () => {
    expect(auditWhere('t1', {})).toEqual({ tenantId: 't1' });
    expect(auditWhere('t1', { outcome: 'denied' })).toEqual({ tenantId: 't1', outcome: 'denied' });
  });

  it('routine=hide leaves out every routine path but keeps rows with no target and every denied row', () => {
    const where = auditWhere('t1', { routine: 'hide' });
    expect(where.tenantId).toBe('t1');
    expect(where.OR).toEqual([
      { targetId: null },
      { outcome: 'denied' },
      { NOT: ROUTINE_AUDIT_TARGET_SUFFIXES.map((suffix) => ({ targetId: { endsWith: suffix } })) },
    ]);
  });

  it('the denied carve-out is an alternative of the OR, so a refusal on a routine path stays and an allowed one goes', () => {
    // Evaluate the generated `where` against plain rows with a tiny interpreter of the three
    // shapes the filter uses, so the logic (not only the object shape) is pinned.
    const matches = (row: { targetId: string | null; outcome: 'allowed' | 'denied' }): boolean => {
      const alternatives = auditWhere('t1', { routine: 'hide' }).OR as Array<Record<string, unknown>>;
      return alternatives.some((alt) => {
        if ('targetId' in alt && alt['targetId'] === null) return row.targetId === null;
        if ('outcome' in alt) return row.outcome === alt['outcome'];
        const none = alt['NOT'] as Array<{ targetId: { endsWith: string } }>;
        return row.targetId !== null && none.every((n) => !row.targetId!.endsWith(n.targetId.endsWith));
      });
    };
    for (const suffix of ROUTINE_AUDIT_TARGET_SUFFIXES) {
      const targetId = `/o/acme/incidents/abc${suffix}`;
      expect(matches({ targetId, outcome: 'allowed' })).toBe(false);
      expect(matches({ targetId, outcome: 'denied' })).toBe(true);
    }
    expect(matches({ targetId: '/o/acme/incidents/abc/events', outcome: 'allowed' })).toBe(true);
    expect(matches({ targetId: null, outcome: 'allowed' })).toBe(true);
  });

  it('names the heartbeat, presence, poll, widget refresh (both routes) and monitor ping paths, and not token issuance', () => {
    for (const p of [
      '/edge/heartbeat',
      '/edge/presence/heartbeat',
      '/edge/presence/leave',
      '/widgets/data',
      '/widget-data',
      '/agents/v1/heartbeat',
      '/agents/v1/poll',
      '/oncall/schedule-resolution',
      '/ping',
    ]) {
      expect(ROUTINE_AUDIT_TARGET_SUFFIXES).toContain(p);
    }
    expect(ROUTINE_AUDIT_TARGET_SUFFIXES).toHaveLength(9);
    expect(ROUTINE_AUDIT_TARGET_SUFFIXES.some((s) => s.includes('token'))).toBe(false);
  });

  it('combines with the other filters', () => {
    const where = auditWhere('t1', { routine: 'hide', actorId: 'u1', outcome: 'allowed' });
    expect(where).toMatchObject({ tenantId: 't1', actorId: 'u1', outcome: 'allowed' });
    expect(where.OR).toHaveLength(3);
  });
});
