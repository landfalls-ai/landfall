// pagerduty-comms-adapter.spec.ts — the PagerDuty CommsAdapter through a fake
// write client. No real pagerduty.com call anywhere in this file.
import { PagerDutyCommsAdapter, type PagerDutyWriteAccess, type PagerDutyWriteClient } from '../src/pagerduty-comms-adapter';

const ctx = { tenantId: 't-1', incidentId: 'inc-1', sentBy: 'human-1' };

function harness(access: PagerDutyWriteAccess) {
  const resolveAccess = jest.fn().mockResolvedValue(access);
  return { adapter: new PagerDutyCommsAdapter(resolveAccess), resolveAccess };
}

function okAccess(overrides: Partial<PagerDutyWriteClient> = {}): PagerDutyWriteAccess {
  return {
    ok: true,
    client: {
      acknowledge: jest.fn().mockResolvedValue({ ok: true, output: 'ack' }),
      resolve: jest.fn().mockResolvedValue({ ok: true, output: 'resolved' }),
      addNote: jest.fn().mockResolvedValue({ ok: true, output: 'note-1' }),
      ...overrides,
    },
  };
}

describe('PagerDutyCommsAdapter', () => {
  it('supports only pagerduty: targets', () => {
    const { adapter } = harness({ ok: false, reason: 'not-configured' });
    expect(adapter.channelKinds()).toEqual(['pagerduty']);
    expect(adapter.supports('pagerduty:acknowledge:PD1')).toBe(true);
    expect(adapter.supports('opsgenie:close:AL1')).toBe(false);
    expect(adapter.supports('#incidents')).toBe(false);
  });

  it('dispatches acknowledge/resolve/note by the verb encoded in the channel (M1)', async () => {
    const client = okAccess();
    const { adapter } = harness(client);

    const ack = await adapter.send({ channel: 'pagerduty:acknowledge:PD123', body: '' }, ctx);
    expect(ack).toEqual({ ok: true, simulated: false, output: 'ack' });
    expect((client as { ok: true; client: PagerDutyWriteClient }).client.acknowledge).toHaveBeenCalledWith('PD123');

    const res = await adapter.send({ channel: 'pagerduty:resolve:PD123', body: '' }, ctx);
    expect(res).toEqual({ ok: true, simulated: false, output: 'resolved' });

    const note = await adapter.send({ channel: 'pagerduty:note:PD123', body: 'linked room: https://…' }, ctx);
    expect(note).toEqual({ ok: true, simulated: false, output: 'note-1' });
    expect((client as { ok: true; client: PagerDutyWriteClient }).client.addNote).toHaveBeenCalledWith('PD123', 'linked room: https://…');
  });

  it('an explicit failed result when writes are disabled — NEVER simulated:true (S7)', async () => {
    const { adapter } = harness({ ok: false, reason: 'writes-disabled' });
    const r = await adapter.send({ channel: 'pagerduty:acknowledge:PD123', body: '' }, ctx);
    expect(r).toEqual({ ok: false, simulated: false, error: 'pagerduty writes not enabled for this tenant' });
  });

  it('an explicit failed result when the tenant has no PagerDuty configured at all', async () => {
    const { adapter } = harness({ ok: false, reason: 'not-configured' });
    const r = await adapter.send({ channel: 'pagerduty:acknowledge:PD123', body: '' }, ctx);
    expect(r).toEqual({ ok: false, simulated: false, error: 'pagerduty not configured for tenant' });
  });

  it('refuses a channel addressed to a different provider', async () => {
    const { adapter } = harness(okAccess());
    // supports() would already exclude this via selectAdapter in production;
    // asserted directly here as defense-in-depth.
    await expect(adapter.send({ channel: 'opsgenie:close:AL1', body: '' }, ctx)).resolves.toMatchObject({ ok: false, error: expect.stringMatching(/paging-target|does not address/) });
  });

  it('surfaces a write-call rejection as a failure, not an exception', async () => {
    const { adapter } = harness(okAccess({ acknowledge: jest.fn().mockResolvedValue({ ok: false, error: 'PagerDuty HTTP 403' }) }));
    const r = await adapter.send({ channel: 'pagerduty:acknowledge:PD123', body: '' }, ctx);
    expect(r).toEqual({ ok: false, simulated: false, error: 'PagerDuty HTTP 403' });
  });

  it('summarizes a thrown error rather than leaking a raw response', async () => {
    const { adapter } = harness(okAccess({ acknowledge: jest.fn().mockRejectedValue(new Error('ECONNRESET')) }));
    const r = await adapter.send({ channel: 'pagerduty:acknowledge:PD123', body: '' }, ctx);
    expect(r.ok).toBe(false);
    expect(r.error).toContain('pagerduty error: ECONNRESET');
  });
});
