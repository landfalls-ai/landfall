import { PROCESS_IMPACT_REPORTED, projectImpactReports } from '../src/impact-reports';

const ev = (payload: Record<string, unknown>, type = PROCESS_IMPACT_REPORTED) => ({ type, payload });

describe('projectImpactReports', () => {
  it('returns a standing report with the reporter name', () => {
    expect(projectImpactReports([ev({ processId: 'p1', reportedBy: 'u1', reportedByName: 'Dana Levi' })])).toEqual([
      { processId: 'p1', reportedBy: 'u1', reportedByName: 'Dana Levi', level: null },
    ]);
  });

  it('a withdrawal by the same member removes their report', () => {
    const r = projectImpactReports([
      ev({ processId: 'p1', reportedBy: 'u1', reportedByName: 'Dana' }),
      ev({ processId: 'p1', reportedBy: 'u1', reportedByName: 'Dana', withdrawn: true }),
    ]);
    expect(r).toEqual([]);
  });

  it('a withdrawal by someone else does not remove it', () => {
    const r = projectImpactReports([
      ev({ processId: 'p1', reportedBy: 'u1', reportedByName: 'Dana' }),
      ev({ processId: 'p1', reportedBy: 'u2', reportedByName: 'Eli', withdrawn: true }),
    ]);
    expect(r.map((x) => x.reportedBy)).toEqual(['u1']);
  });

  it('re-reporting after a withdrawal stands', () => {
    const r = projectImpactReports([
      ev({ processId: 'p1', reportedBy: 'u1', reportedByName: 'Dana' }),
      ev({ processId: 'p1', reportedBy: 'u1', reportedByName: 'Dana', withdrawn: true }),
      ev({ processId: 'p1', reportedBy: 'u1', reportedByName: 'Dana' }),
    ]);
    expect(r).toHaveLength(1);
  });

  it('ignores other event types and malformed payloads, and is ordered', () => {
    const r = projectImpactReports([
      ev({ processId: 'b', reportedBy: 'u1', reportedByName: 'X' }),
      ev({ processId: 'a', reportedBy: 'u1', reportedByName: 'X' }),
      ev({ processId: 'a' }),
      ev({ reportedBy: 'u1' }),
      { type: 'chat.message', payload: { processId: 'z', reportedBy: 'u9' } },
      { type: PROCESS_IMPACT_REPORTED },
    ]);
    expect(r.map((x) => x.processId)).toEqual(['a', 'b']);
  });

  it('falls back to a neutral name', () => {
    expect(projectImpactReports([ev({ processId: 'p', reportedBy: 'u' })])[0].reportedByName).toBe('a member');
  });
});
