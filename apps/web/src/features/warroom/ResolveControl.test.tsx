import { renderToStaticMarkup } from 'react-dom/server';
import { ResolveControl } from './ResolveControl';

const noop = (): void => undefined;

describe('<ResolveControl> (FR-007/FR-008)', () => {
  it('an open incident offers Resolve', () => {
    const html = renderToStaticMarkup(<ResolveControl status="open" onResolve={noop} onReopen={noop} />);
    expect(html).toContain('Resolve');
    expect(html).not.toContain('Reopen');
  });
  it('a resolved incident offers Reopen', () => {
    const html = renderToStaticMarkup(<ResolveControl status="resolved" onResolve={noop} onReopen={noop} />);
    expect(html).toContain('Reopen');
    expect(html).not.toContain('✓ Resolve');
  });
  it('an archived room offers nothing', () => {
    expect(renderToStaticMarkup(<ResolveControl status="archived" archived onResolve={noop} onReopen={noop} />)).toBe('');
  });
  it('shows a conflict error verbatim', () => {
    const html = renderToStaticMarkup(
      <ResolveControl status="open" error="changed by someone else, refreshed" onResolve={noop} onReopen={noop} />,
    );
    expect(html).toContain('changed by someone else, refreshed');
  });
});
