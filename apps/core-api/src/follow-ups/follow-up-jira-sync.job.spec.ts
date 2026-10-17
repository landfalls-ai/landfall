// follow-up-jira-sync.job.spec.ts: specs/20261017-120818-jira-follow-ups (T016).
import { FollowUpJiraSyncJob, FOLLOW_UP_SYNC_MAX_ROWS } from './follow-up-jira-sync.job';

const TENANT = '0192a1b2-0000-7000-8000-0000000000aa';
const OTHER = '0192a1b2-0000-7000-8000-0000000000bb';

type Row = {
  incidentId: string;
  followUpId: string;
  issueKey: string | null;
  status: string;
  externalCategory: string | null;
  externalStatusName: string | null;
  externalUnavailable: string | null;
  pushPendingSince: Date | null;
};

const row = (over: Partial<Row>): Row => ({
  incidentId: 'inc-1',
  followUpId: 'fu-1',
  issueKey: 'OPS-1',
  status: 'open',
  externalCategory: null,
  externalStatusName: null,
  externalUnavailable: null,
  pushPendingSince: null,
  ...over,
});

function build(rows: Row[], statuses: Record<string, unknown>, opts: { tenants?: string[]; discoveryThrows?: boolean; connected?: boolean } = {}) {
  const findMany = jest.fn(async () => rows);
  const tx = { $executeRaw: jest.fn(), organization: { findUnique: jest.fn(async () => ({ slug: 'acme' })) }, incidentFollowUp: { findMany } };
  const prisma = {
    $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    $queryRaw: jest.fn(async () => {
      if (opts.discoveryThrows) throw new Error('function landfall_list_follow_up_sync_tenant_ids() does not exist');
      return (opts.tenants ?? [TENANT]).map((tenant_id) => ({ tenant_id }));
    }),
  };
  const getIssueStatus = jest.fn(async (key: string) => statuses[key] ?? { ok: false, error: 'boom' });
  const integrations = {
    jiraConnectionFor: jest.fn(async () => (opts.connected === false ? { ok: false, reason: 'not-configured' } : { ok: true, client: { getIssueStatus }, siteUrl: 'https://x', projectKey: 'OPS', writeEnabled: false })),
  };
  const followUps = {
    recordExternalStatus: jest.fn().mockResolvedValue(true),
    recordExternalUnavailable: jest.fn().mockResolvedValue(true),
    reconcilePendingPush: jest.fn().mockResolvedValue(undefined),
    touchCheckedAt: jest.fn().mockResolvedValue(undefined),
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const job = new FollowUpJiraSyncJob(prisma as any, integrations as any, followUps as any);
  return { job, prisma, followUps, getIssueStatus, findMany, integrations };
}

const ok = (statusName: string, statusCategory: string) => ({ ok: true, statusName, statusCategory });

describe('FollowUpJiraSyncJob', () => {
  it('is a 10-minute sweeps job', () => {
    const { job } = build([], {});
    expect(job).toMatchObject({ name: 'follow-up-jira-sync', cron: '*/10 * * * *', ownedBy: 'sweeps' });
  });

  it('tolerates a missing tenant-discovery function', async () => {
    const { job, findMany } = build([row({})], {}, { discoveryThrows: true });
    await expect(job.run()).resolves.toBeUndefined();
    expect(findMany).not.toHaveBeenCalled();
  });

  it('reads with an explicit tenant filter and the row cap', async () => {
    const { job, findMany } = build([], {});
    await job.processTenant(TENANT);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ tenantId: TENANT }), take: FOLLOW_UP_SYNC_MAX_ROWS }));
  });

  it('records a changed status; an unchanged one only refreshes the checked time', async () => {
    const { job, followUps } = build(
      [
        row({ followUpId: 'a', issueKey: 'OPS-1', externalCategory: 'new', externalStatusName: 'To Do' }),
        row({ followUpId: 'b', issueKey: 'OPS-2', externalCategory: 'indeterminate', externalStatusName: 'In Progress' }),
      ],
      { 'OPS-1': ok('Done', 'done'), 'OPS-2': ok('In Progress', 'indeterminate') },
    );
    const now = new Date('2026-10-17T12:00:00Z');
    await job.processTenant(TENANT, now);
    expect(followUps.recordExternalStatus).toHaveBeenCalledTimes(1);
    expect(followUps.recordExternalStatus).toHaveBeenCalledWith('acme', 'inc-1', 'a', { issueKey: 'OPS-1', statusName: 'Done', statusCategory: 'done', checkedAt: now.toISOString() });
    expect(followUps.touchCheckedAt).toHaveBeenCalledWith(TENANT, 'b', now);
  });

  it('marks 404, 403 and 401 unavailable once per transition; skips a 5xx', async () => {
    const { job, followUps } = build(
      [
        row({ followUpId: 'a', issueKey: 'OPS-1' }),
        row({ followUpId: 'b', issueKey: 'OPS-2', externalUnavailable: 'forbidden' }),
        row({ followUpId: 'c', issueKey: 'OPS-3' }),
        row({ followUpId: 'd', issueKey: 'OPS-4' }),
      ],
      {
        'OPS-1': { ok: false, httpStatus: 404, error: 'x' },
        'OPS-2': { ok: false, httpStatus: 403, error: 'x' },
        'OPS-3': { ok: false, httpStatus: 401, error: 'x' },
        'OPS-4': { ok: false, httpStatus: 503, error: 'x' },
      },
    );
    await job.processTenant(TENANT);
    expect(followUps.recordExternalUnavailable.mock.calls.map((c) => [c[2], c[3].reason])).toEqual([
      ['a', 'not-found'],
      ['c', 'unauthorized'],
    ]);
    expect(followUps.recordExternalStatus).not.toHaveBeenCalled();
  });

  it('stops the tenant for this tick on a 429', async () => {
    const { job, getIssueStatus } = build(
      [row({ followUpId: 'a', issueKey: 'OPS-1' }), row({ followUpId: 'b', issueKey: 'OPS-2' })],
      { 'OPS-1': { ok: false, httpStatus: 429, retryAfterSeconds: 30, error: 'x' }, 'OPS-2': ok('Done', 'done') },
    );
    await job.processTenant(TENANT);
    expect(getIssueStatus).toHaveBeenCalledTimes(1);
  });

  it('reconciles unsettled pushes and never creates anything', async () => {
    const { job, followUps, integrations } = build([row({ followUpId: 'p', issueKey: null, pushPendingSince: new Date() })], {});
    await job.processTenant(TENANT);
    expect(followUps.reconcilePendingPush).toHaveBeenCalledWith('acme', 'inc-1', 'p', expect.any(Date));
    expect(integrations.jiraConnectionFor).not.toHaveBeenCalled();
  });

  it('one tenant failing does not stop the next', async () => {
    const { job, followUps, integrations } = build([row({ issueKey: 'OPS-1' })], { 'OPS-1': ok('Done', 'done') }, { tenants: [OTHER, TENANT] });
    integrations.jiraConnectionFor.mockRejectedValueOnce(new Error('secrets outage'));
    await job.run();
    expect(followUps.recordExternalStatus).toHaveBeenCalledTimes(1);
  });

  it('a tenant whose Jira is no longer connected is skipped', async () => {
    const { job, getIssueStatus } = build([row({})], {}, { connected: false });
    await job.processTenant(TENANT);
    expect(getIssueStatus).not.toHaveBeenCalled();
  });
});
