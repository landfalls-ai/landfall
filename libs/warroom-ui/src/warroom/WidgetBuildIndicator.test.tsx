// WidgetBuildIndicator.test.tsx — feature 20260903-223324 (US2). String-render
// (react-dom/server), matching this lib's convention (no jsdom).
import { renderToStaticMarkup } from 'react-dom/server';
import { WidgetBuildIndicator } from './WidgetBuildIndicator';
import type { IncidentEvent } from '../api/incidents';

const ev = (seq: number, type: string, payload: Record<string, unknown> = {}): IncidentEvent => ({ seq, type, payload });
const requested = (seq: number, widgetId: string) => ev(seq, 'agent.widget.requested', { widgetId });
const executed = (seq: number, widgetId: string) => ev(seq, 'agent.widget.executed', { widgetId, status: 'rendered' });

const render = (events: IncidentEvent[], subTab = 'all') => renderToStaticMarkup(<WidgetBuildIndicator events={events} subTab={subTab} />);

describe('WidgetBuildIndicator', () => {
  it('renders nothing when no widget was ever built', () => {
    expect(render([ev(0, 'chat.message', { text: 'hi' })])).toBe('');
  });

  it('is one line while building, with no per-widget rows', () => {
    const html = render([requested(1, 'w-a'), requested(2, 'w-b'), requested(3, 'w-c')]);
    expect(html).toContain('Beacon is building 3 widgets…');
    expect(html).not.toContain('Added');
    expect(html).not.toContain('show');
    expect((html.match(/widget-build-indicator"/g) ?? []).length).toBe(1);
  });

  it('updates the same line as widgets land, and offers show once all landed', () => {
    const partial = render([requested(1, 'w-a'), requested(2, 'w-b'), requested(3, 'w-c'), executed(4, 'w-a'), executed(5, 'w-b')]);
    expect(partial).toContain('2 widgets added to the canvas · building 1 more…');
    expect(partial).not.toContain('>show<');
    const done = render([requested(1, 'w-a'), requested(2, 'w-b'), requested(3, 'w-c'), executed(4, 'w-a'), executed(5, 'w-b'), executed(6, 'w-c')]);
    expect(done).toContain('3 widgets added to the canvas');
    expect(done).toContain('>show<');
  });

  it('scopes a member sub-tab to that member\'s edge widgets', () => {
    const events = [requested(1, 'w-a'), executed(2, 'w-a'), ev(3, 'edge.widget', { widgetId: 'e-1', humanActorId: 'user-1' })];
    expect(render(events, 'user-1')).toContain('1 widget added to the canvas');
    expect(render(events, 'user-9')).toBe('');
  });
});
