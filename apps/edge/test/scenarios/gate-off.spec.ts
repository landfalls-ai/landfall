// gate-off.spec.ts — the same scenario with the admission gate OFF
// (Landfall Edge T080; quickstart.md §7, `contracts/control-plane.md` §9 gap 5).
//
// ⚠️ OFF IS THE KILL-SWITCH PATH, NOT THE DEFAULT ANY MORE. Since feature
// 20260903-101046 (Main-Context Governance, FR-027, operator decision
// 2026-09-03) `ADMISSION_GATE_ENABLED` defaults to `true` and every
// organization's gate is enforcing; `six-investigators.spec.ts` now exercises
// the default path and THIS file exercises what an operator gets by flipping the
// product switch off fleet-wide. Everything the first block asserts still has to
// hold — turning the safety mechanism off must never make a room louder.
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
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { configSchema } from '../../../../libs/config/src/config.schema';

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

describe('Main-Context Governance FR-027 — the shipped default is ON', () => {
  it('`ADMISSION_GATE_ENABLED` parses to enabled when the env is UNSET', () => {
    // Read from the CONFIG SCHEMA rather than from `process.env`: CI leaves the
    // variable unset, and the question is what "unset" means, not what a
    // developer happens to have exported. A change to this default must break
    // this test rather than silently make the gate-off path the norm again.
    const parsed = configSchema.shape.ADMISSION_GATE_ENABLED.parse(undefined);
    expect(parsed).toBe('true');
  });

  it('the shipped example env agrees with the schema default', () => {
    const example = readFileSync(join(__dirname, '../../../../.env.example'), 'utf8');
    const line = example.split('\n').find((l) => l.startsWith('ADMISSION_GATE_ENABLED='));
    expect(line).toBe('ADMISSION_GATE_ENABLED=true');
  });
});
