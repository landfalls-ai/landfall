// comms.service.status-update.spec.ts: the Comms tab's draft is built from the
// incident's real state (2026-09-28 comms copy), quotes only what the room
// ADMITTED, and says whether the tab's channel would deliver anything.
import { CommsService, DEFAULT_STATUS_CHANNEL } from './comms.service';

const SLUG = 'acme';
const INCIDENT = 'inc-1';

interface Ev { seq: number; type: string; actorType?: 'human' | 'system'; actorId?: string; occurredAt?: string; payload: Record<string, unknown> }

const AT = '2026-09-28T10:00:00.000Z';

function staged(seq: number, statement: string, claimClass: string): Ev {
  return { seq, type: 'claim.staged', actorType: 'system', actorId: 'diagnosis-agent', occurredAt: AT, payload: { statement, claimClass, at: AT } };
}
function admitted(seq: number, claimSeq: number): Ev {
  return { seq, type: 'claim.admitted', actorType: 'human', actorId: 'user-1', occurredAt: AT, payload: { claimSeq, trigger: 'human-override', reason: 'checked', at: AT } };
}

function harness(opts: {
  state?: Record<string, unknown>;
  events?: Ev[];
  realEgress?: boolean;
  /** Which providers `commsProviderReady` says this tenant can send through. */
  ready?: Record<string, boolean>;
  mailTransport?: 'smtp' | 'memory';
  commsWebhookUrl?: string;
  gate?: { gateEnabled: boolean; mode: string } | 'throws' | 'absent';
  user?: { displayName: string | null; email: string } | null;
}) {
  const timeline: Ev[] = [...(opts.events ?? [])];
  const appendEvent = jest.fn(async (_slug: string, _incidentId: string, dto: { type: string; expectedSeq: number; payload: Record<string, unknown> }) => {
    timeline.push({ seq: dto.expectedSeq, type: dto.type, actorType: 'human', payload: dto.payload });
    return {};
  });
  const incidents = {
    getTimeline: jest.fn(async () => timeline),
    appendEvent,
    getState: jest.fn(async () => ({ incidentId: INCIDENT, state: opts.state ?? {} })),
  };
  const integrations = {
    isRealEgress: jest.fn().mockResolvedValue(opts.realEgress ?? false),
    chatSendPortFor: jest.fn(),
    buzzRelayPort: jest.fn(),
    buzzConfigResolver: jest.fn(() => jest.fn()),
    pagerDutyWriteAccessFor: jest.fn().mockResolvedValue({ ok: false, reason: 'not-configured' }),
    opsgenieWriteAccessFor: jest.fn().mockResolvedValue({ ok: false, reason: 'not-configured' }),
    commsProviderReady: jest.fn(async (_slug: string, providerId: string) => opts.ready?.[providerId] ?? false),
  };
  const prisma = {
    user: { findUnique: jest.fn(async () => (opts.user === undefined ? null : opts.user)) },
  };
  const gate =
    opts.gate === 'absent'
      ? undefined
      : {
          effectiveGate: jest.fn(async () => {
            if (opts.gate === 'throws') throw new Error('db down');
            return opts.gate ?? { gateEnabled: true, mode: 'on' };
          }),
        };
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const service = new CommsService(
    incidents as any,
    prisma as any,
    { commsWebhookUrl: opts.commsWebhookUrl } as any,
    integrations as any,
    { name: opts.mailTransport ?? 'smtp', send: jest.fn() } as any,
    gate as any,
  );
  /* eslint-enable @typescript-eslint/no-explicit-any */
  return { service, timeline, appendEvent, prisma, integrations };
}

