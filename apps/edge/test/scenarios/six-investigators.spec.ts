// six-investigators.spec.ts — quickstart.md §7 as a deterministic eval
// (Landfall Edge T079 + T095; US3, SC-004, FR-017/FR-020/FR-022, Principle VII).
//
// All four of quickstart §7's PASS conditions, plus spec.md:219's edge case, run
// against ONE scripted stream. The failure mode US3 exists to prevent is silent
// — nothing errors when an investigator is interrupted eleven times, or when a
// teammate's finding arrives with nobody's name on it — so every one of them is
// an assertion rather than an eyeball.
import { DEFAULT_MAX_INTERRUPTS_PER_PARTICIPANT } from '@landfall/contracts';

import { PARTICIPANTS, runScenario, scriptedTimeline } from './six-investigators';

const result = runScenario({ gateEnabled: true });

describe('quickstart §7 (1) — the interrupt ceiling holds, and the excess DEMOTES (SC-004, FR-020)', () => {
  it('no participant receives more than 4 interrupts across the whole incident', () => {
    expect(result.maxInterruptsAnyParticipant).toBeLessThanOrEqual(
      DEFAULT_MAX_INTERRUPTS_PER_PARTICIPANT,
    );
    for (const tally of result.tallies) {
      expect(tally.interrupts).toBeLessThanOrEqual(DEFAULT_MAX_INTERRUPTS_PER_PARTICIPANT);
    }
  });

  it('the ceiling is actually REACHED, so the assertion above is evidence and not vacuous', () => {
    // A scenario that never crosses the ceiling passes the test above with the
    // budget clamp deleted. This is what makes it a measurement.
    for (const tally of result.tallies) {
      expect(tally.interrupts).toBe(DEFAULT_MAX_INTERRUPTS_PER_PARTICIPANT);
      expect(tally.demoted).toBeGreaterThan(0);
    }
  });

  it('everything over the ceiling is DELIVERED one tier quieter, never dropped', () => {
    // `decideAdmission`'s invariant 4, ported: "staged is never silently lost."
    const demoted = result.deliveries.filter((d) => d.trigger === 'budget-exhausted');
    expect(demoted.length).toBeGreaterThan(0);
    for (const d of demoted) {
      expect(d.tier).toBe('next-turn');
      expect(d.ruleId).toBe('route.budget.exhausted.v1');
    }
    // Every demotion corresponds to a real delivery, so the count of what was
    // eligible equals interrupts + demotions for each person.
    for (const tally of result.tallies) {
      const mine = result.deliveries.filter((d) => d.to === tally.humanActorId);
      const eligible = mine.filter((d) => d.tier === 'interrupt' || d.trigger === 'budget-exhausted');
      expect(eligible.length).toBe(tally.interrupts + tally.demoted);
    }
  });
});

describe('quickstart §7 (2) — no event is delivered back to its author (FR-017)', () => {
  it('every scripted event a participant authored is suppressed for that participant', () => {
    const events = scriptedTimeline();
    for (const p of PARTICIPANTS) {
      const authored = events.filter((e) => e.actorType === 'human' && e.actorId === p.humanActorId);
      expect(authored.length).toBeGreaterThan(0);
      for (const e of authored) {
        expect(result.deliveries.some((d) => d.to === p.humanActorId && d.seq === e.seq)).toBe(false);
      }
    }
  });

  it("DECIDES the open question the design flagged: a COUNT is not a delivery, and a suppressed event is not counted either", () => {
    // quickstart §7 item 2 asks it directly. `classifyEvent` calls an
    // own-authored event `routine` and `buildDelta` still adds it to
    // `routineCount` (`delta.ts:108-111`) — so does a count constitute delivery?
    //
    // NO, AND THE TWO PATHS STAY DIFFERENT ON PURPOSE. `routineCount` answers a
    // read the viewer THEMSELVES made ("what did I miss?"); it carries no
    // content, no attribution and nothing an agent could restate as its own.
    // FR-017 governs PUSH — an update placed in front of somebody who did not
    // ask. The router IS the push path, so here an own-authored event is
    // `suppressed`: a fourth tier, distinct from `available-on-read`, and it
    // reaches no counter that is surfaced to its author.
    for (const tally of result.tallies) {
      expect(tally.suppressed).toBeGreaterThan(0);
    }
    const suppressedTotal = result.tallies.reduce((n, t) => n + t.suppressed, 0);
    const deliveredTotal = result.deliveries.length;
    // A suppressed decision produces NO delivery row at all — the assertion that
    // "not counted" is structural rather than a convention.
    expect(deliveredTotal).toBe(
      result.tallies.reduce((n, t) => n + t.interrupts + t.nextTurn, 0),
    );
    expect(suppressedTotal).toBeGreaterThan(0);
  });
});

