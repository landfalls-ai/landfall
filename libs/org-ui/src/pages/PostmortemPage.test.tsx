// 2026-09-28 room-trust fixes: a record whose room admitted findings but no
// hypothesis used to render the summary and nothing else near the top. The
// page now says why there is no root cause and lists the established findings
// right after it. The sentence mirrors @landfall/scribe's
// `noRootCauseWithFindingsText`, which this package cannot import at runtime,
// so this spec pins the same words scribe's export spec pins.
import { renderToStaticMarkup } from 'react-dom/server';
import { EstablishedFindingsSections, noRootCauseWithFindingsText, RemediationLedgerSection } from './PostmortemPage';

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
    expect(html).toContain('by Diagnosis Agent · observation · admitted by Dana Ops, Lee Oncall');
    // the root-cause note comes before the list
    expect(html.indexOf('No root cause established yet')).toBeLessThan(html.indexOf('>Established findings'));
    expect(html).not.toContain('—');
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
    suggestedBy: "Ravi IC's agent",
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
    expect(html).toContain('Suggested by Ravi IC&#x27;s agent');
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
});
