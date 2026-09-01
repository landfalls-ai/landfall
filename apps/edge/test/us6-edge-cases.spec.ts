// us6-edge-cases.spec.ts — the two edge cases US6 owns (Landfall Edge T175;
// spec.md:224 and spec.md:229).
//
//   1. THE HARNESS IS UPGRADED MID-INCIDENT AND THE ATTACHMENT BREAKS. The spec
//      states its own assumption at line 363: *"Agent harnesses will change
//      frequently; attachment must tolerate harness upgrades WITHOUT A LANDFALL
//      RELEASE."* T150's pinned adapter and T170's degrade path are what make
//      that true, and this file asserts that they do it TOGETHER — a pin alone
//      would keep the old adapter running against a new harness, and a degrade
//      alone would drop everyone to Default on every vendor release.
//
//   2. AN INCIDENT IS CLOSED WHILE AN INVESTIGATOR'S AGENT IS MID-TURN.
//      Freeze-on-close must NOT hang the turn. The investigator is mid-thought
//      in their own agent; a closed incident is Landfall's state change, not
//      theirs. A freeze that cancelled the turn would make "somebody resolved
//      the incident" indistinguishable from "your harness crashed" — SC-012's
//      failure arriving from the opposite direction.
import type { IncidentDelivery } from '@landfall/contracts';

import { AttachStateMachine, describeAttachStatus } from '../src/daemon/acp/degrade';
import { NO_ADAPTER_CAPABILITIES } from '../src/daemon/acp/capabilities';
import { launchFor, pinFor } from '../src/daemon/acp/adapters';
import { wireHarness } from './support/acp-harness';

function delivery(seq: number): IncidentDelivery {
  return {
    seq,
    tier: 'next-turn',
    trigger: 'exclusionary',
    ruleId: 'peer-finding',
    attribution: { displayName: 'Dana R.', actorKind: 'member' },
    entry: { type: 'note', text: `entry ${seq}` },
  } as IncidentDelivery;
}

describe('T175 (1) — a harness upgraded mid-incident is absorbed WITHOUT a Landfall release', () => {
  it('the adapter version is PINNED, so a harness upgrade does not change what Edge spawns', () => {
    // ⚠️ THIS IS WHY PIN → TEST → PROMOTE EXISTS. An Edge that resolved `latest`
    // from the registry on every attach would make this edge case a SCHEDULED
    // event: every adapter publish becomes an untested change to the thing
    // sitting between an investigator and their agent, arriving during whatever
    // incident happens to be running.
    const before = launchFor('claude-code') as { adapterVersion: string; args: string[] };
    const after = launchFor('claude-code') as { adapterVersion: string; args: string[] };
    expect(after.adapterVersion).toBe(before.adapterVersion);
    expect(after.args).toEqual(before.args);
    expect(pinFor('claude-code')!.version).toBe('0.70.0');
  });

  it('an attach that breaks anyway DEGRADES rather than blocking the investigator', () => {
    // The pin bounds the blast radius; it does not eliminate it — a harness
    // upgrade can still break an adapter that was fine yesterday. FR-040 is the
    // backstop, and it needs no release either: the ladder is data.
    const machine = new AttachStateMachine();
    machine.attaching('full', 'claude-code');
    machine.attached({ ...NO_ADAPTER_CAPABILITIES, harnessId: 'claude-code', adapterVersion: '0.70.0' });

    const degraded = machine.degrade(
      'claude-code adapter 0.70.0 exited during initialize after a harness upgrade',
    );
    expect(degraded.tier).toBe('default');
    // ⚠️ THE MESSAGE NAMES THE PIN, NOT THE HARNESS. "Claude Code failed to
    // start" sends somebody to debug their harness; "the 0.70.0 adapter exited"
    // tells them what Landfall was running and that they can drop a tier.
    expect(degraded.reason).toContain('0.70.0');
    expect(describeAttachStatus(degraded)).toContain('Your harness keeps working');
  });

  it('reaches a WORKING tier rather than stopping one rung down', () => {
    const machine = new AttachStateMachine();
    machine.attaching('full', 'codex');
    machine.attached({ ...NO_ADAPTER_CAPABILITIES, harnessId: 'codex' });
    machine.degrade('adapter gone');
    machine.degrade('hooks disabled after the upgrade');
    const final = machine.degrade('CLI not installed');
    expect(final.state).toBe('detached');
    // `detached` is a WORKING state for the investigator: their harness is
    // untouched and Landfall is simply not instrumenting it.
    expect(describeAttachStatus(final)).toContain('Your harness works normally');
  });
});

