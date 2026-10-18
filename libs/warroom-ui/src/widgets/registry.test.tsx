// registry.test.tsx — pluggable-core US5 (T108): every catalog widget type has a
// renderer, and a card renders its body through the registry rather than a switch.
// Same harness as the other component specs here (renderToStaticMarkup, no jsdom).
// Co-located under src/ because that is where this lib's jest testMatch looks.
import { renderToStaticMarkup } from 'react-dom/server';
import { WIDGET_CATALOG, WIDGET_TYPES } from '@landfall/widget-catalog';
import { DEFAULT_FLEX_BASIS, WIDGET_RENDERERS, rendererFor, rendererSelfCheck, type WidgetRenderer } from './registry';
import { WidgetCard, flexFor } from './WidgetCard';
import type { WidgetVM } from './types';

function vm(type: string, data: Record<string, unknown>): WidgetVM {
  return { id: `w-${type}`, type, title: `${type} card`, status: 'rendered', data };
}

describe('widget renderer registry (pluggable-core US5)', () => {
  it('every catalog type has a renderer whose type matches its key', () => {
    expect(rendererSelfCheck()).toEqual([]);
    expect(Object.keys(WIDGET_RENDERERS).sort()).toEqual([...WIDGET_TYPES].sort());
    for (const t of WIDGET_TYPES) {
      const r = rendererFor(t);
      expect(r?.type).toBe(t);
      expect(typeof r?.Body).toBe('function');
      expect(r?.flexBasis).toMatch(/^\d/);
    }
  });

  it('an unknown type has no renderer, the default flex basis, and a visible failure line on the card', () => {
    expect(rendererFor('gauge')).toBeUndefined();
    expect(rendererFor('hasOwnProperty')).toBeUndefined();
    expect(flexFor('gauge')).toBe(DEFAULT_FLEX_BASIS);
    const html = renderToStaticMarkup(<WidgetCard widget={vm('gauge', { value: 1 })} />);
    expect(html).toContain('Unknown widget type: gauge');
  });

  it('flexFor is the registry value: chart and geo wide, stat a tile, the rest the default', () => {
    expect(flexFor('chart')).toBe('2.4 1 460px');
    expect(flexFor('geo')).toBe('2.4 1 460px');
    expect(flexFor('stat')).toBe('1 1 230px');
    for (const t of ['table', 'logView', 'timeline', 'codeFinding']) expect(flexFor(t)).toBe(DEFAULT_FLEX_BASIS);
  });

  // React.useId() depends on the component's position in the tree (the chart's SVG
  // gradient id), so the direct and in-card renders are compared with ids normalized.
  const stripIds = (html: string): string => html.replace(/g-R[0-9a-z]+/g, 'g-ID');

  it.each(WIDGET_TYPES)('%s: the catalog example renders through the registry and inside a card', (t) => {
    const r = rendererFor(t) as WidgetRenderer;
    const direct = renderToStaticMarkup(<r.Body data={WIDGET_CATALOG[t].example} />);
    expect(direct.length).toBeGreaterThan(0);
    const card = renderToStaticMarkup(<WidgetCard widget={vm(t, WIDGET_CATALOG[t].example)} />);
    expect(card).toContain(`data-widget-type="${t}"`);
    // T040: the basis rides a CSS variable (an inline `flex` could not be sized by the wall's container queries).
    expect(card).toContain(`--wg-flex:${flexFor(t)}`);
    expect(card).not.toMatch(/style="[^"]*[^-]flex:/);
    expect(stripIds(card)).toContain(stripIds(direct));
    expect(card).not.toContain('Unknown widget type');
  });

  it('a fixture renderer renders through the same lookup shape the card uses', () => {
    const Fixture = ({ data }: { data: Record<string, unknown> | null }) => <div className="wg-gauge">{String(data?.value)}</div>;
    const fixture: WidgetRenderer<'gauge'> = { type: 'gauge', Body: Fixture, flexBasis: '1 1 200px' };
    const table: Record<string, WidgetRenderer<string>> = { ...WIDGET_RENDERERS, gauge: fixture };
    const r = table.gauge;
    expect(renderToStaticMarkup(<r.Body data={{ value: 42 }} />)).toBe('<div class="wg-gauge">42</div>');
  });
});
