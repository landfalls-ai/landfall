// edge-routing.report.spec.ts — the measurement surface for SC-004/SC-005
// (T212) and SC-006 (T211).
//
// ⚠️ A MEASUREMENT'S OWN TEST HAS AN UNUSUAL BURDEN: it must show the number
// can be WRONG. A rollup asserted only against a timeline where the answer is
// "0 of 0" passes forever and measures nothing — the same vacuous-green failure
// mode `sc010-residue.spec.ts` and `edge-routing.spec.ts` are both written
// against. So every case here is built so that a plausible mis-implementation
// (count claims instead of activity, attribute ambiguous work, treat one
// investigator as duplication, drop a `ruleId`-less spend) produces a different
// number and turns this file red.
import { EDGE_INTERRUPT_DELIVERED, type TimelineEvent } from '@landfall/contracts';

import {
  DUPLICATE_PURSUIT_THRESHOLD_MS,
  hasLineActivity,
  measureDuplicateInvestigation,
  rollUpInterrupts,
} from './edge-routing.report';

const DANA = 'human-dana';
const REN = 'human-ren';

/** A timeline builder whose `occurredAt` is under the test's control — SC-006
 * measures a DURATION, so the clock is the subject, not scaffolding. */
class Timeline {
  readonly events: TimelineEvent[] = [];
  private seq = 0;
  /** Fixed base so a five-minute span is exactly a five-minute span. */
  private readonly base = Date.parse('2026-08-31T10:00:00.000Z');

  at(minutes: number, type: string, payload: Record<string, unknown>, actorId?: string): this {
    this.events.push({
      seq: this.seq++,
      type,
      payload,
      occurredAt: new Date(this.base + minutes * 60_000).toISOString(),
      ...(actorId ? { actorType: 'human' as const, actorId } : {}),
    } as unknown as TimelineEvent);
    return this;
  }
}

function interrupt(
  humanActorId: string,
  ruleId: string,
  trigger: string,
  causeSeq: number,
): Record<string, unknown> {
  return { humanActorId, agentInstanceId: '', ruleId, trigger, causeSeq, at: '2026-08-31T10:00:00.000Z' };
}

// ---------------------------------------------------------------------------
// T212 — SC-005's ruleId rollup, and SC-004's ceiling audit
// ---------------------------------------------------------------------------

