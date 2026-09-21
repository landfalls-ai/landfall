// GENERATED FILE — DO NOT EDIT BY HAND.
//
// Source of record: the widget type plugins under `libs/widget-catalog/src/types/`
// (pluggable-core US5, research.md R19). The agent engine in libs/diagnosis-agent is
// plain ESM run by `node` and cannot import this TypeScript lib, so it reads this
// CommonJS snapshot of the plugin table instead. Regenerate with:
//
//     node libs/widget-catalog/scripts/generate-widget-type-table.mjs
//
// `test/drift.spec.ts` renders the table again and asserts this file matches, so a
// plugin change with a stale snapshot fails the suite instead of shipping a stale
// `OP_FOR`. CommonJS on purpose: Node ESM, webpack and ts-jest can all load it.
'use strict';

/** @typedef {{ type: string; op: "getMetricData" | "getMetricStatistics" | "filterLogEvents" | "lookupEvents" | null; queryBacked: boolean; dataOnly: boolean }} WidgetTypeTableEntry */

/** Every widget type, in catalog order. @type {Readonly<Record<string, Readonly<WidgetTypeTableEntry>>>} */
const WIDGET_TYPE_TABLE = Object.freeze({
  stat: Object.freeze({"type":"stat","op":"getMetricData","queryBacked":true,"dataOnly":true}),
  chart: Object.freeze({"type":"chart","op":"getMetricData","queryBacked":true,"dataOnly":true}),
  table: Object.freeze({"type":"table","op":"getMetricData","queryBacked":true,"dataOnly":true}),
  logView: Object.freeze({"type":"logView","op":"filterLogEvents","queryBacked":true,"dataOnly":true}),
  timeline: Object.freeze({"type":"timeline","op":"filterLogEvents","queryBacked":true,"dataOnly":true}),
  geo: Object.freeze({"type":"geo","op":"getMetricStatistics","queryBacked":true,"dataOnly":true}),
  codeFinding: Object.freeze({"type":"codeFinding","op":null,"queryBacked":false,"dataOnly":false}),
  events: Object.freeze({"type":"events","op":"lookupEvents","queryBacked":true,"dataOnly":true}),
  graph: Object.freeze({"type":"graph","op":null,"queryBacked":false,"dataOnly":true}),
});

/** The default read per buildable type (codegen.mjs `OP_FOR`). @type {Readonly<Record<string, "getMetricData" | "getMetricStatistics" | "filterLogEvents" | "lookupEvents">>} */
const OP_FOR = Object.freeze({
  stat: "getMetricData",
  chart: "getMetricData",
  table: "getMetricData",
  logView: "filterLogEvents",
  timeline: "filterLogEvents",
  geo: "getMetricStatistics",
  events: "lookupEvents",
});

/** The types an agent may build from a query (tools.mjs `FALLBACK_WIDGET_TYPES`). @type {readonly string[]} */
const QUERY_BACKED_WIDGET_TYPES = Object.freeze(["stat","chart","table","logView","timeline","geo","events"]);

/** Types Landfall builds from its own records; requested with a subject, not a query. @type {readonly string[]} */
const PLATFORM_BUILT_WIDGET_TYPES = Object.freeze(["graph"]);

exports.WIDGET_TYPE_TABLE = WIDGET_TYPE_TABLE;
exports.OP_FOR = OP_FOR;
exports.QUERY_BACKED_WIDGET_TYPES = QUERY_BACKED_WIDGET_TYPES;
exports.PLATFORM_BUILT_WIDGET_TYPES = PLATFORM_BUILT_WIDGET_TYPES;
