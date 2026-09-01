// line-claims.spec.ts — Landfall Edge T051/T052/T220.
//
// FR-029 has two halves and each has a failure mode worth naming:
//
//   1. ARBITRATION. Exactly one concurrent claim succeeds, AND BOTH PARTIES ARE
//      INFORMED. The second half is the one an implementation drops: throwing a
//      409 at the loser tells them something went wrong, not that Rae now owns
//      the line they were about to duplicate — which is the entire reason line
//      claims exist.
//   2. ⚠️ AUTO-RELEASE OFF THE HEARTBEAT LEASE, AND OFF NOTHING ELSE (T220).
//      The rule is one liveness mechanism with two consequences — out of FR-030's
//      quorum denominator, and claims released. A claim TTL, a claim-specific
//      timer or a second presence check would be a second threshold that can
//      disagree with the first, which is a quorum bug and a stuck-claim bug at
//      once. The structural half of that is asserted here by reading the source:
//      a behavioural test cannot prove the ABSENCE of a second timer.
//
// A FAKE TIMELINE, NOT A DATABASE. `IncidentsService.appendEvent`'s contract is
// what this service is written against: `expectedSeq` is written verbatim, and a
// concurrent writer that already took it trips `UNIQUE(incident_id, seq)` and
// surfaces as a `ConflictException`. That contract is reproducible in twenty
// lines, and reproducing it here is what makes the RACE — the thing under test —
// deterministic instead of a matter of timing luck.
import { BadRequestException, ConflictException } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LINE_EVENT_TYPES } from '@landfall/edge-consolidation';
import type { ActorRef } from '@landfall/edge-consolidation';

import { LineClaimsService } from './line-claims.service';
import type { JoinedHumansService, LeaseExpiry } from './joined-humans.service';
import type { IncidentsService } from '../incidents/incidents.service';

const SLUG = 'acme';
const INCIDENT = '0199a0f0-0000-7000-8000-0000000000aa';
const RAE: ActorRef = {
  humanActorId: '0199a0f0-0000-7000-8000-0000000000bb',
  agentInstanceId: '',
  displayName: 'Rae',
  kind: 'member',
};
const SAM: ActorRef = {
  humanActorId: '0199a0f0-0000-7000-8000-0000000000cc',
  agentInstanceId: '',
  displayName: 'Sam',
  kind: 'member',
};

/**
 * An append-only timeline with the SAME optimistic-concurrency contract
 * `IncidentsService.appendEvent` has: `expectedSeq` is written verbatim, and a
 * seq already taken is a `ConflictException`.
 */
class FakeTimeline {
  readonly events: Array<{ seq: number; type: string; payload: Record<string, unknown> }> = [];
  /** Fires once, just before the next append, so a test can make another writer
   * win the race at an exact point. */
  beforeNextAppend?: () => void;

  asIncidents(): IncidentsService {
    return {
      getTimeline: async () =>
        this.events.map((e) => ({
          seq: e.seq,
          type: e.type,
          payload: e.payload,
          occurredAt: '2026-08-31T14:00:00.000Z',
        })),
      resolveTenantId: async () => 'tenant-1',
      appendEvent: async (
        _slug: string,
        _incidentId: string,
        dto: { type: string; expectedSeq: number; payload: Record<string, unknown> },
      ) => {
        const hook = this.beforeNextAppend;
        this.beforeNextAppend = undefined;
        hook?.();
        if (this.events.some((e) => e.seq === dto.expectedSeq)) {
          throw new ConflictException('seq taken');
        }
        const event = { seq: dto.expectedSeq, type: dto.type, payload: dto.payload };
        this.events.push(event);
        return event;
      },
    } as unknown as IncidentsService;
  }
}

function makeService(
  timeline: FakeTimeline,
  expiries: LeaseExpiry[] = [],
): LineClaimsService {
  const joinedHumans = {
    leaseExpiries: async () => expiries,
  } as unknown as JoinedHumansService;
  return new LineClaimsService(timeline.asIncidents(), joinedHumans);
}

