// 639-incident-classification (FR-010): the three visually distinct states —
// unclassified / suggested-unconfirmed / confirmed — must each be
// distinguishable "without opening any further detail" (spec.md Acceptance
// Scenario 2.1/2.3). M3: the suggested state is a literal text prefix
// ("Suggested: "), not a Badge tone variant — this is the test that pins
// that choice.
import { renderToStaticMarkup } from 'react-dom/server';
import { CategoryBadge, categoryTone } from './CategoryBadge';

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
