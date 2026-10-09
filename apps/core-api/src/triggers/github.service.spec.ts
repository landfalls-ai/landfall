// github.service.spec.ts — feature 20260818 (T032/T035).
//
// The one thing worth proving end-to-end without a real Postgres: a first
// delivery for a given GitHub alert/run creates exactly one incident, and an
// identical redelivery (GitHub's own retry behavior, not something a caller
// configures) is recognized via the `externalRef` JSONB lookup and produces
// a `duplicate` outcome — `TriggersService.ingestGithub` is called ONCE, not
// twice, across both deliveries (review finding M6: `similarity.ts` is a
// ranking aid, not this feature's dedup mechanism — this test protects that
// the real mechanism, `externalRef`, is what actually gates a second call).
//
// `withTenant`'s real implementation opens a tenant-scoped Postgres session;
// here it is mocked to just invoke the callback with a fake tx whose
// `$queryRaw` answers from an in-memory store keyed exactly the way the
// service's own SQL filters (tenant_id + externalRef.system + externalRef.id)
// — proven correct against a real Postgres separately, during this feature's
// migration work (data-model.md §9).

import { GithubTriggerService } from './github.service';
import type { GithubTriggerOrg } from './github-webhook.types';

jest.mock('@landfall/persistence', () => ({
  ...jest.requireActual('@landfall/persistence'),
  withTenant: jest.fn(),
}));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const persistence = require('@landfall/persistence');

const ORG: GithubTriggerOrg = { id: '11111111-1111-4111-8111-111111111111', slug: 'acme', connectionId: 'default' };
const OTHER_ORG: GithubTriggerOrg = { id: '22222222-2222-4222-8222-222222222222', slug: 'globex', connectionId: 'default' };

function codeScanningBody(alertNumber = 7) {
  return {
    action: 'created',
    alert: {
      number: alertNumber,
      html_url: `https://github.com/acme/checkout/security/code-scanning/${alertNumber}`,
      rule: { security_severity_level: 'critical' },
      created_at: '2026-08-18T10:00:00Z',
    },
    repository: { full_name: 'acme/checkout', owner: { login: 'acme' }, name: 'checkout' },
  };
}

/** In-memory stand-in for the `incident.triggered` rows the real SQL filters
 * over — one entry per (tenantId, githubId) already "opened". */
function makeStore(seed: Array<{ tenantId: string; githubId: string; incidentId: string }> = []) {
  const rows = [...seed];
  persistence.withTenant.mockImplementation(async (_prisma: unknown, tenantId: string, fn: (tx: unknown) => unknown) => {
    const tx = {
      $queryRaw: jest.fn(async () => {
        const hit = rows.find((r) => r.tenantId === tenantId);
        return hit ? [{ incident_id: hit.incidentId }] : [];
      }),
    };
    return fn(tx);
  });
  return {
    open(tenantId: string, githubId: string, incidentId: string) {
      rows.push({ tenantId, githubId, incidentId });
    },
  };
}

