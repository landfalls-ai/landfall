// 2026-09-28 room-trust fixes: a record whose room admitted findings but no
// hypothesis used to render the summary and nothing else near the top. The
// page now says why there is no root cause and lists the established findings
// right after it. The sentence mirrors @landfall/scribe's
// `noRootCauseWithFindingsText`, which this package cannot import at runtime,
// so this spec pins the same words scribe's export spec pins.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Postmortem } from '../api';
import {
  BusinessImpactRecordView,
  claimClassLabel,
  EstablishedFindingsSections,
  GENERIC_TIMELINE_DESCRIPTION,
  governanceCounts,
  hasGovernance,
  hasRecord,
  noRootCauseWithFindingsText,
  PostmortemPage,
  postmortemCounters,
  recordCounts,
  RemediationLedgerSection,
  TimelineSection,
  timelineWhat,
  UNDESCRIBED_SUGGESTION,
  UNNAMED_ACTOR,
  whoLine,
  WidgetsBuiltSection,
} from './PostmortemPage';
import { friendlyTime } from '../lib/friendlyTime';
import { configureOrgUi, orgHost } from '../host';
import { READ_ONLY_HINT } from '@landfall/warroom-ui';

const FINDING = {
  seq: 10,
  statement: 'origin p99 latency tripled at 09:58',
  claimClass: 'observation',
  by: 'Diagnosis Agent',
  admittedBy: ['Dana Ops', 'Lee Oncall'],
  at: '2026-07-23T10:00:12.000Z',
};

describe('<EstablishedFindingsSections>', () => {
  it('findings only: explains the missing root cause, then lists the findings', () => {
    const html = renderToStaticMarkup(
      <EstablishedFindingsSections post={{ rootCauseEstablished: false, establishedFindings: [FINDING] }} />,
    );
    expect(noRootCauseWithFindingsText(1)).toBe(
      'No root cause established yet: no hypothesis entered the shared context. 1 finding did; see Established findings.',
    );
    expect(html).toContain('Root cause');
    expect(html).toContain(noRootCauseWithFindingsText(1));
    expect(html).toContain('Established findings');
    expect(html).toContain('origin p99 latency tripled at 09:58');
    // 2026-09-28 readable record: a plain class and a readable time
    expect(html).toContain('by Diagnosis Agent · Observation · admitted by Dana Ops, Lee Oncall · ');
    expect(html).toContain(friendlyTime(FINDING.at));
    // the root-cause note comes before the list
    expect(html.indexOf('No root cause established yet')).toBeLessThan(html.indexOf('>Established findings'));
    expect(html).not.toContain('—');
  });

  it('keeps the seq and the raw time and class out of the visible text', () => {
    const html = renderToStaticMarkup(
      <EstablishedFindingsSections post={{ rootCauseEstablished: false, establishedFindings: [FINDING] }} />,
    );
    const visible = html.replace(/<[^>]+>/g, ' ');
    expect(visible).not.toContain('#10');
    expect(visible).not.toContain('2026-07-23T10:00:12.000Z');
    expect(visible).not.toMatch(/· observation/);
    // the seq is still findable, on the row's tooltip
    expect(html).toContain('title="Timeline entry #10"');
  });

  it('pluralizes the count', () => {
    expect(noRootCauseWithFindingsText(2)).toContain('2 findings did;');
  });

  it('with an established root cause: lists the findings without the no-root-cause note', () => {
    const html = renderToStaticMarkup(
      <EstablishedFindingsSections
        post={{
          rootCauseEstablished: true,
          rootCause: { statement: 'A', confidence: 0.8 },
          establishedFindings: [{ ...FINDING, admittedBy: [] }],
        }}
      />,
    );
    expect(html).not.toContain('No root cause established yet');
    expect(html).toContain('Established findings');
    expect(html).not.toContain('admitted by');
  });

  it('renders nothing when no finding was established', () => {
    expect(
      renderToStaticMarkup(<EstablishedFindingsSections post={{ rootCauseEstablished: false, establishedFindings: [] }} />),
    ).toBe('');
  });
});

// 2026-09-28 readable record: the timeline printed `#seq`, raw entry kinds and
// raw user ids; "Widgets built" listed Beacon's widgets only.
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const DANA_ID = '6a1e0c52-1f7b-4c1d-9d0e-2b8f3a4c5d6e';
const visibleText = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

