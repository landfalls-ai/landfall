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
import { EDGE_INTERRUPT_DELIVERED, GOVERNANCE_EVENT_TYPES } from '@landfall/contracts';

import { EdgeRoutingService, attributionOf } from './edge-routing.service';
import { JoinedHumansService } from './joined-humans.service';
import type { AdmissionGateService } from '../vetting/admission-gate.service';
import type { IncidentsService } from '../incidents/incidents.service';
import type { RealtimePublisher } from '../realtime/realtime.publisher';
import type { AppConfigService } from '@landfall/config';

const SLUG = 'acme';
// A UUID, because `withTenant` asserts one before it touches the client — and
// the retraction-mode read below goes through `withTenant` on the stub.
const TENANT = '0199a0f0-0000-7000-8000-0000000000ee';
const INCIDENT = '0199a0f0-0000-7000-8000-0000000000aa';
const DANA = '0199a0f0-0000-7000-8000-0000000000bb';
const RAE = '0199a0f0-0000-7000-8000-0000000000cc';

interface Published {
  tenantId: string;
  incidentId: string;
  actor: { humanActorId: string };
  delivery: {
    seq: number;
    tier: string;
    trigger: string;
    ruleId: string;
    attribution: { displayName: string };
    retraction?: { kind: string; statement: string; removal: Record<string, unknown> };
  };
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
  /** The `organizations.retraction_delivery_mode` column, as the stub Prisma
   * client below serves it. `null` is the NULL column (→ the default). */
  retractionDeliveryMode: string | null = null;
  /** Set to make the column read THROW — the "unreadable, use the default" branch. */
  prismaFails = false;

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
      effectiveGate: async () => ({ policy: undefined, gateEnabled: this.gateEnabled, mode: this.gateEnabled ? 'on' : 'off' }),
    } as unknown as AdmissionGateService;
    const publisher = {
      bindAddressedRouter: () => undefined,
      publishAddressedDelivery: (tenantId: string, incidentId: string, actor: never, delivery: never) => {
        this.published.push({ tenantId, incidentId, actor, delivery } as unknown as Published);
      },
    } as unknown as RealtimePublisher;
    const config = { vetting: {} } as unknown as AppConfigService;
    // Enough of a Prisma client for `withTenant` (a transaction that sets the
    // GUC, then one `organization.findUnique`) — the shape `slugFor` and the
    // retraction-mode read both use.
    const prisma = {
      $transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
        if (this.prismaFails) throw new Error('connection refused');
        return fn({
          $executeRaw: async () => 0,
          organization: {
            findUnique: async () => ({ slug: SLUG, retractionDeliveryMode: this.retractionDeliveryMode }),
          },
        });
      },
    } as never;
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

  /** An agent session of `humanActorId` RECEIVED the main context through `throughSeq`
   * — the durable `governance.pulled` row the recorder appends (FR-014). */
  pull(humanActorId: string, throughSeq: number): void {
    this.push(
      GOVERNANCE_EVENT_TYPES.pulled,
      {
        humanActorId,
        agentInstanceId: `agent-${humanActorId}`,
        kind: 'agent',
        channel: 'agent-session',
        route: 'delta',
        throughSeq,
        at: new Date().toISOString(),
      },
      { actorType: 'human', actorId: humanActorId },
    );
  }

  /**
   * The Main-Context Governance scenario: Dana and Rae are joined edge
   * participants; the on-call stages a finding that RAE corroborates (so it is
   * admitted and Rae is a contributor); both pull it; an agent flags it and,
   * with the on-call's concurring vote, the tally crosses and the vetting
   * service appends the derived `context.quarantined` row as SYSTEM.
   * Returns that row — the event under test — and the finding's seq.
   */
  retractionScenario(): { quarantined: TimelineEvent; findingSeq: number } {
    this.gateEnabled = true;
    this.join(DANA, 'Dana R.');
    this.join(RAE, 'Rae P.');
    const staged = this.push(
      'claim.staged',
      { statement: 'origin pool unhealthy on 3 hosts', claimClass: 'observation', humanActorId: 'u-oncall', displayName: 'On-call', kind: 'member', at: new Date().toISOString() },
      { actorType: 'human', actorId: 'u-oncall' },
    );
    const findingSeq = staged.seq as number;
    this.push(
      'claim.corroborated',
      { claimSeq: findingSeq, position: 'corroborate', reason: 'confirmed from the LB health panel', humanActorId: RAE, displayName: 'Rae P.', kind: 'member', at: new Date().toISOString() },
      { actorType: 'human', actorId: RAE },
    );
    const admittedHead = this.seq; // both pulls happen AFTER the item entered
    this.pull(DANA, admittedHead);
    this.pull(RAE, admittedHead);
    this.push(
      'context.flagged',
      { targetSeq: findingSeq, reason: 'the LB panel was stale', humanActorId: 'u-oncall', agentInstanceId: 'agent-oncall', displayName: 'On-call', kind: 'agent', at: new Date().toISOString() },
      { actorType: 'human', actorId: 'u-oncall' },
    );
    this.push(
      'context.voted',
      { targetSeq: findingSeq, stance: 'concur', reason: 'hosts report healthy on a fresh probe', humanActorId: 'u-oncall', agentInstanceId: 'agent-oncall', displayName: 'On-call', kind: 'agent', at: new Date().toISOString() },
      { actorType: 'human', actorId: 'u-oncall' },
    );
    this.push(
      'context.voted',
      { targetSeq: findingSeq, stance: 'concur', reason: 'agreed, the probe is authoritative', humanActorId: 'u-oncall', displayName: 'On-call', kind: 'member', at: new Date().toISOString() },
      { actorType: 'human', actorId: 'u-oncall' },
    );
    const quarantined = this.push(
      'context.quarantined',
      { targetSeq: findingSeq, trigger: 'tally', rejectionReason: 'the LB panel was stale', at: new Date().toISOString() },
      { actorType: 'system' },
    );
    return { quarantined, findingSeq };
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

  it('never routes a `governance.pulled` record — bookkeeping, not context (FR-018)', async () => {
    // A pull records that an agent RECEIVED the main context. Routing it would
    // deliver the record of a delivery, and every delivery is a read that could
    // append another pull. Same shape of loop as the interrupt spend above, and
    // wrong independently: the row is about the agent, never for it.
    const h = new Harness();
    h.join(DANA, 'Dana R.');
    const pulled = h.push(
      GOVERNANCE_EVENT_TYPES.pulled,
      {
        humanActorId: DANA,
        agentInstanceId: `agent-${DANA}`,
        displayName: 'Dana R.',
        kind: 'agent',
        channel: 'agent-session',
        route: 'delta',
        throughSeq: 0,
        at: new Date().toISOString(),
      },
      { actorType: 'human', actorId: DANA },
    );

    await h.service().routeAppended(TENANT, INCIDENT, pulled);
    expect(h.published).toEqual([]);
    // And nothing was spent recording a delivery that never happened.
    expect(h.events.filter((e) => e.type === EDGE_INTERRUPT_DELIVERED)).toEqual([]);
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

describe('EdgeRoutingService — a retracted main-context item reaches the agents that pulled it (FR-021)', () => {
  const byHuman = (h: Harness, humanActorId: string) =>
    h.published.find((p) => p.actor.humanActorId === humanActorId)?.delivery;

  it('urgency-routing (the NULL column): only the contributor is interrupted; the other puller gets next-turn', async () => {
    const h = new Harness();
    h.retractionDeliveryMode = null;
    const { quarantined, findingSeq } = h.retractionScenario();

    const outcomes = await h.service().route(SLUG, INCIDENT, quarantined);

    const dana = outcomes.find((o) => o.humanActorId === DANA)!;
    const rae = outcomes.find((o) => o.humanActorId === RAE)!;
    expect(rae.decision.tier).toBe('interrupt');
    expect(rae.decision.trigger).toBe('pulled-item-retracted');
    expect(rae.decision.ruleId).toBe('route.interrupt.pulled-item-retracted.v1');
    expect(rae.decision.contributions.join(' | ')).toContain('you contributed to it');
    expect(dana.decision.tier).toBe('next-turn');
    expect(dana.decision.trigger).toBe('pulled-item-retracted');

    // Both are DELIVERED, with the removal trail on the wire (statement + why).
    expect(h.published).toHaveLength(2);
    for (const who of [DANA, RAE]) {
      const d = byHuman(h, who)!;
      expect(d.trigger).toBe('pulled-item-retracted');
      expect(d.retraction).toBeDefined();
      expect(d.retraction!.kind).toBe('finding');
      expect(d.retraction!.statement).toBe('origin pool unhealthy on 3 hosts');
      expect(d.retraction!.removal).toMatchObject({ trigger: 'tally', quarantinedAtSeq: quarantined.seq });
      const votes = d.retraction!.removal.votes as Array<{ reason?: string }>;
      expect(votes.map((v) => v.reason)).toContain('hosts report healthy on a fresh probe');
    }
    // Attributed to the platform: the derived row is SYSTEM-authored.
    expect(byHuman(h, RAE)!.attribution.displayName).toBe('Landfall');

    // ONE spend, Rae's, and it names the cause.
    const spends = h.events.filter((e) => e.type === EDGE_INTERRUPT_DELIVERED);
    expect(spends).toHaveLength(1);
    expect(spends[0]!.payload).toMatchObject({ humanActorId: RAE, trigger: 'pulled-item-retracted', causeSeq: quarantined.seq });
    expect(Number((spends[0]!.payload ?? {})['causeSeq'])).not.toBe(findingSeq);
  });

  it('always-interrupt: every agent that pulled it is interrupted, one spend each', async () => {
    const h = new Harness();
    h.retractionDeliveryMode = 'always-interrupt';
    const { quarantined } = h.retractionScenario();

    const outcomes = await h.service().route(SLUG, INCIDENT, quarantined);

    expect(outcomes.map((o) => o.decision.tier)).toEqual(['interrupt', 'interrupt']);
    expect(outcomes.every((o) => o.decision.trigger === 'pulled-item-retracted')).toBe(true);
    expect(h.published.map((p) => p.delivery.tier)).toEqual(['interrupt', 'interrupt']);
    const spends = h.events.filter((e) => e.type === EDGE_INTERRUPT_DELIVERED);
    expect(spends.map((e) => (e.payload ?? {})['humanActorId']).sort()).toEqual([DANA, RAE].sort());
  });

  it('next-interaction: nobody is interrupted, both learn on their next turn, nothing is spent', async () => {
    const h = new Harness();
    h.retractionDeliveryMode = 'next-interaction';
    const { quarantined } = h.retractionScenario();

    const outcomes = await h.service().route(SLUG, INCIDENT, quarantined);

    expect(outcomes.map((o) => o.decision.tier)).toEqual(['next-turn', 'next-turn']);
    expect(outcomes.every((o) => o.decision.trigger === 'pulled-item-retracted')).toBe(true);
    expect(h.published).toHaveLength(2);
    expect(h.published.every((p) => p.delivery.retraction !== undefined)).toBe(true);
    expect(h.events.filter((e) => e.type === EDGE_INTERRUPT_DELIVERED)).toHaveLength(0);
  });

  it('a participant whose agent never pulled the item is not retracted from — the row is routine for them', async () => {
    const h = new Harness();
    h.retractionDeliveryMode = 'always-interrupt';
    h.gateEnabled = true;
    h.join(DANA, 'Dana R.');
    const staged = h.push(
      'claim.staged',
      { statement: 'x', claimClass: 'observation', humanActorId: 'u-oncall', displayName: 'On-call', kind: 'member', at: new Date().toISOString() },
      { actorType: 'human', actorId: 'u-oncall' },
    );
    h.push(
      'claim.corroborated',
      { claimSeq: staged.seq, position: 'corroborate', humanActorId: RAE, displayName: 'Rae P.', kind: 'member', at: new Date().toISOString() },
      { actorType: 'human', actorId: RAE },
    );
    // No pull for Dana at all.
    const quarantined = h.push(
      'context.quarantined',
      { targetSeq: staged.seq, trigger: 'tally', rejectionReason: 'wrong', at: new Date().toISOString() },
      { actorType: 'system' },
    );

    const [dana] = await h.service().route(SLUG, INCIDENT, quarantined);
    expect(dana!.decision.trigger).not.toBe('pulled-item-retracted');
    expect(dana!.decision.tier).toBe('available-on-read');
    expect(h.published).toEqual([]);
  });

  it('an UNREADABLE mode column falls back to the default, never to the loud mode', async () => {
    const h = new Harness();
    h.prismaFails = true;
    const { quarantined } = h.retractionScenario();

    const outcomes = await h.service().route(SLUG, INCIDENT, quarantined);

    // `urgency-routing` behaviour: Rae (contributor) interrupted, Dana next-turn.
    expect(outcomes.find((o) => o.humanActorId === RAE)!.decision.tier).toBe('interrupt');
    expect(outcomes.find((o) => o.humanActorId === DANA)!.decision.tier).toBe('next-turn');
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
