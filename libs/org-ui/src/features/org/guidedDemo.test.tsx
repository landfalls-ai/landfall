// guidedDemo.test.tsx: when Home shows the guided demo, and what it says.
// specs/20261018-ui-overhaul (T051, FR-022): first run or in progress only; a
// returning user sees nothing and replays from the header menu.
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { DemoStatus } from '../../api';
import { GuidedDemoStrip, guidedDemoState, type GuidedDemo } from './guidedDemo';

const demo = (over: Partial<DemoStatus>): DemoStatus =>
  ({ incidentId: 'inc-demo', status: 'active', connection: {}, ...over }) as DemoStatus;

describe('guidedDemoState', () => {
  it('reads each stage the card used to tell apart', () => {
    expect(guidedDemoState(undefined)).toEqual({ kind: 'unknown' });
    expect(guidedDemoState(null)).toEqual({ kind: 'first-run' });
    expect(guidedDemoState(demo({ status: 'active' }))).toEqual({
      kind: 'in-progress',
      incidentId: 'inc-demo',
    });
    expect(guidedDemoState(demo({ status: 'archived' }))).toEqual({ kind: 'finished' });
  });
});

function renderStrip(state: GuidedDemo['state'], extra: Partial<GuidedDemo> = {}, readOnly = false): string {
  const client = new QueryClient();
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <GuidedDemoStrip
        slug="acme"
        readOnly={readOnly}
        demo={{ state, start: () => undefined, starting: false, error: null, ...extra }}
      />
    </QueryClientProvider>,
  );
}

describe('<GuidedDemoStrip>', () => {
  it('invites a first run in one line, with the longer explanation behind an InfoTip', () => {
    const html = renderStrip({ kind: 'first-run' });
    expect(html).toContain('data-testid="guided-demo-strip"');
    expect(html).toContain('Start the guided demo');
    expect(html).toContain('aria-label="About the guided demo"');
    expect(html).not.toContain('<p');
    // The old four-line paragraph is gone from the page.
    expect(html).not.toContain('walk a teammate through');
  });

  it('offers a way back into a demo in progress', () => {
    const html = renderStrip({ kind: 'in-progress', incidentId: 'inc-demo' });
    expect(html).toContain('Guided demo in progress');
    expect(html).toMatch(/href="[^"]*incident=inc-demo[^"]*"[^>]*>Resume the guided demo/);
  });

  it('offers a viewer no way to start one, since starting writes, and keeps the way back into one in progress', () => {
    expect(renderStrip({ kind: 'first-run' }, {}, true)).toBe('');
    expect(renderStrip({ kind: 'in-progress', incidentId: 'inc-demo' }, {}, true)).toContain('Resume the guided demo');
  });

  it('shows nothing to a returning user, nor while it is unknown', () => {
    expect(renderStrip({ kind: 'finished' })).toBe('');
    expect(renderStrip({ kind: 'unknown' })).toBe('');
  });

  it('says it is starting, and disables the button, while a demo is being created', () => {
    const html = renderStrip({ kind: 'first-run' }, { starting: true });
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Starting…<\/button>/);
  });
});
