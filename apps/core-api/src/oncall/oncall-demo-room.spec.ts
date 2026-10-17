// oncall-demo-room.spec.ts (specs/20261002-124029-practice-rooms, FR-026).
//
// Two human routes reach outside the product without going through
// `CommsService.send`: "ensure the incident channel" creates a real Slack channel,
// and the incident invite sends a real email. In a demo room neither does: the
// channel is the simulated one, and the invite is refused with what to do instead.
// A real room in the same organization is unchanged.
import { ConflictException } from '@nestjs/common';
import { OnCallService } from './oncall.service';
import { IncidentShareController } from '../incidents/incident-share.controller';

const SLUG = 'acme';
const INCIDENT = 'inc-1';

interface Ev { seq: number; type: string; payload: Record<string, unknown> }

const REAL: Ev[] = [{ seq: 0, type: 'incident.triggered', payload: { source: 'cloudwatch', title: 'Checkout 5xx' } }];
const DEMO: Ev[] = [
  { seq: 0, type: 'incident.triggered', payload: { source: 'cloudwatch', title: 'Checkout 5xx', synthetic: true, practice: { runId: 'run-1' } } },
  { seq: 2, type: 'demo.marked', payload: { synthetic: true, scenario: 'one-bad-value', practice: { runId: 'run-1' } } },
];
const ALERT_ONLY: Ev[] = [DEMO[0]];
const GUIDED: Ev[] = [{ seq: 0, type: 'demo.marked', payload: { synthetic: true, scenario: 'cloudfront-5xx' } }];

function oncall(timeline: Ev[]) {
  const events = [...timeline];
  const incidents = {
    getTimeline: jest.fn(async () => events),
    getState: jest.fn(async () => ({ state: { status: 'open' } })),
    appendSystemEvent: jest.fn(async (_slug: string, _id: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }) => {
      events.push({ seq: dto.expectedSeq, type: dto.type, payload: dto.payload });
    }),
  };
  const ensureChannel = jest.fn(async () => ({ channelRef: 'C0REAL', created: true }));
  // The organization has Slack connected and real egress switched ON.
  const integrations = {
    isRealEgress: jest.fn(async () => true),
    chatPort: jest.fn(async () => ({ ensureChannel })),
  };
  const service = new OnCallService(incidents as never, integrations as never, undefined as never, undefined as never, undefined as never, undefined as never, undefined as never, undefined as never);
  return { service, integrations, ensureChannel, events };
}

describe('OnCallService.ensureChannel in a demo room', () => {
  it.each([
    ['a Demo sandbox room', DEMO],
    ['a Demo sandbox room whose marker has not landed yet', ALERT_ONLY],
    ['the first-run guided demo', GUIDED],
  ])('%s binds the simulated channel and never creates a real one', async (_name, timeline) => {
    const { service, integrations, ensureChannel, events } = oncall(timeline);
    expect(await service.ensureChannel(SLUG, INCIDENT)).toEqual({ channelRef: `sim-inc-${INCIDENT}`, created: true });
    expect(integrations.isRealEgress).not.toHaveBeenCalled();
    expect(integrations.chatPort).not.toHaveBeenCalled();
    expect(ensureChannel).not.toHaveBeenCalled();
    expect(events[events.length - 1]).toMatchObject({ type: 'oncall.channel.bound', payload: { channelRef: `sim-inc-${INCIDENT}` } });
  });

  it('a real room still gets its real channel', async () => {
    const { service, ensureChannel } = oncall(REAL);
    expect(await service.ensureChannel(SLUG, INCIDENT)).toEqual({ channelRef: 'C0REAL', created: true });
    expect(ensureChannel).toHaveBeenCalledWith({ incidentId: INCIDENT });
  });
});

function share(timeline: Ev[]) {
  const shares = { mint: jest.fn(async () => ({ shareUrl: 'https://app.test/j/abc' })) };
  const mailer = { send: jest.fn(async () => undefined) };
  const incidents = {
    getTimeline: jest.fn(async () => timeline),
    getState: jest.fn(async () => ({ state: { title: 'Checkout 5xx', displayId: 'Acme 172', severity: 'sev2' } })),
  };
  const controller = new IncidentShareController(shares as never, mailer as never, incidents as never);
  const req = { headers: {}, user: { sub: 'u-dana', email: 'dana@acme.test' } };
  return { controller, shares, mailer, req };
}

describe('the incident invite email in a demo room', () => {
  it.each([
    ['a Demo sandbox room', DEMO],
    ['a Demo sandbox room whose marker has not landed yet', ALERT_ONLY],
    ['the first-run guided demo', GUIDED],
  ])('%s sends no email and mints no ticket, and says what to do instead', async (_name, timeline) => {
    const { controller, shares, mailer, req } = share(timeline);
    const refused = await controller.invite(SLUG, INCIDENT, req as never, { email: 'cto@customer.example' }).catch((e) => e);
    expect(refused).toBeInstanceOf(ConflictException);
    expect((refused as ConflictException).message).toMatch(/demo room/);
    expect(shares.mint).not.toHaveBeenCalled();
    expect(mailer.send).not.toHaveBeenCalled();
    // Inviting yourself (the default recipient) is refused the same way.
    await expect(controller.invite(SLUG, INCIDENT, req as never, {})).rejects.toBeInstanceOf(ConflictException);
    expect(mailer.send).not.toHaveBeenCalled();
  });

  it('a real room still sends the invite', async () => {
    const { controller, shares, mailer, req } = share(REAL);
    await controller.invite(SLUG, INCIDENT, req as never, { email: 'lee@acme.test' });
    expect(shares.mint).toHaveBeenCalledTimes(1);
    expect(mailer.send).toHaveBeenCalledWith('lee@acme.test', expect.anything());
  });
});
