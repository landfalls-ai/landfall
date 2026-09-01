// edge-routing.spec.ts — the SERVICE half of the relevance router
// (Landfall Edge T088/T089/T094; FR-016–FR-023, `data-model.md` §9).
//
// The pure ladder is asserted in `libs/context-frame/test/route.spec.ts`. What
// is asserted HERE is everything the ladder cannot know about: who is in the
// room, what the tenant's real gate says, whether the spend was durably
// recorded, and what happens when any of that is missing.
//
// Every one of these failures is SILENT in production. A budget that is not
// recorded still interrupts. An unattributable entry still renders. A stale read
// still returns a number. Nothing throws in any of them.
import { ConflictException } from '@nestjs/common';
import type { TimelineEvent } from '@landfall/contracts';
import { EDGE_INTERRUPT_DELIVERED } from '@landfall/contracts';

import { EdgeRoutingService, attributionOf } from './edge-routing.service';
import { JoinedHumansService } from './joined-humans.service';
import type { AdmissionGateService } from '../vetting/admission-gate.service';
import type { IncidentsService } from '../incidents/incidents.service';
import type { RealtimePublisher } from '../realtime/realtime.publisher';
import type { AppConfigService } from '@landfall/config';

const SLUG = 'acme';
const TENANT = 'tenant-1';
const INCIDENT = '0199a0f0-0000-7000-8000-0000000000aa';
const DANA = '0199a0f0-0000-7000-8000-0000000000bb';

interface Published {
  tenantId: string;
  incidentId: string;
  actor: { humanActorId: string };
  delivery: { seq: number; tier: string; trigger: string; ruleId: string; attribution: { displayName: string } };
}

class Harness {
  readonly events: TimelineEvent[] = [];
  readonly published: Published[] = [];
  /** Set to make every append fail — the "spend could not be recorded" branch. */
  appendFails = false;
  /** Set to make the read report a head BEHIND the routed event — the stale
   * branch T089 fails closed on. */
  hideHead = false;
  gateEnabled = false;

  private seq = 0;

  push(type: string, payload: Record<string, unknown>, actor?: { actorType: 'human' | 'system'; actorId?: string }): TimelineEvent {
    const event = {
      seq: this.seq++,
      type,
      payload,
      // ⚠️ RELATIVE TO NOW, NOT A FIXED DATE. `JoinedHumansService`'s
      // denominator is humans whose HEARTBEAT LEASE is live — the same single
      // liveness signal T220 releases claims off — so a fixture pinned to a
      // literal timestamp silently ages out of the roster and every assertion
      // here becomes "nobody was in the room", which passes nothing and looks
      // like a routing bug.
      occurredAt: new Date(Date.now() - 1_000 + this.seq).toISOString(),
      ...(actor ? { actorType: actor.actorType, actorId: actor.actorId } : {}),
    } as unknown as TimelineEvent;
    this.events.push(event);
    return event;
  }

  incidents(): IncidentsService {
    return {
      resolveTenantId: async () => TENANT,
      getTimelineByTenant: async () => (this.hideHead ? this.events.slice(0, -1) : [...this.events]),
      getTimeline: async () => [...this.events],
      appendEvent: async (
        _slug: string,
        _incidentId: string,
        dto: { type: string; expectedSeq: number; payload: Record<string, unknown> },
      ) => {
        if (this.appendFails) throw new ConflictException('seq taken');
        return this.push(dto.type, dto.payload, { actorType: 'human' });
      },
    } as unknown as IncidentsService;
  }

  service(): EdgeRoutingService {
    const incidents = this.incidents();
    const gate = {
      effectiveGate: async () => ({ policy: undefined, gateEnabled: this.gateEnabled, mode: 'off' }),
    } as unknown as AdmissionGateService;
    const publisher = {
      bindAddressedRouter: () => undefined,
      publishAddressedDelivery: (tenantId: string, incidentId: string, actor: never, delivery: never) => {
        this.published.push({ tenantId, incidentId, actor, delivery } as unknown as Published);
      },
    } as unknown as RealtimePublisher;
    const config = { vetting: {} } as unknown as AppConfigService;
    const prisma = {} as never;
    return new EdgeRoutingService(
      incidents,
      gate,
      new JoinedHumansService(incidents),
      publisher,
      config,
      prisma,
    );
  }

  /** A joined edge participant, live-leased by virtue of the timestamps above. */
  join(humanActorId: string, displayName: string): void {
    this.push(
      'edge.participant.joined',
      { humanActorId, agentInstanceId: `agent-${humanActorId}`, displayName, kind: 'member' },
      { actorType: 'human', actorId: humanActorId },
    );
  }
}

