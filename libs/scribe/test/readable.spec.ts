// readable.spec.ts — 2026-09-28 readable record.
//
// The record's timeline printed `#seq`, a raw entry kind and, for every
// responder's entry, their raw user id. Established findings printed `#<seq>`,
// a raw claim class and a raw ISO time. "Widgets built" counted only Beacon's
// widgets. These specs pin what a reader sees instead: a time, a person's name
// (never an id, "a teammate" when nobody named them), and what happened in
// plain words; every widget built in the room, with who built it.
import {
  actorLine,
  BEACON_NAME,
  buildPostmortem,
  claimClassLabel,
  declarationText,
  describeSeverityChange,
  describeStatusChange,
  describeTimelineKind,
  GENERIC_TIMELINE_DESCRIPTION,
  recordTime,
  renderPostmortemMarkdown,
  TIMELINE_DESCRIPTIONS,
  timelineWhat,
  UNNAMED_ACTOR,
  type ScribeEvent,
  type TimelineEntry,
} from '../src';
import { admittedEvent, positionEvent, stagedEvent } from '@landfall/vetting';

const INC = '3f2a1c94-7b0e-4d55-9a61-8e2c4f0b7d13';
const T0 = Date.parse('2026-07-23T10:00:00Z');
const iso = (seq: number) => new Date(T0 + seq * 60_000).toISOString();
function ev(type: string, payload: Record<string, unknown>, seq: number, extra: Partial<ScribeEvent> = {}): ScribeEvent {
  return { seq, type, occurredAt: iso(seq), payload, ...extra };
}
const wrap = (b: { type: string; payload: Record<string, unknown> }, seq: number): ScribeEvent => ({
  seq,
  type: b.type,
  payload: b.payload,
});

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const DANA_ID = '6a1e0c52-1f7b-4c1d-9d0e-2b8f3a4c5d6e';
const LEE_ID = '9b2f1d63-2a8c-4d2e-8e1f-3c9a4b5d6e7f';
const RAVI_ID = '0c3a2e74-3b9d-4e3f-9f2a-4dab5c6e7f80';

const danaEdge = {
  humanActorId: DANA_ID,
  agentInstanceId: 'a1',
  displayName: 'Dana Ops',
  kind: 'member',
  edgeAgentLabel: 'Claude Code',
};
/** A responder's agent as the vetting lib records it (kind forced to agent). */
const danaAgent = {
  humanActorId: DANA_ID,
  agentInstanceId: 'a1',
  displayName: 'Claude Code',
  edgeAgentLabel: 'Claude Code',
  kind: 'agent' as const,
};
const lee = { humanActorId: LEE_ID, agentInstanceId: '', displayName: 'Lee SRE', kind: 'member' as const };
const BOT = { humanActorId: '', agentInstanceId: 'diagnosis-agent', displayName: 'Diagnosis Agent', kind: 'agent' as const };

/** A room: a responder's finding and widget, Beacon's widget, a vote, an
 * admission, a file, a suggestion applied outside Landfall, and a resolution. */