// 2026-09-28: every suggestion, Beacon's and any responder's agent's, is a
// ledger row that names who suggested it and who recorded it as applied
// outside Landfall (the record may be of someone else's work).
describe('<RemediationLedgerSection>', () => {
  const beacon = {
    remediationId: 'rem-f',
    description: 'Roll the origin back',
    status: 'proposed',
    origin: 'beacon' as const,
    suggestedBy: 'Beacon',
    suggestedAt: '2026-07-23T10:00:01.000Z',
  };
  const agent = {
    remediationId: 'agent-suggestion-4',
    description: 'Drain the connection pool',
    status: 'applied-externally',
    origin: 'agent' as const,
    sourceSeq: 4,
    suggestedBy: 'Ravi IC',
    suggestedByAgentLabel: 'Claude Code',
    suggestedAt: '2026-07-23T10:00:04.000Z',
    appliedBy: 'Dana Ops',
    appliedAt: '2026-07-23T10:05:00.000Z',
    appliedAction: 'drained it with kubectl',
    appliedNote: 'pool recovered in a minute',
  };

  it('names who suggested each fix, and who recorded one as applied outside Landfall and what was done', () => {
    const html = renderToStaticMarkup(<RemediationLedgerSection remediations={[beacon, agent]} />);
    expect(html).toContain('Roll the origin back');
    expect(html).toContain('>suggested<');
    expect(html).toContain('Suggested by Beacon');
    expect(html).toContain('Drain the connection pool');
    expect(html).toContain('applied outside Landfall');
    // The timeline's who-line, never "Ravi IC's agent" (2026-09-28 merge review).
    expect(html).toContain('Suggested by Ravi IC (Claude Code)');
    expect(html).not.toContain('&#x27;s agent');
    expect(html).toMatch(/Recorded by Dana Ops · [^<]+: drained it with kubectl \(pool recovered in a minute\)/);
    expect(html).not.toContain('Applied by');
    // suggest-only words on a new record
    expect(html).not.toMatch(/approved|executed|Approve|Run now/);
    expect(html).not.toContain('—');
  });

  it('an earlier applied version of a lane is its own row beside the current one', () => {
    const earlier = { ...beacon, sourceSeq: 10, status: 'applied-externally', appliedBy: 'Dana Ops', appliedAction: 'rolled back from CI' };
    const current = { ...beacon, sourceSeq: 20, description: 'Scale the affected service out' };
    const html = renderToStaticMarkup(<RemediationLedgerSection remediations={[earlier, current]} />);
    expect(html.indexOf('Roll the origin back')).toBeLessThan(html.indexOf('Scale the affected service out'));
    expect((html.match(/data-ledger-status=/g) ?? []).length).toBe(2);
    expect(html).toContain('Recorded by Dana Ops: rolled back from CI');
  });

  it('renders nothing for a record with no suggestion', () => {
    expect(renderToStaticMarkup(<RemediationLedgerSection remediations={[]} />)).toBe('');
  });

  // 2026-09-28 (merge review): one agent suggestion, named one way on the page.
  it("names an agent's suggestion in the ledger the way its timeline row names it", () => {
    const row = {
      seq: 4,
      at: agent.suggestedAt,
      kind: 'edge-action.proposed',
      text: 'Drain the connection pool',
      description: 'suggested a fix',
      actorName: 'Ravi IC',
      agentLabel: 'Claude Code',
    };
    const timeline = visibleText(renderToStaticMarkup(<TimelineSection entries={[row]} />));
    const ledger = visibleText(renderToStaticMarkup(<RemediationLedgerSection remediations={[agent]} />));
    expect(timeline).toContain('Ravi IC (Claude Code) suggested a fix: Drain the connection pool');
    expect(ledger).toContain('Suggested by Ravi IC (Claude Code)');
    // Beacon stays Beacon, and a person's own suggestion is the person alone.
    expect(visibleText(renderToStaticMarkup(<RemediationLedgerSection remediations={[beacon]} />))).toContain('Suggested by Beacon ·');
    const member = { ...beacon, origin: 'member' as const, suggestedBy: 'Lee SRE' };
    expect(visibleText(renderToStaticMarkup(<RemediationLedgerSection remediations={[member]} />))).toContain('Suggested by Lee SRE ·');
  });

  // Readable record: the ledger names people by the same rules as the rest
  // of the record, never an id, and a suggestion with no words never reads
  // as its key.
  it('reads an unnamed recorder as a teammate and a wordless suggestion plainly, never an id', () => {
    const html = renderToStaticMarkup(
      <RemediationLedgerSection
        remediations={[
          {
            remediationId: 'rem-0c3a2e74-3b9d-4e3f-9f2a-4dab5c6e7f80',
            status: 'applied-externally',
            origin: 'beacon' as const,
            suggestedBy: 'Beacon',
            appliedByActorId: DANA_ID,
          },
        ]}
      />,
    );
    const visible = visibleText(html);
    expect(visible).toContain(UNDESCRIBED_SUGGESTION);
    expect(visible).toContain(`Recorded by ${UNNAMED_ACTOR}`);
    expect(html).not.toMatch(UUID_RE);
    expect(html).not.toContain('—');
  });
});

