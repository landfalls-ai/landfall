// widget-type-plugin.spec.ts — pluggable-core US5 (T108, research.md R19). A fixture
// widget type registered into an ISOLATED registry (never the shared one) appears in
// the agent catalog, carries a default read, validates its own data, and cannot be
// registered twice. The built-ins are checked against the closed wire union too.
import {
  BUILTIN_WIDGET_TYPES,
  WIDGET_CATALOG,
  WIDGET_TYPES,
  WIDGET_TYPE_TABLE,
  catalogForAgents,
  catalogSelfCheck,
  codegenOpTable,
  createWidgetTypeRegistry,
  describeEntryForAgent,
  queryBackedTypes,
  registerWidgetType,
  registeredWidgetTypes,
  renderCatalogSummary,
  widgetTypePlugins,
  widgetTypeRegistry,
  widgetTypeTable,
  type WidgetTypePlugin,
} from '../src';

interface GaugeData {
  value: number;
  max: number;
}

function gaugePlugin(): WidgetTypePlugin<'gauge'> {
  const entry = {
    type: 'gauge' as const,
    label: 'Gauge',
    purpose: 'A single value against its maximum, for capacity and saturation.',
    bestFor: ['connection pool saturation', 'disk usage', 'queue depth against its limit'],
    dataShape: '{ value: number, max: number }',
    example: { value: 42, max: 100 },
    options: { window: true, queryBacked: true, dataOnly: true },
    layout: { wide: false, defaultHeight: 150 },
  };
  return {
    type: 'gauge',
    entry,
    op: 'getMetricData',
    validate: (data: unknown): data is GaugeData => {
      if (typeof data !== 'object' || data === null) return false;
      const d = data as Record<string, unknown>;
      return typeof d.value === 'number' && typeof d.max === 'number' && Object.keys(d).every((k) => k === 'value' || k === 'max');
    },
    describeForAgent: () => describeEntryForAgent(entry),
  };
}

describe('widget type plugins (pluggable-core US5)', () => {
  it('a fixture type registered in an isolated registry appears in the agent catalog with an op, and validates', () => {
    const registry = createWidgetTypeRegistry();
    for (const p of widgetTypePlugins()) registerWidgetType(p, registry);
    const gauge = registerWidgetType(gaugePlugin(), registry);

    expect(registeredWidgetTypes(registry)).toEqual([...WIDGET_TYPES, 'gauge']);
    const agentEntry = catalogForAgents(registry).find((e) => (e.type as string) === 'gauge');
    expect(agentEntry).toEqual({ type: 'gauge', label: 'Gauge', purpose: gauge.entry.purpose, bestFor: gauge.entry.bestFor, dataShape: gauge.entry.dataShape, options: gauge.entry.options });
    expect(queryBackedTypes(registry)).toContain('gauge');
    expect(renderCatalogSummary(registry)).toContain('- gauge (Gauge): A single value against its maximum');

    expect(widgetTypeTable(registry).gauge).toEqual({ type: 'gauge', op: 'getMetricData', queryBacked: true, dataOnly: true });
    expect(codegenOpTable(registry).gauge).toBe('getMetricData');

    expect(gauge.validate(gauge.entry.example)).toBe(true);
    expect(gauge.validate({ value: 1, max: 2, __html: '<script>' })).toBe(false);
    expect(gauge.validate('nope')).toBe(false);
  });

  it('duplicate registration throws, and the fixture never reaches the shared registry', () => {
    const registry = createWidgetTypeRegistry();
    registerWidgetType(gaugePlugin(), registry);
    expect(() => registerWidgetType(gaugePlugin(), registry)).toThrow('widget type "gauge" is already registered');

    expect(widgetTypeRegistry().has('gauge')).toBe(false);
    expect(registeredWidgetTypes()).toEqual([...WIDGET_TYPES]);
    expect(Object.keys(WIDGET_TYPE_TABLE)).toEqual([...WIDGET_TYPES]);
  });

  it('a plugin whose entry names a different type is refused', () => {
    const registry = createWidgetTypeRegistry();
    const bad = { ...gaugePlugin(), type: 'dial' } as unknown as WidgetTypePlugin<string>;
    expect(() => registry.register(bad)).toThrow('its catalog entry says "gauge"');
  });

  it('the built-ins are the registry, the catalog snapshot and the closed wire union, in order', () => {
    expect(catalogSelfCheck()).toEqual([]);
    for (const t of WIDGET_TYPES) {
      const plugin = BUILTIN_WIDGET_TYPES[t];
      expect(plugin.type).toBe(t);
      expect(widgetTypeRegistry().get(t)).toBe(plugin);
      expect(WIDGET_CATALOG[t]).toBe(plugin.entry);
      expect(plugin.validate(plugin.entry.example)).toBe(true);
      expect(plugin.validate({ ...plugin.entry.example, __html: '<script>' })).toBe(false);
      expect(plugin.describeForAgent()).toContain(`- ${t} (${plugin.entry.label}):`);
    }
    expect(BUILTIN_WIDGET_TYPES.codeFinding.op).toBeNull();
    expect(BUILTIN_WIDGET_TYPES.chart.op).toBe('getMetricData');
    expect(BUILTIN_WIDGET_TYPES.logView.op).toBe('filterLogEvents');
  });
});
