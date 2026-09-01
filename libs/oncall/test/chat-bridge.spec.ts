// chat-bridge.spec.ts — the chat bridge's pure half (Landfall Edge US8,
// T195/T196).
//
// Three of the four things asserted here are ABSENCES, and an absence is what
// nothing fails on: an event type that should not bridge and does, a raw
// identifier that reaches a customer's channel, and a standing approval that
// survives a configuration edit. Each of those makes the feature work BETTER
// right up until somebody notices.

import {
  BRIDGEABLE_TYPES,
  bridgeEntryHash,
  buildBridgeEntry,
  chatBridgeVersionOf,
} from '../src/chat-bridge';
import { escalationPolicyVersionOf } from '../src/escalation-approval';

describe('BRIDGEABLE_TYPES is loop-safe BY CONSTRUCTION (FR-052)', () => {
  it('contains none of the bridge’s own output types', () => {
    // THE structural guarantee. The bridge subscribes to incident events and
    // WRITES incident events; if either of its own types were bridgeable, one
    // finding would post forever. Asserted rather than reviewed, because the
    // symptom of getting it wrong is a customer's channel filling up, not a
    // failing build.
    for (const own of ['chat.bridge.entry', 'chat.bridge.vote', 'oncall.channel.mirrored']) {
      expect(BRIDGEABLE_TYPES.has(own)).toBe(false);
    }
  });

  it('does not relay the room’s own conversation or raw capture', () => {
    // Deliberate absences, each with its own reason (see the set's comment):
    // relaying chat turns a war room into a mirror of itself, and raw capture
    // is redacted for an audience this channel is not.
    for (const excluded of ['chat.message', 'edge.capture.tool_call', 'edge.capture.command']) {
      expect(BRIDGEABLE_TYPES.has(excluded)).toBe(false);
    }
  });

  it('does contain the entries US8 scenario 1 is about', () => {
    for (const included of ['agent.finding', 'proposal.opened', 'proposal.decided', 'incident.resolved']) {
      expect(BRIDGEABLE_TYPES.has(included)).toBe(true);
    }
  });
});

describe('buildBridgeEntry attributes every entry and leaks no raw id (FR-052)', () => {
  it('carries the display name the event was stamped with', () => {
    const entry = buildBridgeEntry({
      seq: 4,
      type: 'agent.finding',
      payload: { displayName: 'Dana Ops', kind: 'member', humanActorId: 'user-uuid-0001', summary: 'p99 tripled at 14:02' },
    });
    expect(entry?.attribution).toBe('Dana Ops');
    expect(entry?.text).toContain('New finding — Dana Ops');
    expect(entry?.text).toContain('p99 tripled at 14:02');
    // ⚠️ THE ID DOES NOT TRAVEL. A customer's chat workspace is the last place
    // an internal identifier should surface, and it buys the reader nothing.
    expect(entry?.text).not.toContain('user-uuid-0001');
  });

  it('falls back to a ROLE, never to the raw id, when no name was stamped', () => {
    const agent = buildBridgeEntry({ type: 'agent.finding', payload: { kind: 'agent', humanActorId: 'user-uuid-0002', summary: 'x' } });
    expect(agent?.attribution).toBe('An investigating agent');
    expect(agent?.text).not.toContain('user-uuid-0002');

    const unknown = buildBridgeEntry({ type: 'agent.finding', payload: { humanActorId: 'user-uuid-0003' } });
    expect(unknown?.attribution).toBe('A participant');
    expect(unknown?.text).not.toContain('user-uuid-0003');
  });

  it('attributes a DERIVED transition to Landfall, not to the last actor', () => {
    // `proposal.decided` is appended by the service, not by a person. Naming
    // one of the voters would credit a room's decision to an individual — the
    // same rule `ProposalsService` applies when it appends the event.
    const entry = buildBridgeEntry({
      type: 'proposal.decided',
      payload: { kind: 'system', displayName: 'Dana Ops', verdict: 'accepted', statement: 'Roll back the origin deploy' },
    });
    expect(entry?.attribution).toBe('Landfall');
    expect(entry?.text).toContain('accepted: Roll back the origin deploy');
  });

  it('escapes untrusted investigation text (feature 028 FR-014, unchanged here)', () => {
    const entry = buildBridgeEntry({
      type: 'agent.hypothesis.raised',
      payload: { displayName: 'Ravi IC', statement: '<script>alert(1)</script> & more' },
    });
    expect(entry?.text).not.toContain('<script>');
    expect(entry?.text).toContain('&lt;script&gt;');
  });

  it('exposes proposalId ONLY for proposal.opened — the one entry a vote can address', () => {
    const opened = buildBridgeEntry({ type: 'proposal.opened', payload: { proposalId: 'p-1', statement: 's', displayName: 'Dana' } });
    expect(opened?.proposalId).toBe('p-1');
    // A decided proposal is not votable, so it must not carry the id that would
    // put buttons on it: buttons whose click the inbound route refuses are
    // worse than no buttons, because the voter believes they voted.
    const decided = buildBridgeEntry({ type: 'proposal.decided', payload: { proposalId: 'p-1', verdict: 'accepted' } });
    expect(decided?.proposalId).toBeUndefined();
  });

  it('returns undefined for an event outside the allow-list', () => {
    expect(buildBridgeEntry({ type: 'chat.message', payload: { text: 'hello' } })).toBeUndefined();
    expect(buildBridgeEntry({ type: 'chat.bridge.entry', payload: {} })).toBeUndefined();
  });

  it('hashes the CONTENT, so identical renders hash alike and a changed one does not', () => {
    const a = buildBridgeEntry({ type: 'agent.finding', payload: { displayName: 'Dana', summary: 'x' } });
    const b = buildBridgeEntry({ type: 'agent.finding', payload: { displayName: 'Dana', summary: 'x' } });
    const c = buildBridgeEntry({ type: 'agent.finding', payload: { displayName: 'Dana', summary: 'y' } });
    expect(a?.hash).toBe(b?.hash);
    expect(a?.hash).not.toBe(c?.hash);
    expect(a?.hash).toBe(bridgeEntryHash(a!.text));
  });
});