function room(): ScribeEvent[] {
  return [
    ev('edge.finding', { ...danaEdge, text: 'origin pool unhealthy' }, 1),
    wrap(stagedEvent({ claimClass: 'observation', statement: 'origin pool unhealthy', actor: danaAgent }, iso(2)), 2),
    wrap(positionEvent({ claimSeq: 2, position: 'corroborate', actor: lee }, iso(3)), 3),
    wrap(admittedEvent({ claimSeq: 2, trigger: 'bar-met', actor: lee }, iso(3)), 4),
    // Ravi's agent queries, but nothing in this timeline ever names Ravi.
    ev('edge.query', { humanActorId: RAVI_ID, agentInstanceId: 'a2', source: 'cloudwatch', operation: 'getMetricData', resource: 'origin/p99' }, 5),
    ev('edge.widget', { ...danaEdge, widgetType: 'stat', title: 'Checkout desiredCount', data: { value: 0 } }, 6),
    ev('agent.widget.requested', { widgetId: 'w-5xx', title: '5xx rate', widgetType: 'chart' }, 7, { actorType: 'system', actorId: 'diagnosis-agent' }),
    ev('agent.widget.executed', { widgetId: 'w-5xx', type: 'chart', status: 'rendered' }, 8, { actorType: 'system', actorId: 'diagnosis-agent' }),
    // a re-render is not a second widget, nor a second row
    ev('agent.widget.executed', { widgetId: 'w-5xx', type: 'chart', status: 'rendered' }, 9, { actorType: 'system', actorId: 'diagnosis-agent' }),
    ev('artifact.shared', { ...danaEdge, artifactId: 'art-1', filename: 'origin.log', contentType: 'text/plain', sizeBytes: 10, sha256: 'x', storageKey: 'k' }, 10),
    ev('remediation.proposed', { remediationId: 'rem-1', description: 'roll back origin deploy' }, 11),
    ev('remediation.applied-externally', { remediationId: 'rem-1', displayName: 'Lee SRE', note: 'via the deploy CLI' }, 12, { actorType: 'human', actorId: LEE_ID }),
    ev('status.changed', { status: 'resolved', displayName: 'Lee SRE', note: 'pool size restored' }, 13, { actorType: 'human', actorId: LEE_ID }),
  ];
}

