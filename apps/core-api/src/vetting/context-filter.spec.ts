// context-filter.spec.ts — feature 029 unit gate (T015). Proves the agent-context
// EXCLUSION filter drops every quarantinedSeqs member and keeps everything else,
// so the SC-001 safety property holds at the enforcement point. The filter never
// mutates events (hide-not-delete) and items that pass are unchanged (still
// untrusted data — FR-007/SC-004: the filter decides membership only).
import { BOOKKEEPING_TYPES, aboutSeq, admittedOnly, agentVisible, excludeBookkeeping, excludeQuarantined, quarantinedSeqSet, shadowExclusions, type SeqRow, type ViewerRef } from './context-filter';
import { GOVERNANCE_EVENT_TYPES, admittedEvent, demotedEvent, flaggedEvent, positionEvent, stagedEvent, verifiedEvent, votedEvent, withdrawnEvent, type ActorRef } from '@landfall/vetting';

const dana: ActorRef = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' };
const ravi: ActorRef = { humanActorId: 'u-ravi', agentInstanceId: '', displayName: 'Ravi IC', kind: 'member' };
const guest: ActorRef = { humanActorId: 'guest:g1', agentInstanceId: '', displayName: 'Guest Sam', kind: 'guest' };

let seq = 0;
function wrap(b: { type: string; payload: Record<string, unknown> }): SeqRow { return { seq: seq++, type: b.type, payload: b.payload }; }
function chat(text: string, actor: ActorRef): SeqRow {
  return { seq: seq++, type: 'chat.message', actorType: 'human', actorId: actor.humanActorId, payload: { text, humanActorId: actor.humanActorId, displayName: actor.displayName, kind: actor.kind } };
}

describe('agent-context exclusion filter (feature 029, SC-001)', () => {
  beforeEach(() => { seq = 0; });

  it('drops the quarantined seq and keeps every other event', () => {
    const wrong = chat('stale log from a different incident', dana); // seq 0 — will be quarantined
    const good = chat('real finding: origin 5xx spiking', ravi); // seq 1 — must survive
    const timeline: SeqRow[] = [
      wrong,
      good,
      wrap(flaggedEvent({ targetSeq: wrong.seq!, targetKind: 'chat.message', reason: 'wrong incident', actor: ravi }, 't1')),
      wrap(votedEvent({ targetSeq: wrong.seq!, stance: 'concur', actor: ravi }, 't2')),
      wrap(votedEvent({ targetSeq: wrong.seq!, stance: 'concur', actor: guest }, 't3')),
    ];

    const quarantined = quarantinedSeqSet(timeline);
    expect(quarantined.has(wrong.seq!)).toBe(true);
    expect(quarantined.has(good.seq!)).toBe(false);

    const filtered = excludeQuarantined(timeline);
    expect(filtered.some((e) => e.seq === wrong.seq!)).toBe(false); // excluded
    expect(filtered.some((e) => e.seq === good.seq!)).toBe(true); // kept
    // hide-not-delete: the original timeline is untouched (event still present).
    expect(timeline.some((e) => e.seq === wrong.seq!)).toBe(true);
  });

  it('a merely-flagged item (not yet quarantined) is NOT excluded', () => {
    const item = chat('maybe wrong', dana);
    const timeline: SeqRow[] = [item, wrap(flaggedEvent({ targetSeq: item.seq!, targetKind: 'chat.message', reason: 'unsure', actor: ravi }, 't1'))];
    expect(quarantinedSeqSet(timeline).size).toBe(0);
    expect(excludeQuarantined(timeline).some((e) => e.seq === item.seq!)).toBe(true);
  });

  it('an agent-only down-vote can never exclude a human message (SC-005)', () => {
    const item = chat('human context', dana);
    const agent: ActorRef = { humanActorId: '', agentInstanceId: 'diagnosis-agent', displayName: 'Diagnosis Agent', kind: 'agent' };
    const agent2: ActorRef = { humanActorId: '', agentInstanceId: 'edge-a1', displayName: 'Claude Code', kind: 'agent' };
    const timeline: SeqRow[] = [
      item,
      wrap(flaggedEvent({ targetSeq: item.seq!, targetKind: 'chat.message', reason: 'agent disagrees', actor: agent }, 't1')),
      wrap(votedEvent({ targetSeq: item.seq!, stance: 'concur', actor: agent }, 't2')),
      wrap(votedEvent({ targetSeq: item.seq!, stance: 'concur', actor: agent2 }, 't3')),
    ];
    expect(quarantinedSeqSet(timeline).size).toBe(0);
    expect(excludeQuarantined(timeline).some((e) => e.seq === item.seq!)).toBe(true);
  });

  it('empty/clean timeline returns unchanged', () => {
    const timeline: SeqRow[] = [chat('hello', dana)];
    expect(excludeQuarantined(timeline)).toBe(timeline);
  });
});

