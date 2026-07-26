// Feature 031 US4 (web) — the ONE shared back control. It always carries the
// `.ds-backbtn` class (CSS positions it top-right), is a single shared component,
// and supports both href (nav) and onBack (handler) forms (FR-019/FR-020/SC-009).
import { renderToStaticMarkup } from 'react-dom/server';
import { BackButton } from './BackButton';

describe('BackButton (shared top-right control)', () => {
  it('renders an anchor with the shared class + label when given href', () => {
    const html = renderToStaticMarkup(<BackButton href="/warroom" label="Back to War Room" />);
    expect(html).toContain('class="ds-backbtn"');
    expect(html).toContain('href="/warroom"');
    expect(html).toContain('Back to War Room');
    expect(html.startsWith('<a')).toBe(true);
  });

  it('renders a button with the shared class when given onBack', () => {
    const html = renderToStaticMarkup(<BackButton onBack={() => undefined} />);
    expect(html).toContain('class="ds-backbtn"');
    expect(html.startsWith('<button')).toBe(true);
    expect(html).toContain('Back'); // default label
  });

  it('uses the same class for both forms (one consistent control)', () => {
    const a = renderToStaticMarkup(<BackButton href="/x" />);
    const b = renderToStaticMarkup(<BackButton onBack={() => undefined} />);
    expect(a).toContain('ds-backbtn');
    expect(b).toContain('ds-backbtn');
  });
});
