// SaveBar (specs/20261018-ui-overhaul, T029).
import { renderToStaticMarkup } from 'react-dom/server';
import { SaveBar } from './SaveBar';

const noop = (): void => undefined;

describe('SaveBar', () => {
  it('renders nothing while the form is clean', () => {
    expect(renderToStaticMarkup(<SaveBar dirty={false} onSave={noop} onDiscard={noop} />)).toBe('');
    // not even while a previous save is still reported as running
    expect(renderToStaticMarkup(<SaveBar dirty={false} saving onSave={noop} onDiscard={noop} />)).toBe('');
  });

  it('shows Discard changes and a primary Save once dirty', () => {
    const html = renderToStaticMarkup(<SaveBar dirty onSave={noop} onDiscard={noop} />);
    expect(html).toContain('class="sb-bar"');
    expect(html).toContain('You have unsaved changes.');
    expect(html).toContain('>Discard changes<');
    expect(html).toMatch(/class="ds-btn ds-btn--primary ds-btn--sm"[^>]*>Save<\/button>/);
    expect(html).not.toContain('disabled=""');
  });

  it('uses the caller\'s message in place of the default', () => {
    const html = renderToStaticMarkup(<SaveBar dirty message="2 fields changed." onSave={noop} onDiscard={noop} />);
    expect(html).toContain('2 fields changed.');
    expect(html).not.toContain('You have unsaved changes.');
  });

  it('disables both buttons while saving and says so', () => {
    const html = renderToStaticMarkup(<SaveBar dirty saving onSave={noop} onDiscard={noop} />);
    expect((html.match(/disabled=""/g) ?? []).length).toBe(2);
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('>Saving…<');
    expect(html).not.toContain('>Save<');
  });
});