describe('T175 (2) — an incident closed mid-turn must NOT hang the turn', () => {
  it('the running turn completes normally after the incident closes', async () => {
    let frozen = false;
    const harness = wireHarness({
      frozen: () => frozen,
      drainForNextTurn: () => [delivery(1)],
    });

    await harness.editor.agent.initialize({ protocolVersion: 1, clientCapabilities: {} });
    const session = await harness.editor.agent.newSession({ cwd: '/tmp', mcpServers: [] });

    frozen = true;
    const result = await harness.editor.agent.prompt({
      sessionId: session.sessionId,
      prompt: [{ type: 'text', text: 'still working on it' }],
    });

    // The turn completed. Not cancelled, not refused, not hung.
    expect(result.stopReason).toBe('end_turn');
    harness.destroy();
  });

  it('stops CONTRIBUTING to the session, and does nothing else', async () => {
    let frozen = false;
    const drains: number[] = [];
    const harness = wireHarness({
      frozen: () => frozen,
      drainForNextTurn: () => {
        drains.push(1);
        return [delivery(1)];
      },
    });

    await harness.editor.agent.initialize({ protocolVersion: 1, clientCapabilities: {} });
    const session = await harness.editor.agent.newSession({ cwd: '/tmp', mcpServers: [] });

    // Unfrozen: the context block rides the prompt.
    await harness.editor.agent.prompt({ sessionId: session.sessionId, prompt: [{ type: 'text', text: 'a' }] });
    expect(harness.adapter.observed.prompts.at(-1)!.prompt.some((b) => b.type === 'resource')).toBe(true);

    frozen = true;
    await harness.editor.agent.prompt({ sessionId: session.sessionId, prompt: [{ type: 'text', text: 'b' }] });
    const received = harness.adapter.observed.prompts.at(-1)!;
    // No context block, and the investigator's own text is untouched.
    expect(received.prompt.some((b) => b.type === 'resource')).toBe(false);
    expect(received.prompt).toEqual([{ type: 'text', text: 'b' }]);
    harness.destroy();
  });

  it('does NOT consume the queue while frozen, so nothing held is silently lost', async () => {
    // ⚠️ A DRAIN THAT RAN AND THREW THE ENTRIES AWAY WOULD BE WORSE THAN NOT
    // DELIVERING THEM: the entries are already `next-turn` deliveries somebody
    // spent budget on, and a prompt that cannot carry them must not consume
    // them either.
    let drained = 0;
    const harness = wireHarness({
      frozen: () => true,
      drainForNextTurn: () => {
        drained += 1;
        return [delivery(1)];
      },
    });
    await harness.editor.agent.initialize({ protocolVersion: 1, clientCapabilities: {} });
    const session = await harness.editor.agent.newSession({ cwd: '/tmp', mcpServers: [] });
    await harness.editor.agent.prompt({ sessionId: session.sessionId, prompt: [{ type: 'text', text: 'go' }] });
    expect(drained).toBe(0);
    harness.destroy();
  });

  it('still marks the turn boundary while frozen, so a later unfreeze is not stuck mid-turn', async () => {
    const boundaries: string[] = [];
    const harness = wireHarness({
      frozen: () => true,
      onTurnStart: () => boundaries.push('start'),
      onTurnEnd: () => boundaries.push('end'),
    });
    await harness.editor.agent.initialize({ protocolVersion: 1, clientCapabilities: {} });
    const session = await harness.editor.agent.newSession({ cwd: '/tmp', mcpServers: [] });
    await harness.editor.agent.prompt({ sessionId: session.sessionId, prompt: [{ type: 'text', text: 'go' }] });
    expect(boundaries).toEqual(['start', 'end']);
    harness.destroy();
  });
});

describe('FR-021 — the turn boundary closes even when the adapter FAILS', () => {
  it('a prompt that throws still ends the turn', async () => {
    // ⚠️ WITHOUT THE `finally`, ONE ADAPTER ERROR WOULD LEAVE `next-turn`
    // DELIVERIES HELD FOREVER and FR-021 would read, from the outside, as
    // "delivery stopped". A turn that ends by throwing is still a turn that
    // ended.
    const boundaries: string[] = [];
    const harness = wireHarness(
      {
        onTurnStart: () => boundaries.push('start'),
        onTurnEnd: () => boundaries.push('end'),
      },
      // The ADAPTER fails the turn — which is the real shape of it, and is what
      // an interrupted session looks like too (`FINDINGS.md` §2: an interrupted
      // session is indistinguishable from a crash).
      { promptThrows: true },
    );
    await harness.editor.agent.initialize({ protocolVersion: 1, clientCapabilities: {} });
    const session = await harness.editor.agent.newSession({ cwd: '/tmp', mcpServers: [] });

    await expect(
      harness.editor.agent.prompt({ sessionId: session.sessionId, prompt: [{ type: 'text', text: 'go' }] }),
    ).rejects.toBeDefined();

    expect(boundaries).toEqual(['start', 'end']);
    harness.destroy();
  });
});
