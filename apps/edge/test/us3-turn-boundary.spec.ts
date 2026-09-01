// us3-turn-boundary.spec.ts — FR-021 / US3 AS7 (Landfall Edge T082, with
// T092/T093's surfacing and Default-tier degradation).
//
// "A non-critical update arriving mid-turn WAITS until the agent's current turn
// completes." The failure it prevents is not an error message: it is an
// investigator's agent having its reasoning derailed by somebody else's routine
// finding, mid-thought, during an outage. Nothing crashes; the turn just comes
// back worse.
import type { IncidentDelivery } from '@landfall/contracts';

import { DeliverySurface, type SurfaceSinks } from '../src/daemon/delivery/surface';
import { downgradeForSession, type AttachTier, type SessionCapabilities } from '../src/daemon/delivery/downgrade';

const FULL: SessionCapabilities = { embeddedContext: true, steering: true };
const NO_STEERING: SessionCapabilities = { embeddedContext: true, steering: false };

function delivery(seq: number, tier: IncidentDelivery['tier'], over: Partial<IncidentDelivery> = {}): IncidentDelivery {
  return {
    seq,
    tier,
    trigger: tier === 'interrupt' ? 'severity-escalated' : 'routine',
    ruleId: tier === 'interrupt' ? 'route.interrupt.severity-escalated.v1' : 'route.tier.substantive.v1',
    attribution: { displayName: 'Rae P.', actorKind: 'member' },
    entry: { seq, type: 'edge.finding', payload: { text: 'something' } },
    ...over,
  };
}

interface Recorder extends SurfaceSinks {
  interrupted: IncidentDelivery[];
  batches: IncidentDelivery[][];
  alerts: string[];
}

function recorder(): Recorder {
  const interrupted: IncidentDelivery[] = [];
  const batches: IncidentDelivery[][] = [];
  const alerts: string[] = [];
  return {
    interrupted,
    batches,
    alerts,
    interrupt: (d) => interrupted.push(d),
    nextTurn: (b) => batches.push([...b]),
    alert: (r) => alerts.push(r.message),
  };
}

function surfaceAt(tier: AttachTier, capabilities: SessionCapabilities, sinks: Recorder): DeliverySurface {
  return new DeliverySurface({ sinks, tier: () => tier, capabilities: () => capabilities });
}

describe('FR-021 — a non-critical update arriving mid-turn WAITS for the boundary', () => {
  it('is queued, not surfaced, while a turn is running', () => {
    const sinks = recorder();
    const surface = surfaceAt('full', FULL, sinks);

    surface.beginTurn();
    const outcome = surface.receive(delivery(10, 'next-turn'));

    expect(outcome.action).toBe('queued');
    expect(sinks.batches).toHaveLength(0);
    expect(surface.pending().map((d) => d.seq)).toEqual([10]);
  });

  it('⚠️ THE REFUSAL IS STRUCTURAL: draining mid-turn returns NOTHING, so "delivered mid-turn" is unreachable', () => {
    // A design where the queue could be drained at any moment and callers were
    // merely EXPECTED to wait is a design where FR-021 holds until the first
    // caller that forgets — and that forgetting is invisible in review, in tests
    // and in production until an agent's turn is derailed by it.
    const sinks = recorder();
    const surface = surfaceAt('full', FULL, sinks);

    surface.beginTurn();
    surface.receive(delivery(11, 'next-turn'));

    expect(surface.drainForNextTurn()).toEqual([]);
    expect(sinks.batches).toHaveLength(0);
    // Still held — a refused drain must not consume the queue either.
    expect(surface.pending()).toHaveLength(1);
  });

  it('releases everything held, in `seq` order, once the turn completes', () => {
    const sinks = recorder();
    const surface = surfaceAt('full', FULL, sinks);

    surface.beginTurn();
    // Arrives out of order across a reconnect — `seq` is the only ordering
    // authority (Appendix A7), and arrival order means nothing.
    surface.receive(delivery(23, 'next-turn'));
    surface.receive(delivery(19, 'next-turn'));
    surface.receive(delivery(21, 'next-turn'));
    surface.endTurn();

    const released = surface.drainForNextTurn();
    expect(released.map((d) => d.seq)).toEqual([19, 21, 23]);
    expect(sinks.batches).toEqual([released]);
    expect(surface.pending()).toHaveLength(0);
  });

  it('an INTERRUPT does not wait — that is the entire difference between the two tiers', () => {
    const sinks = recorder();
    const surface = surfaceAt('full', FULL, sinks);

    surface.beginTurn();
    const outcome = surface.receive(delivery(30, 'interrupt'));

    expect(outcome.action).toBe('interrupted');
    expect(sinks.interrupted.map((d) => d.seq)).toEqual([30]);
  });

  it('`available-on-read` surfaces nothing at all — the mirror already has it', () => {
    const sinks = recorder();
    const surface = surfaceAt('full', FULL, sinks);
    expect(surface.receive(delivery(40, 'available-on-read')).action).toBe('mirrored');
    expect(sinks.interrupted).toHaveLength(0);
    expect(surface.pending()).toHaveLength(0);
  });
});

