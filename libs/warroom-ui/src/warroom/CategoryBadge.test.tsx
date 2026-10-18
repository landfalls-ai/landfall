// 639-incident-classification (FR-010): the three visually distinct states —
// unclassified / suggested-unconfirmed / confirmed — must each be
// distinguishable "without opening any further detail" (spec.md Acceptance
// Scenario 2.1/2.3). M3: the suggested state is a literal text prefix
// ("Suggested: "), not a Badge tone variant — this is the test that pins
// that choice.
import { renderToStaticMarkup } from 'react-dom/server';
import { CategoryBadge, categoryShortLabel, categoryTone } from './CategoryBadge';

describe('<CategoryBadge> (FR-009/FR-010)', () => {
  it('renders "Unclassified" when category is null, regardless of confirmed', () => {
    expect(renderToStaticMarkup(<CategoryBadge category={null} />)).toContain('Unclassified');
    expect(renderToStaticMarkup(<CategoryBadge category={null} confirmed />)).toContain('Unclassified');
  });

  it('an unconfirmed suggestion is prefixed "Suggested: ", never indistinguishable from confirmed', () => {
    const html = renderToStaticMarkup(<CategoryBadge category="app" confirmed={false} />);
    expect(html).toContain('Suggested: Application');
  });

  it('a confirmed category renders the label alone, with no "Suggested" prefix', () => {
    const html = renderToStaticMarkup(<CategoryBadge category="app" confirmed />);
    expect(html).toContain('Application');
    expect(html).not.toContain('Suggested');
  });

  it('an unrecognized future category degrades to its raw value, never blank (Acceptance Scenario 2.4)', () => {
    const html = renderToStaticMarkup(<CategoryBadge category="compliance" confirmed />);
    expect(html).toContain('compliance');
  });

  it('categoryTone: security gets an attention tone, everything else stays neutral', () => {
    expect(categoryTone('security')).toBe('danger');
    expect(categoryTone('infra')).toBe('neutral');
    expect(categoryTone('app')).toBe('neutral');
    expect(categoryTone('some-future-category')).toBe('neutral');
  });
});

// The compact form, for the header from 828 to 999 px (spec 639 FR-009 at the width where "Suggested: Infrastructure"
// does not fit): one short word, a "?" on a suggestion, and the full state in the hover text and for assistive technology.
describe('<CategoryBadge compact>', () => {
  it('names each category in one short word', () => {
    expect(categoryShortLabel('security')).toBe('Security');
    expect(categoryShortLabel('infra')).toBe('Infra');
    expect(categoryShortLabel('app')).toBe('App');
    expect(categoryShortLabel('compliance')).toBe('compliance');
  });

  it('a confirmed category is the word alone, in the same tone as the full badge', () => {
    const html = renderToStaticMarkup(<CategoryBadge category="infra" confirmed compact small />);
    expect(html).toContain('>Infra<');
    expect(html).not.toContain('Suggested');
    expect(html).not.toContain('?');
    expect(html).toContain('title="Confirmed classification"');
    expect(renderToStaticMarkup(<CategoryBadge category="security" confirmed compact />)).toContain('ds-badge--danger');
  });

  it('a suggestion reads differently from a confirmed one without opening anything: a "?" and a hover text', () => {
    const suggested = renderToStaticMarkup(<CategoryBadge category="infra" confirmed={false} compact />);
    const confirmed = renderToStaticMarkup(<CategoryBadge category="infra" confirmed compact />);
    expect(suggested).not.toBe(confirmed);
    expect(suggested).toMatch(/Infra<span aria-hidden="true">\?<\/span>/);
    expect(suggested).toContain('Auto-suggested from the trigger source');
    // Assistive technology hears the prefix the full badge prints; the glyph is hidden from it.
    expect(suggested).toContain('<span class="wr-cat-sr">Suggested: </span>');
  });

  it('does not use the long form, and an unclassified badge is the same as ever', () => {
    expect(renderToStaticMarkup(<CategoryBadge category="infra" confirmed={false} compact />)).not.toContain('Infrastructure');
    expect(renderToStaticMarkup(<CategoryBadge category={null} compact />)).toContain('Unclassified');
  });
});
