import { buildHeartbeatSilenceTrigger, buildHeartbeatRecoveryTrigger, type HeartbeatLike } from '../src/trigger-builder';

const heartbeat: HeartbeatLike = {
  id: 'hb-1',
  name: 'nightly-backup',
  expectedIntervalSeconds: 3600,
  graceSeconds: 300,
  lastSeenAt: null,
  createdAt: new Date('2026-09-10T00:00:00.000Z'),
};

describe('buildHeartbeatSilenceTrigger', () => {
  it('produces the same deliveryId across two sweep ticks over the same still-silent episode (research.md R2)', () => {
    const t1 = buildHeartbeatSilenceTrigger(heartbeat, new Date('2026-09-11T00:00:00.000Z'));
    const t2 = buildHeartbeatSilenceTrigger(heartbeat, new Date('2026-09-11T00:05:00.000Z'));
    expect(t1.externalRef?.deliveryId).toBe(t2.externalRef?.deliveryId);
    expect(t1.externalRef?.id).toBe('hb-1');
    expect(t1.externalRef?.system).toBe('heartbeat');
  });

  it('produces a DIFFERENT deliveryId once the anchor changes (a real ping moved lastSeenAt)', () => {
    const t1 = buildHeartbeatSilenceTrigger(heartbeat, new Date('2026-09-11T00:00:00.000Z'));
    const recovered: HeartbeatLike = { ...heartbeat, lastSeenAt: new Date('2026-09-11T00:10:00.000Z') };
    const t2 = buildHeartbeatSilenceTrigger(recovered, new Date('2026-09-11T02:00:00.000Z'));
    expect(t1.externalRef?.deliveryId).not.toBe(t2.externalRef?.deliveryId);
  });

  it('sets source, kind, deliveryIdSource and rawPayload correctly', () => {
    const t = buildHeartbeatSilenceTrigger(heartbeat, new Date('2026-09-11T00:00:00.000Z'));
    expect(t.source).toBe('heartbeat');
    expect(t.kind).toBe('trigger');
    expect(t.deliveryIdSource).toBe('provider');
    expect(t.rawPayload).toEqual({});
    expect(t.entityHints).toEqual(['hb-1']);
    expect(t.title).toContain('nightly-backup');
  });
});

describe('buildHeartbeatRecoveryTrigger', () => {
  it('always produces a fresh deliveryId, even for the same heartbeat pinged twice', () => {
    const r1 = buildHeartbeatRecoveryTrigger(heartbeat, new Date('2026-09-11T00:00:00.000Z'));
    const r2 = buildHeartbeatRecoveryTrigger(heartbeat, new Date('2026-09-11T00:00:01.000Z'));
    expect(r1.externalRef?.deliveryId).not.toBe(r2.externalRef?.deliveryId);
  });

  it('sets kind: recovery and rawPayload: {}', () => {
    const r = buildHeartbeatRecoveryTrigger(heartbeat, new Date('2026-09-11T00:00:00.000Z'));
    expect(r.kind).toBe('recovery');
    expect(r.rawPayload).toEqual({});
    expect(r.source).toBe('heartbeat');
  });
});