describe('T092 — Edge decides WHEN, never WHETHER (`acp-extension.md` §2)', () => {
  it('deduping is by `seq`, so a reconnect replay never re-interrupts', () => {
    // `live-room.ts`'s own header records that replay and live push OVERLAP BY
    // DESIGN. Without this, one blink of the office wifi re-interrupts an
    // investigator for everything they already saw — and it is the client half
    // of `acp-extension.md` §3's "must not be double-spent by a client retry".
    const sinks = recorder();
    const surface = surfaceAt('full', FULL, sinks);

    expect(surface.receive(delivery(50, 'interrupt')).action).toBe('interrupted');
    expect(surface.receive(delivery(50, 'interrupt')).action).toBe('duplicate');
    expect(sinks.interrupted).toHaveLength(1);
    expect(surface.stats.duplicates).toBe(1);
  });

  it('an unattributable entry is DROPPED, not surfaced unattributed (FR-022)', () => {
    const sinks = recorder();
    const surface = surfaceAt('full', FULL, sinks);
    const anonymous = {
      ...delivery(60, 'interrupt'),
      attribution: { displayName: '', actorKind: 'member' as const },
    };
    expect(surface.receive(anonymous).action).toBe('dropped-unattributed');
    expect(sinks.interrupted).toHaveLength(0);
  });

  it('does not re-tier anything — a decided tier is executed, never re-decided', () => {
    // The one property that makes the truth/politeness split real: given the
    // capability to execute it, whatever the server decided is what happens.
    const sinks = recorder();
    const surface = surfaceAt('full', FULL, sinks);
    surface.endTurn();
    expect(surface.receive(delivery(70, 'interrupt')).action).toBe('interrupted');
    expect(surface.receive(delivery(71, 'next-turn')).action).toBe('queued');
    expect(surface.receive(delivery(72, 'available-on-read')).action).toBe('mirrored');
  });
});

describe('T093 — Default-tier degradation, RECORDED rather than silent', () => {
  it('the Default tier downgrades `interrupt` to `next-turn` and raises a panel alert (A1: "No interrupt")', () => {
    const sinks = recorder();
    const surface = surfaceAt('default', FULL, sinks);

    const outcome = surface.receive(delivery(80, 'interrupt'));

    expect(outcome.action).toBe('queued');
    expect(outcome.downgrade).toMatchObject({ seq: 80, from: 'interrupt', to: 'next-turn', reason: 'attach-tier' });
    expect(sinks.interrupted).toHaveLength(0);
    expect(sinks.alerts).toHaveLength(1);
    expect(sinks.alerts[0]).toContain('cannot interrupt');
  });

  it('the downgrade is COUNTED, because SC-004 is about what reached the investigator', () => {
    // The budget was spent at the control plane either way, so an interruption
    // that arrived at a Default-tier session and became a next-turn entry COST
    // one and DELIVERED none. Uncounted, SC-004's accounting silently overstates
    // what people actually experienced.
    const sinks = recorder();
    const surface = surfaceAt('default', FULL, sinks);
    surface.receive(delivery(81, 'interrupt'));
    surface.receive(delivery(82, 'interrupt'));
    expect(surface.stats.downgraded).toBe(2);
    expect(surface.recordedDowngrades().map((d) => d.seq)).toEqual([81, 82]);
  });

  it('the Minimum tier is pull-only: everything lands in the mirror (A1)', () => {
    const sinks = recorder();
    const surface = surfaceAt('minimum', FULL, sinks);
    expect(surface.receive(delivery(83, 'interrupt')).action).toBe('mirrored');
    expect(surface.receive(delivery(84, 'next-turn')).action).toBe('mirrored');
    expect(surface.stats.downgraded).toBe(2);
  });

  it('an adapter that never advertised steering cannot be interrupted, even at the Full tier', () => {
    // Measured, not assumed (T002): `_meta.steering.supported` is true on Claude
    // Agent and Codex ONLY. Sending an unadvertised underscore request answers
    // `-32601` and BREAKS THE TURN, so optimism here costs the investigator's
    // running turn rather than a missed notification.
    const sinks = recorder();
    const surface = surfaceAt('full', NO_STEERING, sinks);
    const outcome = surface.receive(delivery(85, 'interrupt'));
    expect(outcome.action).toBe('queued');
    expect(outcome.downgrade?.reason).toBe('adapter-capability');
  });

  it('an adapter with no embedded context (Cursor, measured) delivers `available-on-read` only', () => {
    const sinks = recorder();
    const surface = surfaceAt('full', { embeddedContext: false, steering: false }, sinks);
    expect(surface.receive(delivery(86, 'next-turn')).action).toBe('mirrored');
  });

  it('is MONOTONE DOWNWARD: no combination of tier and capability ever makes a delivery louder', () => {
    const order = ['suppressed', 'available-on-read', 'next-turn', 'interrupt'] as const;
    const tiers: AttachTier[] = ['full', 'default', 'minimum', 'detached'];
    const caps: SessionCapabilities[] = [
      FULL,
      NO_STEERING,
      { embeddedContext: false, steering: true },
      { embeddedContext: false, steering: false },
    ];
    for (const decided of order) {
      for (const tier of tiers) {
        for (const capability of caps) {
          const { tier: got } = downgradeForSession(decided, tier, capability, 1);
          expect(order.indexOf(got)).toBeLessThanOrEqual(order.indexOf(decided));
        }
      }
    }
  });

  it('a `suppressed` decision stays suppressed — the client never resurrects one', () => {
    for (const tier of ['full', 'default', 'minimum', 'detached'] as AttachTier[]) {
      expect(downgradeForSession('suppressed', tier, FULL, 1)).toEqual({ tier: 'suppressed' });
    }
  });
});
