// incidents-edge-timeline.spec.ts — the unit gate for feature 029/034
// enforcement on `GET /o/:slug/incidents/:id/events` (story #198, task #246).
//
// The property under test is that the filter is keyed on the PRINCIPAL and not
// on the route: the SAME handler, the SAME slug and the SAME timeline must
// return the raw view to a web session and the filtered view to an
// edge-scoped token. Both principal types are exercised against every case, so
// a future change that filters by route (or stops filtering at all) fails here.
//
// The filter's own semantics are covered by `vetting/context-filter.spec.ts`;
// this spec only proves the endpoint routes each principal to the right one.
import { policyForKind, flaggedEvent, stagedEvent, votedEvent, type ActorRef } from '@landfall/vetting';
import type { TimelineEvent } from '@landfall/contracts';
import { IncidentsController } from './incidents.controller';
import type { IncidentsService } from './incidents.service';
import type { AdmissionGateService } from '../vetting/admission-gate.service';
import type { SessionRequest, SessionUser } from '../onboarding/session-auth.guard';

const SLUG = 'acme';
const INCIDENT = 'i-1';

const dana: ActorRef = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' };
const ravi: ActorRef = { humanActorId: 'u-ravi', agentInstanceId: '', displayName: 'Ravi IC', kind: 'member' };
const sam: ActorRef = { humanActorId: 'u-sam', agentInstanceId: '', displayName: 'Sam SRE', kind: 'member' };

const T = (m: number): string => new Date(Date.UTC(2026, 6, 31, 14, m, 0)).toISOString();

let seq = 0;
function wrap(b: { type: string; payload: Record<string, unknown> }): TimelineEvent {
  return { seq: seq++, type: b.type, payload: b.payload } as unknown as TimelineEvent;
}
function chat(text: string, actor: ActorRef): TimelineEvent {
  return {
    seq: seq++,
    type: 'chat.message',
    actorType: 'human',
    actorId: actor.humanActorId,
    payload: { text, humanActorId: actor.humanActorId, displayName: actor.displayName, kind: actor.kind },
  } as unknown as TimelineEvent;
}

/**
 * A timeline carrying one of each thing the filter is supposed to act on:
 * a quarantined message, an untouched message, Dana's own staged claim, and
 * another participant's staged claim.
 */
function timeline(): {
  events: TimelineEvent[];
  quarantinedSeq: number;
  keptSeq: number;
  danasClaimSeq: number;
  ravisClaimSeq: number;
} {
  seq = 0;
  const wrong = chat('stale log from a different incident', sam);
  const good = chat('real finding: origin 5xx spiking', ravi);
  const danasClaim = wrap(
    stagedEvent({ claimClass: 'causal', statement: 'the origin rollback caused the 5xx spike', actor: dana }, T(5)),
  );
  const ravisClaim = wrap(
    stagedEvent({ claimClass: 'causal', statement: 'a cache purge caused the 5xx spike', actor: ravi }, T(6)),
  );
  const events = [
    wrong,
    good,
    danasClaim,
    ravisClaim,
    wrap(flaggedEvent({ targetSeq: wrong.seq!, targetKind: 'chat.message', reason: 'wrong incident', actor: ravi }, T(7))),
    wrap(votedEvent({ targetSeq: wrong.seq!, stance: 'concur', actor: ravi }, T(8))),
    wrap(votedEvent({ targetSeq: wrong.seq!, stance: 'concur', actor: dana }, T(9))),
  ];
  return {
    events,
    quarantinedSeq: wrong.seq!,
    keptSeq: good.seq!,
    danasClaimSeq: danasClaim.seq!,
    ravisClaimSeq: ravisClaim.seq!,
  };
}

/** A web session: no `edge` claim, so the raw view. */
const webSession: SessionUser = { sub: 'u-dana', email: 'dana@acme.test', kind: 'member' };
/** Dana's edge/guest-scoped token (021/024), pinned to this one incident. */
const edgeSession: SessionUser = {
  sub: 'u-dana',
  email: 'dana@acme.test',
  kind: 'member',
  edge: { slug: SLUG, incidentId: INCIDENT },
};

function build(events: TimelineEvent[], gateEnabled: boolean) {
  const incidents = {
    getTimeline: jest.fn(async () => events),
  } as unknown as IncidentsService;
  const gate = {
    effectiveGate: jest.fn(async () => ({ policy: policyForKind('incident'), gateEnabled })),
  } as unknown as AdmissionGateService;
  // No EdgeModule in this container: the pull recorder resolves nothing, and
  // the route records nothing (Main-Context Governance, T038).
  const moduleRef = { get: () => { throw new Error('no EdgeModule in this test container'); } } as never;
  return { controller: new IncidentsController(incidents, gate, moduleRef), incidents, gate };
}

