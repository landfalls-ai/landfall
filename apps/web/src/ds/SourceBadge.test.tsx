// #1045 — the data-source badge shows the known source's glyph, an honest
// fallback for an unknown-but-present source, and nothing at all when no
// source is known (never a placeholder).
import { renderToStaticMarkup } from 'react-dom/server';
import { SourceBadge } from './SourceBadge';

describe('SourceBadge', () => {
  it('renders the glyph + label for a known source', () => {
    const html = renderToStaticMarkup(<SourceBadge sourceId="cloudwatch" />);
    expect(html).toContain('AWS');
    expect(html).toContain('AWS CloudWatch');
    expect(html).toContain('ds-source-badge');
  });

  it('falls back honestly for an unrecognized source id', () => {
    const html = renderToStaticMarkup(<SourceBadge sourceId="coralogix" />);
    expect(html).toContain('CO');
  });

  it('renders nothing when no source is known', () => {
    expect(renderToStaticMarkup(<SourceBadge sourceId={undefined} />)).toBe('');
    expect(renderToStaticMarkup(<SourceBadge sourceId={null} />)).toBe('');
    expect(renderToStaticMarkup(<SourceBadge sourceId="" />)).toBe('');
  });
});