describe('EdgeRoutingService — who gets addressed at all', () => {
  it('routes to a joined EDGE participant and spends the budget durably', async () => {
    const h = new Harness();
    h.join(DANA, 'Dana R.');
    h.push('severity.changed', { severity: 'sev3', displayName: 'On-call' }, { actorType: 'human', actorId: 'u-oncall' });
    const escalation = h.push(
      'severity.changed',
      { severity: 'sev1', displayName: 'On-call' },
      { actorType: 'human', actorId: 'u-oncall' },
    );

    const outcomes = await h.service().route(SLUG, INCIDENT, escalation);

    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]!.decision.tier).toBe('interrupt');
    expect(h.published).toHaveLength(1);
    expect(h.published[0]!.delivery.trigger).toBe('severity-escalated');

    // ⚠️ THE SPEND IS A DURABLE TIMELINE EVENT, NOT A COUNTER (T087). Folded per
    // request, so it is replica-safe by construction — and SC-004 becomes
    // auditable from the post-incident record for free.
    const spends = h.events.filter((e) => e.type === EDGE_INTERRUPT_DELIVERED);
    expect(spends).toHaveLength(1);
    // T094 — the NAMED rule on the record, not only in a log line.
    expect(spends[0]!.payload).toMatchObject({
      humanActorId: DANA,
      trigger: 'severity-escalated',
      ruleId: 'route.interrupt.severity-escalated.v1',
      causeSeq: escalation.seq,
    });
  });

  it('does not route to a human with no EDGE session — nobody is listening on that room', async () => {
    // `realtime.gateway.ts` joins the addressed room for EDGE-scoped sockets
    // only (T091), so routing to a web-only member would spend an interrupt
    // budget on a delivery with no subscriber — and FR-020's ceiling would then
    // be consumed by somebody who was never interrupted.
    const h = new Harness();
    h.push('chat.message', { text: 'looking at the ALB' }, { actorType: 'human', actorId: 'u-web-only' });
    const escalation = h.push('severity.changed', { severity: 'sev1', displayName: 'On-call' }, { actorType: 'human', actorId: 'u-oncall' });

    expect(await h.service().route(SLUG, INCIDENT, escalation)).toEqual([]);
    expect(h.published).toEqual([]);
    expect(h.events.filter((e) => e.type === EDGE_INTERRUPT_DELIVERED)).toHaveLength(0);
  });

  it('never routes an `edge.interrupt.delivered` back through the router', async () => {
    // ⚠️ A REAL LOOP, NOT TIDINESS. Spending an interrupt APPENDS one; every
    // append reaches the publisher; every append would therefore route — and
    // spend another, forever.
    const h = new Harness();
    h.join(DANA, 'Dana R.');
    const spend = h.push(EDGE_INTERRUPT_DELIVERED, {
      humanActorId: DANA,
      trigger: 'severity-escalated',
      ruleId: 'route.interrupt.severity-escalated.v1',
      causeSeq: 1,
    });

    await h.service().routeAppended(TENANT, INCIDENT, spend);
    expect(h.published).toEqual([]);
  });
});