describe('readable record: the timeline', () => {
  const d = () => buildPostmortem(INC, room(), 'Acme 42');
  const row = (kind: string): TimelineEntry => d().timeline.find((t) => t.kind === kind)!;

  it('names people, never their ids, and says what happened in plain words', () => {
    expect(row('edge-finding')).toMatchObject({
      actorName: 'Dana Ops',
      agentLabel: 'Claude Code',
      description: 'shared a finding',
      text: 'origin pool unhealthy',
    });
    expect(row('claim-corroborated')).toMatchObject({ actorName: 'Lee SRE', description: 'corroborated a finding', text: 'origin pool unhealthy' });
    expect(row('claim-admitted')).toMatchObject({ actorName: 'Lee SRE', description: 'admitted a finding', text: 'origin pool unhealthy' });
    expect(row('edge-widget')).toMatchObject({ actorName: 'Dana Ops', description: 'built a widget', text: 'Checkout desiredCount' });
    expect(row('widget-built')).toMatchObject({ actorName: BEACON_NAME, description: 'built a widget', text: '5xx rate' });
    expect(row('artifact-shared')).toMatchObject({ actorName: 'Dana Ops', description: 'shared a file', text: 'origin.log' });
    expect(row('remediation-suggested')).toMatchObject({
      actorName: BEACON_NAME,
      description: 'suggested a fix',
      text: 'roll back origin deploy',
    });
    expect(row('remediation-applied-externally')).toMatchObject({
      actorName: 'Lee SRE',
      description: 'recorded a suggestion as applied outside Landfall',
      text: 'roll back origin deploy (via the deploy CLI)',
    });
    expect(row('status-changed')).toMatchObject({
      actorName: 'Lee SRE',
      description: 'marked the incident resolved',
      text: 'pool size restored',
    });
  });

  it('an actor nobody named has no name, rather than an id standing in for one', () => {
    const query = row('edge-query');
    expect(query.actorName).toBeUndefined();
    expect(query.description).toBe('ran a query');
    expect(query.text).toBe('cloudwatch/getMetricData origin/p99');
    expect(actorLine(query)).toBe(UNNAMED_ACTOR);
  });

  it('no reader-facing field of any row carries an id, a raw kind or a seq', () => {
    for (const t of d().timeline) {
      const visible = [t.actorName, t.agentLabel, t.description, t.text].filter(Boolean).join(' ');
      expect(visible).not.toMatch(UUID_RE);
      expect(t.description).toBeTruthy();
      expect(t.description).not.toBe(t.kind);
      expect(t.description).not.toMatch(/[._]/);
    }
  });

  it('is in timeline order, one row per widget however often it re-rendered', () => {
    const seqs = d().timeline.map((t) => t.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => (a ?? 0) - (b ?? 0)));
    expect(d().timeline.filter((t) => t.kind === 'widget-built')).toHaveLength(1);
    expect(row('widget-built').seq).toBe(8);
    // shuffled input, same timeline
    expect(buildPostmortem(INC, [...room()].reverse(), 'Acme 42').timeline).toEqual(d().timeline);
  });

  it('keeps a claim that never entered the main context wordless in its rows', () => {
    const events = [
      wrap(stagedEvent({ claimClass: 'causal', statement: 'GATED-TEXT the cache did it', actor: danaAgent }, iso(1)), 1),
      wrap(positionEvent({ claimSeq: 1, position: 'contest', actor: lee }, iso(2)), 2),
    ];
    const t = buildPostmortem(INC, events).timeline;
    expect(t.find((r) => r.kind === 'claim-contested')).toMatchObject({ actorName: 'Lee SRE', description: 'disputed a finding', text: '' });
    expect(JSON.stringify(t)).not.toContain('GATED-TEXT');
  });

  it("an admitted hypothesis reads in the hypothesis's own words, and an admin's admission says so", () => {
    const b = stagedEvent(
      {
        claimClass: 'causal',
        statement: 'Hypothesis (seq 1): q',
        provenance: [{ sourceType: 'hypothesis', sourceSeq: 1, quote: 'q' }],
        actor: BOT,
      },
      iso(2),
    );
    const t = buildPostmortem(INC, [
      ev('agent.hypothesis.raised', { statement: 'the rollback shrank the pool', confidence: 0.8 }, 1),
      wrap(b, 2),
      wrap(admittedEvent({ claimSeq: 2, trigger: 'human-override', reason: 'seen on the LB', actor: lee }, iso(3)), 3),
    ]).timeline;
    expect(t.find((r) => r.kind === 'hypothesis')).toMatchObject({ actorName: BEACON_NAME, description: 'raised a hypothesis' });
    expect(t.find((r) => r.kind === 'claim-admitted')).toMatchObject({
      actorName: 'Lee SRE',
      description: 'admitted a hypothesis directly',
      text: 'the rollback shrank the pool',
    });
  });

  it('an admission no person made is the platform’s, and an agent vote names the person behind it', () => {
    const t = buildPostmortem(INC, [
      ev('edge.participant.joined', { humanActorId: DANA_ID, agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' }, 0),
      wrap(stagedEvent({ claimClass: 'observation', statement: 'p99 at 4s', actor: lee }, iso(1)), 1),
      wrap(positionEvent({ claimSeq: 1, position: 'corroborate', actor: danaAgent }, iso(2)), 2),
      wrap(admittedEvent({ claimSeq: 1, trigger: 'auto-verified' }, iso(3)), 3),
    ]).timeline;
    expect(t.find((r) => r.kind === 'claim-corroborated')).toMatchObject({ actorName: 'Dana Ops', agentLabel: 'Claude Code' });
    expect(t.find((r) => r.kind === 'claim-admitted')).toMatchObject({ actorName: 'Landfall', description: 'admitted a finding' });
  });

  it('names a suggestion in its own words, whatever order its events arrived in', () => {
    const events = [
      ev('remediation.executed', { remediationId: 'rem-1', executor: RAVI_ID, simulated: true }, 2),
      ev('remediation.proposed', { remediationId: 'rem-1', description: 'roll back origin deploy' }, 1),
      ev('remediation.proposed', { remediationId: 'rem-2', description: 'restart edge cache' }, 3),
      ev('remediation.failed', { remediationId: 'rem-2', executor: RAVI_ID, reason: 'adapter timeout' }, 4),
    ];
    const all = buildPostmortem(INC, events).timeline;
    // each suggestion is its own row, in its own words, by who suggested it
    expect(all.filter((r) => r.kind === 'remediation-suggested').map((r) => [r.seq, r.actorName, r.text])).toEqual([
      [1, BEACON_NAME, 'roll back origin deploy'],
      [3, BEACON_NAME, 'restart edge cache'],
    ]);
    const t = all.filter((r) => r.kind === 'remediation-executed' || r.kind === 'remediation-failed');
    expect(t.map((r) => r.seq)).toEqual([2, 4]);
    expect(t[0]).toMatchObject({ description: 'recorded a fix as run', text: 'roll back origin deploy (simulated)' });
    expect(t[1]).toMatchObject({ description: 'recorded a fix as failed', text: 'restart edge cache: adapter timeout' });
    // the executor was never named: the ledger keeps the id, a reader never sees it
    expect(t[0].actorName).toBeUndefined();
    expect(actorLine(t[0])).toBe(UNNAMED_ACTOR);
  });

  it('a reopen and other status changes read as the war room says them', () => {
    expect(describeStatusChange('resolved')).toBe('marked the incident resolved');
    expect(describeStatusChange('Mitigated')).toBe('marked the incident mitigated');
    expect(describeStatusChange('open')).toBe('reopened the incident');
    expect(describeStatusChange('archived')).toBe('archived the incident');
    expect(describeStatusChange('investigating')).toBe('set the status to investigating');
  });

  it('an unknown entry family reads generically, never as its kind', () => {
    expect(describeTimelineKind('claim.admitted')).toBe(GENERIC_TIMELINE_DESCRIPTION);
    expect(describeTimelineKind(undefined)).toBe(GENERIC_TIMELINE_DESCRIPTION);
    expect(timelineWhat({ description: undefined, text: 'x' })).toBe(`${GENERIC_TIMELINE_DESCRIPTION}: x`);
    for (const [kind, words] of Object.entries(TIMELINE_DESCRIPTIONS)) {
      expect(words).not.toBe(kind);
      expect(words).not.toContain('—');
    }
  });
});

describe('readable record: widgets built', () => {
  it('counts and attributes every widget built in the room, Beacon and responders alike', () => {
    const d = buildPostmortem(INC, room());
    expect(d.widgets.map((w) => [w.title, w.builtBy, w.agentLabel])).toEqual([
      ['Checkout desiredCount', 'Dana Ops', 'Claude Code'],
      ['5xx rate', BEACON_NAME, undefined],
    ]);
    expect(d.summary).toContain('2 widgets were built.');
  });

  it("a responder's refreshed widget is one widget, in its latest state", () => {
    const d = buildPostmortem(INC, [
      ev('edge.widget', { ...danaEdge, widgetType: 'stat', title: 'queue depth', data: {} }, 1),
      ev('edge.widget', { ...danaEdge, widgetType: 'stat', title: 'queue depth', data: { value: 3 } }, 2),
    ]);
    expect(d.widgets).toEqual([
      { widgetId: 'edge-widget-2', title: 'queue depth', type: 'stat', status: 'rendered', builtBy: 'Dana Ops', agentLabel: 'Claude Code' },
    ]);
    expect(d.summary).toContain('1 widget was built.');
  });

  it("a code-finding widget appended under a responder's id is theirs, named from the timeline", () => {
    const d = buildPostmortem(INC, [
      ev('edge.finding', { ...danaEdge, text: 'pool size is 0 in deploy.yaml' }, 1),
      ev('agent.widget.requested', { widgetId: 'w-codefinding-1', widgetType: 'codeFinding', title: 'acme/api:deploy.yaml' }, 2, { actorType: 'human', actorId: DANA_ID }),
      ev('agent.widget.executed', { widgetId: 'w-codefinding-1', type: 'codeFinding', status: 'rendered' }, 3, { actorType: 'human', actorId: DANA_ID }),
    ]);
    expect(d.widgets[0]).toMatchObject({ title: 'acme/api:deploy.yaml', builtBy: 'Dana Ops' });
    expect(JSON.stringify(d.widgets)).not.toContain(DANA_ID);
  });
});

describe('readable record: the exported file', () => {
  const content = () => renderPostmortemMarkdown(buildPostmortem(INC, room(), 'Acme 42')).content;
  const timelineSection = () => content().split('## Timeline')[1].split('\n## ')[0];

  it('reads the timeline as when, who and what, with no seq, kind or id', () => {
    const section = timelineSection();
    expect(section).toContain('| When | Who | What |');
    expect(section).toContain('| 2026-07-23 10:01 UTC | Dana Ops (Claude Code) | shared a finding: origin pool unhealthy |');
    expect(section).toContain('| 2026-07-23 10:05 UTC | a teammate | ran a query: cloudwatch/getMetricData origin/p99 |');
    expect(section).toContain('| 2026-07-23 10:08 UTC | Beacon | built a widget: 5xx rate |');
    expect(section).toContain('| 2026-07-23 10:13 UTC | Lee SRE | marked the incident resolved: pool size restored |');
    expect(section).not.toMatch(UUID_RE);
    expect(section).not.toMatch(/edge-|claim-|remediation-|status-changed|\| # \|/);
    expect(section).not.toContain('T10:');
  });

  it('lists every widget with who built it', () => {
    const section = content().split('## Widgets built')[1].split('\n## ')[0];
    expect(section).toContain('- Checkout desiredCount, built by Dana Ops (Claude Code)');
    expect(section).toContain('- 5xx rate, built by Beacon');
  });

  it('prints no raw user id anywhere in the file', () => {
    expect(content()).not.toMatch(UUID_RE);
  });
});

describe('readable record: the shared wording', () => {
  it('formats a time for the file in UTC, and omits one it cannot read', () => {
    expect(recordTime('2026-07-23T10:00:12.000Z')).toBe('2026-07-23 10:00 UTC');
    expect(recordTime('2026-07-23T23:59:59+02:00')).toBe('2026-07-23 21:59 UTC');
    expect(recordTime('t4')).toBe('');
    expect(recordTime(undefined)).toBe('');
  });

  it('names claim classes plainly', () => {
    expect(claimClassLabel('observation')).toBe('Observation');
    expect(claimClassLabel('correlation')).toBe('Correlation');
    expect(claimClassLabel('causal')).toBe('Causal claim');
    expect(claimClassLabel('directive')).toBe('Directive');
    expect(claimClassLabel('')).toBe('Finding');
  });

  it('puts an agent beside the person, and never prints an empty name', () => {
    expect(actorLine({ actorName: 'Dana Ops', agentLabel: 'Claude Code' })).toBe('Dana Ops (Claude Code)');
    expect(actorLine({ actorName: 'Beacon' })).toBe('Beacon');
    expect(actorLine({ agentLabel: 'Codex' })).toBe('a teammate (Codex)');
    expect(actorLine(undefined)).toBe('a teammate');
  });

  it("names an established finding's author as the timeline does", () => {
    const d = buildPostmortem(INC, [
      ev('edge.participant.joined', { humanActorId: DANA_ID, agentInstanceId: '', displayName: 'Dana Ops', kind: 'member' }, 0),
      wrap(stagedEvent({ claimClass: 'observation', statement: 'p99 at 4s', actor: danaAgent }, iso(1)), 1),
      wrap(positionEvent({ claimSeq: 1, position: 'corroborate', actor: lee }, iso(2)), 2),
      wrap(admittedEvent({ claimSeq: 1, trigger: 'bar-met', actor: lee }, iso(2)), 3),
    ]);
    expect(d.establishedFindings[0]).toMatchObject({ by: 'Dana Ops (Claude Code)', admittedBy: ['Lee SRE'] });
  });
});

// 2026-09-28 (merge review): the record's timeline started at the first
// finding, with nobody saying who declared the incident or who set its
// severity, though the room shows both. These pin both rows, in the room's own
// words, and that the declarer's and the setter's names reach the rest of the
// record through the fold's name index.
describe('readable record: declaring the incident and setting its severity', () => {
  const JHONNY_ID = '1d4b3f85-4cae-4f40-a03b-5ebc6d7f8091';
  const byJhonny: Partial<ScribeEvent> = { actorType: 'human', actorId: JHONNY_ID };
  const byLee: Partial<ScribeEvent> = { actorType: 'human', actorId: LEE_ID };
  const declared = (): ScribeEvent[] => [
    ev('incident.opened', { title: 'Checkout 5xx', severity: 'sev2', description: 'errors since 10:00', displayName: 'Jhonny', number: 42 }, 0, byJhonny),
    ev('severity.changed', { severity: 'sev1', previous: 'sev2', displayName: 'Lee SRE' }, 1, byLee),
    // Neither row below carries a name of its own: only the index can name them.
    ev('edge.query', { humanActorId: JHONNY_ID, agentInstanceId: 'a9', source: 'cloudwatch', operation: 'getMetricData', resource: 'checkout/5xx' }, 2),
    ev('edge.finding', { humanActorId: LEE_ID, agentInstanceId: '', text: 'checkout pods OOMKilled' }, 3),
    ev('severity.changed', { severity: 'sev2', previous: 'sev1', displayName: 'Jhonny' }, 4, byJhonny),
  ];
  const rows = () => buildPostmortem(INC, declared(), 'Acme 42').timeline;

  it('says who declared the incident, with its title and severity', () => {
    const row = rows().find((t) => t.kind === 'incident-declared')!;
    expect(row).toMatchObject({ seq: 0, actorName: 'Jhonny', description: 'declared the incident', text: 'Checkout 5xx (SEV2)' });
    expect(`${actorLine(row)} ${timelineWhat(row)}`).toBe('Jhonny declared the incident: Checkout 5xx (SEV2)');
  });

  it('says who set the severity each time, and what it was before', () => {
    const changes = rows().filter((t) => t.kind === 'severity-changed');
    expect(changes.map((t) => `${actorLine(t)} ${timelineWhat(t)}`)).toEqual([
      'Lee SRE set the severity to SEV1 (was SEV2)',
      'Jhonny set the severity to SEV2 (was SEV1)',
    ]);
  });

  it("names the declarer and the setter on their later rows that carry only their id", () => {
    const t = rows();
    expect(t.find((r) => r.kind === 'edge-query')).toMatchObject({ actorName: 'Jhonny', text: 'cloudwatch/getMetricData checkout/5xx' });
    expect(t.find((r) => r.kind === 'edge-finding')).toMatchObject({ actorName: 'Lee SRE', text: 'checkout pods OOMKilled' });
    // whatever order the events arrived in
    expect(buildPostmortem(INC, [...declared()].reverse(), 'Acme 42').timeline).toEqual(t);
  });

  it('declares only at seq 0, and only when the declaration names something', () => {
    const t = buildPostmortem(INC, [
      ev('incident.opened', { number: 7 }, 0, byJhonny),
      ev('incident.opened', { title: 'Renamed later', displayName: 'Jhonny' }, 5, byJhonny),
      ev('severity.changed', { displayName: 'Jhonny' }, 6, byJhonny),
    ]).timeline;
    expect(t.filter((r) => r.kind === 'incident-declared' || r.kind === 'severity-changed')).toEqual([]);
    // a declaration with a name but no title still says who declared it
    const named = buildPostmortem(INC, [ev('incident.opened', { displayName: 'Jhonny' }, 0, byJhonny)]).timeline;
    expect(named.map((r) => `${actorLine(r)} ${timelineWhat(r)}`)).toEqual(['Jhonny declared the incident']);
  });

  it('words a severity and a declaration the way the room does', () => {
    expect(describeSeverityChange('sev1')).toBe('set the severity to SEV1');
    expect(describeSeverityChange('sev1', 'sev1')).toBe('set the severity to SEV1');
    expect(describeSeverityChange('sev1', null)).toBe('set the severity to SEV1');
    expect(describeSeverityChange('')).toBe('changed the severity');
    expect(declarationText('Checkout 5xx', 'sev2')).toBe('Checkout 5xx (SEV2)');
    expect(declarationText(' Checkout 5xx ', undefined)).toBe('Checkout 5xx');
    expect(declarationText(undefined, 'sev3')).toBe('SEV3');
    expect(declarationText(undefined, undefined)).toBe('');
  });

  it('puts both rows in the exported file, as when, who and what', () => {
    const file = renderPostmortemMarkdown(buildPostmortem(INC, declared(), 'Acme 42')).content;
    const section = file.split('## Timeline')[1].split('\n## ')[0];
    expect(section).toContain('| 2026-07-23 10:00 UTC | Jhonny | declared the incident: Checkout 5xx (SEV2) |');
    expect(section).toContain('| 2026-07-23 10:01 UTC | Lee SRE | set the severity to SEV1 (was SEV2) |');
    expect(section).toContain('| 2026-07-23 10:02 UTC | Jhonny | ran a query: cloudwatch/getMetricData checkout/5xx |');
    expect(section).not.toMatch(UUID_RE);
  });
});