describe('<TimelineSection>', () => {
  const ENTRIES = [
    {
      seq: 11,
      at: '2026-07-23T10:01:00.000Z',
      kind: 'edge-finding',
      text: 'origin pool unhealthy',
      description: 'shared a finding',
      actor: DANA_ID,
      actorName: 'Dana Ops',
      agentLabel: 'Claude Code',
      actorKind: 'member' as const,
    },
    {
      seq: 12,
      at: '2026-07-23T10:02:00.000Z',
      kind: 'claim-admitted',
      text: 'origin pool unhealthy',
      description: 'admitted a finding',
      actorName: 'Lee SRE',
    },
    // nobody named this actor: the fold left the id in `actor` only
    {
      seq: 13,
      at: '2026-07-23T10:03:00.000Z',
      kind: 'edge-query',
      text: 'cloudwatch/getMetricData origin/p99',
      description: 'ran a query',
      actor: DANA_ID,
    },
    // a server older than this page: no description, a raw dotted kind
    { seq: 14, at: '2026-07-23T10:04:00.000Z', kind: 'claim.admitted', text: '', actor: DANA_ID },
  ];

  it('reads each row as time, person and what happened, with no seq, kind or id', () => {
    const html = renderToStaticMarkup(<TimelineSection entries={ENTRIES} />);
    const visible = visibleText(html);
    expect(visible).toContain(
      `${friendlyTime(ENTRIES[0].at)} Dana Ops (Claude Code) shared a finding: origin pool unhealthy`,
    );
    expect(visible).toContain('Lee SRE admitted a finding: origin pool unhealthy');
    expect(visible).toContain(`${UNNAMED_ACTOR} ran a query: cloudwatch/getMetricData origin/p99`);
    expect(visible).toContain(`${UNNAMED_ACTOR} ${GENERIC_TIMELINE_DESCRIPTION}`);
    expect(html).not.toMatch(UUID_RE);
    expect(visible).not.toMatch(/#1[1-4]/);
    expect(visible).not.toMatch(/edge-finding|claim-admitted|edge-query|claim\.admitted/);
    expect(visible).not.toContain('T10:0');
    expect(visible).not.toMatch(/\((member|agent|guest)\)/);
    // the seq stays reachable on the tooltip
    expect(html).toContain('title="Timeline entry #11"');
  });

  it('renders nothing for an empty timeline', () => {
    expect(renderToStaticMarkup(<TimelineSection entries={[]} />)).toBe('');
  });
});

describe('<WidgetsBuiltSection>', () => {
  it("lists every widget in the room with who built it, Beacon's and responders' alike", () => {
    const html = renderToStaticMarkup(
      <WidgetsBuiltSection
        widgets={[
          { widgetId: 'w-5xx', title: '5xx rate', type: 'chart', status: 'rendered', builtBy: 'Beacon' },
          {
            widgetId: 'edge-widget-6',
            title: 'Checkout desiredCount',
            type: 'stat',
            status: 'rendered',
            builtBy: 'Dana Ops',
            agentLabel: 'Claude Code',
          },
          { widgetId: 'edge-widget-9', title: 'queue depth', type: 'stat', status: 'no-data' },
        ]}
      />,
    );
    const visible = visibleText(html);
    expect(visible).toContain('Widgets built');
    expect(visible).toContain('1 by Beacon, 2 by responders');
    expect(visible).toContain('5xx rate built by Beacon');
    expect(visible).toContain('Checkout desiredCount built by Dana Ops (Claude Code)');
    expect(visible).toContain(`queue depth built by ${UNNAMED_ACTOR} no data`);
    expect(visible).not.toContain('—');
  });

  it('leaves a zero out of the split', () => {
    const html = renderToStaticMarkup(
      <WidgetsBuiltSection widgets={[{ widgetId: 'w-1', title: 'p99', type: 'chart', status: 'rendered', builtBy: 'Beacon' }]} />,
    );
    expect(visibleText(html)).toContain('· 1 by Beacon ');
    expect(visibleText(html)).not.toContain('0 by responders');
  });

  it('renders nothing when no widget was built', () => {
    expect(renderToStaticMarkup(<WidgetsBuiltSection widgets={[]} />)).toBe('');
  });
});

describe('readable wording (mirrors @landfall/scribe)', () => {
  it('names claim classes plainly', () => {
    expect(claimClassLabel('observation')).toBe('Observation');
    expect(claimClassLabel('correlation')).toBe('Correlation');
    expect(claimClassLabel('causal')).toBe('Causal claim');
    expect(claimClassLabel('directive')).toBe('Directive');
  });

  it('pins the strings scribe pins', () => {
    expect(UNNAMED_ACTOR).toBe('a teammate');
    expect(GENERIC_TIMELINE_DESCRIPTION).toBe('recorded an update');
    expect(UNDESCRIBED_SUGGESTION).toBe('A suggestion with no description');
    expect(whoLine({ name: 'Dana Ops', agentLabel: 'Claude Code' })).toBe('Dana Ops (Claude Code)');
    expect(whoLine({})).toBe('a teammate');
    expect(timelineWhat({ description: 'shared a file', text: 'origin.log' })).toBe('shared a file: origin.log');
    expect(timelineWhat({ text: '' })).toBe('recorded an update');
  });

  it('formats a time with its date, and never prints one it cannot read', () => {
    expect(friendlyTime('2026-07-23T10:00:12.000Z', { locale: 'en-US', timeZone: 'UTC' })).toBe('Jul 23, 10:00 AM');
    expect(friendlyTime('not a time')).toBe('');
    expect(friendlyTime(undefined)).toBe('');
  });
});

// 2026-09-28 readable record, review fix: one person, one name. The server
// stamps a member's chat messages and human-only events (resolving, recording
// a suggestion as applied, pinning) with `displayName || email`, the full
// address, and their edge events with the email's local part, so a member
// with no profile name read as "dana" on one row and "dana@acme.com" on the
// next. The fold now reads a bare email as its local part wherever a name
// enters the record. This page cannot run the fold (`@landfall/scribe` is a
// type-only dependency here), so it renders the draft the fold really
// produces for that room, checked in by scribe's `one-name.spec.ts`, which
// fails when the fold and this fixture drift apart.
describe('<PostmortemPage> names one person one way', () => {
  const FIXTURE = resolve(__dirname, '../../../scribe/test/fixtures/one-name-record.json');
  const record = JSON.parse(readFileSync(FIXTURE, 'utf8')) as Postmortem;

  function renderPage(): string {
    const qc = new QueryClient();
    qc.setQueryData(['postmortem', 'acme', 'inc-1'], record);
    return renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <PostmortemPage slug="acme" incident="inc-1" />
      </QueryClientProvider>,
    );
  }

  it('prints her name, never her email address, in every section', () => {
    const html = renderPage();
    const visible = visibleText(html);
    expect(html).not.toContain('@acme.com');
    // the timeline: her own rows and her agent's vote read the same name
    expect(visible).toContain('dana (Claude Code) shared a finding: origin pool unhealthy');
    expect(visible).toContain('dana (Claude Code) corroborated a finding: p99 at 4s');
    expect(visible).toContain(
      'dana recorded a suggestion as applied outside Landfall: roll back origin deploy (via the deploy CLI)',
    );
    // the suggestion itself, by the agent that made it, in suggest-only words
    expect(visible).toContain('Beacon suggested a fix: roll back origin deploy');
    expect(visible).toContain('dana marked the incident resolved: pool size restored');
    // established findings: author and "admitted by"
    expect(visible).toContain('by dana (Claude Code) · Observation · admitted by Lee SRE');
    expect(visible).toContain('by Lee SRE · Observation · admitted by dana (Claude Code)');
    // participants, the ledger, widgets, voice and pins
    expect(visible).toMatch(/Participants .*dana · Claude Code/);
    // the ledger: who suggested it and who recorded it, by the same names
    expect(visible).toContain('Suggested by Beacon');
    expect(visible).toMatch(/Recorded by dana · [^(]+ \(via the deploy CLI\)/);
    expect(visible).toContain('applied outside Landfall');
    expect(visible).toContain('origin pool size built by dana (Claude Code)');
    expect(visible).toContain('dana — 1 utterance(s)');
    expect(visible).toContain('dana · pinned by dana');
  });
});

// Feature 20261002-second-brain-learning-cycle (FR-024): an incident's learning
// review is readable from its postmortem. The section has its own read, so the
// record renders whether or not the review has arrived.
describe('<PostmortemPage> carries the learning review', () => {
  const FIXTURE = resolve(__dirname, '../../../scribe/test/fixtures/one-name-record.json');
  const record = JSON.parse(readFileSync(FIXTURE, 'utf8')) as Postmortem;

  function renderPage(learning?: unknown): string {
    const qc = new QueryClient();
    qc.setQueryData(['postmortem', 'acme', 'inc-1'], record);
    if (learning) qc.setQueryData(['learning-review', 'acme', 'inc-1'], learning);
    return renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <PostmortemPage slug="acme" incident="inc-1" />
      </QueryClientProvider>,
    );
  }

  it('mounts the section after the established findings and before the participants', () => {
    const html = renderPage({ status: 'pending' });
    const section = html.indexOf('data-testid="learning-review"');
    expect(section).toBeGreaterThan(html.indexOf('>Established findings'));
    expect(section).toBeLessThan(html.indexOf('<div class="doc-section-title">Participants</div>'));
    expect(html).toContain('The second brain is still learning from this incident.');
  });

  it('the record still renders while the review is loading', () => {
    const html = renderPage();
    expect(html).toContain('data-status="loading"');
    expect(html).toContain('Established findings');
  });
});