describe('rollUpInterrupts — SC-005 correlation (T212)', () => {
  it('attributes every interruption to the NAMED rule that produced it', () => {
    const t = new Timeline()
      .at(0, EDGE_INTERRUPT_DELIVERED, interrupt(DANA, 'route.own-line-ruled-out.v1', 'own-line-ruled-out', 4))
      .at(1, EDGE_INTERRUPT_DELIVERED, interrupt(REN, 'route.own-line-ruled-out.v1', 'own-line-ruled-out', 4))
      .at(2, EDGE_INTERRUPT_DELIVERED, interrupt(DANA, 'route.severity-escalated.v1', 'severity-escalated', 9));

    const rollup = rollUpInterrupts(t.events);

    expect(rollup.delivered).toBe(3);
    // Most-interrupting rule first — the ordering is the point of the rollup:
    // "which rule do we tune" must be readable off the top of the list.
    expect(rollup.byRule[0]).toMatchObject({
      ruleId: 'route.own-line-ruled-out.v1',
      delivered: 2,
      participants: 2,
      causeSeqs: [4, 4],
    });
    expect(rollup.byRule[0]?.triggers).toEqual({ 'own-line-ruled-out': 2 });
    expect(rollup.byRule[1]).toMatchObject({ ruleId: 'route.severity-escalated.v1', delivered: 1, participants: 1 });
  });

  it('separates "six interruptions to one person" from "six people interrupted once"', () => {
    // The distinction `delivered` alone cannot make, and the one that decides
    // whether a rule is noisy or an incident was busy.
    const concentrated = new Timeline();
    const spread = new Timeline();
    for (let i = 0; i < 3; i++) {
      concentrated.at(i, EDGE_INTERRUPT_DELIVERED, interrupt(DANA, 'r.v1', 'severity-escalated', i));
      spread.at(i, EDGE_INTERRUPT_DELIVERED, interrupt(`human-${i}`, 'r.v1', 'severity-escalated', i));
    }

    expect(rollUpInterrupts(concentrated.events).byRule[0]?.participants).toBe(1);
    expect(rollUpInterrupts(spread.events).byRule[0]?.participants).toBe(3);
    // …while the totals are identical, which is exactly why participants exists.
    expect(rollUpInterrupts(concentrated.events).delivered).toBe(
      rollUpInterrupts(spread.events).delivered,
    );
  });

  it('correlates per PARTICIPANT, because that is who the survey question is asked of', () => {
    const t = new Timeline()
      .at(0, EDGE_INTERRUPT_DELIVERED, interrupt(DANA, 'noisy.v1', 'addressed', 1))
      .at(1, EDGE_INTERRUPT_DELIVERED, interrupt(DANA, 'noisy.v1', 'addressed', 2))
      .at(2, EDGE_INTERRUPT_DELIVERED, interrupt(REN, 'quiet.v1', 'severity-escalated', 3));

    const rollup = rollUpInterrupts(t.events);
    const dana = rollup.byParticipant.find((p) => p.humanActorId === DANA);
    // "Dana said her interruptions were not worth it" is only actionable
    // because this says which rules Dana specifically received.
    expect(dana?.byRuleId).toEqual({ 'noisy.v1': 2 });
    expect(rollup.byParticipant.find((p) => p.humanActorId === REN)?.byRuleId).toEqual({
      'quiet.v1': 1,
    });
  });

  it('audits SC-004 rather than assuming the ceiling held', () => {
    const t = new Timeline();
    for (let i = 0; i < 5; i++) {
      t.at(i, EDGE_INTERRUPT_DELIVERED, interrupt(DANA, 'r.v1', 'addressed', i));
    }
    // Five spends against a ceiling of four SHOULD be impossible — `routeEvent`
    // refuses past the ceiling and the spend is what proves the refusal. The
    // report says so anyway, because SC-004 is a claim about what happened and
    // a claim nothing checks is a hope.
    const rollup = rollUpInterrupts(t.events, 4);
    expect(rollup.withinCeiling).toBe(false);
    expect(rollup.byParticipant[0]?.overCeiling).toBe(true);

    expect(rollUpInterrupts(t.events, 5).withinCeiling).toBe(true);
  });

  it('counts a spend with no ruleId under `unknown` rather than dropping it', () => {
    // Dropping it would make this total disagree with `interruptsSpent`'s own
    // fold, which counts every one — two answers to "how many times was this
    // person interrupted" is the one thing SC-004 cannot have.
    const t = new Timeline().at(0, EDGE_INTERRUPT_DELIVERED, {
      humanActorId: DANA,
      agentInstanceId: '',
      trigger: 'addressed',
      causeSeq: 1,
      at: '2026-08-31T10:00:00.000Z',
    });
    const rollup = rollUpInterrupts(t.events);
    expect(rollup.delivered).toBe(1);
    expect(rollup.byRule[0]?.ruleId).toBe('unknown');
  });

  it('ignores every other event type', () => {
    const t = new Timeline()
      .at(0, 'chat.message', { text: 'hi' })
      .at(1, 'line.claimed', { claimId: 'c1', lineKey: 'cdn', humanActorId: DANA });
    expect(rollUpInterrupts(t.events).delivered).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// T211 — SC-006's definition
// ---------------------------------------------------------------------------

/** Dana and Ren each claim `cdn`; the room rules it out; both keep capturing. */
function twoInvestigatorsAfterRuleOut(lastActivityMinutes: [number, number]): Timeline {
  const t = new Timeline()
    .at(0, 'line.claimed', { claimId: 'c-dana', lineKey: 'cdn', label: 'CDN', humanActorId: DANA, displayName: 'Dana' })
    .at(1, 'line.claimed', { claimId: 'c-ren', lineKey: 'cdn', label: 'CDN', humanActorId: REN, displayName: 'Ren' })
    .at(2, 'line.ruled_out', { lineKey: 'cdn', statement: 'CDN is not it', displayName: 'Sam', basis: 'human' });
  t.at(lastActivityMinutes[0], 'edge.capture.summarized', { humanActorId: DANA, summary: 'ran a query' }, DANA);
  t.at(lastActivityMinutes[1], 'edge.capture.summarized', { humanActorId: REN, summary: 'ran a query' }, REN);
  return t;
}

describe('measureDuplicateInvestigation — SC-006 (T211)', () => {
  it('is TWO OR MORE investigators over the threshold on the same ruled-out line', () => {
    const report = measureDuplicateInvestigation(twoInvestigatorsAfterRuleOut([9, 11]).events);
    expect(report.ruledOutLines).toBe(1);
    expect(report.duplicatedLines).toBe(1);
    expect(report.lines[0]?.duplicated).toBe(true);
    expect(report.lines[0]?.episodes.filter((e) => e.overThreshold)).toHaveLength(2);
  });

  it('does NOT count one investigator finishing a thought', () => {
    // Dana runs long; Ren stops inside the window. One person over the
    // threshold is not duplicate investigation, and counting it would inflate
    // every baseline this criterion is compared against.
    const report = measureDuplicateInvestigation(twoInvestigatorsAfterRuleOut([12, 2]).events);
    expect(report.lines[0]?.episodes.filter((e) => e.overThreshold)).toHaveLength(1);
    expect(report.duplicatedLines).toBe(0);
  });

  it('does not count activity INSIDE the five-minute window', () => {
    // The boundary is "more than 5 minutes", and both of these are under it.
    const report = measureDuplicateInvestigation(twoInvestigatorsAfterRuleOut([4, 4]).events);
    expect(report.lines[0]?.duplicated).toBe(false);
    expect(report.lines[0]?.episodes.every((e) => !e.overThreshold)).toBe(true);
    expect(DUPLICATE_PURSUIT_THRESHOLD_MS).toBe(5 * 60 * 1000);
  });

  it('requires ACTIVITY, not merely an unreleased claim', () => {
    // The load-bearing case. A claim held by somebody whose laptop is asleep
    // looks identical to one held by somebody typing, until T220's lease expiry
    // fires. Scoring on the claim alone would count sleeping laptops as
    // duplicate investigation — and would make SC-006 improvable by tightening
    // a lease timeout, a number with nothing to do with wasted work.
    const t = new Timeline()
      .at(0, 'line.claimed', { claimId: 'c-dana', lineKey: 'cdn', humanActorId: DANA, displayName: 'Dana' })
      .at(1, 'line.claimed', { claimId: 'c-ren', lineKey: 'cdn', humanActorId: REN, displayName: 'Ren' })
      .at(2, 'line.ruled_out', { lineKey: 'cdn', statement: 'not it', displayName: 'Sam', basis: 'human' });

    const report = measureDuplicateInvestigation(t.events);
    expect(report.duplicatedLines).toBe(0);
    expect(report.unscoredEpisodes).toBe(2);
    expect(report.lines[0]?.episodes.map((e) => e.unscored)).toEqual([
      'no-activity-after-rule-out',
      'no-activity-after-rule-out',
    ]);
  });

  it('REFUSES to attribute activity when the investigator holds more than one line', () => {
    // A capture carries no `lineKey`. With one line held the attribution is not
    // a guess; with two it is, and a guess reported as a measurement would let
    // SC-006 be "improved" by people claiming more lines.
    const t = twoInvestigatorsAfterRuleOut([9, 11]);
    const withSecondLine = new Timeline();
    withSecondLine.events.push(...t.events);
    // Dana also holds `origin`, claimed BEFORE the rule-out.
    withSecondLine.events.splice(2, 0, {
      seq: 1.5,
      type: 'line.claimed',
      payload: { claimId: 'c-dana-2', lineKey: 'origin', humanActorId: DANA, displayName: 'Dana' },
      occurredAt: '2026-08-31T10:00:30.000Z',
    } as unknown as TimelineEvent);

    const report = measureDuplicateInvestigation(withSecondLine.events);
    const dana = report.lines[0]?.episodes.find((e) => e.humanActorId === DANA);
    expect(dana?.unscored).toBe('ambiguous-attribution');
    expect(dana?.overThreshold).toBe(false);
    // …and with Dana unscored, one investigator is left, so the line is not
    // duplicated. Refusing to guess costs a finding; guessing costs the metric.
    expect(report.lines[0]?.duplicated).toBe(false);
    expect(report.unscoredEpisodes).toBe(1);
  });

  it('ignores a claim released BEFORE the rule-out', () => {
    const t = new Timeline()
      .at(0, 'line.claimed', { claimId: 'c-dana', lineKey: 'cdn', humanActorId: DANA, displayName: 'Dana' })
      .at(1, 'line.released', { claimId: 'c-dana', reason: 'voluntary' })
      .at(2, 'line.ruled_out', { lineKey: 'cdn', statement: 'not it', displayName: 'Sam', basis: 'human' });
    t.at(20, 'edge.capture.summarized', { humanActorId: DANA, summary: 'other work' }, DANA);

    const report = measureDuplicateInvestigation(t.events);
    expect(report.lines[0]?.episodes).toHaveLength(0);
    expect(report.duplicatedLines).toBe(0);
  });

  it('reports the DENOMINATOR, so "reduced by 50%" means something', () => {
    // 2-of-3 and 2-of-40 are not the same result, and a report that published
    // only the numerator would let them look identical.
    const t = twoInvestigatorsAfterRuleOut([9, 11]);
    t.at(30, 'line.ruled_out', { lineKey: 'dns', statement: 'not DNS', displayName: 'Sam', basis: 'human' });
    t.at(31, 'line.ruled_out', { lineKey: 'db', statement: 'not the DB', displayName: 'Sam', basis: 'proposal-rejected' });

    const report = measureDuplicateInvestigation(t.events);
    expect(report.ruledOutLines).toBe(3);
    expect(report.duplicatedLines).toBe(1);
    expect(report.lines.map((l) => l.basis)).toEqual(['human', 'human', 'proposal-rejected']);
  });

  it('tells "no duplicate investigation" apart from "this incident never used lines"', () => {
    const noLines = new Timeline().at(0, 'chat.message', { text: 'hi' });
    expect(hasLineActivity(noLines.events)).toBe(false);
    expect(measureDuplicateInvestigation(noLines.events).ruledOutLines).toBe(0);

    expect(hasLineActivity(twoInvestigatorsAfterRuleOut([9, 11]).events)).toBe(true);
  });
});
