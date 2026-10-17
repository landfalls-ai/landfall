// oncall-schedule.controller.spec.ts (story #212/#213, epic #193 P0-3) — the
// two new schedule-resolution routes. Same class-level guard chain as every
// sibling route (asserted once in oncall.controller.spec.ts); what's specific
// here is the body-optional POST and the plain GET read.
import type { OnCallService } from './oncall.service';
import { OnCallController } from './oncall.controller';

const SLUG = 'acme';
const INCIDENT = '0199a0f0-0000-7000-8000-0000000000c1';

describe('OnCallController — schedule-resolution routes (story #212/#213)', () => {
  it('POST .../schedule-resolution passes the body through, defaulting to {}', async () => {
    const calls: unknown[][] = [];
    const oncall = {
      resolveSchedule: (...args: unknown[]) => {
        calls.push(args);
        return Promise.resolve({ outcome: 'resolved' });
      },
    } as unknown as OnCallService;

    await new OnCallController(oncall, {} as never).resolveSchedule(SLUG, INCIDENT, undefined);
    expect(calls[0]).toEqual([SLUG, INCIDENT, {}]);

    await new OnCallController(oncall, {} as never).resolveSchedule(SLUG, INCIDENT, { escalationPolicyIds: ['P1'] });
    expect(calls[1]).toEqual([SLUG, INCIDENT, { escalationPolicyIds: ['P1'] }]);
  });

  it('GET .../schedule-resolution reads the projection', async () => {
    const oncall = {
      getScheduleResolution: jest.fn().mockResolvedValue({ resolution: { outcome: 'no-coverage' }, handoffWarning: null }),
    } as unknown as OnCallService;

    const res = await new OnCallController(oncall, {} as never).scheduleResolution(SLUG, INCIDENT);
    expect(oncall.getScheduleResolution).toHaveBeenCalledWith(SLUG, INCIDENT);
    expect(res).toMatchObject({ resolution: { outcome: 'no-coverage' }, handoffWarning: null });
  });
});