describe('LineClaimsService — FR-029 arbitration (T051/T052)', () => {
  it('claims a free line', async () => {
    const timeline = new FakeTimeline();
    const service = makeService(timeline);

    const result = await service.claim(SLUG, INCIDENT, RAE, {
      lineKey: 'cloudfront.origin',
      label: 'Origin rollback',
    });

    expect(result.outcome).toBe('claimed');
    expect(timeline.events).toHaveLength(1);
    expect(timeline.events[0]!.type).toBe(LINE_EVENT_TYPES.claimed);
    // The holder's NAME is stamped at write time so no downstream reader has to
    // look one up, and so none can accidentally render the id (feature 024).
    expect(timeline.events[0]!.payload.displayName).toBe('Rae');
  });

  it('gives the loser of a concurrent race a LOSING OUTCOME naming the winner, not an error', async () => {
    const timeline = new FakeTimeline();
    const service = makeService(timeline);

    // Sam reads a free line, and Rae's claim lands in the gap between Sam's read
    // and Sam's append. That is the exact race, and it is deterministic here.
    timeline.beforeNextAppend = () => {
      timeline.events.push({
        seq: 0,
        type: LINE_EVENT_TYPES.claimed,
        payload: {
          claimId: 'rae-claim',
          lineKey: 'cloudfront.origin',
          label: 'Origin rollback',
          humanActorId: RAE.humanActorId,
          displayName: 'Rae',
          kind: 'member',
        },
      });
    };

    const result = await service.claim(SLUG, INCIDENT, SAM, {
      lineKey: 'cloudfront.origin',
      label: 'Origin rollback',
    });

    // ⚠️ NOT A THROW. FR-029 requires BOTH parties be informed, and a 409 tells
    // the loser only that something went wrong — not that Rae has this line and
    // they should pick another one.
    expect(result.outcome).toBe('lost');
    expect(result.heldBy?.displayName).toBe('Rae');
    expect(result.claimId).toBe('rae-claim');
    // And exactly one claim exists.
    expect(timeline.events.filter((e) => e.type === LINE_EVENT_TYPES.claimed)).toHaveLength(1);
  });

  it('reports an ordinary late claim on a taken line the same way', async () => {
    const timeline = new FakeTimeline();
    const service = makeService(timeline);
    await service.claim(SLUG, INCIDENT, RAE, { lineKey: 'a', label: 'A' });

    const result = await service.claim(SLUG, INCIDENT, SAM, { lineKey: 'a', label: 'A' });
    expect(result.outcome).toBe('lost');
    expect(result.heldBy?.displayName).toBe('Rae');
  });

  it('refuses to let an AGENT hold a line', async () => {
    // `data-model.md` §5: "holder: ActorRef (human only)". Enforced on the WRITE,
    // because that is where identity has been verified — by projection time the
    // event already exists.
    const service = makeService(new FakeTimeline());
    await expect(
      service.claim(SLUG, INCIDENT, { ...RAE, kind: 'agent' }, { lineKey: 'a', label: 'A' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('releases a line the caller holds, recording it as VOLUNTARY', async () => {
    const timeline = new FakeTimeline();
    const service = makeService(timeline);
    const claim = await service.claim(SLUG, INCIDENT, RAE, { lineKey: 'a', label: 'A' });

    const result = await service.release(SLUG, INCIDENT, RAE, claim.claimId!);
    expect(result.outcome).toBe('released');
    const release = timeline.events.find((e) => e.type === LINE_EVENT_TYPES.released);
    expect(release!.payload.reason).toBe('voluntary');
  });

  it('refuses to let somebody release a line they do not hold', async () => {
    const timeline = new FakeTimeline();
    const service = makeService(timeline);
    const claim = await service.claim(SLUG, INCIDENT, RAE, { lineKey: 'a', label: 'A' });

    await expect(service.release(SLUG, INCIDENT, SAM, claim.claimId!)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('is quietly idempotent on a re-released claim — a retry is not a failure', async () => {
    const timeline = new FakeTimeline();
    const service = makeService(timeline);
    const claim = await service.claim(SLUG, INCIDENT, RAE, { lineKey: 'a', label: 'A' });
    await service.release(SLUG, INCIDENT, RAE, claim.claimId!);

    const again = await service.release(SLUG, INCIDENT, RAE, claim.claimId!);
    expect(again.outcome).toBe('not-held');
    // ONE release event, not two: a network blip retrying a release must not put
    // a second release for one claim on the permanent record.
    expect(timeline.events.filter((e) => e.type === LINE_EVENT_TYPES.released)).toHaveLength(1);
  });
});

describe('LineClaimsService — T220 abandoned-claim auto-release', () => {
  const expiryOf = (actor: ActorRef): LeaseExpiry => ({
    voterKey: `human:${actor.humanActorId}`,
    humanActorId: actor.humanActorId,
    expiredAtMs: Date.parse('2026-08-31T14:10:00.000Z'),
  });

  it('releases every line the expired human held, marked lease-expired', async () => {
    const timeline = new FakeTimeline();
    const service = makeService(timeline, [expiryOf(RAE)]);
    await service.claim(SLUG, INCIDENT, RAE, { lineKey: 'a', label: 'A' });
    await service.claim(SLUG, INCIDENT, RAE, { lineKey: 'b', label: 'B' });
    await service.claim(SLUG, INCIDENT, SAM, { lineKey: 'c', label: 'C' });

    const released = await service.sweepExpiredClaims(SLUG, INCIDENT, 0);

    expect(released.map((c) => c.lineKey).sort()).toEqual(['a', 'b']);
    // Sam's line is untouched: only the expired human's claims release.
    expect((await service.list(SLUG, INCIDENT)).find((c) => c.lineKey === 'c')!.state).toBe('held');
    for (const event of timeline.events.filter((e) => e.type === LINE_EVENT_TYPES.released)) {
      // ⚠️ The reason distinguishes "they handed it over" from "their laptop
      // slept" in the post-incident record's `ownership` section.
      expect(event.payload.reason).toBe('lease-expired');
    }
  });

  it('leaves the line claimable by ANYONE, with no returning-owner priority', async () => {
    const timeline = new FakeTimeline();
    const service = makeService(timeline, [expiryOf(RAE)]);
    await service.claim(SLUG, INCIDENT, RAE, { lineKey: 'a', label: 'A' });
    await service.sweepExpiredClaims(SLUG, INCIDENT, 0);

    // Sam takes it, and Rae — returning — loses the ordinary way. A rule
    // protecting a returning claimant would itself be the divergent second
    // liveness mechanism this reuse exists to avoid.
    const sam = await service.claim(SLUG, INCIDENT, SAM, { lineKey: 'a', label: 'A' });
    const rae = await service.claim(SLUG, INCIDENT, RAE, { lineKey: 'a', label: 'A' });
    expect(sam.outcome).toBe('claimed');
    expect(rae.outcome).toBe('lost');
    expect(rae.heldBy?.displayName).toBe('Sam');
  });

  it('is re-entrant: sweeping twice does not emit two releases for one claim', async () => {
    // T220's explicit requirement — "a lease that expires twice, or expires while
    // a voluntary release is in flight, must not emit two `line.released` events
    // for one claim."
    const timeline = new FakeTimeline();
    const service = makeService(timeline, [expiryOf(RAE)]);
    await service.claim(SLUG, INCIDENT, RAE, { lineKey: 'a', label: 'A' });

    await service.sweepExpiredClaims(SLUG, INCIDENT, 0);
    const second = await service.sweepExpiredClaims(SLUG, INCIDENT, 0);

    expect(second).toEqual([]);
    expect(timeline.events.filter((e) => e.type === LINE_EVENT_TYPES.released)).toHaveLength(1);
  });

  it('does nothing when an expiry races a voluntary release', async () => {
    const timeline = new FakeTimeline();
    const service = makeService(timeline, [expiryOf(RAE)]);
    const claim = await service.claim(SLUG, INCIDENT, RAE, { lineKey: 'a', label: 'A' });
    await service.release(SLUG, INCIDENT, RAE, claim.claimId!);

    const released = await service.sweepExpiredClaims(SLUG, INCIDENT, 0);
    expect(released).toEqual([]);
    const events = timeline.events.filter((e) => e.type === LINE_EVENT_TYPES.released);
    expect(events).toHaveLength(1);
    // The release that ACTUALLY happened keeps its reason.
    expect(events[0]!.payload.reason).toBe('voluntary');
  });

  it('does nothing when no lease has expired', async () => {
    const timeline = new FakeTimeline();
    const service = makeService(timeline, []);
    await service.claim(SLUG, INCIDENT, RAE, { lineKey: 'a', label: 'A' });
    expect(await service.sweepExpiredClaims(SLUG, INCIDENT, 0)).toEqual([]);
    expect(timeline.events.filter((e) => e.type === LINE_EVENT_TYPES.released)).toHaveLength(0);
  });

  it('rules a line OUT without releasing it — two different facts, kept apart (T083)', async () => {
    const timeline = new FakeTimeline();
    const service = makeService(timeline);
    const claimed = await service.claim(SLUG, INCIDENT, RAE, {
      lineKey: 'cloudfront.origin',
      label: 'Origin rollback',
    });

    const result = await service.ruleOut(SLUG, INCIDENT, SAM, claimed.claimId!, {
      statement: 'the 5xx predates the rollback by 11 minutes',
    });

    expect(result.outcome).toBe('ruled-out');
    const ruledOut = timeline.events.filter((e) => e.type === LINE_EVENT_TYPES.ruledOut);
    expect(ruledOut).toHaveLength(1);
    expect(ruledOut[0]!.payload.statement).toBe('the 5xx predates the rollback by 11 minutes');
    expect(ruledOut[0]!.payload.basis).toBe('human');
    // ⚠️ THE CLAIM IS STILL HELD. "This line is a dead end" is a statement about
    // the INVESTIGATION; "I am no longer working it" is one about OWNERSHIP.
    // Auto-releasing here would be a SECOND thing that terminates a claim, which
    // is exactly the second liveness mechanism T220 forbids — and it would make
    // the post-incident record unable to tell the two apart.
    expect(timeline.events.filter((e) => e.type === LINE_EVENT_TYPES.released)).toHaveLength(0);
  });

  it('does not require the caller to be the holder — the person with the evidence is usually somebody else', async () => {
    const timeline = new FakeTimeline();
    const service = makeService(timeline);
    const claimed = await service.claim(SLUG, INCIDENT, RAE, { lineKey: 'a', label: 'A' });
    // Sam rules out Rae's line. That is the whole point of FR-019's
    // `own-line-ruled-out` interrupt: Rae is TOLD, loudly, by somebody else.
    await expect(
      service.ruleOut(SLUG, INCIDENT, SAM, claimed.claimId!, { statement: 'checked, not this' }),
    ).resolves.toMatchObject({ outcome: 'ruled-out' });
  });

  it('is idempotent QUIETLY — a retry reports the FIRST rule-out, never a second event', async () => {
    const timeline = new FakeTimeline();
    const service = makeService(timeline);
    const claimed = await service.claim(SLUG, INCIDENT, RAE, { lineKey: 'a', label: 'A' });
    const first = await service.ruleOut(SLUG, INCIDENT, RAE, claimed.claimId!, { statement: 'not this' });
    const again = await service.ruleOut(SLUG, INCIDENT, SAM, claimed.claimId!, { statement: 'also not this' });

    expect(again.outcome).toBe('already-ruled-out');
    expect(again.seq).toBe(first.seq);
    expect(timeline.events.filter((e) => e.type === LINE_EVENT_TYPES.ruledOut)).toHaveLength(1);
  });

  it('refuses an AGENT — closing a line of inquiry is a human decision (FR-026, Principle V)', async () => {
    const timeline = new FakeTimeline();
    const service = makeService(timeline);
    const claimed = await service.claim(SLUG, INCIDENT, RAE, { lineKey: 'a', label: 'A' });
    // And it is the loudest thing in the product: `line.ruled_out` is one of
    // FR-019's four interrupt triggers.
    await expect(
      service.ruleOut(SLUG, INCIDENT, { ...SAM, kind: 'agent' }, claimed.claimId!, {
        statement: 'my model says no',
      }),
    ).rejects.toThrow(/human decision/);
    expect(timeline.events.filter((e) => e.type === LINE_EVENT_TYPES.ruledOut)).toHaveLength(0);
  });

  it('has NO second liveness mechanism — no TTL, no timer, no grace period', () => {
    // ⚠️ A STRUCTURAL ASSERTION, because a behavioural test cannot prove an
    // ABSENCE. T220 is explicit: one liveness mechanism, two consequences. A
    // claim TTL or a claim-specific timer here would be a second threshold that
    // can disagree with FR-030's denominator about whether somebody is present,
    // which is a quorum bug and a stuck-claim bug at the same time.
    const source = readFileSync(join(__dirname, 'line-claims.service.ts'), 'utf8');
    const code = source
      .split('\n')
      .filter((line) => !line.trimStart().startsWith('//') && !line.trimStart().startsWith('*'))
      .join('\n');
    expect(code).not.toMatch(/setTimeout|setInterval|Cron|Interval\(/);
    expect(code).not.toMatch(/CLAIM_TTL|GRACE_PERIOD|claimTtl/i);
    // And the ONE signal it does consume is the shared one.
    expect(code).toContain('leaseExpiries');
  });
});

// ---------------------------------------------------------------------------
// FR-009's ruleset on the STORED event, not on a view of it
// ---------------------------------------------------------------------------
//
// ⚠️ THE ASSERTION IS ON `timeline.events`, WHICH IS WHAT THIS TEST IS FOR. The
// post-incident record already redacts at view/export time (T187,
// `test/integration/postmortem-redaction.integration-spec.ts`), and a test that
// only read the record would pass for an implementation that stores the raw
// credential and hides it later. That implementation is genuinely wrong here:
// `line.claimed` and `line.ruled_out` are appended to an APPEND-ONLY timeline
// and broadcast live through `EdgeRoutingService.routeAppended` — the rule-out
// is pushed AT people, as one of FR-019's four interrupt triggers — so the
// credential reaches every current participant long before anybody opens a
// postmortem, and it is unremovable afterwards.
//
// The Edge daemon redacts these same fields before they touch its spool
// (`apps/edge/src/daemon/ipc/write-verbs.ts` rule 4, asserted in
// `apps/edge/test/us4-write-verbs.spec.ts`). This is the server half of the same
// policy, and it is the half that covers a browser, the chat bridge, and any
// caller that is not Landfall Edge.
describe('LineClaimsService — FR-009 on stored free text', () => {
  /** `postmortem-redaction.integration-spec.ts`'s corpus, in shape. Fake
   * values; nothing here is or has ever been a live credential. */
  const FAKE_PG_URL = 'postgres://svc:hunter2CorrectHorse@db.internal:5432/orders';
  const FAKE_GH_PAT = 'ghp_qFVn0Xk3Lp8ZzR2bWc7YtJd4MsE6HgAa1BcD';

  it('redacts a LINE LABEL in the stored line.claimed event', async () => {
    const timeline = new FakeTimeline();
    const service = makeService(timeline);

    await service.claim(SLUG, INCIDENT, RAE, {
      lineKey: 'db/replica',
      label: `replica lag, repo token ${FAKE_GH_PAT}`,
    });

    const claimed = timeline.events.find((e) => e.type === LINE_EVENT_TYPES.claimed)!;
    expect(JSON.stringify(claimed.payload)).not.toContain(FAKE_GH_PAT);
    expect(String(claimed.payload.label)).toContain('[redacted]');
    // Legible, not blanked — the surrounding words are what the responder needs.
    expect(String(claimed.payload.label)).toContain('replica lag');
    // ⚠️ AND THE KEY IS UNTOUCHED. FR-029's exclusivity and FR-031's targeting
    // match on `lineKey` by EXACT EQUALITY after normalization; a `[redacted]`
    // marker written into one would silently stop a rejected proposal from ever
    // reaching whoever holds the line it contradicts.
    expect(claimed.payload.lineKey).toBe('db/replica');
  });

  it('redacts a RULE-OUT STATEMENT in the stored line.ruled_out event', async () => {
    const timeline = new FakeTimeline();
    const service = makeService(timeline);
    const claimed = await service.claim(SLUG, INCIDENT, RAE, { lineKey: 'db/replica', label: 'replica lag' });

    await service.ruleOut(SLUG, INCIDENT, RAE, claimed.claimId!, {
      statement: `not the replica — lag is 0 on ${FAKE_PG_URL}`,
    });

    const ruledOut = timeline.events.find((e) => e.type === LINE_EVENT_TYPES.ruledOut)!;
    expect(JSON.stringify(ruledOut.payload)).not.toContain('hunter2CorrectHorse');
    expect(String(ruledOut.payload.statement)).toContain('[redacted]');
    expect(String(ruledOut.payload.statement)).toContain('not the replica');
  });

  it('leaves a clean claim byte-identical — redaction is not a rewrite', async () => {
    // The regression a blanket normalization pass would cause: writes nobody
    // asked it to touch come back subtly different, and the damage is invisible
    // until somebody reads the timeline.
    const timeline = new FakeTimeline();
    const service = makeService(timeline);
    await service.claim(SLUG, INCIDENT, RAE, {
      lineKey: 'cloudfront/origin',
      label: 'Origin rollback — 5xx from 14:02',
    });
    const claimed = timeline.events.find((e) => e.type === LINE_EVENT_TYPES.claimed)!;
    expect(claimed.payload.label).toBe('Origin rollback — 5xx from 14:02');
  });

  it('REFUSES the write when credential material survives the pass (fail closed)', async () => {
    // `serializeCapture`'s posture, applied here: a silent second-pass repair
    // would leave the defect in place for the next field. A JWT that no
    // detector removed is unambiguous evidence of a miss, so the claim does not
    // land at all — and the message names the CLASS, never the value.
    const timeline = new FakeTimeline();
    const service = makeService(timeline);
    const survivingJwt = 'eyJhbGciOiJIUzI1NiJ9.ZmFrZS1wYXlsb2Fk.c2lnbmF0dXJl';

    await expect(
      service.claim(SLUG, INCIDENT, RAE, { lineKey: 'db/replica', label: `token ${survivingJwt}` }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.claim(SLUG, INCIDENT, RAE, { lineKey: 'db/replica', label: `token ${survivingJwt}` }),
    ).rejects.toThrow(/JWT-shaped string/);
    expect(timeline.events).toHaveLength(0);

    // The refusal never quotes what it refused: an error string is a log line.
    await service
      .claim(SLUG, INCIDENT, RAE, { lineKey: 'db/replica', label: `token ${survivingJwt}` })
      .catch((error: Error) => {
        expect(error.message).not.toContain(survivingJwt);
      });
  });
});