describe('CommsService.statusUpdate: the draft is the incident', () => {
  it('a fresh open room: title, no SEV-? tag, investigating, and not connected', async () => {
    const { service } = harness({ state: { title: 'Checkout errors', status: 'open', displayId: 'Acme 42' } });
    const d = await service.statusUpdate(SLUG, INCIDENT);
    expect(d.text).toBe(
      ['Checkout errors', 'Status: Investigating. We are looking into what is causing this.', 'Next update: when we know more.'].join('\n'),
    );
    expect(d.text).not.toContain('SEV-?');
    expect(d.text).not.toContain('currently open');
    expect(d.delivery).toEqual({ channel: DEFAULT_STATUS_CHANNEL, connected: false });
  });

  it('quotes an admitted finding as the cause, and ignores one still waiting', async () => {
    const { service } = harness({
      state: { title: 'CloudFront 5xx', severity: 'sev2', status: 'open' },
      events: [
        { seq: 0, type: 'incident.opened', payload: { title: 'CloudFront 5xx' } },
        staged(1, 'The 09:55 origin deploy shipped a bad cache config', 'causal'),
        admitted(2, 1),
        staged(3, 'A CDN provider outage', 'causal'),
      ],
    });
    const d = await service.statusUpdate(SLUG, INCIDENT, { nextUpdateMins: 30 });
    expect(d.severity).toBe('SEV-2');
    expect(d.status).toBe('identified');
    expect(d.text).toBe(
      [
        '[SEV-2] CloudFront 5xx',
        'Status: Identified. We know what is wrong and are working on a fix.',
        'Cause: The 09:55 origin deploy shipped a bad cache config.',
        'Next update: within 30 minutes.',
      ].join('\n'),
    );
    expect(d.text).not.toContain('CDN provider');
  });

  it('drops an admitted finding the room has since voted out', async () => {
    const { service } = harness({
      state: { title: 'x', status: 'open' },
      events: [
        staged(1, 'a wrong cause', 'causal'),
        admitted(2, 1),
        { seq: 3, type: 'context.quarantined', actorType: 'human', payload: { targetSeq: 1, trigger: 'human-override', at: AT } },
      ],
    });
    const d = await service.statusUpdate(SLUG, INCIDENT);
    expect(d.cause).toBeNull();
    expect(d.status).toBe('investigating');
  });

  it('with no gate service, or a failed gate read, only explicitly admitted findings count', async () => {
    for (const gate of ['absent', 'throws'] as const) {
      const { service } = harness({ gate, state: { title: 'x' }, events: [staged(1, 'waiting cause', 'causal')] });
      expect((await service.statusUpdate(SLUG, INCIDENT)).cause).toBeNull();
    }
  });

  it('an open room whose alert recovered reads monitoring; a resolved room reads resolved', async () => {
    const recovered = harness({ state: { title: 'x', status: 'open' }, events: [{ seq: 4, type: 'trigger.recovered', payload: { source: 'datadog' } }] });
    expect((await recovered.service.statusUpdate(SLUG, INCIDENT)).status).toBe('monitoring');
    const refired = harness({
      state: { title: 'x', status: 'open' },
      events: [
        { seq: 4, type: 'trigger.recovered', payload: {} },
        { seq: 5, type: 'trigger.repeated', payload: {} },
      ],
    });
    expect((await refired.service.statusUpdate(SLUG, INCIDENT)).status).toBe('investigating');
    const resolved = harness({ state: { title: 'x', status: 'resolved' } });
    const r = await resolved.service.statusUpdate(SLUG, INCIDENT);
    expect(r.status).toBe('resolved');
    expect(r.text).toContain('This is our last update on this incident.');
  });

  it('quotes a platform-verified observation as what we know, the same rule the connector brief uses', async () => {
    const { service } = harness({
      state: { title: 'x', status: 'open' },
      events: [
        staged(1, 'Origin 5xx rate is 38%', 'observation'),
        { seq: 2, type: 'claim.verified', actorType: 'system', payload: { claimSeq: 1, outcome: 'succeeded', at: AT } },
      ],
    });
    const d = await service.statusUpdate(SLUG, INCIDENT);
    expect(d.text).toContain('What we know: Origin 5xx rate is 38%.');
    expect(d.status).toBe('investigating');
  });
});

