// plugin.ts — a widget type is a plugin (pluggable-core US5, T105; research.md R19,
// contracts/phase-3-ports.md). Each of the seven built-in types under ./types/ is one
// `WidgetTypePlugin`; the registry below is what `WIDGET_CATALOG`, `catalogForAgents()`,
// the agent's `OP_FOR` table and the UI renderer registry are all derived from.
//
// The registry is browser-safe and dependency-free like the rest of this lib. Two
// instances exist in practice: the module-level default (the seven built-ins register
// into it on import) and whatever `createWidgetTypeRegistry()` a test builds so a
// fixture type never leaks into the shared one.
import { WIDGET_TYPES, type WidgetDataByType, type WidgetType } from './types';
import { validateWidgetData } from './validate';

/**
 * The operation the agent's template codegen reads a widget of this type with when
 * the model named none (`libs/diagnosis-agent/src/codegen.mjs`'s `OP_FOR`, now derived
 * from this table). `getMetricStatistics` is the operation every scope advertises and
 * was the old table's implicit default for a type it did not list.
 */
export type CodegenOp = 'getMetricData' | 'getMetricStatistics' | 'filterLogEvents' | 'lookupEvents';

export interface WidgetCatalogOptions {
  /** The widget re-queries against the canvas time window. */
  window: boolean;
  /** Series cap for multi-series shapes (extra series fold into "other"). */
  maxSeries?: number;
  /** A grouping/labeling hint (e.g. Region) is meaningful. */
  groupBy?: boolean;
  /** Can be backed by a signed query that re-resolves live. */
  queryBacked: boolean;
  /** Can be posted as data only (edge agents, status widgets). */
  dataOnly: boolean;
  /**
   * The widget is built by Landfall from its OWN records rather than from a signed
   * telemetry query (feature 20260921-140000, research R5a). Such a request names a
   * SUBJECT (`request.subject.entityKey`) instead of a source/operation/resource, and
   * `mapWidgetRequest` takes a separate branch for it. Absent means query-backed or
   * data-only in the ordinary way.
   */
  built?: 'platform';
}

export interface WidgetCatalogEntry {
  type: WidgetType;
  label: string;
  purpose: string;
  bestFor: string[];
  dataShape: string;
  example: Record<string, unknown>;
  options: WidgetCatalogOptions;
  layout: { wide: boolean; defaultHeight: number };
}

/** The data shape a plugin's `validate` narrows to: the catalog contract for a known type. */
export type WidgetDataFor<T extends string> = T extends WidgetType ? WidgetDataByType[T] : object;

export interface WidgetTypePlugin<T extends string = WidgetType> {
  readonly type: T;
  /** The catalog entry every surface reads (engine contract, agent tools, docs, renderer). */
  readonly entry: Omit<WidgetCatalogEntry, 'type'> & { type: T };
  /** The closed data contract for this type (`validateWidgetData` for the built-ins). */
  validate(data: unknown): data is WidgetDataFor<T>;
  /** One line for an agent's opening guidance (`renderCatalogSummary` joins these). */
  describeForAgent(): string;
  /**
   * The read this type is built from by default, or `null` for a type that has no
   * query path at all (codeFinding is produced only by the finding path).
   */
  readonly op: CodegenOp | null;
}

/** One row of the shared type table, the shape the agent engine's snapshot carries. */
export interface WidgetTypeTableEntry {
  type: string;
  op: CodegenOp | null;
  queryBacked: boolean;
  dataOnly: boolean;
}

export interface WidgetTypeRegistry {
  /** Throws when `plugin.type` is already registered. */
  register(plugin: WidgetTypePlugin<string>): void;
  has(type: string): boolean;
  get(type: string): WidgetTypePlugin<string> | undefined;
  /** Every plugin, in registration order. */
  plugins(): WidgetTypePlugin<string>[];
}

