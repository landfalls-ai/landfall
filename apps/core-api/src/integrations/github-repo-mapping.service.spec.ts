// github-repo-mapping.service.spec.ts — feature 20260818-202035 (US5, T032/T038).
// Bare-construction-with-mocks (this codebase's established pattern for a
// plain service class — see demo-connection.service.spec.ts), no Nest DI
// container. `githubAppAuth.installationToken` + a mocked global `fetch`
// stand in for the real GitHub call (matching github.plugin.spec.ts's own
// injected-fetch convention) — NOT SignalsService, per this file's own
// header comment on why (a real 3-module DI cycle, worked around rather than
// fought).
import { GithubRepoMappingService } from './github-repo-mapping.service';
import type { GithubAppAuth } from '@landfall/integrations';
import type { IncidentsService } from '../incidents/incidents.service';
import type { IntegrationsService } from './integrations.service';
import type { ConfigStore } from '@landfall/integrations';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const INSTALLATION_ID = '154672421';

function jsonResponse(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

function makeDeps(repos: Array<{ name: string; owner: { login: string } }> = []) {
  const githubAppAuth = {
    installationToken: jest.fn().mockResolvedValue('itok-abc'),
  } as unknown as GithubAppAuth;
  const incidents = {
    listIncidents: jest.fn(),
    getTimeline: jest.fn(),
  } as unknown as IncidentsService;
  const integrations = {
    patchConfig: jest.fn(),
  } as unknown as IntegrationsService;
  const store = {
    get: jest.fn(),
  } as unknown as ConfigStore;
  jest.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse(200, { repositories: repos }));
  const svc = new GithubRepoMappingService(githubAppAuth, incidents, integrations, store);
  return { svc, githubAppAuth, incidents, integrations, store };
}

function storeEntry(repoMappings: unknown[] = [], installationId: string | undefined = INSTALLATION_ID) {
  return { configured: true, nonSecrets: { installationId, repoMappings } };
}

