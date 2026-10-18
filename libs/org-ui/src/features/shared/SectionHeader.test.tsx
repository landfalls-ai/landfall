// SectionHeader (specs/20261018-ui-overhaul, T028).
import { renderToStaticMarkup } from 'react-dom/server';
import { SectionHeader } from './SectionHeader';

describe('SectionHeader', () => {
  it('renders an h2, never an h1', () => {
    const html = renderToStaticMarkup(<SectionHeader title="Members" />);
    expect(html).toContain('<h2 class="sh-title">Members</h2>');
    expect(html).not.toContain('<h1');
  });

  it('carries the id so a section can be labelled by it', () => {
    const html = renderToStaticMarkup(<SectionHeader title="Members" id="members-heading" />);
    expect(html).toContain('id="members-heading"');
  });

  it('renders info after the title, outside the heading, and the action after that', () => {
    const html = renderToStaticMarkup(
      <SectionHeader
        title="Members"
        info={<span data-testid="tip">tip</span>}
        action={<button type="button">Invite</button>}
      />,
    );
    const title = html.indexOf('</h2>');
    const info = html.indexOf('data-testid="tip"');
    const action = html.indexOf('>Invite<');
    expect(info).toBeGreaterThan(title);
    expect(action).toBeGreaterThan(info);
  });

  it('renders neither wrapper when info and action are absent', () => {
    const html = renderToStaticMarkup(<SectionHeader title="Audit log" />);
    expect(html).not.toContain('sh-info');
    expect(html).not.toContain('sh-action');
    expect(html).not.toContain('sh-meta');
  });

  it('puts the meta right after the heading, before the help and the action', () => {
    const html = renderToStaticMarkup(
      <SectionHeader title="Members (1)" meta="2 invited" info={<span data-testid="tip">tip</span>} action={<button type="button">Invite</button>} />,
    );
    expect(html).toContain('<span class="sh-meta">2 invited</span>');
    const title = html.indexOf('</h2>');
    const meta = html.indexOf('sh-meta');
    const info = html.indexOf('data-testid="tip"');
    expect(meta).toBeGreaterThan(title);
    expect(info).toBeGreaterThan(meta);
    // The heading itself stays the count alone.
    expect(html).toContain('<h2 class="sh-title">Members (1)</h2>');
  });

  it('draws no empty meta wrapper for an empty string', () => {
    expect(renderToStaticMarkup(<SectionHeader title="Members (2)" meta="" />)).not.toContain('sh-meta');
  });
});
