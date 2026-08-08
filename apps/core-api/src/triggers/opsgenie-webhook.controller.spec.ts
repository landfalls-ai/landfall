// opsgenie-webhook.controller.spec.ts — task #389 (story #207, tasks.md T013).
//
// The normalizer is proven pure in `normalize-opsgenie.spec.ts` and the
// authentication in `opsgenie-webhook.guard.spec.ts`. What is proven HERE is the
// dispatch skeleton those two meet in, and specifically the three ways this
// class of endpoint actually goes wrong:
//
//   * IT ANSWERS 2xx TO EVERYTHING IT CANNOT USE. An unhandled action, a body
//     that is not an object, a payload with no `alert.alertId` — every one is an
//     accepted no-op. A 4xx here is a self-inflicted Opsgenie retry storm and
//     eventually a disabled integration, so "never throws for a body" is a
//     contract, not a nicety.
//   * IT NEVER LOSES A `Create`. The one delivery that must open a war room is
//     routed to the open-or-attach path, never folded into the no-op arm — and
//     when that path fails it fails LOUDLY with the contract's 503 rather than
//     reporting success for a room that does not exist.
//   * THE TENANT COMES FROM THE GUARD. No request body can name one, and a
//     request that somehow arrives without one is refused rather than trusted.
//
// The route metadata is asserted too (path/verb/guard/throttle budget), because
// every one of those is a security property expressed as a decorator: drop
// `@UseGuards` and the endpoint is unauthenticated, drop `@Throttle` and its
// own reject-before-DB-read budget (SC-004) silently becomes the global one.

import 'reflect-metadata';
import {
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  OpsgenieWebhookController,
  type OpsgenieIngestResponse,
} from './opsgenie-webhook.controller';
import {
  OpsgenieWebhookGuard,
  type OpsgenieOrg,
  type OpsgenieWebhookRequest,
} from './opsgenie-webhook.guard';
import type { NormalizedOpsgenieAction } from './triggers.types';

// A real UUID: `withTenant` refuses anything else, and the downstream seam this
// controller hands off to runs inside one.
const ORG = { id: '11111111-1111-4111-8111-111111111111', slug: 'acme' };

/** An authenticated request, as the guard leaves it. */
function authed(): OpsgenieWebhookRequest {
  return { headers: {}, opsgenieOrg: { ...ORG } };
}

/** A realistic Opsgenie action payload; override any field per test. */
function payload(overrides: Record<string, unknown> = {}) {
  const { alert: alertOverride, ...top } = overrides;
  return {
    action: 'Create',
    ...top,
    alert: {
      alertId: 'a1b2c3d4-0000-0000-0000-00000000abcd',
      message: 'High latency on checkout-service',
      priority: 'P1',
      tags: ['service:checkout-service'],
      source: 'Datadog',
      ...((alertOverride as Record<string, unknown>) ?? {}),
    },
  };
}

/**
 * The controller with its open-or-attach path stubbed, so the DISPATCH can be
 * observed on its own — which action reaches the Create path, and with which
 * tenant. Subclassing rather than mocking keeps the override's signature
 * honest: if that method changes shape, this stops compiling instead of
 * silently passing. The real path is exercised further down, over stub
 * collaborators.
 */
class StubbedController extends OpsgenieWebhookController {
  readonly createCalls: Array<{ orgId: string; alertId: string }> = [];

  protected override async openOrAttach(
    org: OpsgenieOrg,
    normalized: NormalizedOpsgenieAction,
  ): Promise<OpsgenieIngestResponse> {
    this.createCalls.push({ orgId: org.id, alertId: normalized.opsgenieAlertId });
    return { outcome: 'opened', incidentId: 'incident-1' };
  }
}

/**
 * The value `@Throttle` recorded for the default throttler, found by matching
 * the metadata key rather than spelling it out. Returns `undefined` when the
 * decorator is absent — which is the failure this assertion exists to catch.
 */
function throttlerMetadata(
  handler: object,
  field: 'LIMIT' | 'TTL',
): unknown {
  const key = Reflect.getMetadataKeys(handler).find((k) =>
    new RegExp(`^THROTTLER:${field}\\W*default$`).test(String(k)),
  );
  return key === undefined ? undefined : Reflect.getMetadata(key, handler);
}