describe('chatBridgeVersionOf binds a standing approval to THIS configuration (T196)', () => {
  const config = { channelRef: 'C0INC', workspaceRef: 'T0ACME', inboundVotesEnabled: false };

  it('is deterministic', () => {
    expect(chatBridgeVersionOf(config)).toBe(chatBridgeVersionOf({ ...config }));
  });

  it('CHANGES when the channel is re-pointed', () => {
    // The failure this prevents: an approval granted for #inc-a silently keeps
    // authorizing posts into #inc-b. Nothing errors; the entries just appear
    // somewhere nobody approved.
    expect(chatBridgeVersionOf({ ...config, channelRef: 'C0OTHER' })).not.toBe(chatBridgeVersionOf(config));
  });

  it('CHANGES when inbound votes are turned on', () => {
    // Turning on vote-from-chat materially changes what the approved
    // configuration DOES — it starts accepting writes from the workspace — so
    // it must invalidate a grant made when it was output-only.
    expect(chatBridgeVersionOf({ ...config, inboundVotesEnabled: true })).not.toBe(chatBridgeVersionOf(config));
  });

  it('CHANGES when the workspace changes, even at the same channel id', () => {
    // Slack channel ids are issued per workspace, so the same id in a different
    // workspace is a different channel entirely.
    expect(chatBridgeVersionOf({ ...config, workspaceRef: 'T0OTHER' })).not.toBe(chatBridgeVersionOf(config));
  });

  it('is a SEPARATE hash from the escalation policy’s, over separate inputs', () => {
    // ⚠️ THE RECORDED DIVERGENCE FROM T196'S LITERAL WORDING, asserted. Riding
    // `escalationPolicyVersionOf` literally would hash the WRONG configuration:
    // an escalation config can change while the bridge's does not (and the
    // reverse), so one hash cannot invalidate approvals for both. Here the
    // escalation hash is computed over a config that carries no bridge fields
    // at all and is unmoved by a bridge edit — which is exactly why the bridge
    // needs its own.
    const escalation = { timeoutMinutes: 15, fallbackResponders: [] };
    const before = escalationPolicyVersionOf(escalation);
    expect(chatBridgeVersionOf({ ...config, channelRef: 'C0OTHER' })).not.toBe(chatBridgeVersionOf(config));
    expect(escalationPolicyVersionOf(escalation)).toBe(before);
  });
});