// ---------------------------------------------------------------------------
// Feature 034 (T018) — the ADMISSION half of the same chokepoint. This is where
// the SC-001 safety property for staged claims is enforced, and where FR-017 (the
// prompt-injection boundary) is asserted structurally.
// ---------------------------------------------------------------------------

const bot: ActorRef = { humanActorId: '', agentInstanceId: 'diagnosis-agent', displayName: 'Diagnosis Agent', kind: 'agent' };
const T = (m: number): string => new Date(Date.UTC(2026, 6, 31, 14, m, 0)).toISOString();
const NOW = T(20);

/** Dana's own edge agent. */
const danasAgent: ViewerRef = { humanActorId: 'u-dana', agentInstanceId: 'edge-dana-1', kind: 'agent' };
/** Ravi's own edge agent — a DIFFERENT participant's agent. */
const ravisAgent: ViewerRef = { humanActorId: 'u-ravi', agentInstanceId: 'edge-ravi-1', kind: 'agent' };
/** The shared platform investigator: no owning human. */
const sharedInvestigator: ViewerRef = { agentInstanceId: 'diagnosis-agent', kind: 'agent' };

describe('admission filter (feature 034, SC-001)', () => {
  beforeEach(() => {
    seq = 0;
  });

  /** Dana stages a causal claim (seq 0); nobody has corroborated it. */
  function stagedByDana(): { timeline: SeqRow[]; claimSeq: number } {
    const timeline: SeqRow[] = [
      wrap(stagedEvent({ claimClass: 'causal', statement: 'the origin rollback caused the 5xx spike', actor: dana }, T(5))),
      chat('unrelated chatter', ravi),
    ];
    return { timeline, claimSeq: 0 };
  }

  it('drops a staged claim for ANOTHER participant’s agent', () => {
    const { timeline, claimSeq } = stagedByDana();
    const rows = admittedOnly(timeline, ravisAgent, { now: NOW });
    expect(rows.some((e) => e.seq === claimSeq)).toBe(false);
  });

  it('drops a staged claim for the OWNERLESS shared investigator', () => {
    const { timeline, claimSeq } = stagedByDana();
    const rows = admittedOnly(timeline, sharedInvestigator, { now: NOW });
    expect(rows.some((e) => e.seq === claimSeq)).toBe(false);
  });

  it('RETAINS the author’s own staged claim for the author’s own agent, tagged `staged`', () => {
    const { timeline, claimSeq } = stagedByDana();
    const rows = admittedOnly(timeline, danasAgent, { now: NOW });
    const row = rows.find((e) => e.seq === claimSeq);
    expect(row).toBeDefined();
    expect(row!.staged).toBe(true);
  });

  it('never drops NON-claim rows (chat, findings, telemetry) for anyone', () => {
    const { timeline } = stagedByDana();
    for (const viewer of [danasAgent, ravisAgent, sharedInvestigator]) {
      const rows = admittedOnly(timeline, viewer, { now: NOW });
      expect(rows.some((e) => e.type === 'chat.message')).toBe(true);
    }
  });

  it('once ADMITTED the claim reaches every viewer, and carries no `staged` tag', () => {
    const { timeline, claimSeq } = stagedByDana();
    timeline.push(
      wrap(positionEvent({ claimSeq, position: 'corroborate', actor: ravi }, T(6))),
      wrap(verifiedEvent({ claimSeq, outcome: 'succeeded', descriptorRef: 'd1', detail: 'ok' }, T(7))),
    );
    for (const viewer of [danasAgent, ravisAgent, sharedInvestigator]) {
      const row = admittedOnly(timeline, viewer, { now: NOW }).find((e) => e.seq === claimSeq);
      expect(row).toBeDefined();
      expect(row!.staged).toBeUndefined();
    }
  });

  it('is a PASS-THROUGH when the gate is disabled (SC-014 — identical to pre-034)', () => {
    const { timeline, claimSeq } = stagedByDana();
    for (const viewer of [danasAgent, ravisAgent, sharedInvestigator, undefined]) {
      const rows = admittedOnly(timeline, viewer, { gateEnabled: false, now: NOW });
      expect(rows).toBe(timeline); // same array — nothing computed, nothing copied
      expect(rows.some((e) => e.seq === claimSeq)).toBe(true);
    }
  });

  it('a timeline with no claims at all is returned untouched', () => {
    const timeline: SeqRow[] = [chat('hello', dana)];
    expect(admittedOnly(timeline, sharedInvestigator, { now: NOW })).toBe(timeline);
  });

  it('an undefined viewer is treated as OWNERLESS — default-deny, not default-allow', () => {
    const { timeline, claimSeq } = stagedByDana();
    expect(admittedOnly(timeline, undefined, { now: NOW }).some((e) => e.seq === claimSeq)).toBe(false);
  });
});

