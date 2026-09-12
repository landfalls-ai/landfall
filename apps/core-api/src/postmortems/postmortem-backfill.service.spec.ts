// postmortem-backfill.service.spec.ts — specs/20260911-153730-org-signin-
// dashboard, T035. Orchestration only — the fold itself is covered by
// `incidents.service.postmortem-fold.spec.ts`; this pins that the backfill
// iterates every org, reuses `rebuildIncidentMetrics` unmodified, survives
// one tenant's failure, and respects `BACKGROUND_ROLES`.
import { PostmortemBackfillService } from './postmortem-backfill.service';

function build(opts: { runsReactors: boolean; orgs: Array<{ slug: string }> }) {
  const config = { runsBackgroundRole: jest.fn((role: string) => role === 'reactors' && opts.runsReactors) };
  const prisma = { organization: { findMany: jest.fn(async () => opts.orgs) } };
  const incidents = { rebuildIncidentMetrics: jest.fn(async (_slug: string) => 3) };
  const service = new PostmortemBackfillService(config as never, prisma as never, incidents as never);
  return { service, config, prisma, incidents };
}

describe('PostmortemBackfillService', () => {
  it('onModuleInit does nothing when this process does not run the reactors role', () => {
    const { service, incidents } = build({ runsReactors: false, orgs: [{ slug: 'acme' }] });
    service.onModuleInit();
    expect(incidents.rebuildIncidentMetrics).not.toHaveBeenCalled();
  });

  it('run() rebuilds metrics for every organization, reusing rebuildIncidentMetrics as-is', async () => {
    const { service, incidents } = build({
      runsReactors: true,
      orgs: [{ slug: 'acme' }, { slug: 'globex' }],
    });
    const results = await service.run();
    expect(incidents.rebuildIncidentMetrics).toHaveBeenCalledTimes(2);
    expect(incidents.rebuildIncidentMetrics).toHaveBeenNthCalledWith(1, 'acme');
    expect(incidents.rebuildIncidentMetrics).toHaveBeenNthCalledWith(2, 'globex');
    expect(results).toEqual([
      { slug: 'acme', rebuilt: 3 },
      { slug: 'globex', rebuilt: 3 },
    ]);
  });

  it("one organization's failure does not stop the others", async () => {
    const { service, incidents } = build({
      runsReactors: true,
      orgs: [{ slug: 'acme' }, { slug: 'broken' }, { slug: 'globex' }],
    });
    incidents.rebuildIncidentMetrics.mockImplementation(async (slug: string) => {
      if (slug === 'broken') throw new Error('boom');
      return 1;
    });
    const results = await service.run();
    expect(incidents.rebuildIncidentMetrics).toHaveBeenCalledTimes(3);
    expect(results.map((r) => r.slug)).toEqual(['acme', 'globex']);
  });
});
