// widgetBuild.test.ts — feature 20260903-223324 (US2): the one widget-build
// indicator's derivation. Pure, no React.
import { deriveWidgetBuild, widgetBuildText, EMPTY_WIDGET_BUILD } from './widgetBuild';
import type { IncidentEvent } from '../api/incidents';

const ev = (seq: number, type: string, payload: Record<string, unknown> = {}): IncidentEvent => ({ seq, type, payload });
const requested = (seq: number, widgetId: string) => ev(seq, 'agent.widget.requested', { widgetId, title: widgetId });
const executed = (seq: number, widgetId: string) => ev(seq, 'agent.widget.executed', { widgetId, type: 'chart', status: 'rendered' });
const failed = (seq: number, widgetId: string) => ev(seq, 'agent.widget.failed', { widgetId, error: 'boom' });

describe('deriveWidgetBuild', () => {
  it('is empty for a room with no widgets', () => {
    expect(deriveWidgetBuild([], 'all')).toEqual(EMPTY_WIDGET_BUILD);
    expect(deriveWidgetBuild([ev(0, 'chat.message', { text: 'hi' })], 'all')).toEqual(EMPTY_WIDGET_BUILD);
  });

  it('counts building, added and newest through a fresh build', () => {
    const events = [requested(1, 'w-a'), requested(2, 'w-b'), executed(3, 'w-a'), requested(4, 'w-c')];
    expect(deriveWidgetBuild(events, 'all')).toEqual({ building: 2, added: 1, failed: 0, newest: 'w-a' });
    expect(deriveWidgetBuild([...events, executed(5, 'w-c'), executed(6, 'w-b')], 'all')).toEqual({ building: 0, added: 3, failed: 0, newest: 'w-b' });
  });

  it('a widget refreshed many times is neither "building" nor "newest" again', () => {
    const events = [
      requested(1, 'w-status'), executed(2, 'w-status'),
      requested(3, 'w-chart'), executed(4, 'w-chart'),
      // three status refreshes, each a fresh requested + executed pair
      requested(5, 'w-status'), executed(6, 'w-status'),
      requested(7, 'w-status'), executed(8, 'w-status'),
      requested(9, 'w-status'), executed(10, 'w-status'),
    ];
    expect(deriveWidgetBuild(events, 'all')).toEqual({ building: 0, added: 2, failed: 0, newest: 'w-chart' });
    // mid-refresh: the status widget's latest event is `requested`, so it IS
    // building for that instant, and the chart is still newest.
    expect(deriveWidgetBuild([...events, requested(11, 'w-status')], 'all')).toEqual({ building: 1, added: 1, failed: 0, newest: 'w-chart' });
  });

  it('a failed widget is counted once, as failed', () => {
    const events = [requested(1, 'w-a'), failed(2, 'w-a'), requested(3, 'w-b'), executed(4, 'w-b')];
    expect(deriveWidgetBuild(events, 'all')).toEqual({ building: 0, added: 1, failed: 1, newest: 'w-b' });
  });

  it('intermediate agent.widget.* stages keep the prior state', () => {
    const events = [requested(1, 'w-a'), ev(2, 'agent.widget.codegen', { widgetId: 'w-a' }), ev(3, 'agent.widget.validated', { widgetId: 'w-a' })];
    expect(deriveWidgetBuild(events, 'all')).toEqual({ building: 1, added: 0, failed: 0, newest: null });
    expect(deriveWidgetBuild([...events, executed(4, 'w-a'), ev(5, 'agent.widget.rendered', { widgetId: 'w-a' })], 'all').added).toBe(1);
  });

  it('folds edge companion widgets on the all tab, and only the member\'s own on a sub-tab', () => {
    const events = [
      requested(1, 'w-a'), executed(2, 'w-a'),
      ev(3, 'edge.widget', { widgetId: 'e-1', title: 'p99 by pod', humanActorId: 'user-1' }),
      ev(4, 'edge.widget', { widgetId: 'e-2', title: 'error budget', humanActorId: 'user-2' }),
    ];
    expect(deriveWidgetBuild(events, 'all')).toEqual({ building: 0, added: 3, failed: 0, newest: 'e-2' });
    expect(deriveWidgetBuild(events, 'user-1')).toEqual({ building: 0, added: 1, failed: 0, newest: 'e-1' });
    expect(deriveWidgetBuild(events, 'user-3')).toEqual(EMPTY_WIDGET_BUILD);
  });

  it('is order-independent (sorts by seq)', () => {
    const events = [executed(3, 'w-a'), requested(1, 'w-a'), requested(2, 'w-b')];
    expect(deriveWidgetBuild(events, 'all')).toEqual({ building: 1, added: 1, failed: 0, newest: 'w-a' });
  });
});

describe('widgetBuildText', () => {
  it('says nothing when there is nothing', () => {
    expect(widgetBuildText(EMPTY_WIDGET_BUILD, 'Beacon')).toBeNull();
  });
  it('narrates building, then added with more building, then added and showable', () => {
    expect(widgetBuildText({ building: 3, added: 0, failed: 0, newest: null }, 'Beacon')).toEqual({ text: 'Beacon is building 3 widgets…', showable: false });
    expect(widgetBuildText({ building: 1, added: 2, failed: 0, newest: 'w' }, 'Beacon')).toEqual({ text: '2 widgets added to the canvas · building 1 more…', showable: false });
    expect(widgetBuildText({ building: 0, added: 3, failed: 0, newest: 'w' }, 'Beacon')).toEqual({ text: '3 widgets added to the canvas', showable: true });
  });
  it('uses the singular for one and appends failures', () => {
    expect(widgetBuildText({ building: 1, added: 0, failed: 0, newest: null }, 'Beacon')!.text).toBe('Beacon is building 1 widget…');
    expect(widgetBuildText({ building: 0, added: 1, failed: 1, newest: 'w' }, 'Beacon')!.text).toBe('1 widget added to the canvas · 1 failed');
    expect(widgetBuildText({ building: 0, added: 0, failed: 2, newest: null }, 'Beacon')).toEqual({ text: '2 failed', showable: false });
  });
});