describe('OpsgenieWebhookController — route metadata', () => {
  const handler = OpsgenieWebhookController.prototype.ingest;

  it('is mounted at POST /triggers/opsgenie', () => {
    expect(Reflect.getMetadata('path', handler)).toBe('triggers/opsgenie');
    // RequestMethod.POST
    expect(Reflect.getMetadata('method', handler)).toBe(1);
  });

  it('answers 202 for every authenticated outcome', () => {
    expect(Reflect.getMetadata('__httpCode__', handler)).toBe(202);
  });

  it('is guarded by OpsgenieWebhookGuard and by nothing session-shaped', () => {
    const guards = (Reflect.getMetadata('__guards__', handler) ?? []) as unknown[];
    expect(guards).toContain(OpsgenieWebhookGuard);
    // A public webhook: a session guard here would refuse every real delivery,
    // since Opsgenie holds no Landfall session (research.md Decision 2).
    expect(
      guards.map((g) => (typeof g === 'function' ? g.name : String(g))),
    ).not.toContain('SessionAuthGuard');
  });

  it('carries its own 60/min budget (research.md Decision 7)', () => {
    // Read by pattern rather than by a literal key: `@nestjs/throttler` composes
    // its metadata key from a private constant plus the throttler name, and has
    // changed that composition between majors. Pinning the spelling here would
    // turn a dependency bump into a green test asserting nothing.
    expect(throttlerMetadata(handler, 'LIMIT')).toBe(60);
    expect(throttlerMetadata(handler, 'TTL')).toBe(60_000);
  });
});

