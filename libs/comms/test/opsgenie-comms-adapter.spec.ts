// opsgenie-comms-adapter.spec.ts — the Opsgenie CommsAdapter through a fake
// write client. No real api.opsgenie.com call anywhere in this file.
import { OpsgenieCommsAdapter, type OpsgenieWriteAccess, type OpsgenieWriteClient } from '../src/opsgenie-comms-adapter';

const ctx = { tenantId: 't-1', incidentId: 'inc-1', sentBy: 'human-1' };

function harness(access: OpsgenieWriteAccess) {
  return { adapter: new OpsgenieCommsAdapter(jest.fn().mockResolvedValue(access)) };
}

function okAccess(overrides: Partial<OpsgenieWriteClient> = {}): OpsgenieWriteAccess & { ok: true } {
  return {
    ok: true,
    client: {
      acknowledge: jest.fn().mockResolvedValue({ ok: true, requestId: 'req-1' }),
      close: jest.fn().mockResolvedValue({ ok: true, requestId: 'req-2' }),
      addNote: jest.fn().mockResolvedValue({ ok: true, requestId: 'req-3' }),
      ...overrides,
    },
  };
}

describe('OpsgenieCommsAdapter', () => {
  it('supports only opsgenie: targets', () => {
    const { adapter } = harness({ ok: false, reason: 'not-configured' });
    expect(adapter.channelKinds()).toEqual(['opsgenie']);
    expect(adapter.supports('opsgenie:close:AL1')).toBe(true);
    expect(adapter.supports('pagerduty:acknowledge:PD1')).toBe(false);
  });

  it('dispatches acknowledge/close/note by the verb encoded in the channel (M1)', async () => {
    const access = okAccess();
    const { adapter } = harness(access);

    await adapter.send({ channel: 'opsgenie:acknowledge:AL1', body: '' }, ctx);
    expect(access.client.acknowledge).toHaveBeenCalledWith('AL1');

    await adapter.send({ channel: 'opsgenie:close:AL1', body: '' }, ctx);
    expect(access.client.close).toHaveBeenCalledWith('AL1');

    await adapter.send({ channel: 'opsgenie:note:AL1', body: 'linked room' }, ctx);
    expect(access.client.addNote).toHaveBeenCalledWith('AL1', 'linked room');
  });

  it('a "sent" outcome carries the async requestId, and never claims completion (S4)', async () => {
    const { adapter } = harness(okAccess());
    const r = await adapter.send({ channel: 'opsgenie:acknowledge:AL1', body: '' }, ctx);
    expect(r).toEqual({ ok: true, simulated: false, output: 'accepted (requestId=req-1)' });
  });

  it('an explicit failed result when writes are disabled — never simulated:true (S7)', async () => {
    const { adapter } = harness({ ok: false, reason: 'writes-disabled' });
    const r = await adapter.send({ channel: 'opsgenie:close:AL1', body: '' }, ctx);
    expect(r).toEqual({ ok: false, simulated: false, error: 'opsgenie writes not enabled for this tenant' });
  });

  it('a synchronous 401/403-shaped rejection is a plain failure, not thrown', async () => {
    const { adapter } = harness(okAccess({ close: jest.fn().mockResolvedValue({ ok: false, error: 'Opsgenie HTTP 403' }) }));
    const r = await adapter.send({ channel: 'opsgenie:close:AL1', body: '' }, ctx);
    expect(r).toEqual({ ok: false, simulated: false, error: 'Opsgenie HTTP 403' });
  });
});