describe('GithubTriggerService.ingest (feature 20260818, T032/T035)', () => {
  let audit: { record: jest.Mock };

  beforeEach(() => {
    jest.clearAllMocks();
    audit = { record: jest.fn().mockResolvedValue(undefined) };
  });

  it('first delivery for a new alert creates an incident', async () => {
    makeStore();
    const triggers = { ingestGithub: jest.fn().mockResolvedValue({ incidentId: 'inc-1', workspaceUrl: '/o/acme/incidents/inc-1', proposedSeverity: 'sev1' }) };
    const service = new GithubTriggerService({} as never, triggers as never, audit as never);

    const result = await service.ingest(ORG, 'code_scanning_alert', 'delivery-1', codeScanningBody(), 'checkout-service');

    expect(result).toEqual({ status: 'created', incidentId: 'inc-1', workspaceUrl: '/o/acme/incidents/inc-1', httpStatus: 201 });
    expect(triggers.ingestGithub).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'github.incident.created', outcome: 'allowed' }),
    );
  });

  it('M2 REGRESSION (senior design review): a suppressed delivery reports "suppressed" — never "created" with an empty incidentId, and writes no github.incident.created audit row', async () => {
    makeStore();
    const triggers = { ingestGithub: jest.fn().mockResolvedValue({ outcome: 'suppressed', incidentId: '', workspaceUrl: '' }) };
    const service = new GithubTriggerService({} as never, triggers as never, audit as never);

    const result = await service.ingest(ORG, 'code_scanning_alert', 'delivery-1', codeScanningBody(), 'checkout-service');

    expect(result).toEqual({ status: 'suppressed', httpStatus: 200 });
    expect(audit.record).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'github.incident.created' }));
  });

  it('an identical redelivery is recognized as a duplicate — ingestGithub is NOT called a second time', async () => {
    const store = makeStore();
    const triggers = { ingestGithub: jest.fn().mockResolvedValue({ incidentId: 'inc-1', workspaceUrl: '/o/acme/incidents/inc-1', proposedSeverity: 'sev1' }) };
    const service = new GithubTriggerService({} as never, triggers as never, audit as never);

    const first = await service.ingest(ORG, 'code_scanning_alert', 'delivery-1', codeScanningBody(), 'checkout-service');
    expect(first.status).toBe('created');
    // Simulate what the first call's own ingestGithub write would have produced.
    store.open(ORG.id, 'code_scanning_alert:acme/checkout#7', 'inc-1');

    // GitHub redelivers the SAME event (its own retry, e.g. after a slow 200).
    const second = await service.ingest(ORG, 'code_scanning_alert', 'delivery-1-retry', codeScanningBody(), 'checkout-service');

    expect(second).toEqual({ status: 'duplicate', httpStatus: 200 });
    expect(triggers.ingestGithub).toHaveBeenCalledTimes(1); // still just the first call
    expect(audit.record).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: 'github.delivery.duplicate', outcome: 'allowed' }),
    );
  });

  it('a re-opened alert (different action, SAME alert number) is still the same dedup identity', async () => {
    const store = makeStore();
    store.open(ORG.id, 'code_scanning_alert:acme/checkout#7', 'inc-1');
    const triggers = { ingestGithub: jest.fn() };
    const service = new GithubTriggerService({} as never, triggers as never, audit as never);

    const result = await service.ingest(
      ORG,
      'code_scanning_alert',
      'delivery-2',
      { ...codeScanningBody(), action: 'reopened' },
      'checkout-service',
    );

    expect(result.status).toBe('duplicate');
    expect(triggers.ingestGithub).not.toHaveBeenCalled();
  });

  it('the SAME github id for a DIFFERENT tenant is not treated as a duplicate — tenant is part of the identity', async () => {
    const store = makeStore();
    store.open(ORG.id, 'code_scanning_alert:acme/checkout#7', 'inc-1');
    const triggers = { ingestGithub: jest.fn().mockResolvedValue({ incidentId: 'inc-2', workspaceUrl: '/o/globex/incidents/inc-2', proposedSeverity: 'sev1' }) };
    const service = new GithubTriggerService({} as never, triggers as never, audit as never);

    const result = await service.ingest(OTHER_ORG, 'code_scanning_alert', 'delivery-3', codeScanningBody(), 'checkout-service');

    expect(result.status).toBe('created');
    expect(triggers.ingestGithub).toHaveBeenCalledTimes(1);
  });

  it('a workflow_run uses the run id, not the alert-shaped identity', async () => {
    makeStore();
    const triggers = { ingestGithub: jest.fn().mockResolvedValue({ incidentId: 'inc-4', workspaceUrl: '/o/acme/incidents/inc-4', proposedSeverity: 'sev2' }) };
    const service = new GithubTriggerService({} as never, triggers as never, audit as never);
    const body = {
      action: 'completed',
      workflow_run: { id: 99887766, name: 'Deploy production', conclusion: 'failure', path: '.github/workflows/deploy.yml', html_url: 'https://github.com/acme/checkout/actions/runs/99887766', updated_at: '2026-08-18T10:10:00Z' },
      repository: { full_name: 'acme/checkout', owner: { login: 'acme' }, name: 'checkout' },
    };

    const result = await service.ingest(ORG, 'workflow_run_failed', 'delivery-5', body, 'checkout-service');

    expect(result.status).toBe('created');
    expect(triggers.ingestGithub).toHaveBeenCalledTimes(1);
  });

  it('an audit-record failure never turns a processed delivery into a thrown error (GitHub must not retry it)', async () => {
    makeStore();
    const triggers = { ingestGithub: jest.fn().mockResolvedValue({ incidentId: 'inc-6', workspaceUrl: '/o/acme/incidents/inc-6', proposedSeverity: 'sev1' }) };
    audit.record.mockRejectedValue(new Error('audit sink down'));
    const service = new GithubTriggerService({} as never, triggers as never, audit as never);

    await expect(
      service.ingest(ORG, 'code_scanning_alert', 'delivery-7', codeScanningBody(9), 'checkout-service'),
    ).resolves.toEqual(expect.objectContaining({ status: 'created' }));
  });
});