export function createWidgetTypeRegistry(): WidgetTypeRegistry {
  const byType = new Map<string, WidgetTypePlugin<string>>();
  return {
    register(plugin) {
      if (!plugin || typeof plugin.type !== 'string' || !plugin.type) throw new Error('a widget type plugin needs a non-empty string type');
      if (byType.has(plugin.type)) throw new Error(`widget type "${plugin.type}" is already registered`);
      if (plugin.entry?.type !== plugin.type) throw new Error(`widget type "${plugin.type}": its catalog entry says "${plugin.entry?.type}"`);
      byType.set(plugin.type, plugin);
    },
    has: (type) => byType.has(type),
    get: (type) => byType.get(type),
    plugins: () => [...byType.values()],
  };
}

const defaultRegistry = createWidgetTypeRegistry();

/** The shared registry the seven built-in types register into on import. */
export function widgetTypeRegistry(): WidgetTypeRegistry {
  return defaultRegistry;
}

/** Register a widget type; a duplicate `type` throws at registration (startup), not at render. */
export function registerWidgetType<T extends string>(plugin: WidgetTypePlugin<T>, registry: WidgetTypeRegistry = defaultRegistry): WidgetTypePlugin<T> {
  registry.register(plugin as WidgetTypePlugin<string>);
  return plugin;
}

export function widgetTypePlugins(registry: WidgetTypeRegistry = defaultRegistry): WidgetTypePlugin<string>[] {
  return registry.plugins();
}

/** The registered types, in registration order (the runtime list `WIDGET_TYPES` must equal). */
export function registeredWidgetTypes(registry: WidgetTypeRegistry = defaultRegistry): string[] {
  return registry.plugins().map((p) => p.type);
}

/** The one-line agent description of a catalog entry (what `describeForAgent` returns for the built-ins). */
export function describeEntryForAgent(e: Pick<WidgetCatalogEntry, 'label' | 'purpose' | 'bestFor'> & { type: string }): string {
  return `- ${e.type} (${e.label}): ${e.purpose} Best for: ${e.bestFor.slice(0, 3).join('; ')}.`;
}

/**
 * Build a plugin for one of the closed catalog types: `validate` is the closed contract
 * in validate.ts and `describeForAgent` the standard summary line, so a built-in type
 * file only states what is specific to it (its entry and its default read).
 */
export function defineWidgetType<T extends WidgetType>(spec: { entry: Omit<WidgetCatalogEntry, 'type'> & { type: T }; op: CodegenOp | null }): WidgetTypePlugin<T> {
  const { entry, op } = spec;
  return {
    type: entry.type,
    entry,
    op,
    validate: (data: unknown): data is WidgetDataFor<T> => validateWidgetData(entry.type, data).ok,
    describeForAgent: () => describeEntryForAgent(entry),
  };
}

/** The type table (type → op, queryBacked, dataOnly) derived from a registry. */
export function widgetTypeTable(registry: WidgetTypeRegistry = defaultRegistry): Record<string, WidgetTypeTableEntry> {
  const out: Record<string, WidgetTypeTableEntry> = {};
  for (const p of registry.plugins()) {
    out[p.type] = { type: p.type, op: p.op, queryBacked: p.entry.options.queryBacked, dataOnly: p.entry.options.dataOnly };
  }
  return out;
}

/** The `OP_FOR` table the agent's codegen consumes: only the types that have a default read. */
export function codegenOpTable(registry: WidgetTypeRegistry = defaultRegistry): Record<string, CodegenOp> {
  const out: Record<string, CodegenOp> = {};
  for (const p of registry.plugins()) if (p.op) out[p.type] = p.op;
  return out;
}

/**
 * The registered list must equal the closed wire union (`WIDGET_TYPES`), in order: the
 * union is what every surface's enum is checked against, the registry is what renders.
 */
export function widgetTypeSelfCheck(registry: WidgetTypeRegistry = defaultRegistry): string[] {
  const registered = registeredWidgetTypes(registry);
  const declared: readonly string[] = WIDGET_TYPES;
  const errors: string[] = [];
  for (const t of declared) if (!registered.includes(t)) errors.push(`WIDGET_TYPES lists "${t}" but no plugin registered it`);
  for (const t of registered) if (!declared.includes(t)) errors.push(`plugin "${t}" is registered but WIDGET_TYPES does not list it`);
  if (!errors.length && registered.join(',') !== declared.join(',')) {
    errors.push(`registration order [${registered.join(', ')}] differs from WIDGET_TYPES [${declared.join(', ')}]`);
  }
  return errors;
}