describe('OpsgenieWebhookController.ingest — dispatch', () => {
  let controller: StubbedController;

  beforeEach(() => {
    controller = new StubbedController({} as never, {} as never);
  });

  it('routes a Create to the open-or-attach path', async () => {
    await expect(controller.ingest(authed(), payload())).resolves.toEqual({
      outcome: 'opened',
      incidentId: 'incident-1',
    });
    expect(controller.createCalls).toEqual([
      { orgId: ORG.id, alertId: 'a1b2c3d4-0000-0000-0000-00000000abcd' },
    ]);
  });

  it('hands the seam the tenant the GUARD resolved, never one from the body', async () => {
    // The body is attacker-controlled the moment anyone holds a secret for their
    // own organization, so a tenant read out of it would be a cross-tenant write.
    const hostile = payload({
      tenantId: '99999999-9999-4999-8999-999999999999',
      orgSlug: 'victim',
      alert: { tenantId: '99999999-9999-4999-8999-999999999999' },
    });

    await controller.ingest(authed(), hostile);

    expect(controller.createCalls).toHaveLength(1);
    expect(controller.createCalls[0].orgId).toBe(ORG.id);
  });

  it.each(['Acknowledge', 'Close'])(
    'accepts and ignores %s at this stage (US2 makes it `recorded`)',
    async (action) => {
      await expect(
        controller.ingest(authed(), payload({ action })),
      ).resolves.toEqual({ outcome: 'ignored' });
      expect(controller.createCalls).toHaveLength(0);
    },
  );

  it.each([
    ['an action Opsgenie has not invented yet', 'AddNote'],
    ['a case-shifted Create — the dispatch is exact, not fuzzy', 'create'],
    ['an empty action', ''],
  ])('ignores %s', async (_label, action) => {
    await expect(
      controller.ingest(authed(), payload({ action })),
    ).resolves.toEqual({ outcome: 'ignored' });
    expect(controller.createCalls).toHaveLength(0);
  });

  it('ignores a non-string action rather than throwing on it', async () => {
    await expect(
      controller.ingest(authed(), payload({ action: { evil: true } })),
    ).resolves.toEqual({ outcome: 'ignored' });
  });

  it('ignores a Create with no alert.alertId — nothing to link a room to', async () => {
    await expect(
      controller.ingest(authed(), { action: 'Create', alert: { message: 'x' } }),
    ).resolves.toEqual({ outcome: 'ignored' });
    expect(controller.createCalls).toHaveLength(0);
  });

  it.each([
    ['null', null],
    ['a bare string', 'not-a-webhook'],
    ['an array', [{ action: 'Create' }]],
    ['an empty object', {}],
    ['undefined', undefined],
  ])('accepts and ignores a body that is %s, never 4xx/5xx', async (_l, body) => {
    // Opsgenie retries a non-2xx with backoff and eventually disables the
    // integration outright, so an odd body must never provoke one.
    await expect(controller.ingest(authed(), body)).resolves.toEqual({
      outcome: 'ignored',
    });
  });

  it('fails closed when no organization was attached', async () => {
    // Unreachable through the guard, which attaches an org or throws. Asserted
    // because the failure direction matters: an unauthenticated body must not
    // become a trusted one just because the guard was mis-wired off the route.
    await expect(
      controller.ingest({ headers: {} }, payload()),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('OpsgenieWebhookController.openOrAttach — the Create path (T014)', () => {
  /**
   * The controller over stub collaborators. `findLink`/`isIncidentOpen` are the
   * two reads the decision turns on, and `ingestOpsgenie` is the only write —
   * so asserting on these three is asserting on the whole decision.
   */
  function build(
    seed: {
      link?: { incidentId: string } | null;
      open?: boolean;
    } = {},
  ) {
    const links = {
      findLink: jest.fn(async () => seed.link ?? null),
      isIncidentOpen: jest.fn(async () => seed.open ?? false),
      relinkAlert: jest.fn(),
      createLink: jest.fn(),
    };
    const triggers = {
      ingestOpsgenie: jest.fn(async () => ({ incidentId: 'incident-new' })),
    };
    const controller = new OpsgenieWebhookController(
      links as never,
      triggers as never,
    );
    return { controller, links, triggers };
  }

  it('opens a new incident for an alert nobody has seen', async () => {
    const { controller, triggers } = build({ link: null });

    await expect(controller.ingest(authed(), payload())).resolves.toEqual({
      outcome: 'opened',
      incidentId: 'incident-new',
    });
    // No previous incident: there is no row to re-point, so the open path
    // INSERTS and lets the unique constraint settle a racing second Create.
    expect(triggers.ingestOpsgenie).toHaveBeenCalledWith(
      expect.objectContaining({ opsgenieAlertId: 'a1b2c3d4-0000-0000-0000-00000000abcd' }),
      expect.objectContaining({ id: ORG.id }),
      null,
    );
  });

  it('attaches to the open room a repeat Create already has, writing nothing', async () => {
    const { controller, triggers } = build({
      link: { incidentId: 'incident-existing' },
      open: true,
    });

    await expect(controller.ingest(authed(), payload())).resolves.toEqual({
      outcome: 'attached',
      incidentId: 'incident-existing',
    });
    // The whole point of the attach branch: a second war room for one ongoing
    // condition is the duplicate-incident bug this story exists to prevent.
    expect(triggers.ingestOpsgenie).not.toHaveBeenCalled();
  });

  it('opens a FRESH incident when the linked room is no longer open', async () => {
    const { controller, triggers } = build({
      link: { incidentId: 'incident-closed' },
      open: false,
    });

    await expect(controller.ingest(authed(), payload())).resolves.toEqual({
      outcome: 'opened',
      incidentId: 'incident-new',
    });
    // A row already exists for this alert, so it is re-pointed rather than
    // inserted — the unique constraint would refuse a second.
    expect(triggers.ingestOpsgenie).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      'incident-closed',
    );
  });


  it('checks the linked incident is OPEN, never just that a link exists', async () => {
    const { controller, links } = build({
      link: { incidentId: 'incident-closed' },
      open: false,
    });

    await controller.ingest(authed(), payload());

    // The assertion that would fail a naive "a link exists → attach"
    // implementation, which is exactly the bug T012/#388 is written to catch.
    expect(links.isIncidentOpen).toHaveBeenCalledWith(
      ORG.id,
      'incident-closed',
    );
  });

  it('surfaces a Landfall-side failure as the contract 503, never a false 202', async () => {
    // A Create answered "handled" when no room exists is an alert that woke a
    // human into a war room that is not there. 503 makes Opsgenie retry.
    const { controller, triggers } = build({ link: null });
    triggers.ingestOpsgenie.mockRejectedValueOnce(new Error('db down'));
    const error = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    await expect(controller.ingest(authed(), payload())).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    error.mockRestore();
  });

  it('does not reach the Create path for anything but a Create', async () => {
    const { controller, links } = build();

    await expect(
      controller.ingest(authed(), payload({ action: 'Close' })),
    ).resolves.toEqual({ outcome: 'ignored' });
    expect(links.findLink).not.toHaveBeenCalled();
  });
});
