// roomLinks.test.tsx — the room's links outside Landfall: the opening alert's links
// (`incident.triggered.links`) and a view linked later (`external.view.linked`).
import { renderToStaticMarkup } from 'react-dom/server';
import { renderMessage, type RenderContext } from './messageRenderers';
import { externalViewOf, isRoomLinkRow, triggerLinksOf } from './roomLinks';
import type { IncidentEvent } from '../api/incidents';

const CTX = { onFlashWidget: () => undefined, appliedExternally: new Map() } as unknown as RenderContext;

function render(e: IncidentEvent): string {
  const el = renderMessage(e, 0, CTX);
  return el ? renderToStaticMarkup(el) : '';
}

const triggered = (links: unknown): IncidentEvent => ({
  type: 'incident.triggered',
  payload: { source: 'remote', title: 'checkout errors', links },
});

describe('the opening alert’s links', () => {
  it('is no row at all when the alert carried none (every room before this change)', () => {
    expect(render({ type: 'incident.triggered', payload: { source: 'datadog', title: 't' } })).toBe('');
    expect(render(triggered([]))).toBe('');
    expect(isRoomLinkRow(triggered(undefined))).toBe(false);
  });

  it('renders each link as an anchor that opens outside the room', () => {
    const html = render(
      triggered([
        { kind: 'link', label: 'Error patterns', url: 'https://obs.example.com/views/v_1' },
        { kind: 'runbook', label: 'Checkout', url: 'https://wiki.example.com/rb' },
      ]),
    );
    expect(html).toContain('Links from the alert that opened this room');
    expect(html).toContain('href="https://obs.example.com/views/v_1"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('Error patterns ↗');
    expect(html).toContain('Runbook: Checkout ↗');
  });

  it('never turns a non-web URL into a link', () => {
    const links = triggerLinksOf(triggered([{ label: 'x', url: 'javascript:alert(1)' }, { label: 'ok', url: 'http://localhost:4711/v/1' }]));
    expect(links).toEqual([{ label: 'ok', url: 'http://localhost:4711/v/1' }]);
    expect(render(triggered([{ label: 'x', url: 'javascript:alert(1)' }]))).toBe('');
  });
});

describe('a linked view (external.view.linked)', () => {
  const linked = (payload: Record<string, unknown>): IncidentEvent => ({ type: 'external.view.linked', payload });

  it('renders the label as a link, with where it lives', () => {
    const html = render(linked({ url: 'https://obs.example.com/views/v_2', label: 'Checkout, last hour', source: 'Observability' }));
    expect(html).toContain('View:');
    expect(html).toContain('href="https://obs.example.com/views/v_2"');
    expect(html).toContain('Checkout, last hour ↗');
    expect(html).toContain('in Observability');
    expect(isRoomLinkRow(linked({ url: 'https://obs.example.com/views/v_2', label: 'x' }))).toBe(true);
  });

  it('names nobody: the poster’s own displayName is not trusted', () => {
    expect(render(linked({ url: 'https://x.example.com', label: 'v', displayName: 'The CEO' }))).not.toContain('CEO');
  });

  it('is no row when the URL is not a web URL', () => {
    expect(externalViewOf(linked({ url: 'data:text/html,hi', label: 'x' }))).toBeNull();
    expect(render(linked({ url: 'data:text/html,hi', label: 'x' }))).toBe('');
  });
});