/**
 * The agent engine (`libs/diagnosis-agent`, plain ESM run by `node`) cannot import this
 * TypeScript lib, so it reads a generated CommonJS snapshot of the table instead:
 * `src/widget-type-table.cjs`. This renders that file; the generator script writes it
 * and `test/drift.spec.ts` asserts the committed copy equals a fresh render.
 */
export function renderWidgetTypeTableModule(registry: WidgetTypeRegistry = defaultRegistry): string {
  const table = widgetTypeTable(registry);
  const ops = codegenOpTable(registry);
  const queryBacked = Object.values(table).filter((e) => e.queryBacked).map((e) => e.type);
  // 20260921-140000: types Landfall builds from its OWN records. The agent may ask for
  // one by naming a subject instead of a query, so the ESM engine needs the list too.
  const platformBuilt = registry
    .plugins()
    .filter((p) => p.entry.options.built === 'platform')
    .map((p) => p.type);
  const rows = Object.values(table)
    .map((e) => `  ${e.type}: Object.freeze(${JSON.stringify(e)}),`)
    .join('\n');
  const opRows = Object.entries(ops)
    .map(([t, op]) => `  ${t}: ${JSON.stringify(op)},`)
    .join('\n');
  return [
    '// GENERATED FILE — DO NOT EDIT BY HAND.',
    '//',
    '// Source of record: the widget type plugins under `libs/widget-catalog/src/types/`',
    '// (pluggable-core US5, research.md R19). The agent engine in libs/diagnosis-agent is',
    '// plain ESM run by `node` and cannot import this TypeScript lib, so it reads this',
    '// CommonJS snapshot of the plugin table instead. Regenerate with:',
    '//',
    '//     node libs/widget-catalog/scripts/generate-widget-type-table.mjs',
    '//',
    '// `test/drift.spec.ts` renders the table again and asserts this file matches, so a',
    '// plugin change with a stale snapshot fails the suite instead of shipping a stale',
    '// `OP_FOR`. CommonJS on purpose: Node ESM, webpack and ts-jest can all load it.',
    "'use strict';",
    '',
    '/** @typedef {{ type: string; op: "getMetricData" | "getMetricStatistics" | "filterLogEvents" | "lookupEvents" | null; queryBacked: boolean; dataOnly: boolean }} WidgetTypeTableEntry */',
    '',
    '/** Every widget type, in catalog order. @type {Readonly<Record<string, Readonly<WidgetTypeTableEntry>>>} */',
    'const WIDGET_TYPE_TABLE = Object.freeze({',
    rows,
    '});',
    '',
    '/** The default read per buildable type (codegen.mjs `OP_FOR`). @type {Readonly<Record<string, "getMetricData" | "getMetricStatistics" | "filterLogEvents" | "lookupEvents">>} */',
    'const OP_FOR = Object.freeze({',
    opRows,
    '});',
    '',
    '/** The types an agent may build from a query (tools.mjs `FALLBACK_WIDGET_TYPES`). @type {readonly string[]} */',
    `const QUERY_BACKED_WIDGET_TYPES = Object.freeze(${JSON.stringify(queryBacked)});`,
    '',
    '/** Types Landfall builds from its own records; requested with a subject, not a query. @type {readonly string[]} */',
    `const PLATFORM_BUILT_WIDGET_TYPES = Object.freeze(${JSON.stringify(platformBuilt)});`,
    '',
    'exports.WIDGET_TYPE_TABLE = WIDGET_TYPE_TABLE;',
    'exports.OP_FOR = OP_FOR;',
    'exports.QUERY_BACKED_WIDGET_TYPES = QUERY_BACKED_WIDGET_TYPES;',
    'exports.PLATFORM_BUILT_WIDGET_TYPES = PLATFORM_BUILT_WIDGET_TYPES;',
    '',
  ].join('\n');
}
