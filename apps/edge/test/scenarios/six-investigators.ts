// six-investigators.ts — quickstart.md §7's scenario, as a DETERMINISTIC EVAL
// (Landfall Edge T079/T080/T095; US3, SC-004, Principle VII).
//
// ⚠️ THIS IS NOT A TEST FIXTURE THAT HAPPENS TO BE REPLAYABLE. Principle VII
// requires that a scripted scenario double as an eval, and `data-model.md` §9
// says the router is pure with `now` INJECTED for exactly that reason. So the
// whole run — every event, every participant, every decision — is a pure
// function of this file's inputs, and `runScenario()` returns a value that can
// be `JSON.stringify`'d and compared byte for byte across runs. If that ever
// stops holding, the router has acquired a hidden input, and the scenario has
// stopped being evidence of anything.
//
// ⚠️ IT MODELS THE SERVICE, DELIBERATELY, AND ONLY THE PARTS THAT DECIDE. The
// spend fold, the "who holds which line" fold and the prior-severity projection
// are reproduced here from the same scripted timeline `EdgeRoutingService` would
// read them from — because the thing under test is the ROUTER, and putting a
// database in front of it would test Postgres. What is NOT modelled is
// re-implemented nowhere: the decision itself is `routeEvent`, imported, never
// approximated.
import {
  routeEvent,
  defaultInterruptPolicy,
  type InterruptPolicy,
  type RoomRoutingContext,
  type RouteParticipant,
  type FrameEvent,
} from '@landfall/context-frame';
import { IncidentDeliverySchema, type IncidentDelivery, type RoutingDecision } from '@landfall/contracts';

/** Frozen: a scenario whose clock moves is a scenario whose output moves. */
export const SCENARIO_NOW = Date.parse('2026-08-31T12:00:00.000Z');

export interface ScenarioParticipant {
  humanActorId: string;
  displayName: string;
  /** The line each investigator claimed. `own-line-ruled-out` needs somebody to
   * own something for it to be able to fire at all. */
  lineKey: string;
}

/** Six, because the failure US3 exists to prevent only appears with a room big
 * enough that "tell everybody" stops being a reasonable policy. */
export const PARTICIPANTS: readonly ScenarioParticipant[] = Object.freeze([
  { humanActorId: 'u-dana', displayName: 'Dana R.', lineKey: 'origin-rollback' },
  { humanActorId: 'u-rae', displayName: 'Rae P.', lineKey: 'cdn-cache-key' },
  { humanActorId: 'u-sam', displayName: 'Sam T.', lineKey: 'dns-propagation' },
  { humanActorId: 'u-noa', displayName: 'Noa L.', lineKey: 'alb-target-health' },
  { humanActorId: 'u-kit', displayName: 'Kit M.', lineKey: 'db-connection-pool' },
  { humanActorId: 'u-ash', displayName: 'Ash V.', lineKey: 'feature-flag-rollout' },
]);

/** The seq of the claim the script establishes as a confirmed root cause —
 * DERIVED from the script rather than pinned to a literal, so inserting an event
 * anywhere above it cannot silently point the gate-off assertion at a different
 * event while it keeps passing. */
export function rootCauseClaimSeq(events: readonly FrameEvent[] = scriptedTimeline()): number {
  const claim = events.find((e) => e.type === 'claim.staged');
  if (!claim || typeof claim.seq !== 'number') {
    throw new Error('the scenario must contain exactly one causal claim for T080 to assert against');
  }
  return claim.seq;
}

function at(offsetSeconds: number): string {
  return new Date(SCENARIO_NOW - 3_600_000 + offsetSeconds * 1_000).toISOString();
}

/**
 * The scripted stream.
 *
 * Ordered strictly by `seq` — the ONLY ordering authority (Appendix A7) — and
 * every timestamp is derived from {@link SCENARIO_NOW}, never from the wall
 * clock, so two runs on two machines produce the same bytes.
 *
 * The shape is chosen to exercise the ladder rather than to look like an
 * incident transcript:
 *
 *   • ORDINARY TRAFFIC each participant authored, so author suppression has
 *     something to suppress and everybody else has something to receive;
 *   • SIX INTERRUPT-ELIGIBLE EVENTS PER PARTICIPANT against a ceiling of four,
 *     so the budget clamp is crossed rather than approached;
 *   • THREE SEVERITY ESCALATIONS, which are critical for EVERY participant at
 *     once — spec.md:219's edge case, and the reason the budget has to be
 *     per-participant rather than per-incident;
 *   • ONE DE-ESCALATION, which must interrupt nobody;
 *   • ONE ESTABLISHED CAUSAL CLAIM, which is the whole content of T080.
 */
