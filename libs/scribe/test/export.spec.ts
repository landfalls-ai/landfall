// export.spec.ts — Landfall Edge T190. The record rendered to a file.
//
// TWO PROPERTIES, AND BOTH ARE ABOUT WHAT THE FILE IS *NOT*.
//
//   • It is not a SECOND RECORD. It renders a draft it was handed and derives
//     nothing, so it cannot contain a fact the live view does not show. A
//     renderer that recomputed anything would be a second projection, which is
//     precisely what research.md R4 rejected ("guaranteed drift").
//   • It is not a SECOND REDACTION POINT. It holds no redactor and never will
//     (FR-051's one ruleset, T188). The service redacts; this renders. A test
//     asserts the absence, because an absence is what nothing fails on.
//   • It is not a place a RAW ID may appear. The file is titled and named by the
//     incident's human-readable id (feature 031). This suite used to pass a
//     hand-written `'inc-export-1'` as the incident id and assert it was echoed
//     back — a fake that looked like a display id, which is exactly why it did
//     not notice that the real value in production is a Postgres uuid.
import {
  buildPostmortem,
  ledgerLine,
  NO_ROOT_CAUSE_EXPORT_LINE,
  noRootCauseExportLine,
  noRootCauseWithFindingsText,
  renderPostmortemMarkdown,
  type PostmortemDraft,
  type ScribeEvent,
} from '../src';
import {
  GOVERNANCE_EVENT_TYPES,
  admittedEvent,
  flaggedEvent,
  positionEvent,
  quarantinedEvent,
  stagedEvent,
  votedEvent,
} from '@landfall/vetting';

/** A REAL-SHAPED incident primary key. The point of the shape is that a test
 * asserting "the uuid never appears" is meaningless against a friendly stub. */
const INC = '3f2a1c94-7b0e-4d55-9a61-8e2c4f0b7d13';
/** What a reader is allowed to see: feature 031's `"{organization} {number}"`. */
const DISPLAY_ID = 'Acme 42';
function ev(type: string, payload: Record<string, unknown>, seq: number): ScribeEvent {
  return {
    seq,
    type,
    occurredAt: new Date(Date.parse('2026-07-23T10:00:00Z') + seq * 1000).toISOString(),
    payload,
  };
}

function incident(): ScribeEvent[] {
  return [
    ev(
      'edge.finding',
      {
        humanActorId: 'u-dana',
        agentInstanceId: 'a1',
        displayName: 'Dana Ops',
        kind: 'member',
        text: 'origin pool unhealthy',
      },
      1,
    ),
    ev(
      'line.claimed',
      {
        claimId: 'lc-1',
        lineKey: 'cdn/cache',
        label: 'CDN cache config',
        humanActorId: 'u-dana',
        displayName: 'Dana Ops',
        kind: 'member',
      },
      2,
    ),
    ev(
      'line.ruled_out',
      {
        lineKey: 'cdn/cache',
        claimId: 'lc-1',
        statement: 'the CDN cache config is not implicated',
        displayName: 'Dana Ops',
        basis: 'human',
      },
      3,
    ),
    ev(
      'proposal.opened',
      {
        proposalId: 'p-1',
        statement: 'the origin rollback broke the CDN',
        subject: 'cloudfront/origin',
        humanActorId: 'u-dana',
        displayName: 'Dana Ops',
        kind: 'member',
      },
      4,
    ),
    ev(
      'proposal.signal',
      {
        proposalId: 'p-1',
        position: 'support',
        confidence: 0.8,
        examinedArtifacts: ['cloudwatch/5xx'],
        agentInstanceId: 'a1',
        displayName: 'Beacon',
        kind: 'agent',
      },
      5,
    ),
    ev(
      'proposal.voted',
      {
        proposalId: 'p-1',
        position: 'support',
        humanActorId: 'u-dana',
        displayName: 'Dana Ops',
        kind: 'member',
        castVia: 'panel',
      },
      6,
    ),
    ev(
      'proposal.decided',
      {
        proposalId: 'p-1',
        verdict: 'accepted',
        snapshot: {
          joinedHumanCount: 1,
          required: 1,
          humanFor: 1,
          humanAgainst: 0,
          voterKeys: ['human:u-dana'],
        },
      },
      7,
    ),
  ];
}

