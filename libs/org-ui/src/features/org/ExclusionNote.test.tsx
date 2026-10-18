// ExclusionNote.test.tsx — 20260826-org-metrics-clarity FR-001/FR-007.
// Pure, synchronous component — no query client, no mocking needed, unlike
// GrandboPage.test.tsx's precedent (which mocks '../../api' because that
// page itself makes a request). renderToStaticMarkup matches this app's
// no-jsdom Jest convention (apps/web/jest.config.ts).
import { renderToStaticMarkup } from 'react-dom/server';
import { ExclusionNote, exclusionNoteText } from './ExclusionNote';

// specs/20261018-ui-overhaul (T051): the note is an InfoTip now. Its bubble is
// closed in a string render, so the sentence is asserted through
// `exclusionNoteText` and the trigger through the markup.
describe('ExclusionNote', () => {
  it('renders nothing when excludedIncidentCount is 0 (Edge Case: no exclusions ever)', () => {
    expect(ExclusionNote({ excludedIncidentCount: 0 })).toBeNull();
    expect(exclusionNoteText(0)).toBeNull();
  });

  it('states the actual count, not just a generic policy statement (FR-001/S5)', () => {
    expect(exclusionNoteText(3)).toBe('Excludes 3 demo and self-monitoring incidents.');
  });

  it('uses singular phrasing for exactly one excluded incident', () => {
    expect(exclusionNoteText(1)).toBe('Excludes 1 demo and self-monitoring incident.');
  });

  it('renders nothing for a defensively-negative count', () => {
    expect(ExclusionNote({ excludedIncidentCount: -1 })).toBeNull();
    expect(exclusionNoteText(-1)).toBeNull();
  });

  it('is a named InfoTip, not a sentence under the numbers', () => {
    const html = renderToStaticMarkup(<ExclusionNote excludedIncidentCount={3} />);
    expect(html).toContain('aria-label="About these totals"');
    expect(html).not.toContain('<p');
    expect(exclusionNoteText(3)!.split(/\s+/).length).toBeLessThanOrEqual(40);
  });
});