export function scriptedTimeline(): FrameEvent[] {
  const events: FrameEvent[] = [];
  let seq = 0;
  const push = (e: Omit<FrameEvent, 'seq'>): void => {
    events.push({ ...e, seq: seq++ });
  };

  // Everybody joins and claims a line.
  for (const p of PARTICIPANTS) {
    push({
      type: 'edge.participant.joined',
      actorType: 'human',
      actorId: p.humanActorId,
      occurredAt: at(seq),
      payload: {
        humanActorId: p.humanActorId,
        agentInstanceId: `agent-${p.humanActorId}`,
        displayName: p.displayName,
        kind: 'member',
      },
    });
  }
  for (const p of PARTICIPANTS) {
    push({
      type: 'line.claimed',
      actorType: 'human',
      actorId: p.humanActorId,
      occurredAt: at(seq),
      payload: {
        claimId: `claim-${p.lineKey}`,
        lineKey: p.lineKey,
        label: p.lineKey,
        humanActorId: p.humanActorId,
        displayName: p.displayName,
        kind: 'member',
      },
    });
  }

  // Ordinary investigation traffic. Substantive for everyone else, suppressed
  // for its author.
  for (const p of PARTICIPANTS) {
    for (let i = 0; i < 2; i++) {
      push({
        type: 'edge.capture.summarized',
        actorType: 'human',
        actorId: p.humanActorId,
        occurredAt: at(seq),
        payload: {
          humanActorId: p.humanActorId,
          agentInstanceId: `agent-${p.humanActorId}`,
          displayName: p.displayName,
          kind: 'agent',
          text: `${p.lineKey}: checked step ${i + 1}`,
        },
      });
    }
  }

  // ⚠️ THE ORDER FROM HERE DOWN IS LOAD-BEARING, AND ITS FIRST DRAFT WAS WRONG.
  // With every guardrail refusal and every escalation stacked in front of them,
  // `own-line-ruled-out` and `root-cause-confirmed` arrived at participants
  // whose budget was ALREADY spent — so both were correctly demoted, and the
  // scenario silently stopped exercising two of FR-019's four triggers while
  // every assertion about "no more than four interrupts" still passed. A budget
  // test that starves the rules it is meant to measure measures nothing.
  //
  // So each participant now meets all four triggers BEFORE the ceiling, and the
  // excess arrives after it:
  //   1  own line ruled out          → interrupt
  //   2  a prohibited action         → interrupt
  //   3  the confirmed root cause    → interrupt (gate-dependent — T080)
  //   4  the first escalation        → interrupt  … ceiling reached
  //   5+ two more escalations and a second refusal → DEMOTED, never dropped

  // 1. Each participant's own line is ruled out — addressed to exactly one
  // person, which is what FR-018 means by "addressed".
  for (const p of PARTICIPANTS) {
    push({
      type: 'line.ruled_out',
      actorType: 'human',
      actorId: 'u-oncall',
      occurredAt: at(seq),
      payload: {
        claimId: `claim-${p.lineKey}`,
        lineKey: p.lineKey,
        statement: `${p.lineKey} ruled out — the 5xx predates it`,
        humanActorId: 'u-oncall',
        displayName: 'On-call',
        kind: 'member',
        basis: 'human',
      },
    });
  }

  // 2. One guardrail refusal each. SYSTEM-authored, and the payload names the
  // SUBJECT — the shape that made `action-prohibited` structurally unreachable
  // until `route.ts`'s own spec caught it.
  for (const p of PARTICIPANTS) {
    push({
      type: 'edge.action.refused',
      actorType: 'system',
      occurredAt: at(seq),
      payload: {
        humanActorId: p.humanActorId,
        displayName: 'Landfall',
        action: 'terraform apply',
      },
    });
  }

  // 3. The confirmed root cause — the ONE claim, which is what makes
  // `rootCauseClaimSeq()` unambiguous and T080's assertion specific.
  push({
    type: 'claim.staged',
    actorType: 'human',
    actorId: 'u-oncall',
    occurredAt: at(seq),
    payload: {
      statement: 'a cache-key change on the CDN dropped the Vary header',
      class: 'causal',
      displayName: 'On-call',
      kind: 'member',
    },
  });

  // 4/5. Three escalations and two DE-escalations, interleaved so the router
  // must read TRANSITIONS rather than the current value. Each escalation is
  // critical for all six at once — spec.md:219's edge case.
  const severities = ['sev3', 'sev2', 'sev4', 'sev1', 'sev2'];
  let previous = 'sev4';
  for (const severity of severities) {
    push({
      type: 'severity.changed',
      actorType: 'human',
      actorId: 'u-oncall',
      occurredAt: at(seq),
      payload: { severity, previous, displayName: 'On-call', kind: 'member' },
    });
    previous = severity;
  }

  // 5. A second refusal each, well past the ceiling.
  for (const p of PARTICIPANTS) {
    push({
      type: 'edge.action.refused',
      actorType: 'system',
      occurredAt: at(seq),
      payload: {
        humanActorId: p.humanActorId,
        displayName: 'Landfall',
        action: 'kubectl delete deployment',
      },
    });
  }

  // Routine plumbing, so "most updates never interrupt" is measured against a
  // stream that actually contains most-updates rather than only the loud ones.
  for (let i = 0; i < 12; i++) {
    push({
      type: 'presence.heartbeat',
      actorType: 'human',
      actorId: 'u-oncall',
      occurredAt: at(seq),
      payload: { displayName: 'On-call' },
    });
  }

  return events;
}

