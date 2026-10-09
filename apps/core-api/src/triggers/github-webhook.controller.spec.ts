// github-webhook.controller.spec.ts — feature 20260818 (T005/T015/T031).
//
// Signature verification itself is `github-webhook-signature.guard.spec.ts`'s
// job; the dedup/incident-open decision is `github.service.spec.ts`'s. What's
// worth proving here, past the guard, is the controller's own routing and
// its connection-state side effect on `installation.deleted` (T015, review
// finding W4): the cached token is evicted AND the connection is recorded
// unhealthy via the same generic `ConfigStore.recordHealth()` every provider
// uses — no bespoke "disconnected" flag invented for GitHub alone.
import { GithubWebhookController } from './github-webhook.controller';
import type { GithubWebhookRequest } from './github-webhook-signature.guard';
import type { GithubTriggerOrg } from './github-webhook.types';

const ORG: GithubTriggerOrg = { id: '11111111-1111-4111-8111-111111111111', slug: 'acme', connectionId: 'default' };

function makeStore(config: Record<string, unknown> = {}) {
  return {
    get: jest.fn().mockResolvedValue({ nonSecrets: config }),
    recordHealth: jest.fn().mockResolvedValue(undefined),
  };
}

function baseRequest(overrides: Partial<GithubWebhookRequest> = {}): GithubWebhookRequest {
  return {
    headers: {},
    githubOrg: ORG,
    githubEventType: 'code_scanning_alert',
    githubDeliveryId: 'delivery-1',
    githubBody: {
      action: 'created',
      alert: { number: 7, html_url: 'https://github.com/acme/checkout/security/code-scanning/7', rule: { security_severity_level: 'critical' }, created_at: '2026-08-18T10:00:00Z' },
      repository: { full_name: 'acme/checkout', owner: { login: 'acme' }, name: 'checkout' },
    },
    ...overrides,
  };
}

