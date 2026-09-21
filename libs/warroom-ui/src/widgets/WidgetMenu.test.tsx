// WidgetMenu — feature 20260921-092354 (US1/US4). The pure helpers and the
// rendered trigger; which items appear is decided by props and is pinned via
// the `items` the open menu would list (string-rendered closed, so the
// decision table is tested through the exported helpers and a probe render
// of the trigger's attributes).
import { renderToStaticMarkup } from 'react-dom/server';
import { WidgetMenu, widgetLink, widgetReference } from './WidgetMenu';
import { configureWarRoomUi, warRoomHost } from '../host';
import type { WidgetVM } from './types';

const base: WidgetVM = { id: 'w-1', type: 'chart', title: '5xx rate', status: 'rendered', data: { series: [] } };

describe('widgetReference', () => {
  it('names the widget for people and agents', () => {
    expect(widgetReference(base)).toBe('about widget "5xx rate" [w-1]: ');
  });
});

describe('widgetLink', () => {
  const host = warRoomHost();
  afterEach(() => configureWarRoomUi({ ...host, webBase: undefined }));

  it('is undefined when the host has no web origin', () => {
    expect(widgetLink('acme', 'inc-1', 'w-1')).toBeUndefined();
  });

  it('builds origin + war-room route + widget parameter', () => {
    configureWarRoomUi({ ...host, webBase: () => 'https://app.example.test/' });
    expect(widgetLink('acme', 'inc-1', 'w 1')).toBe('https://app.example.test/?warroom=1&slug=acme&incident=inc-1&widget=w%201');
  });

  it('carries a zoomed widget\'s range (feature 20260921-102919)', () => {
    configureWarRoomUi({ ...host, webBase: () => 'https://app.example.test' });
    expect(widgetLink('acme', 'inc-1', 'w-1', { from: '2026-09-21T14:02:00.000Z', to: '2026-09-21T14:19:00.000Z' })).toBe(
      'https://app.example.test/?warroom=1&slug=acme&incident=inc-1&widget=w-1&from=2026-09-21T14%3A02%3A00.000Z&to=2026-09-21T14%3A19%3A00.000Z',
    );
  });
});

describe('<WidgetMenu> trigger', () => {
  it('renders the ⋯ trigger named after the widget with the card hook attribute', () => {
    const html = renderToStaticMarkup(<WidgetMenu widget={base} slug="acme" incident="inc-1" onInfo={() => undefined} onExpand={() => undefined} />);
    expect(html).toContain('class="wg-menu"');
    expect(html).toContain('aria-label="Actions for 5xx rate"');
    expect(html).toContain('data-widget-menu="w-1"');
    expect(html).toContain('aria-haspopup="menu"');
  });
});
