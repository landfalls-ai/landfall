// Modal — specs/20261018-ui-overhaul (T021, senior review 1).
// Rebuilt on Radix Dialog, rendered in place. The classes the rest of the CSS and
// the existing tests rely on stay: ds-modal-overlay, ds-modal, ds-modal-title.
import { renderToStaticMarkup } from 'react-dom/server';
import { Modal } from './Modal';

const noop = (): void => undefined;

describe('Modal', () => {
  it('renders an overlay, a labelled modal dialog and the children in place', () => {
    const html = renderToStaticMarkup(
      <Modal title="Declare an incident" onClose={noop}>
        <p>the body</p>
      </Modal>,
    );
    expect(html).toContain('class="ds-modal-overlay"');
    expect(html).toContain('class="ds-modal"');
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('<p>the body</p>');
    // Radix links aria-labelledby to this id from a layout effect (browser only).
    expect(html).toMatch(/<div class="ds-modal-title" id="[^"]+">Declare an incident<\/div>/);
  });

  it('has no aria-describedby pointing at nothing', () => {
    const html = renderToStaticMarkup(<Modal title="T" onClose={noop}>x</Modal>);
    expect(html).not.toContain('aria-describedby');
  });

  it('a description renders as the Radix Description under the title, before the body', () => {
    const html = renderToStaticMarkup(
      <Modal title="Revoke access" description="It stops working immediately." onClose={noop}>
        <p>the body</p>
      </Modal>,
    );
    // Radix points aria-describedby at this id from an effect (browser only).
    expect(html).toMatch(/<div class="ds-modal-desc" id="[^"]+">It stops working immediately\.<\/div>/);
    expect(html.indexOf('Revoke access')).toBeLessThan(html.indexOf('ds-modal-desc'));
    expect(html.indexOf('ds-modal-desc')).toBeLessThan(html.indexOf('the body'));
  });

  it('a description may hold paragraphs, and no description renders no element for it', () => {
    const html = renderToStaticMarkup(
      <Modal title="T" description={[<p key="a">First.</p>, <p key="b">Second.</p>]} onClose={noop}>
        x
      </Modal>,
    );
    expect(html).toMatch(/class="ds-modal-desc"[^>]*><p>First\.<\/p><p>Second\.<\/p><\/div>/);
    expect(renderToStaticMarkup(<Modal title="T" onClose={noop}>x</Modal>)).not.toContain('ds-modal-desc');
  });

  it('applies width as a max-width', () => {
    const html = renderToStaticMarkup(<Modal title="T" width={480} onClose={noop}>x</Modal>);
    expect(html).toContain('max-width:480px');
  });

  it('a non-string title needs a label, which becomes the accessible name', () => {
    const html = renderToStaticMarkup(
      <Modal title={<span>Share <b>this</b></span>} label="Share this incident" onClose={noop}>
        x
      </Modal>,
    );
    expect(html).toContain('aria-label="Share this incident"');
    expect(html).not.toContain('aria-labelledby');
    expect(html).toContain('<b>this</b>');
  });

  it('with no title, the label is a visually hidden title that names the dialog', () => {
    const html = renderToStaticMarkup(<Modal label="Quick switcher" onClose={noop}>x</Modal>);
    expect(html).not.toContain('ds-modal-title');
    // The hidden title is the element Radix points aria-labelledby at (browser only).
    expect(html).toMatch(/<h2 id="[^"]+" class="ds-modal-name">Quick switcher<\/h2>/);
  });

  it('rejects a non-string title without a label at compile time', () => {
    // @ts-expect-error a ReactNode title needs `label`
    void (<Modal title={<span>x</span>} onClose={noop}>x</Modal>);
    // @ts-expect-error neither a title nor a label
    void (<Modal onClose={noop}>x</Modal>);
  });
});