describe('<BusinessImpactRecordView> (specs/20261017-business-impact-v2 slice 3)', () => {
  const section: NonNullable<Postmortem['businessImpact']> = {
    affected: [
      { title: 'Checkout', peakLevel: 'full', restored: true, established: true, startedAt: '2026-01-01T10:02:00Z', endedAt: '2026-01-01T10:47:00Z', durationMinutes: 45, rtoMinutes: 30, recovery: 'breached', evidence: ['reported by Dana Levi'], mapped: true },
      { title: 'Warehouse picking', peakLevel: null, restored: false, established: false, startedAt: '2026-01-01T10:10:00Z', evidence: ['reported by Eli'], mapped: false },
    ],
    predictedNotHurt: ['Order tracking'],
    unmapped: ['Warehouse picking'],
  };
  it('shows how bad, how long, the target outcome, and what the map missed', () => {
    const html = renderToStaticMarkup(<BusinessImpactRecordView section={section} />);
    expect(html).toContain('Business impact');
    expect(html).toContain('Full outage');
    expect(html).toContain('affected for 45 min');
    expect(html).toContain('past 30 min target');
    expect(html).toContain('Affected (working theory)');
    expect(html).toContain('still affected when this record was built');
    expect(html).toContain('not linked to the systems this incident touched');
    expect(html).toContain('At risk but never reported affected: Order tracking.');
    expect(html).toContain('the map may be missing a dependency: Warehouse picking.');
  });
});

