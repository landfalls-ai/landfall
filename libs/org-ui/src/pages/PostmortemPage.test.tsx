// 2026-09-28 room-trust fixes: a record whose room admitted findings but no
// hypothesis used to render the summary and nothing else near the top. The
// page now says why there is no root cause and lists the established findings
// right after it. The sentence mirrors @landfall/scribe's
// `noRootCauseWithFindingsText`, which this package cannot import at runtime,
// so this spec pins the same words scribe's export spec pins.
import { renderToStaticMarkup } from 'react-dom/server';
import { EstablishedFindingsSections, noRootCauseWithFindingsText } from './PostmortemPage';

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