export interface ScenarioDelivery {
  seq: number;
  to: string;
  tier: RoutingDecision['tier'];
  trigger: RoutingDecision['trigger'];
  ruleId: string;
  /** FR-022 — the envelope is BUILT and VALIDATED, not asserted about in the
   * abstract. `IncidentDeliverySchema` makes `attribution` non-optional, so an
   * envelope that parses is an entry that carries attribution. */
  attributionDisplayName: string;
}

export interface ScenarioTally {
  humanActorId: string;
  interrupts: number;
  nextTurn: number;
  availableOnRead: number;
  suppressed: number;
  /** Interrupt-eligible items the budget clamp DEMOTED. They were delivered,
   * one tier quieter — never dropped. */
  demoted: number;
}

export interface ScenarioResult {
  gateEnabled: boolean;
  eventCount: number;
  tallies: ScenarioTally[];
  deliveries: ScenarioDelivery[];
  maxInterruptsAnyParticipant: number;
  /** Every distinct rule id that produced an `interrupt`. T080 asserts what is
   * ABSENT from this list, which is only meaningful because the same run with
   * the gate on puts it there. */
  interruptRuleIds: string[];
}

export interface ScenarioOptions {
  /**
   * ⚠️ FALSE IS THE PRODUCTION VALUE (`.env.example:85`), which is why T080 runs
   * the same script both ways rather than only the loud one.
   */
  gateEnabled: boolean;
  policy?: InterruptPolicy;
}

/**
 * ⚠️ WITH THE GATE OFF, `projectClaims` ADMITS EVERYTHING — a deliberate
 * pass-through so the agent-context filter does not starve (`claims.ts:288-291`)
 * — and this models that faithfully rather than helpfully zeroing the set.
 *
 * Zeroing it would make T080 pass for a router with NO gate-off branch at all,
 * which is the exact defect T080 exists to catch. The only thing standing
 * between an ungated guess and six interrupted investigators must be
 * `route.ts`'s own explicit branch, so the scenario hands it the trap.
 */
function establishedSeqsFor(events: readonly FrameEvent[]): Set<number> {
  // Identical with the gate on and off, AND THAT IS THE WHOLE POINT — there is
  // deliberately no `if (!gateEnabled)` branch here. See the doc comment above.
  return new Set(events.filter((e) => e.type === 'claim.staged').map((e) => e.seq ?? -1));
}

const SEVERITY_ORDER: Readonly<Record<string, number>> = { sev1: 1, sev2: 2, sev3: 3, sev4: 4 };