function incidentWithEntity(id: string, entityId: string | undefined, kind = 'service') {
  return { id, triggeredRow: { seq: 0, type: 'incident.triggered', payload: entityId ? { entity: { kind, id: entityId } } : {} } };
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('GithubRepoMappingService (feature 20260818-202035, US5, T032)', () => {
  it('does nothing when the tenant has no known services (no incident history with a service entity)', async () => {
    const { svc, githubAppAuth, incidents, integrations } = makeDeps();
    (incidents.listIncidents as jest.Mock).mockResolvedValue({ items: [], nextCursor: null });

    await svc.run('acme', TENANT_ID);

    expect(githubAppAuth.installationToken).not.toHaveBeenCalled();
    expect(integrations.patchConfig).not.toHaveBeenCalled();
  });

  it('does nothing when the connection has no installationId on record', async () => {
    const { svc, incidents, integrations, store } = makeDeps();
    const inc = incidentWithEntity('inc-1', 'checkout');
    (incidents.listIncidents as jest.Mock).mockResolvedValue({ items: [{ id: inc.id }], nextCursor: null });
    (incidents.getTimeline as jest.Mock).mockResolvedValue([inc.triggeredRow]);
    (store.get as jest.Mock).mockResolvedValue(storeEntry([], undefined));

    await svc.run('acme', TENANT_ID);

    expect(integrations.patchConfig).not.toHaveBeenCalled();
  });

  it('an exact service↔repo name match is written as provenance:automatic, status:confirmed', async () => {
    const { svc, incidents, integrations, store } = makeDeps([{ name: 'checkout', owner: { login: 'acme' } }]);
    const inc = incidentWithEntity('inc-1', 'checkout');
    (incidents.listIncidents as jest.Mock).mockResolvedValue({ items: [{ id: inc.id }], nextCursor: null });
    (incidents.getTimeline as jest.Mock).mockResolvedValue([inc.triggeredRow]);
    (store.get as jest.Mock).mockResolvedValue(storeEntry([]));

    await svc.run('acme', TENANT_ID);

    expect(integrations.patchConfig).toHaveBeenCalledWith('acme', 'github', 'default', {
      repoMappings: [{ service: 'checkout', owner: 'acme', repo: 'checkout', provenance: 'automatic', status: 'confirmed', confidence: 1 }],
    });
  });

  it('a substring-only match is written as pending-confirmation, never silently promoted (FR-015)', async () => {
    const { svc, incidents, integrations, store } = makeDeps([{ name: 'checkout-service', owner: { login: 'acme' } }]);
    const inc = incidentWithEntity('inc-1', 'checkout');
    (incidents.listIncidents as jest.Mock).mockResolvedValue({ items: [{ id: inc.id }], nextCursor: null });
    (incidents.getTimeline as jest.Mock).mockResolvedValue([inc.triggeredRow]);
    (store.get as jest.Mock).mockResolvedValue(storeEntry([]));

    await svc.run('acme', TENANT_ID);

    const written = (integrations.patchConfig as jest.Mock).mock.calls[0][3].repoMappings[0];
    expect(written.status).toBe('pending-confirmation');
    expect(written.confidence).toBeLessThan(1);
  });

  it('FR-016: never overwrites an existing MANUAL mapping for the same service', async () => {
    const { svc, incidents, integrations, store } = makeDeps([{ name: 'checkout', owner: { login: 'acme' } }]);
    const inc = incidentWithEntity('inc-1', 'checkout');
    (incidents.listIncidents as jest.Mock).mockResolvedValue({ items: [{ id: inc.id }], nextCursor: null });
    (incidents.getTimeline as jest.Mock).mockResolvedValue([inc.triggeredRow]);
    (store.get as jest.Mock).mockResolvedValue(
      storeEntry([{ service: 'checkout', owner: 'someone-else', repo: 'legacy-checkout' }]), // legacy, provenance-less — treated as manual
    );

    await svc.run('acme', TENANT_ID);

    expect(integrations.patchConfig).not.toHaveBeenCalled();
  });

  it('DOES overwrite a previous AUTOMATIC entry for the same service (re-runs may refine their own prior guess)', async () => {
    const { svc, incidents, integrations, store } = makeDeps([{ name: 'checkout', owner: { login: 'acme' } }]);
    const inc = incidentWithEntity('inc-1', 'checkout');
    (incidents.listIncidents as jest.Mock).mockResolvedValue({ items: [{ id: inc.id }], nextCursor: null });
    (incidents.getTimeline as jest.Mock).mockResolvedValue([inc.triggeredRow]);
    (store.get as jest.Mock).mockResolvedValue(
      storeEntry([{ service: 'checkout', owner: 'acme', repo: 'old-guess', provenance: 'automatic', status: 'pending-confirmation', confidence: 0.5 }]),
    );

    await svc.run('acme', TENANT_ID);

    const written = (integrations.patchConfig as jest.Mock).mock.calls[0][3].repoMappings;
    expect(written).toHaveLength(1);
    expect(written[0].repo).toBe('checkout'); // replaced, not duplicated
    expect(written[0].status).toBe('confirmed');
  });

  it('when nothing matches, no write is attempted', async () => {
    const { svc, incidents, integrations, store } = makeDeps([{ name: 'totally-unrelated', owner: { login: 'acme' } }]);
    const inc = incidentWithEntity('inc-1', 'checkout');
    (incidents.listIncidents as jest.Mock).mockResolvedValue({ items: [{ id: inc.id }], nextCursor: null });
    (incidents.getTimeline as jest.Mock).mockResolvedValue([inc.triggeredRow]);
    (store.get as jest.Mock).mockResolvedValue(storeEntry([]));

    await svc.run('acme', TENANT_ID);

    expect(integrations.patchConfig).not.toHaveBeenCalled();
  });

  it('is best-effort: a failure anywhere (e.g. the GitHub call) never throws to the caller', async () => {
    const { svc, incidents, store } = makeDeps();
    (incidents.listIncidents as jest.Mock).mockResolvedValue({ items: [{ id: 'inc-1' }], nextCursor: null });
    (incidents.getTimeline as jest.Mock).mockResolvedValue([{ seq: 0, type: 'incident.triggered', payload: { entity: { kind: 'service', id: 'checkout' } } }]);
    (store.get as jest.Mock).mockResolvedValue(storeEntry([]));
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('GitHub down'));

    await expect(svc.run('acme', TENANT_ID)).resolves.toBeUndefined();
  });

  it('analysis finding H1 (FR-018/T046): every store/incident/GitHub read is scoped to the run() call\'s own slug/tenantId — nothing hardcoded, nothing shared across a second tenant', async () => {
    const { svc, incidents, store } = makeDeps([{ name: 'checkout', owner: { login: 'acme' } }]);
    const inc = incidentWithEntity('inc-1', 'checkout');
    (incidents.listIncidents as jest.Mock).mockResolvedValue({ items: [{ id: inc.id }], nextCursor: null });
    (incidents.getTimeline as jest.Mock).mockResolvedValue([inc.triggeredRow]);
    (store.get as jest.Mock).mockResolvedValue(storeEntry([]));
    const otherTenant = '99999999-9999-4999-8999-999999999999';

    await svc.run('acme', TENANT_ID);

    // Every call this run made carries THIS run's own slug/tenantId — never
    // the other tenant's, and never a bare/hardcoded value.
    expect(incidents.listIncidents).toHaveBeenCalledWith('acme', expect.anything());
    expect(incidents.getTimeline).toHaveBeenCalledWith('acme', inc.id, 0);
    expect(store.get).toHaveBeenCalledWith(TENANT_ID, 'github', 'default');
    expect(store.get).not.toHaveBeenCalledWith(otherTenant, 'github', 'default');
  });

  it('one unreadable incident does not abort enumeration of the rest', async () => {
    const { svc, incidents, integrations, store } = makeDeps([{ name: 'billing', owner: { login: 'acme' } }]);
    (incidents.listIncidents as jest.Mock).mockResolvedValue({ items: [{ id: 'inc-bad' }, { id: 'inc-good' }], nextCursor: null });
    (incidents.getTimeline as jest.Mock)
      .mockRejectedValueOnce(new Error('read failed'))
      .mockResolvedValueOnce([{ seq: 0, type: 'incident.triggered', payload: { entity: { kind: 'service', id: 'billing' } } }]);
    (store.get as jest.Mock).mockResolvedValue(storeEntry([]));

    await svc.run('acme', TENANT_ID);

    expect(integrations.patchConfig).toHaveBeenCalledWith('acme', 'github', 'default', {
      repoMappings: [{ service: 'billing', owner: 'acme', repo: 'billing', provenance: 'automatic', status: 'confirmed', confidence: 1 }],
    });
  });
});
