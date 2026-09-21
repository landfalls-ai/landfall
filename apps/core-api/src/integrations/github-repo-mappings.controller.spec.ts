// github-repo-mappings.controller.spec.ts — specs/20260921-101054-war-room-
// chat-context (T055, FR-030). Bare construction, no Nest DI/HTTP server
// (`github-installation.controller.spec.ts`'s own established pattern for
// this folder): calls `confirm()` directly, guards/pipes untested here (the
// class-level `@RequirePermission('member', ...)` decorator is asserted by
// reading the metadata, not by driving a real request through it).
import { NotFoundException } from '@nestjs/common';
import { GithubRepoMappingsController } from './github-repo-mappings.controller';
import type { AuditService } from '@landfall/observability';
import type { IntegrationsService } from './integrations.service';
import type { IncidentsService } from '../incidents/incidents.service';
import type { ConfigStore } from '@landfall/integrations';

jest.mock('@landfall/persistence', () => ({
  PrismaService: class {},
  resolveTenantIdBySlug: jest.fn(async () => TENANT_ID),
  withTenant: jest.fn(),
}));

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const ACTOR = 'u-dana';

function mapping(service: string, owner: string, repo: string, status = 'pending-confirmation') {
  return { service, owner, repo, status, provenance: 'automatic' };
}

function makeDeps(opts: { mappings?: unknown[]; openIncidents?: Array<{ id: string; status: string }> } = {}) {
  const store = {
    get: jest.fn(async () => ({ configured: true, nonSecrets: { repoMappings: opts.mappings ?? [] } })),
  } as unknown as ConfigStore;
  const integrations = {
    patchConfig: jest.fn(async () => ({})),
  } as unknown as IntegrationsService;
  const audit = {
    record: jest.fn(async () => undefined),
  } as unknown as AuditService;
  const incidents = {
    listIncidents: jest.fn(async () => ({ items: opts.openIncidents ?? [], nextCursor: null })),
    getTimelineByTenant: jest.fn(async () => []),
    appendEvent: jest.fn(async () => ({}) as never),
  } as unknown as IncidentsService;
  const controller = new GithubRepoMappingsController({} as never, integrations, incidents, audit, store);
  return { controller, store, integrations, audit, incidents };
}

const req = { user: { sub: ACTOR } } as never;

describe('GithubRepoMappingsController.confirm (T055, FR-030)', () => {
  it('404s when no mapping is on record for that service/owner/repo', async () => {
    const { controller } = makeDeps({ mappings: [mapping('checkout-api', 'acme', 'checkout')] });

    await expect(controller.confirm('acme', { service: 'checkout-api', owner: 'acme', repo: 'other-repo' }, req)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('patches the matching mapping to status:confirmed with confirmedBy, matching owner/repo case-insensitively', async () => {
    const { controller, integrations } = makeDeps({ mappings: [mapping('checkout-api', 'acme', 'checkout')] });

    await controller.confirm('acme', { service: 'checkout-api', owner: 'ACME', repo: 'Checkout' }, req);

    expect(integrations.patchConfig).toHaveBeenCalledWith('acme', 'github', 'default', {
      repoMappings: [{ service: 'checkout-api', owner: 'acme', repo: 'checkout', status: 'confirmed', provenance: 'automatic', confirmedBy: ACTOR }],
    });
  });

  it('leaves every OTHER mapping entry untouched', async () => {
    const { controller, integrations } = makeDeps({
      mappings: [mapping('checkout-api', 'acme', 'checkout'), mapping('billing-api', 'acme', 'billing', 'confirmed')],
    });

    await controller.confirm('acme', { service: 'checkout-api', owner: 'acme', repo: 'checkout' }, req);

    const patched = (integrations.patchConfig as jest.Mock).mock.calls[0][3] as { repoMappings: Array<Record<string, unknown>> };
    expect(patched.repoMappings[1]).toEqual(mapping('billing-api', 'acme', 'billing', 'confirmed'));
  });

  it('records a github.repo-mapping.confirmed audit entry', async () => {
    const { controller, audit } = makeDeps({ mappings: [mapping('checkout-api', 'acme', 'checkout')] });

    await controller.confirm('acme', { service: 'checkout-api', owner: 'acme', repo: 'checkout' }, req);

    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: TENANT_ID,
        actorType: 'human',
        actorId: ACTOR,
        action: 'github.repo-mapping.confirmed',
        outcome: 'allowed',
      }),
    );
  });

  it('appends repo.mapping.confirmed to every OPEN incident whose entity service matches, and skips a closed one', async () => {
    const { controller, incidents } = makeDeps({
      mappings: [mapping('checkout-api', 'acme', 'checkout')],
      openIncidents: [
        { id: 'inc-open-match', status: 'open' },
        { id: 'inc-open-other-service', status: 'open' },
        { id: 'inc-closed-match', status: 'resolved' },
      ],
    });
    (incidents.getTimelineByTenant as jest.Mock).mockImplementation(async (_tenantId: string, incidentId: string) => {
      if (incidentId === 'inc-open-match') return [{ seq: 0, type: 'incident.triggered', payload: { entity: { kind: 'service', id: 'checkout-api' } } }];
      if (incidentId === 'inc-open-other-service') return [{ seq: 0, type: 'incident.triggered', payload: { entity: { kind: 'service', id: 'billing-api' } } }];
      return [{ seq: 0, type: 'incident.triggered', payload: { entity: { kind: 'service', id: 'checkout-api' } } }];
    });

    await controller.confirm('acme', { service: 'checkout-api', owner: 'acme', repo: 'checkout' }, req);

    expect(incidents.appendEvent).toHaveBeenCalledTimes(1);
    expect(incidents.appendEvent).toHaveBeenCalledWith(
      'acme',
      'inc-open-match',
      expect.objectContaining({ type: 'repo.mapping.confirmed', payload: { service: 'checkout-api', owner: 'acme', repo: 'checkout' } }),
      ACTOR,
    );
  });

  it('a fan-out append failure on one incident does not stop the confirmation or the others', async () => {
    const { controller, incidents } = makeDeps({
      mappings: [mapping('checkout-api', 'acme', 'checkout')],
      openIncidents: [
        { id: 'inc-fails', status: 'open' },
        { id: 'inc-ok', status: 'open' },
      ],
    });
    (incidents.getTimelineByTenant as jest.Mock).mockResolvedValue([{ seq: 0, type: 'incident.triggered', payload: { entity: { kind: 'service', id: 'checkout-api' } } }]);
    (incidents.appendEvent as jest.Mock).mockImplementationOnce(async () => {
      throw new Error('stale seq');
    });

    await expect(controller.confirm('acme', { service: 'checkout-api', owner: 'acme', repo: 'checkout' }, req)).resolves.toEqual({ confirmed: true });
    expect(incidents.appendEvent).toHaveBeenCalledTimes(2);
  });
});