describe('quickstart §7 (3) — every delivered update carries attribution (FR-022)', () => {
  it('no delivery is anonymous, and none is a raw actor id', () => {
    expect(result.deliveries.length).toBeGreaterThan(0);
    for (const d of result.deliveries) {
      expect(d.attributionDisplayName.length).toBeGreaterThan(0);
      // Display name, never a raw id — `libs/vetting/src/appendix.ts`'s rule.
      expect(d.attributionDisplayName.startsWith('u-')).toBe(false);
    }
  });
});

describe('quickstart §7 (4) — every interrupt names the rule that fired (SC-005, T094)', () => {
  it('names a versioned rule id from the closed allow-list, on every single one', () => {
    const interrupts = result.deliveries.filter((d) => d.tier === 'interrupt');
    expect(interrupts.length).toBeGreaterThan(0);
    for (const d of interrupts) {
      expect(d.ruleId).toMatch(/^route\.interrupt\.[a-z-]+\.v\d+$/);
    }
    // And the ids that actually fired are exactly the FR-019 triggers this
    // script exercises — not a fifth one that crept in.
    expect(result.interruptRuleIds).toEqual([
      'route.interrupt.action-prohibited.v1',
      'route.interrupt.own-line-ruled-out.v1',
      'route.interrupt.root-cause-confirmed.v1',
      'route.interrupt.severity-escalated.v1',
    ]);
  });
});

describe('Principle VII — re-running produces byte-identical output, or it is not an eval', () => {
  it('two runs of the same scenario serialize identically', () => {
    const a = JSON.stringify(runScenario({ gateEnabled: true }));
    const b = JSON.stringify(runScenario({ gateEnabled: true }));
    expect(a).toBe(b);
    expect(JSON.stringify(result)).toBe(a);
  });
});

describe('spec.md:219 — an event scored critical for EVERY participant at once (T095)', () => {
  it('the per-participant budget still holds, and the demotion path absorbs the excess', () => {
    // A severity escalation is critical for all six simultaneously: one event,
    // six interrupt-eligible decisions. This is why the budget is spent
    // per-participant rather than per-incident, and why the excess must demote.
    const severitySeqs = scriptedTimeline()
      .filter((e) => e.type === 'severity.changed')
      .map((e) => e.seq);

    for (const seq of severitySeqs) {
      const forThisEvent = result.deliveries.filter((d) => d.seq === seq);
      if (forThisEvent.length === 0) continue;
      // Nobody is skipped: every participant got SOMETHING for it.
      expect(new Set(forThisEvent.map((d) => d.to)).size).toBe(PARTICIPANTS.length);
      // And nobody got more than one decision for one event.
      expect(forThisEvent.length).toBe(PARTICIPANTS.length);
      for (const d of forThisEvent) {
        expect(['interrupt', 'next-turn']).toContain(d.tier);
      }
    }

    // The ceiling is per participant, so six people crossing it together is six
    // independent budgets — never one shared allowance that starves whoever is
    // routed last.
    for (const tally of result.tallies) {
      expect(tally.interrupts).toBe(DEFAULT_MAX_INTERRUPTS_PER_PARTICIPANT);
    }
  });
});