describe('CommsService.statusUpdate: a gate that is off or in shadow establishes nothing', () => {
  // With the gate off or in shadow, `projectClaims` puts EVERY claim in
  // `admittedSeqs` as a pass-through. Read naively, an agent's unreviewed guess
  // becomes the "Cause:" line and the status jumps to "Identified". The
  // connector brief's classifier treats nothing claim-shaped as established
  // while the gate is off, and the draft must not be more confident than it.
  for (const gate of [
    { gateEnabled: false, mode: 'off' },
    { gateEnabled: false, mode: 'shadow' },
  ]) {
    it(`gate ${gate.mode}: an agent's staged causal guess is not quoted and the status stays investigating`, async () => {
      const { service } = harness({ gate, state: { title: 'CloudFront 5xx', status: 'open' }, events: [staged(1, 'Agent guess: a bad deploy', 'causal')] });
      const d = await service.statusUpdate(SLUG, INCIDENT);
      expect(d.cause).toBeNull();
      expect(d.status).toBe('investigating');
      expect(d.text).not.toContain('Agent guess');
      expect(d.text).not.toContain('Identified');
    });

    it(`gate ${gate.mode}: even a claim with an admission event is not established`, async () => {
      const { service } = harness({ gate, state: { title: 'x', status: 'open' }, events: [staged(1, 'a cause', 'causal'), admitted(2, 1)] });
      const d = await service.statusUpdate(SLUG, INCIDENT);
      expect(d.cause).toBeNull();
      expect(d.status).toBe('investigating');
    });
  }
});

describe('CommsService.statusUpdate: delivery says connected only when the send would reach someone', () => {
  it('no real egress: the dry-run adapter serves every channel, never connected', async () => {
    const { service } = harness({ realEgress: false, ready: { slack: true, teams: true }, state: { title: 'x' } });
    expect((await service.statusUpdate(SLUG, INCIDENT)).delivery).toEqual({ channel: DEFAULT_STATUS_CHANNEL, connected: false });
    expect((await service.statusUpdate(SLUG, INCIDENT, { channel: 'teams:ops' })).delivery).toEqual({ channel: 'teams:ops', connected: false });
  });

  it('an org with only Teams connected: a #channel is picked by Slack, which is not connected, so not connected', async () => {
    const { service, integrations } = harness({ realEgress: true, ready: { teams: true }, state: { title: 'x' } });
    expect((await service.statusUpdate(SLUG, INCIDENT)).delivery).toEqual({ channel: '#incidents', connected: false });
    expect(integrations.commsProviderReady).toHaveBeenCalledWith(SLUG, 'slack');
    // the Teams channel itself does reach Teams
    expect((await service.statusUpdate(SLUG, INCIDENT, { channel: 'teams:ops' })).delivery).toEqual({ channel: 'teams:ops', connected: true });
  });

  it('a Teams channel with no Teams connection reads not connected, even under real egress', async () => {
    const { service, integrations } = harness({ realEgress: true, ready: { slack: true }, state: { title: 'x' } });
    expect((await service.statusUpdate(SLUG, INCIDENT, { channel: 'teams:ops' })).delivery).toEqual({ channel: 'teams:ops', connected: false });
    expect(integrations.commsProviderReady).toHaveBeenCalledWith(SLUG, 'teams');
  });

  it('Slack connected and ready: the default channel reads connected', async () => {
    const { service } = harness({ realEgress: true, ready: { slack: true }, state: { title: 'x' } });
    expect((await service.statusUpdate(SLUG, INCIDENT)).delivery).toEqual({ channel: '#incidents', connected: true });
  });

  it('PagerDuty and Opsgenie adapters are always registered, but read connected only when their write access is on', async () => {
    const off = harness({ realEgress: false, state: { title: 'x' } });
    expect((await off.service.statusUpdate(SLUG, INCIDENT, { channel: 'pagerduty:note:P1' })).delivery.connected).toBe(false);
    expect((await off.service.statusUpdate(SLUG, INCIDENT, { channel: 'opsgenie:note:A1' })).delivery.connected).toBe(false);
    const on = harness({ realEgress: false, ready: { pagerduty: true }, state: { title: 'x' } });
    expect((await on.service.statusUpdate(SLUG, INCIDENT, { channel: 'pagerduty:note:P1' })).delivery.connected).toBe(true);
  });

  it('the local test webhook (COMMS_WEBHOOK_URL) reaches no stakeholder, so it never reads connected', async () => {
    const { service } = harness({ commsWebhookUrl: 'http://127.0.0.1:9/hook', state: { title: 'x' } });
    expect((await service.statusUpdate(SLUG, INCIDENT)).delivery).toEqual({ channel: '#incidents', connected: false });
  });

  it('email reads connected only when mail goes out over SMTP', async () => {
    const smtp = harness({ realEgress: true, mailTransport: 'smtp', state: { title: 'x' } });
    expect((await smtp.service.statusUpdate(SLUG, INCIDENT, { channel: 'email:ops@acme.test' })).delivery.connected).toBe(true);
    const memory = harness({ realEgress: true, mailTransport: 'memory', state: { title: 'x' } });
    expect((await memory.service.statusUpdate(SLUG, INCIDENT, { channel: 'email:ops@acme.test' })).delivery.connected).toBe(false);
  });

  it('a failed readiness lookup reads not connected', async () => {
    const { service, integrations } = harness({ realEgress: true, state: { title: 'x' } });
    integrations.commsProviderReady.mockRejectedValueOnce(new Error('db down'));
    expect((await service.statusUpdate(SLUG, INCIDENT)).delivery).toEqual({ channel: '#incidents', connected: false });
  });
});