describe('FR-019 — composition with feature 029: quarantine can never be weakened by admission', () => {
  beforeEach(() => {
    seq = 0;
  });

  it('a QUARANTINED claim stays excluded regardless of admission state, for every viewer', () => {
    const timeline: SeqRow[] = [
      wrap(stagedEvent({ claimClass: 'correlation', statement: 'stale claim from another incident', actor: dana }, T(5))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: ravi }, T(6))), // → admitted
    ];
    // sanity: it IS admitted before quarantine
    expect(admittedOnly(timeline, sharedInvestigator, { now: NOW }).some((e) => e.seq === 0)).toBe(true);

    // …now the room votes it wrong through 029's unchanged path.
    timeline.push(
      wrap(flaggedEvent({ targetSeq: 0, targetKind: 'finding', reason: 'wrong incident', actor: ravi }, 't1')),
      wrap(votedEvent({ targetSeq: 0, stance: 'concur', actor: ravi }, 't2')),
      wrap(votedEvent({ targetSeq: 0, stance: 'concur', actor: guest }, 't3')),
    );

    for (const viewer of [danasAgent, ravisAgent, sharedInvestigator]) {
      // THE composition used at both enforcement boundaries — quarantine first.
      const rows = admittedOnly(excludeQuarantined(timeline), viewer, { now: NOW });
      expect(rows.some((e) => e.seq === 0)).toBe(false);
    }
  });

  it('quarantine also beats the author’s own-agent staged exemption', () => {
    const timeline: SeqRow[] = [
      wrap(stagedEvent({ claimClass: 'causal', statement: 'staged and flagged', actor: dana }, T(5))),
      wrap(flaggedEvent({ targetSeq: 0, targetKind: 'finding', reason: 'wrong', actor: ravi }, 't1')),
      wrap(votedEvent({ targetSeq: 0, stance: 'concur', actor: ravi }, 't2')),
      wrap(votedEvent({ targetSeq: 0, stance: 'concur', actor: guest }, 't3')),
    ];
    expect(admittedOnly(excludeQuarantined(timeline), danasAgent, { now: NOW }).some((e) => e.seq === 0)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Shared-context governance (20260903-101046, FR-018) — the BOOKKEEPING drop,
// and `agentVisible`, the one chokepoint every production call site uses.
// ---------------------------------------------------------------------------

describe('FR-018 — `governance.pulled` is bookkeeping and never reaches an agent', () => {
  beforeEach(() => {
    seq = 0;
  });

  /** A pull record shaped per contracts/events.md. */
  function pull(): SeqRow {
    return {
      seq: seq++,
      type: GOVERNANCE_EVENT_TYPES.pulled,
      actorType: 'human',
      actorId: 'u-dana',
      payload: {
        humanActorId: 'u-dana',
        agentInstanceId: 'edge-dana-1',
        displayName: 'Dana Ops',
        kind: 'agent',
        channel: 'agent-session',
        route: 'delta',
        throughSeq: 0,
        at: T(10),
      },
    };
  }

  it('`BOOKKEEPING_TYPES` is exactly the pull record today', () => {
    expect([...BOOKKEEPING_TYPES]).toEqual(['governance.pulled']);
  });

  it('`excludeBookkeeping` drops the pull row and keeps everything else, without mutating the input', () => {
    const hello = chat('hello', dana);
    const pulled = pull();
    const timeline: SeqRow[] = [hello, pulled];
    const rows = excludeBookkeeping(timeline);
    expect(rows.map((e) => e.seq)).toEqual([hello.seq]);
    expect(timeline).toHaveLength(2); // hide-not-delete
  });

  it('`excludeBookkeeping` returns the same array when there is nothing to drop', () => {
    const timeline: SeqRow[] = [chat('hello', dana)];
    expect(excludeBookkeeping(timeline)).toBe(timeline);
  });

  it('`agentVisible` drops a pull row even when nothing is quarantined and the gate is OFF', () => {
    // The gate-off branch of `admittedOnly` is a pure pass-through, and no
    // quarantine is in play, so if the pull survived it could only be because
    // the bookkeeping drop was skipped. It is not.
    const hello = chat('hello', dana);
    const pulled = pull();
    const timeline: SeqRow[] = [hello, pulled];
    for (const viewer of [danasAgent, ravisAgent, sharedInvestigator, undefined]) {
      const rows = agentVisible(timeline, viewer, { gateEnabled: false, now: NOW });
      expect(rows.map((e) => e.seq)).toEqual([hello.seq]);
      expect(rows.some((e) => e.type === GOVERNANCE_EVENT_TYPES.pulled)).toBe(false);
    }
  });

  it('`agentVisible` drops the pull row with the gate ON too, and for the agent whose pull it records', () => {
    const hello = chat('hello', dana);
    const pulled = pull(); // recorded for Dana's own agent
    const timeline: SeqRow[] = [hello, pulled];
    const rows = agentVisible(timeline, danasAgent, { now: NOW });
    expect(rows.some((e) => e.type === GOVERNANCE_EVENT_TYPES.pulled)).toBe(false);
    expect(rows.some((e) => e.seq === hello.seq)).toBe(true);
  });

  it('`agentVisible` is byte-for-byte the composed expression: bookkeeping, then quarantine, then admission', () => {
    const wrong = chat('stale log', dana);
    const timeline: SeqRow[] = [
      wrong,
      wrap(stagedEvent({ claimClass: 'causal', statement: 'staged by dana', actor: dana }, T(5))),
      pull(),
      wrap(flaggedEvent({ targetSeq: wrong.seq!, targetKind: 'chat.message', reason: 'wrong', actor: ravi }, 't1')),
      wrap(votedEvent({ targetSeq: wrong.seq!, stance: 'concur', actor: ravi }, 't2')),
      wrap(votedEvent({ targetSeq: wrong.seq!, stance: 'concur', actor: guest }, 't3')),
    ];
    for (const viewer of [danasAgent, ravisAgent, sharedInvestigator, undefined]) {
      const composed = admittedOnly(excludeQuarantined(excludeBookkeeping(timeline)), viewer, { now: NOW });
      expect(agentVisible(timeline, viewer, { now: NOW })).toEqual(composed);
    }
  });

  it('`shadowExclusions` takes the raw timeline and judges the same pre-admission rows', () => {
    // A quarantined claim is not a would-be exclusion (quarantine already took
    // it), and a pull row is never one (it is not a claim).
    const timeline: SeqRow[] = [
      wrap(stagedEvent({ claimClass: 'causal', statement: 'quarantined claim', actor: dana }, T(5))),
      wrap(stagedEvent({ claimClass: 'causal', statement: 'merely staged claim', actor: dana }, T(5))),
      pull(),
      wrap(flaggedEvent({ targetSeq: 0, targetKind: 'finding', reason: 'wrong', actor: ravi }, 't1')),
      wrap(votedEvent({ targetSeq: 0, stance: 'concur', actor: ravi }, 't2')),
      wrap(votedEvent({ targetSeq: 0, stance: 'concur', actor: guest }, 't3')),
    ];
    const report = shadowExclusions(timeline, sharedInvestigator, { shadow: true, now: NOW });
    expect(report.map((r) => r.seq)).toEqual([1]);
  });
});

describe('FR-017 / invariant 3 — the prompt-injection boundary: admission changes visibility, never authority', () => {
  beforeEach(() => {
    seq = 0;
  });

  const AUTHORITY_FIELDS = ['level', 'contributions', 'trigger', 'requiredBar', 'outcome', 'corroborators', 'admitted', 'endorsed', 'authority', 'verified', 'confidence', 'score', 'shortfall'];

  it('an admitted claim row is byte-identical to the row before admission', () => {
    const timeline: SeqRow[] = [wrap(stagedEvent({ claimClass: 'correlation', statement: 'the 5xx spike tracks the rollback', actor: dana }, T(5)))];
    const before = JSON.parse(JSON.stringify(timeline[0]));
    timeline.push(wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: ravi }, T(6))));

    const row = admittedOnly(timeline, sharedInvestigator, { now: NOW }).find((e) => e.seq === 0)!;
    expect(row).toEqual(before);
  });

  it('the ONLY field the filter ever adds is the neutral `staged` marker', () => {
    const timeline: SeqRow[] = [wrap(stagedEvent({ claimClass: 'causal', statement: 's', actor: dana }, T(5)))];
    const row = admittedOnly(timeline, danasAgent, { now: NOW }).find((e) => e.seq === 0)!;
    const added = Object.keys(row).filter((k) => !Object.keys(timeline[0]).includes(k));
    expect(added).toEqual(['staged']);
  });

  it('no assembled row renders an evidence level, a contribution, or a corroborator as authority', () => {
    const timeline: SeqRow[] = [
      wrap(stagedEvent({ claimClass: 'causal', statement: 'the rollback caused it', actor: bot }, T(5))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', reason: 'matches the deploy log', actor: dana }, T(6))),
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', actor: ravi }, T(7))),
    ];
    for (const viewer of [danasAgent, ravisAgent, sharedInvestigator]) {
      for (const row of admittedOnly(timeline, viewer, { now: NOW })) {
        for (const field of AUTHORITY_FIELDS) expect(Object.keys(row)).not.toContain(field);
      }
    }
  });
});

describe('feature 20260904-095747 (D1) — gated edge rows follow their claim', () => {
  beforeEach(() => {
    seq = 0;
  });
  const edgeFinding = (actor: ActorRef, text: string, gated = true): SeqRow =>
    ({ seq: seq++, type: 'edge.finding', payload: { humanActorId: actor.humanActorId, agentInstanceId: 'edge-dana-1', text, ...(gated ? { gated: true } : {}) } });

  it('hides a gated row from another agent even before any claim exists, and shows it to the author’s own agent as staged', () => {
    const timeline: SeqRow[] = [edgeFinding(dana, 'RDS CPU at 91%'), chat('unrelated', ravi)];
    const forRavi = admittedOnly(timeline, ravisAgent, { now: NOW });
    expect(forRavi.some((r) => r.type === 'edge.finding')).toBe(false);
    expect(forRavi.some((r) => r.type === 'chat.message')).toBe(true);
    const forDana = admittedOnly(timeline, danasAgent, { now: NOW });
    const mine = forDana.find((r) => r.type === 'edge.finding');
    expect(mine).toBeDefined();
    expect(mine!.staged).toBe(true);
    // the ownerless shared investigator gets admitted context only
    expect(admittedOnly(timeline, sharedInvestigator, { now: NOW }).some((r) => r.type === 'edge.finding')).toBe(false);
  });

  it('keeps hiding it while its claim is staged, and delivers it to everyone once the claim is admitted', () => {
    const danasAgentRef: ActorRef = { humanActorId: 'u-dana', agentInstanceId: 'edge-dana-1', displayName: 'Claude Code', kind: 'agent' };
    const row = edgeFinding(dana, 'RDS CPU at 91%'); // seq 0
    const staged = wrap(stagedEvent({ claimClass: 'observation', statement: 'RDS CPU at 91%', provenance: [{ sourceType: 'finding', sourceSeq: 0, quote: 'RDS CPU at 91%' }], actor: danasAgentRef }, T(5))); // seq 1
    const timeline: SeqRow[] = [row, staged];
    expect(admittedOnly(timeline, ravisAgent, { now: NOW }).some((r) => r.seq === 0)).toBe(false);
    expect(admittedOnly(timeline, danasAgent, { now: NOW }).find((r) => r.seq === 0)?.staged).toBe(true);
    const admitted = [...timeline, wrap(positionEvent({ claimSeq: 1, position: 'corroborate', actor: ravi }, T(6)))];
    const rows = admittedOnly(admitted, ravisAgent, { now: NOW });
    expect(rows.some((r) => r.seq === 0 && !('staged' in r))).toBe(true);
    expect(rows.some((r) => r.seq === 1)).toBe(true);
  });

  it("an admitted claim by SOMEONE ELSE citing the row does not unlock it (review finding 2)", () => {
    const danasAgentRef: ActorRef = { humanActorId: 'u-dana', agentInstanceId: 'edge-dana-1', displayName: 'Claude Code', kind: 'agent' };
    const row = edgeFinding(dana, 'RDS CPU at 91%'); // seq 0, staged by dana's agent below as claim 1
    const own = wrap(stagedEvent({ claimClass: 'observation', statement: 'RDS CPU at 91%', provenance: [{ sourceType: 'finding', sourceSeq: 0, quote: 'RDS CPU at 91%' }], actor: danasAgentRef }, T(5))); // seq 1
    // ravi stages his own trivially-admittable claim citing seq 0, and it is admitted
    const smuggle = wrap(stagedEvent({ claimClass: 'observation', statement: 'unrelated, cites 0', provenance: [{ sourceType: 'finding', sourceSeq: 0, quote: 'x' }], actor: ravi }, T(6))); // seq 2
    const admitSmuggle = wrap(positionEvent({ claimSeq: 2, position: 'corroborate', actor: guest }, T(7)));
    const timeline: SeqRow[] = [row, own, smuggle, admitSmuggle];
    const rows = admittedOnly(timeline, ravisAgent, { now: NOW });
    expect(rows.some((r) => r.seq === 2)).toBe(true); // ravi's claim itself is admitted and visible
    expect(rows.some((r) => r.seq === 0)).toBe(false); // the gated row stays hidden: its own claim (1) is still staged
  });

  it('a codeFinding widget row stamped with the finding’s seq follows the finding (review of PR #2174, finding 1)', () => {
    const danasAgentRef: ActorRef = { humanActorId: 'u-dana', agentInstanceId: 'edge-dana-1', displayName: 'Claude Code', kind: 'agent' };
    const row = edgeFinding(dana, 'hardcoded secret at config.ts:12'); // seq 0
    const widget: SeqRow = { seq: seq++, type: 'agent.widget.executed', payload: { widgetId: 'w-codefinding-0', type: 'codeFinding', gated: true, gatedSourceSeq: 0, data: { snippet: { lines: ['const KEY = "sk-live"'] }, findingSeq: 0 } } }; // seq 1
    const timeline: SeqRow[] = [row, widget, chat('unrelated', ravi)];
    const forRavi = admittedOnly(timeline, ravisAgent, { now: NOW });
    expect(forRavi.some((r) => r.seq === 0 || r.seq === 1)).toBe(false); // neither the finding nor its snippet
    const forDana = admittedOnly(timeline, danasAgent, { now: NOW });
    expect(forDana.find((r) => r.seq === 1)?.staged).toBe(true); // the author's own agent sees both, as staged
    expect(admittedOnly(timeline, sharedInvestigator, { now: NOW }).some((r) => r.seq === 1)).toBe(false);
    const staged = wrap(stagedEvent({ claimClass: 'observation', statement: 'hardcoded secret', provenance: [{ sourceType: 'finding', sourceSeq: 0, quote: 'hardcoded secret' }], actor: danasAgentRef }, T(5))); // seq 3
    const admitted = [...timeline, staged, wrap(positionEvent({ claimSeq: 3, position: 'corroborate', actor: ravi }, T(6)))];
    const rows = admittedOnly(admitted, ravisAgent, { now: NOW });
    expect(rows.some((r) => r.seq === 0 && !('staged' in r))).toBe(true);
    expect(rows.some((r) => r.seq === 1 && !('staged' in r))).toBe(true); // the widget is delivered exactly when the finding is
  });

  it('leaves an ungated edge row (a note) exactly as before', () => {
    const timeline: SeqRow[] = [edgeFinding(dana, 'just a note', false)];
    expect(admittedOnly(timeline, ravisAgent, { now: NOW })).toBe(timeline);
  });
});

// ---------------------------------------------------------------------------
// 2026-09-29 — a row ABOUT a withheld claim is withheld with it. Hiding the
// claim's own row was not enough: a corroboration or contest carries a free
// text reason, a verification the claim's descriptor and a data summary, a
// demotion its shortfall, an admission an admin's note, a flag or vote its own
// reason. Any of them can restate the claim.
// ---------------------------------------------------------------------------

describe('rows about a withheld claim are withheld with it (2026-09-29)', () => {
  beforeEach(() => {
    seq = 0;
  });

  const lee: ActorRef = { humanActorId: 'u-lee', agentInstanceId: '', displayName: 'Lee', kind: 'member' };
  const REASON = 'the replica did not lose quorum, 14:02 was staging';

  /** Dana stages a causal claim (seq 0) and Lee contests it with a reason (seq 1). */
  function contested(): SeqRow[] {
    return [
      wrap(stagedEvent({ claimClass: 'causal', statement: 'the payments replica lost quorum at 14:02', actor: dana }, T(5))),
      wrap(positionEvent({ claimSeq: 0, position: 'contest', reason: REASON, actor: lee }, T(6))),
      chat('looking at the replica', ravi),
    ];
  }

  it("withholds a contest's reason from another person's agent and from the shared investigator", () => {
    const timeline = contested();
    for (const viewer of [ravisAgent, sharedInvestigator, undefined]) {
      const rows = agentVisible(timeline, viewer, { now: NOW });
      expect(rows.map((r) => r.seq)).toEqual([2]);
      expect(JSON.stringify(rows)).not.toContain(REASON);
    }
  });

  it("keeps it for the claim author's own agent, unmarked, next to the staged claim", () => {
    const rows = agentVisible(contested(), danasAgent, { now: NOW });
    expect(rows.map((r) => r.seq)).toEqual([0, 1, 2]);
    expect(rows.find((r) => r.seq === 0)?.staged).toBe(true);
    expect(rows.find((r) => r.seq === 1)?.staged).toBeUndefined();
  });

  it('keeps rows about a claim the viewer’s person staged through one of their agents', () => {
    const danasOtherAgent: ActorRef = { humanActorId: 'u-dana', agentInstanceId: 'edge-dana-2', displayName: 'Codex', kind: 'agent' };
    const timeline: SeqRow[] = [
      wrap(stagedEvent({ claimClass: 'observation', statement: 'RDS CPU at 91%', actor: danasOtherAgent }, T(5))),
      wrap(positionEvent({ claimSeq: 0, position: 'contest', reason: REASON, actor: lee }, T(6))),
    ];
    expect(agentVisible(timeline, danasAgent, { now: NOW }).some((r) => r.seq === 1)).toBe(true);
    expect(agentVisible(timeline, ravisAgent, { now: NOW }).some((r) => r.seq === 1)).toBe(false);
  });

  it('withholds a verification, a flag and a vote aimed at the withheld claim', () => {
    const timeline: SeqRow[] = [
      ...contested(),
      wrap(verifiedEvent({ claimSeq: 0, outcome: 'failed', descriptorRef: 'cw:replica-lag', detail: 'lag peaked at 14:02' }, T(7))),
      wrap(flaggedEvent({ targetSeq: 0, targetKind: 'finding', reason: 'that was the staging replica', actor: lee }, 't1')),
      wrap(votedEvent({ targetSeq: 0, stance: 'concur', reason: 'staging, not prod', actor: ravi }, 't2')),
    ];
    const rows = agentVisible(timeline, ravisAgent, { now: NOW });
    expect(rows.map((r) => r.seq)).toEqual([2]);
    for (const text of ['cw:replica-lag', 'lag peaked', 'staging replica', 'staging, not prod']) expect(JSON.stringify(rows)).not.toContain(text);
  });

  it('withholds the admission note and the demotion once an admitted claim is demoted back to staged', () => {
    const timeline: SeqRow[] = [
      wrap(stagedEvent({ claimClass: 'causal', statement: 'the payments replica lost quorum at 14:02', actor: dana }, T(5))),
      wrap(admittedEvent({ claimSeq: 0, trigger: 'human-override', reason: 'Lee checked the quorum log', actor: lee }, T(6))),
    ];
    expect(agentVisible(timeline, ravisAgent, { now: NOW }).map((r) => r.seq)).toEqual([0, 1]);
    timeline.push(wrap(demotedEvent({ claimSeq: 0, trigger: 'human-override', shortfall: { text: 'the quorum log was from staging', missing: { verification: true } }, actor: lee }, T(7))));
    const rows = agentVisible(timeline, ravisAgent, { now: NOW });
    expect(rows).toEqual([]);
  });

  it('withholds everything about a withdrawn claim, from its own author’s agent too', () => {
    const timeline: SeqRow[] = [...contested(), wrap(withdrawnEvent({ claimSeq: 0, actor: dana }, T(8)))];
    for (const viewer of [danasAgent, ravisAgent]) {
      expect(agentVisible(timeline, viewer, { now: NOW }).map((r) => r.seq)).toEqual([2]);
    }
  });

  it('delivers the contest to everyone once the claim is admitted', () => {
    const timeline: SeqRow[] = [...contested(), wrap(admittedEvent({ claimSeq: 0, trigger: 'human-override', reason: 'checked', actor: ravi }, T(7)))];
    for (const viewer of [danasAgent, ravisAgent, sharedInvestigator]) {
      expect(agentVisible(timeline, viewer, { now: NOW }).map((r) => r.seq)).toEqual([0, 1, 2, 3]);
    }
  });

  it('withholds a flag on a withheld gated row', () => {
    const finding: SeqRow = { seq: seq++, type: 'edge.finding', payload: { humanActorId: 'u-dana', agentInstanceId: 'edge-dana-1', text: 'RDS CPU at 91%', gated: true } };
    const timeline: SeqRow[] = [finding, wrap(flaggedEvent({ targetSeq: 0, targetKind: 'finding', reason: 'CPU was 19%, not 91%', actor: lee }, 't1'))];
    expect(agentVisible(timeline, ravisAgent, { now: NOW })).toEqual([]);
    expect(agentVisible(timeline, danasAgent, { now: NOW }).map((r) => r.seq)).toEqual([0, 1]);
  });

  it('leaves rows about ordinary items and rows about nothing alone', () => {
    const claimRows = contested();
    const note = chat('replica lag is 3s', dana);
    const timeline: SeqRow[] = [...claimRows, note, wrap(flaggedEvent({ targetSeq: note.seq!, targetKind: 'chat.message', reason: 'old number', actor: lee }, 't1'))];
    expect(agentVisible(timeline, ravisAgent, { now: NOW }).map((r) => r.seq)).toEqual([2, 3, 4]);
  });

  it('is still a pass-through with the gate off', () => {
    const timeline = contested();
    expect(admittedOnly(timeline, ravisAgent, { gateEnabled: false, now: NOW })).toBe(timeline);
  });

  it('a quarantined claim takes its claim rows with it; the votes that put it there stay', () => {
    const timeline: SeqRow[] = [
      wrap(stagedEvent({ claimClass: 'correlation', statement: 'the spike tracks the rollback', actor: dana }, T(5))), // 0
      wrap(positionEvent({ claimSeq: 0, position: 'corroborate', reason: 'the rollback finished at 14:01', actor: ravi }, T(6))), // 1
      wrap(flaggedEvent({ targetSeq: 0, targetKind: 'finding', reason: 'wrong incident', actor: ravi }, 't1')), // 2
      wrap(votedEvent({ targetSeq: 0, stance: 'concur', actor: ravi }, 't2')), // 3
      wrap(votedEvent({ targetSeq: 0, stance: 'concur', actor: guest }, 't3')), // 4
    ];
    expect(quarantinedSeqSet(timeline).has(0)).toBe(true);
    expect(excludeQuarantined(timeline).map((r) => r.seq)).toEqual([2, 3, 4]);
    for (const viewer of [danasAgent, ravisAgent, sharedInvestigator]) {
      expect(JSON.stringify(agentVisible(timeline, viewer, { now: NOW }))).not.toContain('14:01');
    }
  });

  it('`aboutSeq` reads claimSeq on claim rows and targetSeq on vetting rows, and nothing else', () => {
    expect(aboutSeq({ type: 'claim.contested', payload: { claimSeq: 4 } })).toBe(4);
    expect(aboutSeq({ type: 'context.flagged', payload: { targetSeq: 7 } })).toBe(7);
    expect(aboutSeq({ type: 'claim.staged', payload: { contradicts: [1] } })).toBeUndefined();
    expect(aboutSeq({ type: 'chat.message', payload: { targetSeq: 7 } })).toBeUndefined();
    expect(aboutSeq({ type: 'claim.corroborated', payload: { claimSeq: null } })).toBeUndefined();
  });
});
