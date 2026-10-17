// oncall.controller.spec.ts — the room ack ROUTE (feature 055, T013). The
// acknowledgement decision itself is covered by `oncall-ack.spec.ts`; what is
// specific to the controller is the property that makes FR-006 hold at the edge:
// the responder is taken from the verified session and there is no request-body
// path by which a caller could name someone else. That is a structural claim
// about the handler's parameter metadata, so it is asserted structurally rather
// than by hoping a future signature change is noticed in review.
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import { RequestMethod } from '@nestjs/common';
import type { OnCallService } from './oncall.service';
import type { CatchUpService } from './catch-up.service';
import { OnCallController } from './oncall.controller';

const SLUG = 'acme';
const INCIDENT = '0199a0f0-0000-7000-8000-0000000000c1';
const SESSION = {
  sub: '0199a0f0-0000-7000-8000-0000000000d1',
  email: 'dana@acme.example',
  displayName: 'Dana Ops',
};

/** The route-arg metadata Nest records for one handler, as `<paramtype>:<index>` keys. */
function routeArgTypes(handler: string): RouteParamtypes[] {
  const meta = Reflect.getMetadata(ROUTE_ARGS_METADATA, OnCallController, handler) ?? {};
  return Object.keys(meta).map((k) => Number(k.split(':')[0]) as RouteParamtypes);
}

describe('OnCallController — POST .../oncall/ack (T013)', () => {
  it('calls OnCallService.ack with the responder taken from the session', async () => {
    const calls: unknown[][] = [];
    const oncall = {
      ack: (...args: unknown[]) => {
        calls.push(args);
        return Promise.resolve({ responderId: 'PD7HQ2X', resolutionSeq: 3, channel: 'room', alreadyAcknowledged: false });
      },
    } as unknown as OnCallService;

    const res = await new OnCallController(oncall, {} as never).ack(SLUG, INCIDENT, {
      headers: {},
      user: { ...SESSION, kind: 'member' },
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual([SLUG, INCIDENT, SESSION]);
    expect(res).toMatchObject({ responderId: 'PD7HQ2X', alreadyAcknowledged: false });
  });

  it('exposes no request-body parameter — a caller cannot name the responder (FR-006)', () => {
    expect(routeArgTypes('ack')).not.toContain(RouteParamtypes.BODY);
    // Positive control: the sibling that DOES take a body still does, so this
    // assertion is reading real metadata rather than an empty map.
    expect(routeArgTypes('page')).toContain(RouteParamtypes.BODY);
  });

  it('is guarded by the same class-level chain as every sibling route', () => {
    // Both guards are declared on the controller class, so the ack route inherits
    // them by construction — there is no per-route override to drift.
    const guards = Reflect.getMetadata('__guards__', OnCallController) ?? [];
    expect(guards.map((g: { name: string }) => g.name)).toEqual(
      expect.arrayContaining(['SessionAuthGuard', 'PoliciesGuard']),
    );
    expect(Reflect.getMetadata('__guards__', OnCallController.prototype.ack)).toBeUndefined();
  });
});

describe('OnCallController: GET .../oncall/catch-up (handoff brief, US2)', () => {
  it('returns the room-audience catch-up for the incident in the path', async () => {
    const view = { audience: 'room', empty: true };
    const readCatchUp = jest.fn().mockResolvedValue(view);
    const controller = new OnCallController({} as OnCallService, { readCatchUp } as unknown as CatchUpService);
    await expect(controller.catchUpView(SLUG, INCIDENT)).resolves.toBe(view);
    expect(readCatchUp).toHaveBeenCalledWith(SLUG, INCIDENT, 'room');
  });

  it('is a GET at catch-up with no body, under the same class-level guards and member permission as join-states', () => {
    expect(Reflect.getMetadata('path', OnCallController.prototype.catchUpView)).toBe('catch-up');
    expect(Reflect.getMetadata('method', OnCallController.prototype.catchUpView)).toBe(RequestMethod.GET);
    expect(routeArgTypes('catchUpView')).not.toContain(RouteParamtypes.BODY);
    expect(Reflect.getMetadata('__guards__', OnCallController.prototype.catchUpView)).toBeUndefined();
    expect(Reflect.getMetadata('__guards__', OnCallController.prototype.joinStates)).toBeUndefined();
  });
});
