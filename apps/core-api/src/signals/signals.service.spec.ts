// signals.service.spec.ts — feature 079 T004/T005 (research R9, issue #1156):
// the signals routes' pre-tenant slug resolution must go through the SECURITY
// DEFINER resolver (`resolveTenantIdBySlug`), NOT a bare
// `organization.findUnique({ where: { slug } })`. The bare read is a PRE-TENANT
// query: under the least-privilege `landfall_app` role (FORCE RLS, no tenant
// GUC set yet) it matches zero rows, which made `GET /o/:slug/plugins` and the
// invoke route 404 on live `dev` for organizations that plainly exist.
import { NotFoundException } from '@nestjs/common';
import { SignalsService } from './signals.service';

describe('SignalsService pre-tenant slug resolution (079 R9)', () => {
  const ORG_ID = '01980000-0000-7000-8000-000000000001';

  function build(queryRawResult: Array<{ id: string | null }>) {
    const prisma = {
      // resolveTenantIdBySlug's primary path — the SECURITY DEFINER function.
      $queryRaw: jest.fn().mockResolvedValue(queryRawResult),
      organization: {
        // Present so an accidental regression to the bare read is DETECTED
        // (called) rather than crashing the test with "not a function".
        findUnique: jest.fn().mockResolvedValue({ id: ORG_ID }),
      },
    };
    const service = new SignalsService(
      {} as never, // registry — untouched by tenant resolution
      {} as never, // incidents
      prisma as never,
      {} as never, // audit
    );
    return { service, prisma };
  }

  it('resolves the tenant through the SECURITY DEFINER resolver, never the bare organization read', async () => {
    const { service, prisma } = build([{ id: ORG_ID }]);
    await expect(service.resolveTenant('landfall', 'actor-1')).resolves.toEqual({
      tenantId: ORG_ID,
      actorId: 'actor-1',
    });
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    // The regression this guards against: the bare pre-tenant findUnique.
    expect(prisma.organization.findUnique).not.toHaveBeenCalled();
  });

  it('still 404s an unknown slug (the resolver returning no id is an ordinary miss)', async () => {
    const { service } = build([{ id: null }]);
    await expect(service.resolveTenant('no-such-org', 'actor-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
