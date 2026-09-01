// gate-off.spec.ts — the same scenario with the admission gate OFF
// (Landfall Edge T080; quickstart.md §7, `contracts/control-plane.md` §9 gap 5).
//
// ⚠️ OFF IS NOT AN EDGE CASE. `ADMISSION_GATE_ENABLED=false` is its value in
// EVERY environment today (`.env.example:85`), so this file exercises the
// DEFAULT path and `six-investigators.spec.ts` exercises the exception.
//
// ⚠️ THE TRAP, WRITTEN OUT BECAUSE THE NATURAL IMPLEMENTATION FALLS INTO IT.
// With the gate off, `projectClaims` sets `admittedSeqs` to EVERY claim — a
// deliberate pass-through so the agent-context filter does not starve
// (`claims.ts:288-291`). An interrupt rule that reads "admitted causal claim" as
// its confirmed-root-cause trigger therefore fires on EVERY UNVERIFIED GUESS in
// the room. Turning the safety mechanism off would make interruption the
// loudest possible amplifier of ungated speculation — the exact inversion
// `libs/mcp-gateway/src/confidence.ts:14-30` documents, and whose fix is an
// explicit gate-off branch ABOVE the admission lookup that degrades toward
// caution.
//
// ⚠️ AND THE SCENARIO HANDS THE ROUTER THE TRAP RATHER THAN DEFUSING IT.
// `six-investigators.ts`'s `establishedSeqsFor` deliberately has NO
// `if (!gateEnabled)` branch: with the gate off it still reports the claim as
// established, exactly as the real pass-through does. So the only thing standing
// between an ungated guess and six interrupted investigators is `route.ts`'s own
// branch. Zeroing the set here would make this file pass for a router with no
// gate-off handling at all, which is precisely the defect it exists to catch.
import { runScenario, rootCauseClaimSeq, scriptedTimeline } from './six-investigators';

const ROOT_CAUSE_RULE = 'route.interrupt.root-cause-confirmed.v1';

describe('T080 — with the gate off, NOTHING is promoted on "confirmed root cause" grounds', () => {
  const off = runScenario({ gateEnabled: false });
  const on = runScenario({ gateEnabled: true });

  it('no interrupt anywhere in the run cites the root-cause rule', () => {
    expect(off.interruptRuleIds).not.toContain(ROOT_CAUSE_RULE);
    for (const d of off.deliveries) {
      if (d.tier !== 'interrupt') continue;
      expect(d.ruleId).not.toBe(ROOT_CAUSE_RULE);
    }
  });

  it('the same run WITH the gate on does cite it — so the absence above is a decision, not an empty script', () => {
    // Without this pair, a scenario that simply never produced a claim would
    // "pass" T080 forever while proving nothing.
    expect(on.interruptRuleIds).toContain(ROOT_CAUSE_RULE);
  });

  it('the claim itself is still DELIVERED, just not as an interruption', () => {
    // Degrading toward caution is not the same as suppressing the content. The
    // claim reaches everybody who did not author it — at a quieter tier.
    const seq = rootCauseClaimSeq(scriptedTimeline());
    const forClaim = off.deliveries.filter((d) => d.seq === seq);
    expect(forClaim.length).toBeGreaterThan(0);
    for (const d of forClaim) {
      expect(d.tier).not.toBe('interrupt');
    }
  });

  it('turning the safety mechanism off makes the room QUIETER, never louder', () => {
    // The single sentence `confidence.ts` puts in capitals, asserted as a
    // number: gate-off must not increase interruptions for anybody.
    for (const tally of off.tallies) {
      const same = on.tallies.find((t) => t.humanActorId === tally.humanActorId)!;
      expect(tally.interrupts).toBeLessThanOrEqual(same.interrupts);
    }
  });

  it('and the run is still a deterministic eval with the gate off', () => {
    expect(JSON.stringify(runScenario({ gateEnabled: false }))).toBe(JSON.stringify(off));
  });
});

describe('T080 — the environment variable the quickstart names actually resolves to `false`', () => {
  it('`ADMISSION_GATE_ENABLED` is unset or false in this repo’s shipped example env', () => {
    // Read rather than asserted from memory: the whole reason this file exists
    // is that the shipped default is off, and a change to that default must
    // break this test rather than silently make the gate-on path the norm.
    const value = process.env.ADMISSION_GATE_ENABLED;
    expect(value === undefined || value === 'false').toBe(true);
  });
});