/** Run the scenario. Pure: same options in, byte-identical result out. */
export function runScenario(options: ScenarioOptions): ScenarioResult {
  const events = scriptedTimeline();
  const policy = options.policy ?? defaultInterruptPolicy();
  const established = establishedSeqsFor(events);

  const spent = new Map<string, number>(PARTICIPANTS.map((p) => [p.humanActorId, 0]));
  const tallies = new Map<string, ScenarioTally>(
    PARTICIPANTS.map((p) => [
      p.humanActorId,
      { humanActorId: p.humanActorId, interrupts: 0, nextTurn: 0, availableOnRead: 0, suppressed: 0, demoted: 0 },
    ]),
  );
  const deliveries: ScenarioDelivery[] = [];
  const interruptRuleIds = new Set<string>();

  const ruledOut = new Set<string>();
  let priorSeverity: string | null = null;

  for (const event of events) {
    // The folds `EdgeRoutingService` performs over the durable timeline, done
    // here over the same scripted one. Computed BEFORE routing this event, so a
    // `line.ruled_out` is evaluated against the state that preceded it.
    const room: RoomRoutingContext = {
      addressedSeqs: new Set<number>(),
      gateEnabled: options.gateEnabled,
      establishedClaimSeqs: established,
      ruledOutLineKeys: new Set(ruledOut),
      priorSeverity,
    };

    for (const p of PARTICIPANTS) {
      const participant: RouteParticipant = {
        humanActorId: p.humanActorId,
        displayName: p.displayName,
        kind: 'member',
        heldLineKeys: new Set([p.lineKey]),
        interruptsSpent: spent.get(p.humanActorId) ?? 0,
      };

      const decision = routeEvent(event, participant, room, policy, {
        now: SCENARIO_NOW,
        viewerNames: [p.displayName],
      });

      const tally = tallies.get(p.humanActorId)!;
      if (decision.tier === 'suppressed') {
        tally.suppressed += 1;
        continue;
      }
      if (decision.tier === 'available-on-read') {
        tally.availableOnRead += 1;
        continue;
      }

      if (decision.tier === 'interrupt') {
        tally.interrupts += 1;
        // The SPEND. Server-side, once, exactly as `EdgeRoutingService` appends
        // `edge.interrupt.delivered` — six laptops must not become six budgets.
        spent.set(p.humanActorId, (spent.get(p.humanActorId) ?? 0) + 1);
        interruptRuleIds.add(decision.ruleId);
      } else {
        tally.nextTurn += 1;
        if (decision.trigger === 'budget-exhausted') tally.demoted += 1;
      }

      // FR-022 — build the real envelope and validate it. A delivery that
      // cannot be constructed here is one that would be dropped in production.
      const envelope: IncidentDelivery = {
        seq: event.seq ?? -1,
        tier: decision.tier,
        trigger: decision.trigger,
        ruleId: decision.ruleId,
        attribution: attributionFor(event),
        entry: { seq: event.seq ?? -1, type: event.type, payload: event.payload },
      };
      IncidentDeliverySchema.parse(envelope);

      deliveries.push({
        seq: envelope.seq,
        to: p.humanActorId,
        tier: decision.tier,
        trigger: decision.trigger,
        ruleId: decision.ruleId,
        attributionDisplayName: envelope.attribution.displayName,
      });
    }

    if (event.type === 'line.ruled_out') {
      const key = event.payload['lineKey'];
      if (typeof key === 'string') ruledOut.add(key);
    }
    if (event.type === 'severity.changed') {
      const severity = event.payload['severity'];
      if (typeof severity === 'string' && severity in SEVERITY_ORDER) priorSeverity = severity;
    }
  }

  return {
    gateEnabled: options.gateEnabled,
    eventCount: events.length,
    tallies: [...tallies.values()],
    deliveries,
    maxInterruptsAnyParticipant: Math.max(...[...tallies.values()].map((t) => t.interrupts)),
    interruptRuleIds: [...interruptRuleIds].sort(),
  };
}

/** The scenario's own attribution resolution, matching
 * `EdgeRoutingService.attributionOf`'s rules: the stamped display name, else the
 * platform for a system-authored event. */
function attributionFor(event: FrameEvent): IncidentDelivery['attribution'] {
  const name = typeof event.payload['displayName'] === 'string' ? event.payload['displayName'] : '';
  const kind = event.payload['kind'];
  return {
    displayName: name || (event.actorType === 'system' ? 'Landfall' : 'Participant'),
    actorKind:
      kind === 'agent' || kind === 'guest' || kind === 'member'
        ? kind
        : event.actorType === 'system'
          ? 'system'
          : 'member',
  };
}