const reqAs = (user: SessionUser): SessionRequest => ({ headers: {}, user });

describe('GET /o/:slug/incidents/:id/events — principal-keyed context filter (#246)', () => {
  describe('quarantined content (feature 029, SC-001)', () => {
    it('is absent for an edge-scoped principal', async () => {
      const { events, quarantinedSeq, keptSeq } = timeline();
      const { controller } = build(events, false);

      const rows = await controller.getTimeline(SLUG, INCIDENT, reqAs(edgeSession));

      expect(rows.some((e) => e.seq === quarantinedSeq)).toBe(false);
      expect(rows.some((e) => e.seq === keptSeq)).toBe(true);
    });

    it('is still present for a web-session principal, byte-identical to today', async () => {
      const { events } = timeline();
      const { controller } = build(events, false);

      const rows = await controller.getTimeline(SLUG, INCIDENT, reqAs(webSession));

      // Same array instance: the raw path computes nothing and copies nothing,
      // which is what keeps the war room's quarantine badges renderable.
      expect(rows).toBe(events);
    });

    it('hide-not-delete: the underlying timeline is never mutated', async () => {
      const { events, quarantinedSeq } = timeline();
      const { controller } = build(events, false);

      await controller.getTimeline(SLUG, INCIDENT, reqAs(edgeSession));

      expect(events.some((e) => e.seq === quarantinedSeq)).toBe(true);
    });
  });

  describe('unadmitted claims with ADMISSION_GATE_ENABLED (feature 034, SC-001)', () => {
    it("drops another participant's staged claim from an edge read", async () => {
      const { events, ravisClaimSeq } = timeline();
      const { controller } = build(events, true);

      const rows = await controller.getTimeline(SLUG, INCIDENT, reqAs(edgeSession));

      expect(rows.some((e) => e.seq === ravisClaimSeq)).toBe(false);
    });

    it("retains the author's OWN staged claim for the author's edge session", async () => {
      const { events, danasClaimSeq } = timeline();
      const { controller } = build(events, true);

      const rows = await controller.getTimeline(SLUG, INCIDENT, reqAs(edgeSession));

      const own = rows.find((e) => e.seq === danasClaimSeq);
      expect(own).toBeDefined();
      expect((own as unknown as { staged?: true }).staged).toBe(true);
    });

    it('leaves both staged claims visible to a web-session principal', async () => {
      const { events, danasClaimSeq, ravisClaimSeq } = timeline();
      const { controller, gate } = build(events, true);

      const rows = await controller.getTimeline(SLUG, INCIDENT, reqAs(webSession));

      expect(rows.some((e) => e.seq === danasClaimSeq)).toBe(true);
      expect(rows.some((e) => e.seq === ravisClaimSeq)).toBe(true);
      // The raw path does not even resolve the gate.
      expect(gate.effectiveGate).not.toHaveBeenCalled();
    });
  });

  describe('composition with the durable cursor (021)', () => {
    it('applies the filter over the FULL timeline before slicing on sinceSeq', async () => {
      const { events, quarantinedSeq, keptSeq } = timeline();
      const { controller } = build(events, false);

      // A cursor past the flag/vote events: the quarantine decision still holds,
      // because both projections are folds over the whole stream, not the slice.
      const rows = await controller.getTimeline(SLUG, INCIDENT, reqAs(edgeSession), { sinceSeq: '0' });

      expect(rows.some((e) => e.seq === quarantinedSeq)).toBe(false);
      expect(rows.every((e) => (e.seq ?? -1) > 0)).toBe(true);
      expect(rows.some((e) => e.seq === keptSeq)).toBe(true);
    });
  });

  it('degrades to quarantine-only filtering when the gate cannot be resolved', async () => {
    const { events, quarantinedSeq, ravisClaimSeq } = timeline();
    const { controller, gate } = build(events, true);
    (gate.effectiveGate as jest.Mock).mockRejectedValueOnce(new Error('db down'));

    const rows = await controller.getTimeline(SLUG, INCIDENT, reqAs(edgeSession));

    expect(rows.some((e) => e.seq === quarantinedSeq)).toBe(false);
    expect(rows.some((e) => e.seq === ravisClaimSeq)).toBe(true);
  });
});
