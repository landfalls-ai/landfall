import { renderToStaticMarkup } from 'react-dom/server';
import { READ_ONLY_HINT } from '../lib/readOnly';
import { ResolveControl } from './ResolveControl';

const noop = (): void => undefined;

describe('<ResolveControl> (FR-007/FR-008)', () => {
  it('an open incident offers Resolve', () => {
    const html = renderToStaticMarkup(<ResolveControl status="open" onResolve={noop} onReopen={noop} />);
    expect(html).toContain('Resolve');
    expect(html).not.toContain('Reopen');
  });
  it('keeps its words and carries an icon for a row with no room (the header shows one or the other)', () => {
    const open = renderToStaticMarkup(<ResolveControl status="open" onResolve={noop} onReopen={noop} />);
    expect(open).toContain('class="wr-act-label">Resolve<');
    expect(open).toContain('class="wr-act-icon" aria-hidden="true">✓<');
    const resolved = renderToStaticMarkup(<ResolveControl status="resolved" onResolve={noop} onReopen={noop} />);
    expect(resolved).toContain('class="wr-act-label">↺ Reopen<');
    expect(resolved).toContain('class="wr-act-icon" aria-hidden="true">↺<');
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

// landfalls-ai/landfall#2408: a viewer reads the status and can neither resolve nor reopen.
describe('<ResolveControl> read-only', () => {
  const buttons = (html: string): string[] => html.match(/<button[^>]*>/g) ?? [];

  it('an open incident: Resolve is in view, disabled, with the reason', () => {
    const html = renderToStaticMarkup(<ResolveControl status="open" onResolve={noop} onReopen={noop} readOnly />);
    expect(html).toContain('Resolve');
    const [button] = buttons(html);
    expect(button).toContain('disabled=""');
    expect(button).toContain(`title="${READ_ONLY_HINT}"`);
  });

  it('a resolved incident: Reopen is in view, disabled, with the reason', () => {
    const html = renderToStaticMarkup(<ResolveControl status="resolved" onResolve={noop} onReopen={noop} readOnly />);
    expect(html).toContain('Reopen');
    const [button] = buttons(html);
    expect(button).toContain('disabled=""');
    expect(button).toContain(`title="${READ_ONLY_HINT}"`);
  });

  it('a member who may write has an enabled button', () => {
    const html = renderToStaticMarkup(<ResolveControl status="open" onResolve={noop} onReopen={noop} />);
    expect(buttons(html)[0]).not.toContain('disabled');
  });
});
