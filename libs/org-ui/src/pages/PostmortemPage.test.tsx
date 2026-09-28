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
  claimClassLabel,
  EstablishedFindingsSections,
  GENERIC_TIMELINE_DESCRIPTION,
  noRootCauseWithFindingsText,
  PostmortemPage,
  TimelineSection,
  timelineWhat,
  UNNAMED_ACTOR,
  whoLine,
  WidgetsBuiltSection,
} from './PostmortemPage';
import { friendlyTime } from '../lib/friendlyTime';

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
      'No root cause established yet: no hypothesis entered the main context. 1 finding did; see Established findings.',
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
    expect(visible).toContain('dana recorded a suggestion as applied: roll back origin deploy (via the deploy CLI)');
    expect(visible).toContain('dana marked the incident resolved: pool size restored');
    // established findings: author and "admitted by"
    expect(visible).toContain('by dana (Claude Code) · Observation · admitted by Lee SRE');
    expect(visible).toContain('by Lee SRE · Observation · admitted by dana (Claude Code)');
    // participants, the ledger, widgets, voice and pins
    expect(visible).toMatch(/Participants .*dana · Claude Code/);
    expect(visible).toContain('applied externally by dana');
    expect(visible).toContain('origin pool size built by dana (Claude Code)');
    expect(visible).toContain('dana — 1 utterance(s)');
    expect(visible).toContain('dana · pinned by dana');
  });
});
