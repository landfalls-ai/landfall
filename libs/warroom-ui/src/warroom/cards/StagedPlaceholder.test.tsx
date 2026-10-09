// StagedPlaceholder.test.tsx — feature 20260921-101054-war-room-chat-context
// (FR-031, T056). String-render, no jsdom.
import { renderToStaticMarkup } from 'react-dom/server';
import { StagedPlaceholder } from './StagedPlaceholder';

describe('StagedPlaceholder (FR-031)', () => {
  it('names the agent, says it is waiting for admission, and offers a review control', () => {
    const html = renderToStaticMarkup(
      <StagedPlaceholder agentName="Ravi IC" time="10:41" onReview={() => undefined} />,
    );
    expect(html).toContain('staged-placeholder');
    expect(html).toContain('1 finding from');
    expect(html).toContain('Ravi IC');
    expect(html).toContain('waiting for admission');
    expect(html).toContain('<button');
    expect(html).toContain('review');
    expect(html).toContain('10:41');
  });

  it('names Beacon for the central agent', () => {
    const html = renderToStaticMarkup(<StagedPlaceholder agentName="Beacon" onReview={() => undefined} />);
    expect(html).toContain('Beacon');
  });

  it('with no onReview (read-only viewer, FR-034), "review" renders as plain text, not a control', () => {
    const html = renderToStaticMarkup(<StagedPlaceholder agentName="Ravi IC" />);
    expect(html).toContain('review');
    expect(html).not.toContain('<button');
  });
});