describe('renderPostmortemMarkdown (T190)', () => {
  const rendered = () => renderPostmortemMarkdown(buildPostmortem(INC, incident(), DISPLAY_ID));

  it('produces an allow-listed artifact type, so it rides the shipped upload path unchanged', () => {
    // `text/markdown` is in `libs/artifacts`' ALLOWED_TYPES, so the export needs
    // no policy change — FR-049 requires it to ride feature 025 rather than a
    // new pipeline, and a type the policy refuses would have forced one.
    const out = rendered();
    expect(out.contentType).toBe('text/markdown');
    expect(out.filename).toBe('postmortem-acme-42.md');
  });

  it('carries every section the live view carries', () => {
    const { content } = rendered();
    for (const heading of [
      '## Executive summary',
      '## Participants',
      '## Timeline',
      '## Decisions',
      '## Ruled out',
      '## Lines of investigation',
      '## Shared context',
    ]) {
      expect(content).toContain(heading);
    }
  });

  it('keeps FR-050’s separation in the FILE, not only in the page', () => {
    const { content } = rendered();
    expect(content).toContain('**Human votes** — the people who decided:');
    expect(content).toContain(
      '**Agent signals** — evidence only; never counted toward the verdict:',
    );
    // The two blocks are distinct; a reader of the file cannot mistake the
    // agent's position for a vote.
    expect(content.indexOf('Dana Ops')).toBeLessThan(content.indexOf('Beacon'));
  });

  it('carries FR-006’s windows rather than bare timestamps', () => {
    const { content } = rendered();
    expect(content).toContain('Pursued (FR-006 window)');
    expect(content).toContain('still held at close');
  });

  it('is deterministic and total', () => {
    expect(rendered()).toEqual(rendered());
    expect(() => renderPostmortemMarkdown(buildPostmortem(INC, []))).not.toThrow();
  });

  // ── THE RAW INCIDENT UUID NEVER REACHES A READER ──────────────────────────
  //
  // `incident-display-id.ts` states the rule the whole platform is built on:
  // *"The raw incident UUID is NEVER part of it and never shown to a user"*. The
  // exported file is the single most forwardable thing this feature produces —
  // it gets attached to tickets and mailed outside the org — so it is the worst
  // place for a database key to surface, and it is where it surfaced.
  describe('names the incident the way every other surface does (feature 031)', () => {
    const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

    it('titles the record with the display id, and NOT with the raw uuid', () => {
      const { content } = rendered();
      expect(content.split('\n')[0]).toBe(`# Post-incident record — ${DISPLAY_ID}`);
      expect(content.split('\n')[0]).not.toContain(INC);
    });

    it('names the FILE by the display id, and NOT by the raw uuid', () => {
      const { filename } = rendered();
      expect(filename).toBe('postmortem-acme-42.md');
      expect(filename).not.toContain(INC);
      // Shape-based, not string-based: a different uuid rendered by a future
      // change would still be caught.
      expect(filename).not.toMatch(UUID_RE);
    });

    it('keeps the raw uuid out of the WHOLE file, not just its title', () => {
      // The draft still CARRIES `incidentId` — a machine consumer needs the key,
      // exactly as `approvedByActorId` sits beside `approvedBy` — so the property
      // is about the rendered bytes, which is the thing a human reads.
      const out = rendered();
      expect(out.content).not.toContain(INC);
      expect(out.content).not.toMatch(UUID_RE);
    });

    it('degrades to a NEUTRAL label when no display id was resolved — never to the uuid', () => {
      // A draft built without a display id is the failure mode that made the
      // original defect invisible: the old renderer "fell back" to the id, so
      // there was nothing to notice.
      const out = renderPostmortemMarkdown(buildPostmortem(INC, incident()));
      expect(out.content.split('\n')[0]).toBe('# Post-incident record — Incident');
      expect(out.filename).toBe('postmortem-incident.md');
      expect(out.content).not.toContain(INC);
      expect(out.filename).not.toMatch(UUID_RE);
    });

    it('produces a usable filename from a messy org name', () => {
      const out = renderPostmortemMarkdown(buildPostmortem(INC, incident(), 'Ünïcode & Co. 7'));
      // Accents folded rather than dropped: an org name is not required to be
      // ASCII, and `-n-code-co-7` would be a worse name than `unicode-co-7`.
      expect(out.filename).toBe('postmortem-unicode-co-7.md');
      expect(out.content.split('\n')[0]).toBe('# Post-incident record — Ünïcode & Co. 7');
    });
  });

  it('holds NO redactor — it renders what it is handed, redacted or not', () => {
    // The absence is the property. If this function ever grew a detector list,
    // FR-051's "one policy, never two separately-maintained ones" would be
    // broken by a module nobody thought of as a redaction point.
    const draft = buildPostmortem(INC, [
      ev('agent.finding', { text: 'token ghp_notARealTokenValue000000' }, 1),
    ]);
    expect(renderPostmortemMarkdown(draft).content).toContain('ghp_notARealTokenValue000000');
  });

  it('escapes table-breaking characters without removing anything', () => {
    const draft = buildPostmortem(INC, [ev('agent.finding', { text: 'a | b | c' }, 1)]);
    const { content } = renderPostmortemMarkdown(draft);
    expect(content).toContain('a \\| b \\| c');
  });

  // ── THE MAIN CONTEXT REACHES THE FILE (shared-context governance T070, FR-026) ──
  describe('renders the Shared context section', () => {
    const danaAgent = {
      humanActorId: 'u-dana',
      agentInstanceId: 'ag-dana',
      displayName: 'Claude Code',
      edgeAgentLabel: 'Claude Code',
      kind: 'agent' as const,
    };
    const lee = {
      humanActorId: 'u-lee',
      agentInstanceId: '',
      displayName: 'Lee SRE',
      kind: 'member' as const,
    };
    const kim = {
      humanActorId: 'u-kim',
      agentInstanceId: '',
      displayName: 'Kim',
      kind: 'member' as const,
    };
    const wrap = (
      b: { type: string; payload: Record<string, unknown> },
      seq: number,
    ): ScribeEvent => ({ seq, type: b.type, payload: b.payload });
    const at = (min: number) =>
      new Date(Date.parse('2026-09-03T10:00:00.000Z') + min * 60_000).toISOString();

    function governed(): ScribeEvent[] {
      return [
        ev(
          'edge.participant.joined',
          { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' },
          1,
        ),
        wrap(
          stagedEvent(
            {
              claimClass: 'observation',
              statement: 'Origin latency doubled at 09:58',
              actor: danaAgent,
            },
            at(2),
          ),
          2,
        ),
        wrap(
          positionEvent(
            {
              claimSeq: 2,
              position: 'corroborate',
              reason: 'matches my CloudWatch graph',
              actor: lee,
            },
            at(3),
          ),
          3,
        ),
        wrap(admittedEvent({ claimSeq: 2, trigger: 'bar-met', actor: lee }, at(3)), 4),
        ev(
          GOVERNANCE_EVENT_TYPES.pulled,
          {
            humanActorId: 'u-dana',
            agentInstanceId: 'ag-dana',
            displayName: 'Claude Code',
            kind: 'agent',
            channel: 'agent-session',
            route: 'delta',
            throughSeq: 4,
            at: at(4),
          },
          5,
        ),
        wrap(
          flaggedEvent(
            {
              targetSeq: 2,
              targetKind: 'finding',
              reason: 'that graph was the wrong region',
              actor: kim,
            },
            at(7),
          ),
          6,
        ),
        wrap(
          votedEvent(
            { targetSeq: 2, stance: 'concur', reason: 'confirmed wrong region', actor: kim },
            at(8),
          ),
          7,
        ),
        wrap(votedEvent({ targetSeq: 2, stance: 'concur', reason: 'agree', actor: lee }, at(8)), 8),
        wrap(
          quarantinedEvent(
            {
              targetSeq: 2,
              trigger: 'tally',
              rejectionReason: 'that graph was the wrong region',
              actor: lee,
            },
            at(8),
          ),
          9,
        ),
      ];
    }

    it('after "Considered, not admitted", with names and reasons on the entry, pull and removal trails', () => {
      const { content } = renderPostmortemMarkdown(buildPostmortem(INC, governed(), DISPLAY_ID));
      expect(content).toContain('## Shared context');
      expect(content.indexOf('## Considered, not admitted')).toBeLessThan(
        content.indexOf('## Shared context'),
      );
      const section = content.slice(content.indexOf('## Shared context'));
      expect(section).toContain('### finding — Origin latency doubled at 09:58');
      expect(section).toContain('Proposed by: Claude Code (agent)');
      expect(section).toContain('reason `bar-met`');
      expect(section).toContain('Voted by: Lee SRE (member) support — matches my CloudWatch graph');
      expect(section).toContain('Pulled by: Dana Ops via agent-session');
      expect(section).toContain('flagged by Kim: that graph was the wrong region');
      expect(section).toContain('Kim (member) — confirmed wrong region');
      expect(section).toContain('Lee SRE (member) — agree');
      expect(section).toContain('Final state: **removed**');
    });

    it('prints "admitted by <admin>: <reason>" on an admin admit — the same sentence the room shows (feature 20260904-095747 T027, FR-008)', () => {
      const admitted = [
        ev(
          'edge.participant.joined',
          { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' },
          1,
        ),
        wrap(
          stagedEvent(
            {
              claimClass: 'causal',
              statement: 'the 14:02 rollback caused the spike',
              actor: danaAgent,
            },
            at(2),
          ),
          2,
        ),
        wrap(
          admittedEvent(
            {
              claimSeq: 2,
              trigger: 'human-override',
              reason: 'confirmed on the LB health panel',
              actor: lee,
            },
            at(3),
          ),
          3,
        ),
      ];
      const { content } = renderPostmortemMarkdown(buildPostmortem(INC, admitted, DISPLAY_ID));
      const section = content.slice(content.indexOf('## Shared context'));
      expect(section).toContain('reason `human-override`');
      expect(section).toContain(
        'Overridden by: admitted by Lee SRE: confirmed on the LB health panel',
      );
      // Without a reason the line is the pre-existing one: no ": undefined".
      const reasonless = [
        admitted[0],
        admitted[1],
        wrap(admittedEvent({ claimSeq: 2, trigger: 'human-override', actor: lee }, at(3)), 3),
      ];
      const plain = renderPostmortemMarkdown(buildPostmortem(INC, reasonless, DISPLAY_ID)).content;
      expect(plain).toContain('Overridden by: Lee SRE');
      expect(plain).not.toContain('admitted by Lee SRE:');
    });

    it('prints no raw actor id anywhere in the file', () => {
      const { content } = renderPostmortemMarkdown(buildPostmortem(INC, governed(), DISPLAY_ID));
      expect(content).not.toMatch(/\bu-(dana|lee|kim)\b/);
      expect(content).not.toContain('ag-dana');
    });

    it('states the empty case in words, and is absent without governance events', () => {
      const waitingOnly = [
        wrap(stagedEvent({ claimClass: 'causal', statement: 'gone', actor: kim }, at(1)), 1),
        wrap(
          {
            type: 'claim.withdrawn',
            payload: {
              claimSeq: 1,
              humanActorId: 'u-kim',
              displayName: 'Kim',
              kind: 'member',
              at: at(2),
            },
          },
          2,
        ),
      ];
      const { content } = renderPostmortemMarkdown(buildPostmortem(INC, waitingOnly, DISPLAY_ID));
      expect(content).toContain('No item entered the shared context.');
      expect(content).toContain('1 item(s) were withdrawn by their author');
      expect(content).not.toContain('gone');
      const noGovernance = renderPostmortemMarkdown(
        buildPostmortem(INC, [ev('agent.finding', { text: 'origin 502s' }, 1)], DISPLAY_ID),
      );
      expect(noGovernance.content).not.toContain('## Shared context');
    });
  });
});

// ── feature 20260904-095747 (D4, T030): the file says what the page says ────
//
// FR-015: when nothing headlines, the export prints that in words rather than
// silently dropping the section. FR-014: each considered hypothesis that never
// entered the main context carries its reason. Both are read straight off the
// draft — the renderer derives nothing (research R4: the export prints the same
// fields, no format change beyond the sentence and the per-hypothesis reason).
describe('20260904-095747: unestablished root cause and considered-hypothesis reasons', () => {
  const at = (n: number) => new Date(Date.parse('2026-07-23T10:00:00Z') + n * 1000).toISOString();
  const BOT = {
    humanActorId: '',
    agentInstanceId: 'diagnosis-agent',
    displayName: 'Diagnosis Agent',
    kind: 'agent' as const,
  };
  const propose = (hypothesisSeq: number, claimSeq: number): ScribeEvent => {
    const b = stagedEvent(
      {
        claimClass: 'causal',
        statement: `Hypothesis (seq ${hypothesisSeq})`,
        provenance: [{ sourceType: 'hypothesis', sourceSeq: hypothesisSeq, quote: 'q' }],
        actor: BOT,
      },
      at(claimSeq),
    );
    return { seq: claimSeq, type: b.type, payload: b.payload };
  };

  it('prints the no-root-cause line when rootCauseEstablished is false, and no "## Root cause" statement', () => {
    const draft = buildPostmortem(
      INC,
      [
        {
          seq: 1,
          type: 'agent.hypothesis.raised',
          occurredAt: at(1),
          payload: { statement: 'never accepted', confidence: 0.9 },
        },
        propose(1, 10),
        { seq: 11, type: 'status.changed', occurredAt: at(11), payload: { status: 'resolved' } },
      ],
      DISPLAY_ID,
    );
    expect(draft.rootCauseEstablished).toBe(false);
    expect(draft.establishedFindings).toEqual([]);
    const { content } = renderPostmortemMarkdown(draft);
    expect(content).toContain('## Root cause');
    // neither a hypothesis nor a finding entered: today's wording, unchanged
    expect(content).toContain(NO_ROOT_CAUSE_EXPORT_LINE);
    expect(noRootCauseExportLine(0)).toBe(NO_ROOT_CAUSE_EXPORT_LINE);
    expect(content).not.toContain('## Established findings');
    expect(content).toContain('No root cause was established.');
    // the hypothesis is listed as considered, with the staged claim's shortfall
    const reason = draft.consideredHypotheses[0].reason!;
    expect(reason.length).toBeGreaterThan(0);
    expect(content).toContain(`- never accepted (not established: ${reason})`);
    // and it is nowhere presented as the root cause
    expect(content.indexOf('## Root cause')).toBeLessThan(
      content.indexOf('## Considered hypotheses'),
    );
    // 2026-09-13: the summary may NAME the leading hypothesis as not in the
    // main context; the "## Root cause" section itself still never does.
    expect(content.split('## Root cause')[1].split('## Considered hypotheses')[0]).not.toContain(
      'never accepted',
    );
    expect(content.split('## Considered hypotheses')[0]).not.toContain('Likely root cause');
  });

  it('prints the reason only for a hypothesis that never entered — an admitted, outranked one has none', () => {
    const draft: PostmortemDraft = {
      incidentId: INC,
      displayId: DISPLAY_ID,
      summary: 'Likely root cause: A.',
      rootCauseEstablished: true,
      rootCause: { statement: 'A', confidence: 0.8, seq: 1 },
      establishedFindings: [],
      consideredHypotheses: [
        { statement: 'B admitted but outranked', confidence: 0.5, seq: 2 },
        {
          statement: 'C never proposed',
          confidence: 0.9,
          seq: 3,
          reason: 'never proposed to the shared context',
        },
      ],
      timeline: [],
      widgets: [],
      participants: [],
      remediations: [],
      artifacts: [],
    };
    const { content } = renderPostmortemMarkdown(draft);
    expect(content).toContain('## Root cause\n\nA (80% confidence)');
    expect(content).not.toContain(NO_ROOT_CAUSE_EXPORT_LINE);
    expect(content).toContain('- B admitted but outranked\n');
    expect(content).toContain(
      '- C never proposed (not established: never proposed to the shared context)',
    );
  });

  // 2026-09-28 room-trust fixes: an admitted finding with no admitted
  // hypothesis used to export as "None established" with the finding buried
  // under Main context. The file now points at, and lists, what was admitted.
  const DANA = { humanActorId: 'u-dana', agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' as const };
  const stageFinding = (seq: number, statement: string): ScribeEvent => {
    const b = stagedEvent({ claimClass: 'observation', statement, provenance: [], actor: BOT }, at(seq));
    return { seq, type: b.type, payload: b.payload };
  };
  const corroborate = (claimSeq: number, seq: number): ScribeEvent => {
    const b = positionEvent({ claimSeq, position: 'corroborate', actor: DANA }, at(seq));
    return { seq, type: b.type, payload: b.payload };
  };
  const admit = (claimSeq: number, seq: number): ScribeEvent => {
    const b = admittedEvent({ claimSeq, trigger: 'bar-met', actor: DANA }, at(seq));
    return { seq, type: b.type, payload: b.payload };
  };

  it('findings only: the root-cause line points at them and they follow it, before the considered hypotheses', () => {
    const draft = buildPostmortem(
      INC,
      [
        {
          seq: 1,
          type: 'agent.hypothesis.raised',
          occurredAt: at(1),
          payload: { statement: 'never accepted', confidence: 0.9 },
        },
        propose(1, 5),
        stageFinding(10, 'origin | p99 tripled'),
        corroborate(10, 11),
        admit(10, 12),
        { seq: 13, type: 'status.changed', occurredAt: at(13), payload: { status: 'resolved' } },
      ],
      DISPLAY_ID,
    );
    expect(draft.rootCauseEstablished).toBe(false);
    expect(draft.establishedFindings).toHaveLength(1);
    const { content } = renderPostmortemMarkdown(draft);
    const line = noRootCauseWithFindingsText(1);
    expect(line).toBe(
      'No root cause established yet: no hypothesis entered the shared context. 1 finding did; see Established findings.',
    );
    expect(content).toContain(`## Root cause\n\n_${line}_`);
    expect(content).not.toContain(NO_ROOT_CAUSE_EXPORT_LINE);
    // 2026-09-28 readable record: no seq, a plain class, the diagnosis agent
    // by its name, and a readable UTC time instead of the raw ISO string.
    expect(content).toContain(
      `## Established findings\n\n- "origin \\| p99 tripled" (Observation), by Beacon; admitted by Dana Ops at 2026-07-23 10:00 UTC`,
    );
    const established = content.split('## Established findings')[1].split('## Considered hypotheses')[0];
    expect(established).not.toContain('#10');
    expect(established).not.toContain(at(12));
    // order: Root cause, then Established findings, then Considered hypotheses
    const rc = content.indexOf('## Root cause');
    const ef = content.indexOf('## Established findings');
    const ch = content.indexOf('## Considered hypotheses');
    expect(rc).toBeGreaterThan(0);
    expect(ef).toBeGreaterThan(rc);
    expect(ch).toBeGreaterThan(ef);
    // the summary names the finding too
    expect(content).toContain('One finding was established: "origin | p99 tripled".');
    // no em dash in the new copy
    expect(line).not.toContain('\u2014');
    expect(content.split('## Established findings')[1].split('## Considered hypotheses')[0]).not.toContain('\u2014');
  });

  it('pluralizes the pointer, and lists findings under an established root cause too', () => {
    expect(noRootCauseWithFindingsText(3)).toContain('3 findings did;');
    expect(noRootCauseExportLine(2)).toBe(`_${noRootCauseWithFindingsText(2)}_`);
    const draft: PostmortemDraft = {
      incidentId: INC,
      displayId: DISPLAY_ID,
      summary: 'Likely root cause: A.',
      rootCauseEstablished: true,
      rootCause: { statement: 'A', confidence: 0.8, seq: 1 },
      establishedFindings: [
        { seq: 4, statement: 'gate-off finding', claimClass: 'correlation', by: 'Dana Ops', admittedBy: [], at: '2026-07-23T10:04:00.000Z' },
      ],
      consideredHypotheses: [],
      timeline: [],
      widgets: [],
      participants: [],
      remediations: [],
      artifacts: [],
    };
    const { content } = renderPostmortemMarkdown(draft);
    expect(content).toContain('## Root cause\n\nA (80% confidence)');
    expect(content).not.toContain('No root cause established yet');
    // nobody vouched for it (gate off): "admitted at", never "admitted by"
    expect(content).toContain('- "gate-off finding" (Correlation), by Dana Ops; admitted at 2026-07-23 10:04 UTC');
  });
});

// 2026-09-28: every suggestion, Beacon's and any agent's, is a ledger line that
// says who suggested it, who applied it outside Landfall, when, and what they did.
describe('Remediation ledger lines', () => {
  const at = (seq: number) => new Date(Date.parse('2026-07-23T10:00:00Z') + seq * 1000).toISOString();
  const events: ScribeEvent[] = [
    {
      seq: 1,
      type: 'remediation.proposed',
      occurredAt: at(1),
      payload: { remediationId: 'rem-f', description: 'roll back origin', agentInstanceId: 'diagnosis-agent' },
    },
    {
      seq: 2,
      type: 'edge.action.proposed',
      occurredAt: at(2),
      payload: { humanActorId: 'u-ravi', agentInstanceId: 'r1', displayName: 'Ravi IC', edgeAgentLabel: 'Claude Code', description: 'drain the pool' },
    },
    {
      seq: 3,
      type: 'remediation.applied-externally',
      actorId: 'u-dana',
      occurredAt: at(3),
      payload: { sourceSeq: 2, displayName: 'Dana Ops', action: 'drained it with kubectl', note: 'first line\nsecond line' },
    },
  ];

  it("renders an agent's applied suggestion and Beacon's open one, in suggest-only words", () => {
    const { content } = renderPostmortemMarkdown(buildPostmortem(INC, events, DISPLAY_ID));
    const ledger = content.split('## Remediation ledger')[1].split('\n## ')[0];
    // Times read as the rest of the file prints them (readable record).
    expect(ledger).toContain('- roll back origin: **suggested**, suggested by Beacon at 2026-07-23 10:00 UTC');
    expect(ledger).toContain(
      '- drain the pool: **applied outside Landfall**, suggested by Ravi IC (Claude Code) at 2026-07-23 10:00 UTC; recorded by Dana Ops at 2026-07-23 10:00 UTC: drained it with kubectl (first line second line)',
    );
    expect(ledger).not.toMatch(/approved|executed|—/);
    expect(ledger).not.toContain(at(1));
    // and the timeline tells the same story in plain words
    const timeline = content.split('## Timeline')[1].split('\n## ')[0];
    expect(timeline).toContain('| 2026-07-23 10:00 UTC | Beacon | suggested a fix: roll back origin |');
    // 2026-09-28 (merge review): the agent's suggestion is named the same way
    // on its timeline row and its ledger line.
    expect(timeline).toContain('| 2026-07-23 10:00 UTC | Ravi IC (Claude Code) | suggested a fix: drain the pool |');
    expect(ledger).not.toContain("'s agent");
    expect(timeline).toContain(
      '| 2026-07-23 10:00 UTC | Dana Ops | recorded a suggestion as applied outside Landfall: drain the pool (drained it with kubectl; first line second line) |',
    );
  });

  it('never prints an id for an unnamed recorder or a wordless suggestion', () => {
    const line = ledgerLine({
      remediationId: 'rem-0c3a2e74-3b9d-4e3f-9f2a-4dab5c6e7f80',
      status: 'applied-externally',
      appliedByActorId: 'u-nobody',
    });
    expect(line).toBe('- A suggestion with no description: **applied outside Landfall**, recorded by a teammate');
  });

  it('keeps the historical approve/execute names on an older record', () => {
    expect(
      ledgerLine({
        remediationId: 'rem-1',
        description: 'restart',
        status: 'executed',
        approvedBy: 'Dana Ops',
        executor: 'Ravi IC',
        simulated: true,
      }),
    ).toBe('- restart: **executed** (simulated), approved by Dana Ops; executed by Ravi IC');
  });
});