describe('GithubWebhookController (feature 20260818, T005/T015/T031)', () => {
  it('a ping is acknowledged without touching the store or the trigger service', async () => {
    const store = makeStore();
    const triggers = { ingest: jest.fn() };
    const githubAppAuth = { evict: jest.fn() };
    const controller = new GithubWebhookController(store as never, triggers as never, githubAppAuth as never);

    const result = await controller.ingest({ headers: {}, githubPing: true });

    expect(result).toEqual({ status: 'ok', event: 'ping' });
    expect(store.get).not.toHaveBeenCalled();
    expect(triggers.ingest).not.toHaveBeenCalled();
  });

  it('a routed, enabled event calls the trigger service and returns its outcome', async () => {
    const store = makeStore({ enabledEventTypes: ['code_scanning_alert'] });
    const triggers = { ingest: jest.fn().mockResolvedValue({ status: 'created', incidentId: 'inc-1', workspaceUrl: '/o/acme/incidents/inc-1', httpStatus: 201 }) };
    const githubAppAuth = { evict: jest.fn() };
    const controller = new GithubWebhookController(store as never, triggers as never, githubAppAuth as never);

    const result = await controller.ingest(baseRequest());

    expect(triggers.ingest).toHaveBeenCalledWith(ORG, 'code_scanning_alert', 'delivery-1', expect.any(Object), undefined);
    expect(result).toEqual({ status: 'created', incidentId: 'inc-1', workspaceUrl: '/o/acme/incidents/inc-1' });
  });

  it('M2 REGRESSION (senior design review): a suppressed outcome is reported as "suppressed", never misread as "duplicate" by the two-way ternary this used to be', async () => {
    const store = makeStore({ enabledEventTypes: ['code_scanning_alert'] });
    const triggers = { ingest: jest.fn().mockResolvedValue({ status: 'suppressed', httpStatus: 200 }) };
    const githubAppAuth = { evict: jest.fn() };
    const controller = new GithubWebhookController(store as never, triggers as never, githubAppAuth as never);

    const result = await controller.ingest(baseRequest());

    expect(result).toEqual({ status: 'suppressed' });
  });

  it('an event type not enabled for this connection is accepted and ignored — GitHub did nothing wrong', async () => {
    const store = makeStore({ enabledEventTypes: [] }); // nothing enabled
    const triggers = { ingest: jest.fn() };
    const githubAppAuth = { evict: jest.fn() };
    const controller = new GithubWebhookController(store as never, triggers as never, githubAppAuth as never);

    const result = await controller.ingest(baseRequest());

    expect(triggers.ingest).not.toHaveBeenCalled();
    expect(result).toEqual({ status: 'ignored', reason: 'not_routed', eventType: 'code_scanning_alert' });
  });

  it('a non-curated event type (e.g. push) is accepted and ignored', async () => {
    const store = makeStore({ enabledEventTypes: ['code_scanning_alert', 'secret_scanning_alert', 'dependabot_alert', 'workflow_run_failed'] });
    const triggers = { ingest: jest.fn() };
    const githubAppAuth = { evict: jest.fn() };
    const controller = new GithubWebhookController(store as never, triggers as never, githubAppAuth as never);

    const result = await controller.ingest(baseRequest({ githubEventType: 'push', githubBody: { ref: 'refs/heads/main' } }));

    expect(triggers.ingest).not.toHaveBeenCalled();
    expect(result).toEqual({ status: 'ignored', reason: 'not_routed', eventType: 'push' });
  });

  it('installation.deleted evicts the cached token AND records the connection unhealthy (T015, W4)', async () => {
    const store = makeStore();
    const triggers = { ingest: jest.fn() };
    const githubAppAuth = { evict: jest.fn() };
    const controller = new GithubWebhookController(store as never, triggers as never, githubAppAuth as never);

    const result = await controller.ingest(
      baseRequest({ githubEventType: 'installation', githubBody: { action: 'deleted', installation: { id: 154672421 } } }),
    );

    expect(githubAppAuth.evict).toHaveBeenCalledWith('154672421');
    expect(store.recordHealth).toHaveBeenCalledWith(ORG.id, 'github', ORG.connectionId, 'failed', expect.any(String));
    expect(result).toEqual({ status: 'acknowledged', eventType: 'installation', connectionId: ORG.connectionId });
  });

  it('installation_repositories.removed does the same connection-state transition', async () => {
    const store = makeStore();
    const triggers = { ingest: jest.fn() };
    const githubAppAuth = { evict: jest.fn() };
    const controller = new GithubWebhookController(store as never, triggers as never, githubAppAuth as never);

    await controller.ingest(
      baseRequest({ githubEventType: 'installation_repositories', githubBody: { action: 'removed', installation: { id: 154672421 } } }),
    );

    expect(githubAppAuth.evict).toHaveBeenCalledWith('154672421');
    expect(store.recordHealth).toHaveBeenCalledWith(ORG.id, 'github', ORG.connectionId, 'failed', expect.any(String));
  });

  it('a workflow_run failure NOT on a deploy-critical workflow is ignored, even with the event type enabled', async () => {
    const store = makeStore({
      enabledEventTypes: ['workflow_run_failed'],
      deployCriticalWorkflows: [{ owner: 'acme', repo: 'checkout', workflowFile: '.github/workflows/deploy.yml' }],
    });
    const triggers = { ingest: jest.fn() };
    const githubAppAuth = { evict: jest.fn() };
    const controller = new GithubWebhookController(store as never, triggers as never, githubAppAuth as never);

    const result = await controller.ingest(
      baseRequest({
        githubEventType: 'workflow_run',
        githubBody: {
          action: 'completed',
          workflow_run: { id: 1, conclusion: 'failure', path: '.github/workflows/test.yml', name: 'Test', html_url: 'x', updated_at: '2026-08-18T10:00:00Z' },
          repository: { full_name: 'acme/checkout', owner: { login: 'acme' }, name: 'checkout' },
        },
      }),
    );

    expect(triggers.ingest).not.toHaveBeenCalled();
    expect(result).toEqual({ status: 'ignored', reason: 'not_routed', eventType: 'workflow_run' });
  });

  it('a workflow_run failure ON a deploy-critical workflow IS routed', async () => {
    const store = makeStore({
      enabledEventTypes: ['workflow_run_failed'],
      deployCriticalWorkflows: [{ owner: 'acme', repo: 'checkout', workflowFile: '.github/workflows/deploy.yml' }],
    });
    const triggers = { ingest: jest.fn().mockResolvedValue({ status: 'created', incidentId: 'inc-9', workspaceUrl: '/o/acme/incidents/inc-9', httpStatus: 201 }) };
    const githubAppAuth = { evict: jest.fn() };
    const controller = new GithubWebhookController(store as never, triggers as never, githubAppAuth as never);

    const result = await controller.ingest(
      baseRequest({
        githubEventType: 'workflow_run',
        githubBody: {
          action: 'completed',
          workflow_run: { id: 2, conclusion: 'failure', path: '.github/workflows/deploy.yml', name: 'Deploy production', html_url: 'x', updated_at: '2026-08-18T10:00:00Z' },
          repository: { full_name: 'acme/checkout', owner: { login: 'acme' }, name: 'checkout' },
        },
      }),
    );

    expect(triggers.ingest).toHaveBeenCalledWith(ORG, 'workflow_run_failed', 'delivery-1', expect.any(Object), undefined);
    expect(result).toEqual({ status: 'created', incidentId: 'inc-9', workspaceUrl: '/o/acme/incidents/inc-9' });
  });
});