describe('EdgeRoutingService — the three things it fails CLOSED on', () => {
  it('(1) a STALE read demotes rather than interrupts (T089)', async () => {
    // Deliberately the OPPOSITE of `RedisThrottlerStorage`'s documented
    // fail-open, which is exactly why that mechanism was rejected for this
    // budget: a rate limiter that fails open lets some extra requests through;
    // an interrupt budget that fails open lets an outage interrupt six people
    // without limit.
    const h = new Harness();
    h.join(DANA, 'Dana R.');
    h.push('severity.changed', { severity: 'sev3', displayName: 'On-call' }, { actorType: 'human', actorId: 'u-oncall' });
    const escalation = h.push('severity.changed', { severity: 'sev1', displayName: 'On-call' }, { actorType: 'human', actorId: 'u-oncall' });
    h.hideHead = true; // the read does not reach the event being routed

    const [outcome] = await h.service().route(SLUG, INCIDENT, escalation);

    // DEMOTED, not dropped and not interrupted. The event itself is committed —
    // the publisher only calls the router after an append returned — so it is
    // still delivered; what is unknown is the BUDGET, and an unknown budget is
    // not an empty one.
    expect(outcome!.decision.tier).toBe('next-turn');
    expect(outcome!.decision.ruleId).toBe('route.budget.fail-closed.v1');
    expect(h.published).toHaveLength(1);
    expect(h.published[0]!.delivery.tier).toBe('next-turn');
    // And nothing was spent against a count we could not trust.
    expect(h.events.filter((e) => e.type === EDGE_INTERRUPT_DELIVERED)).toHaveLength(0);
  });

  it('(2) an unrecordable spend DEMOTES the interrupt, and still delivers it', async () => {
    const h = new Harness();
    h.join(DANA, 'Dana R.');
    h.push('severity.changed', { severity: 'sev3', displayName: 'On-call' }, { actorType: 'human', actorId: 'u-oncall' });
    const escalation = h.push('severity.changed', { severity: 'sev1', displayName: 'On-call' }, { actorType: 'human', actorId: 'u-oncall' });
    h.appendFails = true;

    const [outcome] = await h.service().route(SLUG, INCIDENT, escalation);

    // An interrupt delivered without a durable spend is a budget that silently
    // does not exist. Demoted — never dropped.
    expect(outcome!.decision.tier).toBe('next-turn');
    expect(outcome!.decision.ruleId).toBe('route.budget.spend-failed.v1');
    expect(h.published).toHaveLength(1);
    expect(h.published[0]!.delivery.tier).toBe('next-turn');
  });

  it('(3) an unattributable entry is DROPPED, not published anonymously (FR-022)', async () => {
    // `acp-extension.md` §2, verbatim: "an entry whose attribution cannot be
    // resolved is dropped, not sent unattributed." An update reaching an agent
    // without saying who produced it is one that agent can report as its own
    // discovery — and no later stage can detect or undo that.
    const h = new Harness();
    h.join(DANA, 'Dana R.');
    const finding = h.push('edge.finding', { text: 'no name anywhere', humanActorId: 'u-ghost' });

    const [outcome] = await h.service().route(SLUG, INCIDENT, finding);

    expect(outcome!.droppedReason).toBe('unattributable');
    expect(outcome!.published).toBe(false);
    expect(h.published).toEqual([]);
  });
});

describe('EdgeRoutingService — the gate it reads is the TENANT’s real one', () => {
  it('with the gate off, a claim is delivered but never as an interruption', async () => {
    const h = new Harness();
    h.gateEnabled = false;
    h.join(DANA, 'Dana R.');
    const claim = h.push(
      'claim.staged',
      { statement: 'the CDN rollback caused it', class: 'causal', displayName: 'On-call', kind: 'member' },
      { actorType: 'human', actorId: 'u-oncall' },
    );

    const [outcome] = await h.service().route(SLUG, INCIDENT, claim);

    expect(outcome!.decision.tier).not.toBe('interrupt');
    expect(h.events.filter((e) => e.type === EDGE_INTERRUPT_DELIVERED)).toHaveLength(0);
  });
});

describe('attributionOf — FR-022, and the fallback that keeps escalations deliverable', () => {
  const roster = (id: string): string | undefined => (id === DANA ? 'Dana R.' : undefined);

  it('prefers the display name stamped on the payload', () => {
    expect(attributionOf({ type: 'edge.finding', payload: { displayName: 'Rae P.', kind: 'member' } }, roster))
      .toEqual({ displayName: 'Rae P.', actorKind: 'member' });
  });

  it('falls back to the ROSTER for an event whose payload carries no name', () => {
    // ⚠️ NOT POLITENESS. `appendEventInTx` stamps `displayName` onto chat and
    // participant events only (#1305) — a `severity.changed` a member appended
    // from the web app carries `actorId` and no name. Without this the FR-019
    // trigger most likely to matter would be dropped as unattributable every
    // single time, silently, while every other tier kept working.
    expect(
      attributionOf({ type: 'severity.changed', actorType: 'human', actorId: DANA, payload: { severity: 'sev1' } }, roster),
    ).toEqual({ displayName: 'Dana R.', actorKind: 'member' });
  });

  it('names the platform for a SYSTEM-authored event rather than leaving it anonymous', () => {
    expect(attributionOf({ type: 'edge.action.refused', actorType: 'system', payload: {} }, roster)).toEqual({
      displayName: 'Landfall',
      actorKind: 'system',
    });
  });

  it('returns undefined — the caller’s signal to DROP — when nothing resolves', () => {
    expect(attributionOf({ type: 'edge.finding', payload: { text: 'x' } }, roster)).toBeUndefined();
  });

  it('carries the agent label so "Dana" and "Dana’s Claude Code session" stay distinguishable', () => {
    expect(
      attributionOf({ type: 'edge.finding', payload: { displayName: 'Dana R.', kind: 'agent', edgeAgentLabel: 'Claude Code' } }, roster),
    ).toEqual({ displayName: 'Dana R.', actorKind: 'agent', agentLabel: 'Claude Code' });
  });
});