describe('CommsService.draft: an un-bodied status update uses the same draft', () => {
  it('records the state-built text, never the old template', async () => {
    const { service, timeline } = harness({ state: { title: 'Checkout errors', status: 'open' } });
    const res = await service.draft(SLUG, INCIDENT, 'user-1', { channel: '#incidents' });
    expect(res.body.startsWith('Checkout errors\nStatus: Investigating.')).toBe(true);
    expect(timeline.find((e) => e.type === 'comms.message.drafted')?.payload.body).toBe(res.body);
  });

  it('records a person-edited body verbatim, so the approval covers what they read', async () => {
    const { service } = harness({ state: { title: 'x' } });
    const res = await service.draft(SLUG, INCIDENT, 'user-1', { channel: '#incidents', body: 'Our own words.' });
    expect(res.body).toBe('Our own words.');
  });
});

describe('CommsService.approve: the approver is named, not id-ed', () => {
  function drafted(): Ev {
    return { seq: 0, type: 'comms.message.drafted', payload: { messageId: 'msg-1', channel: '#incidents', body: 'b', kind: 'status-update', version: 'v1', at: AT } };
  }

  it('stamps the approver display name on the approval', async () => {
    const { service, timeline } = harness({ events: [drafted()], user: { displayName: 'Dana Ops', email: 'dana@acme.test' } });
    await service.approve(SLUG, INCIDENT, 'user-1', 'msg-1', 'v1');
    expect(timeline.find((e) => e.type === 'comms.message.approved')?.payload.approvedByName).toBe('Dana Ops');
  });

  it('falls back to the email name, and omits the field for a non-user approver', async () => {
    const withEmail = harness({ events: [drafted()], user: { displayName: null, email: 'dana@acme.test' } });
    await withEmail.service.approve(SLUG, INCIDENT, 'user-1', 'msg-1', 'v1');
    expect(withEmail.timeline.find((e) => e.type === 'comms.message.approved')?.payload.approvedByName).toBe('dana');

    const system = harness({ events: [drafted()], user: null });
    await system.service.approve(SLUG, INCIDENT, 'system-actor', 'msg-1', 'v1');
    expect('approvedByName' in (system.timeline.find((e) => e.type === 'comms.message.approved')?.payload ?? {})).toBe(false);
  });
});
