// catalog.ts — what each widget type is FOR. The one description every surface
// (engine contract, agent tools, web renderer, edge contributions, MCP) reads.
//
// pluggable-core US5 (T105, research.md R19): the seven entries live in ./types/*.ts as
// `WidgetTypePlugin`s and `WIDGET_CATALOG` is the registry's snapshot, taken in
// `WIDGET_TYPES` order so its shape, order and content are what they always were.
import { WIDGET_TYPES, type WidgetType } from './types';
import { validateWidgetData } from './validate';
import {
  codegenOpTable,
  registeredWidgetTypes,
  widgetTypeRegistry,
  widgetTypeSelfCheck,
  widgetTypeTable,
  type CodegenOp,
  type WidgetCatalogEntry,
  type WidgetCatalogOptions,
  type WidgetTypeRegistry,
  type WidgetTypeTableEntry,
} from './plugin';
// Registers the built-in types (side effect) before the snapshot below is taken.
import './types/index';

export type { WidgetCatalogEntry, WidgetCatalogOptions };

function catalogSnapshot(): Record<WidgetType, WidgetCatalogEntry> {
  const registry = widgetTypeRegistry();
  const out = {} as Record<WidgetType, WidgetCatalogEntry>;
  for (const t of WIDGET_TYPES) {
    const plugin = registry.get(t);
    if (!plugin) throw new Error(`widget type "${t}" is in WIDGET_TYPES but no plugin registered it`);
    out[t] = plugin.entry as WidgetCatalogEntry;
  }
  return out;
}

export const WIDGET_CATALOG: Record<WidgetType, WidgetCatalogEntry> = catalogSnapshot();

/** The shared type table (type → default read, queryBacked, dataOnly), derived from the plugins. */
export const WIDGET_TYPE_TABLE: Record<WidgetType, WidgetTypeTableEntry> = widgetTypeTable() as Record<WidgetType, WidgetTypeTableEntry>;

/** The default read per buildable type: what codegen.mjs's `OP_FOR` reads (through its generated snapshot). */
export const WIDGET_CODEGEN_OPS: Partial<Record<WidgetType, CodegenOp>> = codegenOpTable();

/** What an agent needs to choose a type: no example payload, no layout. */
export interface AgentCatalogEntry {
  type: WidgetType;
  label: string;
  purpose: string;
  bestFor: string[];
  dataShape: string;
  options: WidgetCatalogOptions;
}

export function catalogForAgents(registry: WidgetTypeRegistry = widgetTypeRegistry()): AgentCatalogEntry[] {
  return registry.plugins().map(({ entry: e }) => ({ type: e.type as WidgetType, label: e.label, purpose: e.purpose, bestFor: e.bestFor, dataShape: e.dataShape, options: e.options }));
}

/** The types an agent may build from a query (the codeFinding path is separate by design). */
export function queryBackedTypes(registry: WidgetTypeRegistry = widgetTypeRegistry()): WidgetType[] {
  return registry
    .plugins()
    .filter((p) => p.entry.options.queryBacked)
    .map((p) => p.type as WidgetType);
}

/** The types a data-only contributor (edge agent, status widget) may post — never codeFinding. */
export function dataOnlyTypes(registry: WidgetTypeRegistry = widgetTypeRegistry()): WidgetType[] {
  return registry
    .plugins()
    .filter((p) => p.entry.options.dataOnly)
    .map((p) => p.type as WidgetType);
}

export function isWidgetType(type: unknown): type is WidgetType {
  return typeof type === 'string' && (WIDGET_TYPES as readonly string[]).includes(type);
}

/** One line per type, for an agent's opening guidance. */
export function renderCatalogSummary(registry: WidgetTypeRegistry = widgetTypeRegistry()): string {
  return registry
    .plugins()
    .map((p) => p.describeForAgent())
    .join('\n');
}

/**
 * Every example must validate against its own type, and the registry must agree with
 * the closed `WIDGET_TYPES` union (asserted by the catalog test).
 */
export function catalogSelfCheck(): string[] {
  const errors: string[] = [...widgetTypeSelfCheck()];
  for (const t of WIDGET_TYPES) {
    const r = validateWidgetData(t, WIDGET_CATALOG[t].example);
    if (!r.ok) errors.push(`${t}: ${r.errors.join('; ')}`);
    const plugin = widgetTypeRegistry().get(t);
    if (plugin && !plugin.validate(WIDGET_CATALOG[t].example)) errors.push(`${t}: the plugin's own validate() rejects its example`);
  }
  const registered = registeredWidgetTypes();
  if (registered.length !== Object.keys(WIDGET_CATALOG).length) errors.push('WIDGET_CATALOG is out of step with the registry');
  return errors;
}