// specs/20261018-ui-overhaul T077 (FR-009, FR-010, FR-011, FR-019): the room's
// header already shows the title, severity and status, so the page holds none
// of them again. Summary stays open; Record and Governance trail are collapsed
// <details> with counts; the sentences that restated their section became one
// InfoTip per group; the words that must stay visible stay.
describe('<PostmortemPage> grouped layout (specs/20261018-ui-overhaul T077)', () => {
  const FIXTURE = resolve(__dirname, '../../../scribe/test/fixtures/one-name-record.json');
  const record = JSON.parse(readFileSync(FIXTURE, 'utf8')) as Postmortem;
  const baseHost = orgHost();

  // The shared test host renders only a document's children; this one also renders
  // its actions, which is where the Draft pill and the Export tooltip live.
  beforeAll(() => {
    configureOrgUi({
      ...baseHost,
      docFrame: ({ doc }) => (
        <div data-testid="doc-frame">
          <div data-testid="doc-actions">{doc.actions}</div>
          {doc.note ? <div data-testid="doc-note">{doc.note}</div> : null}
          {doc.children}
        </div>
      ),
    });
  });
  afterAll(() => configureOrgUi(baseHost));

  function renderPage(post: Postmortem | null = record, learning?: unknown): string {
    const qc = new QueryClient();
    if (post) qc.setQueryData(['postmortem', 'acme', 'inc-1'], post);
    if (learning) qc.setQueryData(['learning-review', 'acme', 'inc-1'], learning);
    return renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <PostmortemPage slug="acme" incident="inc-1" />
      </QueryClientProvider>,
    );
  }

  it('does not repeat what the room header shows: no title, badges, severity or status tiles, strip note or footer', () => {
    const html = renderPage();
    expect(html).not.toContain('<h1');
    expect(html).not.toContain('doc-title');
    expect(html).not.toContain('doc-badges');
    expect(html).not.toContain('doc-meta');
    expect(html).not.toContain('doc-footer-note');
    expect(html).not.toContain('data-testid="doc-note"');
    const text = visibleText(html);
    expect(text).not.toContain('A draft built from the timeline');
    expect(text).not.toContain('Draft · review before publishing');
    expect(text).not.toContain('Generated from the structured incident timeline');
    expect(text).not.toContain('Severity');
    expect(text).not.toContain('Executive summary');
  });

  it('puts one Draft pill beside Save draft, and says on the button that Share to room puts a copy in the room', () => {
    const html = renderPage();
    const actions = html.slice(html.indexOf('data-testid="doc-actions"'), html.indexOf('data-testid="doc-actions"') + 1200);
    expect((html.match(/>Draft</g) ?? []).length).toBe(1);
    expect(actions.indexOf('>Draft<')).toBeLessThan(actions.indexOf('Save draft'));
    // The consequence is in the visible label (a tooltip does not open on touch); the tooltip only adds the longer form.
    expect(actions).toContain('>Share to room<');
    expect(actions).not.toContain('Export to file');
    const source = readFileSync(resolve(__dirname, './PostmortemPage.tsx'), 'utf8');
    expect(source).toContain('<Tooltip content="Share a copy of this record into the room as a file">');
  });

  it('shows the counters on one line, in plain words', () => {
    const html = renderPage();
    expect(visibleText(html)).toContain('1 participant · 1 suggested fix · 1 widget built');
    expect((html.match(/class="pm-counters"/g) ?? []).length).toBe(1);
    expect(postmortemCounters({ participants: [], remediations: [], widgets: [] })).toBe('0 participants · 0 suggested fixes · 0 widgets built');
  });

  it('keeps Summary open and the Record and Governance trail groups collapsed, each with counts and its own InfoTip', () => {
    const html = renderPage();
    // Summary is a plain section, not a <details>, and carries its own InfoTip
    expect(html).toContain('<section class="pm-summary"');
    expect(html).toContain('aria-label="About the summary"');
    // the two groups are native <details> and neither carries `open`
    const record = html.match(/<details class="pm-group-details"[^>]*>/g) ?? [];
    expect(record).toHaveLength(2);
    for (const tag of record) expect(tag).not.toContain(' open');
    expect(html).toContain('data-testid="pm-group-record"');
    expect(html).toContain('data-testid="pm-group-governance"');
    expect(html).toContain('aria-label="About Record"');
    expect(html).toContain('aria-label="About Governance trail"');
    expect(visibleText(html)).toContain('Record 10 timeline entries · 1 person');
    expect(visibleText(html)).toMatch(/Governance trail .*shared context item/);
    // the InfoTip sits outside the <summary>, so opening its bubble never folds the group
    const summaryTag = html.slice(html.indexOf('<summary'), html.indexOf('</summary>'));
    expect(summaryTag).not.toContain('ds-infotip');
    // order: Summary, then Record, then Governance trail
    expect(html.indexOf('pm-summary')).toBeLessThan(html.indexOf('data-testid="pm-group-record"'));
    expect(html.indexOf('data-testid="pm-group-record"')).toBeLessThan(html.indexOf('data-testid="pm-group-governance"'));
  });

  it('drops the subtitles that became one InfoTip per group', () => {
    const text = visibleText(renderPage());
    expect(text).not.toContain('admitted to the shared context');
    expect(text).not.toContain('every proposal, who voted');
    expect(text).not.toContain('lines the room actively disproved');
    expect(text).not.toContain('who was chasing what');
    expect(text).not.toContain('rows the room marked worth keeping');
    expect(text).not.toContain('every item proposed for the shared context');
    expect(text).not.toContain('flagged / down-voted context');
  });

  it('sorts sections into their groups', () => {
    const html = renderPage();
    const recordAt = html.indexOf('data-testid="pm-group-record"');
    const governanceAt = html.indexOf('data-testid="pm-group-governance"');
    const at = (needle: string): number => html.indexOf(needle);
    // Summary holds the findings, the learning review, follow-ups and the ledger
    expect(at('>Established findings<')).toBeLessThan(recordAt);
    expect(at('data-testid="learning-review"')).toBeLessThan(recordAt);
    expect(at('data-testid="followups-section"')).toBeLessThan(recordAt);
    expect(at('>Remediation ledger')).toBeLessThan(recordAt);
    // Record holds the timeline, people and widgets
    for (const heading of ['>Timeline<', '>Participants<', '>Widgets built']) {
      expect(at(heading)).toBeGreaterThan(recordAt);
      expect(at(heading)).toBeLessThan(governanceAt);
    }
    // Governance trail holds what was not admitted, the shared context and pins
    for (const heading of ['>Considered, not admitted', '>Shared context<', '>Pinned<']) {
      expect(at(heading)).toBeGreaterThan(governanceAt);
    }
  });

  it('keeps visible what must stay visible: the suggest-only wording and NOT findings', () => {
    const html = renderPage();
    const text = visibleText(html);
    expect(text).toContain('suggested here, applied outside Landfall');
    expect(text).not.toContain('suggested in the room, applied by people outside Landfall');
    expect(text).toContain('NOT findings');
    // the label rides the "Considered, not admitted" heading, in the Governance trail
    expect(html.indexOf('NOT findings')).toBeGreaterThan(html.indexOf('data-testid="pm-group-governance"'));
  });

  it('says how many values were redacted, and keeps the ruleset sentence in an InfoTip', () => {
    const html = renderPage({ ...record, redaction: { redacted: true, redactionCount: 3 } } as Postmortem);
    expect(visibleText(html)).toContain('3 values were redacted from this record');
    expect(html).toContain('aria-label="About redaction"');
    expect(visibleText(html)).not.toContain('under the same ruleset applied to live capture');
    const one = renderPage({ ...record, redaction: { redacted: true, redactionCount: 1 } } as Postmortem);
    expect(visibleText(one)).toContain('1 value was redacted from this record');
    expect(visibleText(renderPage())).not.toContain('redacted from this record');
  });

  it('shows "Leading hypothesis" and its unsupported note when the root cause has no support', () => {
    const html = renderPage({
      ...record,
      rootCause: { statement: 'The pool was too small', unsupported: true, evidenceDenied: ['graph-1'] },
    } as Postmortem);
    expect(html).toContain('Leading hypothesis');
    expect(html).toContain('unsupported');
    expect(html).toContain('cited evidence was denied: graph-1');
    expect(html).not.toContain('>Root cause<');
  });

  it('shows a loading line and no groups before the record arrives', () => {
    const html = renderPage(null);
    expect(html).toContain('Loading the postmortem draft');
    expect(html).not.toContain('pm-group-record');
    expect(html).not.toContain('pm-counters');
    // the summary section still mounts the learning review and follow-ups, which read for themselves
    expect(html).toContain('data-testid="learning-review"');
  });

  it('leaves a group out when the record holds nothing for it', () => {
    const empty = { ...record, timeline: [], participants: [], widgets: [], artifacts: [], voice: undefined } as unknown as Postmortem;
    expect(hasRecord(empty)).toBe(false);
    expect(hasRecord(record)).toBe(true);
    const bare = { ...record, consideredNotAdmitted: undefined, mainContext: undefined, pinned: undefined } as unknown as Postmortem;
    expect(hasGovernance(bare)).toBe(false);
    expect(hasGovernance(record)).toBe(true);
    const html = renderPage(empty);
    expect(html).not.toContain('data-testid="pm-group-record"');
  });

  it('counts what a collapsed group holds, leaving empty parts out', () => {
    expect(recordCounts(record)).toBe('10 timeline entries · 1 person');
    const withLines = {
      ...record,
      ownership: { entries: [{}, {}], leaseExpiredCount: 0 },
      ruledOut: { entries: [{}] },
    } as unknown as Postmortem;
    expect(recordCounts(withLines)).toBe('10 timeline entries · 1 person · 2 lines of investigation · 1 ruled out');
    expect(governanceCounts({ ...record, consideredNotAdmitted: { entries: [], withdrawnCount: 0 }, mainContext: { entries: [], withdrawnCount: 0 }, pinned: { entries: [] } } as unknown as Postmortem)).toBe('');
    const full = {
      ...record,
      decisions: { entries: [{}, {}, {}] },
      wrongContext: { entries: [{}] },
      consideredNotAdmitted: { entries: [{}, {}], withdrawnCount: 0 },
      mainContext: { entries: [{}], withdrawnCount: 0 },
      pinned: { entries: [{}, {}] },
    } as unknown as Postmortem;
    expect(governanceCounts(full)).toBe('3 decisions · 1 flagged · 2 not admitted · 1 shared context item · 2 pinned');
  });

  it('reads as plain English with no em dash in anything newly written', () => {
    const html = renderPage();
    const source = readFileSync(resolve(__dirname, './PostmortemPage.tsx'), 'utf8');
    for (const constant of ['SUMMARY_INFO', 'RECORD_INFO', 'GOVERNANCE_INFO', 'REDACTION_INFO']) {
      const line = source.split('\n').find((l) => l.startsWith(`export const ${constant}`)) ?? '';
      expect(line).not.toBe('');
      expect(line).not.toContain('—');
      // an InfoTip body is at most 40 words
      expect(line.replace(/^[^=]*=\s*['"]/, '').split(/\s+/).length).toBeLessThanOrEqual(40);
    }
    expect(visibleText(html)).not.toContain('Shared to room');
  });
});

// landfalls-ai/landfall#2408: the server refuses a viewer's save and export, so the two buttons in the
// page's action row stay in view, disabled, with the reason.
describe('<PostmortemPage> save and share for a viewer', () => {
  const FIXTURE = resolve(__dirname, '../../../scribe/test/fixtures/one-name-record.json');
  const record = JSON.parse(readFileSync(FIXTURE, 'utf8')) as Postmortem;
  const baseHost = orgHost();

  // The shared test host renders only a document's children; this one also renders its actions,
  // which is where Save draft and Share to room live.
  beforeAll(() => {
    configureOrgUi({
      ...baseHost,
      docFrame: ({ doc }) => (
        <div data-testid="doc-frame">
          <div data-testid="doc-actions">{doc.actions}</div>
          {doc.children}
        </div>
      ),
    });
  });
  afterAll(() => configureOrgUi(baseHost));

  function renderAs(role: string): string {
    const qc = new QueryClient();
    qc.setQueryData(['postmortem', 'acme', 'inc-1'], record);
    qc.setQueryData(['my-organizations'], [{ slug: 'acme', name: 'Acme', role }]);
    return renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <PostmortemPage slug="acme" incident="inc-1" />
      </QueryClientProvider>,
    );
  }
  const buttonWith = (html: string, text: string): string =>
    (html.match(/<button[^>]*>(?:(?!<\/button>).)*/g) ?? []).find((b) => b.includes(text)) ?? '';

  it('disables Save draft and Share to room for a viewer, with the reason, and keeps the record readable', () => {
    const html = renderAs('viewer');
    const save = buttonWith(html, 'Save draft');
    const share = buttonWith(html, 'Share to room');
    expect(save).toContain('disabled=""');
    expect(save).toContain(`title="${READ_ONLY_HINT}"`);
    expect(share).toContain('disabled=""');
    expect(share).toContain(`title="${READ_ONLY_HINT}"`);
    expect(visibleText(html)).toContain('dana marked the incident resolved: pool size restored');
  });

  it('leaves both enabled for a responder, so the viewer case means something', () => {
    const html = renderAs('responder');
    for (const label of ['Save draft', 'Share to room']) {
      expect(buttonWith(html, label)).toContain('<button');
      expect(buttonWith(html, label)).not.toContain('disabled');
    }
    expect(html).not.toContain(READ_ONLY_HINT);
  });
});
