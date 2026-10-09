// types.ts — the closed widget type set and every per-type data contract.
// Feature 20260904-130050 (canvas widgets v3). Browser-safe, dependency-free.
//
// These are the shapes a card RENDERS. Every string is treated as text by the
// renderers (never markup); the validators in validate.ts are closed (unknown
// top-level keys rejected) so a producer cannot smuggle fields toward the DOM.

export const WIDGET_TYPES = ['stat', 'chart', 'table', 'logView', 'timeline', 'geo', 'codeFinding', 'events', 'graph'] as const;
export type WidgetType = (typeof WIDGET_TYPES)[number];

/** The four status tones (dataviz status palette) plus neutral. */
export const TONES = ['good', 'warning', 'serious', 'critical', 'neutral'] as const;
export type Tone = (typeof TONES)[number];

export interface StatData {
  value: number;
  unit?: string;
  decimals?: number;
  /** Change versus the baseline (same unit as value, or a ratio when deltaLabel says so). */
  delta?: number;
  /** Shown verbatim in the delta pill instead of the formatted number (e.g. "↑ 22×"). */
  deltaLabel?: string;
  trend?: 'up' | 'down' | 'flat';
  tone?: Tone;
  baseline?: number;
  baselineLabel?: string;
  /** A short recent series for the tile's sparkline (oldest first). */
  spark?: number[];
}

export interface ChartPoint {
  /** ISO-8601 timestamp. A legacy index string ("0", "1", …) renders on an index axis. */
  t: string;
  v: number;
}
export interface ChartSeries {
  label: string;
  unit?: string;
  decimals?: number;
  points: ChartPoint[];
}
export interface ChartData {
  series: ChartSeries[];
  yAxis?: { min?: number; max?: number; unit?: string; label?: string };
  thresholds?: Array<{ value: number; label?: string; tone?: Tone }>;
  markers?: Array<{ t: string; label: string; kind?: string }>;
  /** The window the points were fetched for; the axis spans it even when points are sparse. */
  window?: { from: string; to: string };
  /** How many series beyond the cap were folded into the last "other" series. */
  folded?: number;
}

export type TableCell = string | number | { v: string | number; tone?: Tone };
export interface TableColumn {
  key: string;
  label: string;
  /** `status` renders a pill; `share` renders a 0..100 bar with the percentage. */
  type: 'string' | 'number' | 'time' | 'status' | 'share';
}
export interface TableData {
  columns: TableColumn[];
  rows: Array<Record<string, TableCell>>;
  /** Column whose non-empty cells highlight the row (e.g. "correlated"). */
  highlightKey?: string;
}

export interface LogViewData {
  lines: Array<{ t?: string; level?: string; message: string; fields?: Record<string, unknown> }>;
  truncated?: boolean;
}

export interface TimelineData {
  events: Array<{ t: string; label: string; kind?: string; detail?: string; correlated?: number | boolean; tone?: Tone }>;
}

export interface GeoPoint {
  id?: string;
  /** What the provider called the place: an AWS region, an edge location code, a city, a country. */
  place: string;
  label?: string;
  lat?: number;
  lon?: number;
  value?: number;
  unit?: string;
  tone?: Tone;
  pulse?: boolean;
  detail?: string;
  /** The tone the place reached at its PEAK inside the window, when worse than `tone`
   * (drawn as a ring: "was affected", never "is affected"). */
  peakTone?: Tone;
}
export interface GeoData {
  points: GeoPoint[];
  unit?: string;
  legend?: string;
}

export interface CodeRef {
  provider?: 'github';
  owner: string;
  repo: string;
  ref: string;
  path?: string;
  lineStart?: number;
  lineEnd?: number;
  pullRequestNumber?: number;
  permalink: string;
}
export interface CodeFindingData {
  codeRef: CodeRef;
  snippet: { lines: string[]; startLine: number };
}

/**
 * Structurally `@landfall/contracts`'s `EntityRef`, which this package CANNOT import:
 * contracts depends on this package (three of its DTOs import `@landfall/widget-catalog`)
 * and nothing goes the other way. Contracts owns the kind vocabulary and is the source of
 * record; `test/entity-compat.spec.ts` asserts the two stay assignable and that the bounds
 * here match `EntityRefSchema`'s. Relations are deliberately not carried: a widget payload
 * NAMES things, and the relation chain belongs to the incident record, which the resource
 * page already reads.
 */
export interface WidgetEntityRef {
  /** Lower-case token, `^[a-z][a-z0-9_]*$`, at most 40 characters. */
  kind: string;
  id: string;
  label?: string;
}

// ---- events (audit / control-plane trail) ---------------------------------
// Feature 20260921-140000. Distinct from `timeline` (the incident narrative) and
// `logView` (free text): the ACTOR and the TARGET are values, not prose, which is
// what lets the body group by actor and link a target to its resource page.

/** Landfall's own summary of every provider's success-or-not. Closed on purpose: it is
 *  not a copy of any vendor's field, it is the four answers a responder needs. */
export const EVENT_OUTCOMES = ['success', 'failure', 'denied', 'unknown'] as const;
export type EventOutcome = (typeof EVENT_OUTCOMES)[number];

/**
 * The NAMED actor kinds. **Not closed** — validated as a lower-case token, exactly like
 * an entity kind. A provider's identity vocabulary is the provider's and it grows:
 * CloudTrail alone distinguishes Root, IAMUser, AssumedRole, FederatedUser, AWSAccount,
 * AWSService, Directory, SAMLUser, WebIdentityUser and IdentityCenterUser. A closed copy
 * would flatten most of those to `unknown` and would repeat, here, the mistake that kept
 * the `findings` type out of this feature: designing a vendor-shaped vocabulary from no
 * captured response.
 */
export const ACTOR_KINDS = ['user', 'role', 'service', 'account', 'federated', 'unknown'] as const;

export interface AuditActor {
  /** Lower-case token like an entity kind; `ACTOR_KINDS` are the named ones, not the only ones. */
  kind: string;
  id: string;
  label?: string;
}

export interface AuditEvent {
  /** ISO-8601. */
  t: string;
  actor: AuditActor;
  /** The operation as the provider named it ("PutBucketPolicy"). Rendered as text. */
  action: string;
  target?: WidgetEntityRef;
  outcome?: EventOutcome;
  /** Rendered as text. Never resolved, geolocated or linked. */
  sourceIp?: string;
  userAgent?: string;
  errorCode?: string;
  detail?: string;
}

export interface EventsData {
  /** Newest first. */
  events: AuditEvent[];
  truncated?: boolean;
  /** The window the events were read for, so the card can say "in this window" honestly. */
  window?: { from: string; to: string };
}

// ---- graph (service / network topology) -----------------------------------

/**
 * How much the architecture map believes a node or an edge. The map is LLM-extracted from
 * uploaded documents, and its store read filters only on `status: 'active'`, so without
 * this an inferred dependency would be drawn on a war-room canvas identically to one a
 * person confirmed. `confirmed` means a human corrected or confirmed it.
 */
export const GRAPH_TRUSTS = ['confirmed', 'established', 'inferred'] as const;
export type GraphTrust = (typeof GRAPH_TRUSTS)[number];

export interface GraphNode {
  /** Unique within the payload; what edges name. */
  id: string;
  label: string;
  /** Badge for a node with NO entity. When `entity` is present the badge comes from
   *  `entity.kind`, so one node can never draw two different badges. */
  kind?: string;
  tone?: Tone;
  entity?: WidgetEntityRef;
  trust?: GraphTrust;
  detail?: string;
}

export interface GraphEdge {
  /** Must name a node in `nodes`; a dangling endpoint is a validation error, because a
   *  renderer that invents an endpoint draws a claim the data did not make. */
  from: string;
  to: string;
  label?: string;
  /** "depends_on", "routes_to". Rendered as text. */
  kind?: string;
  tone?: Tone;
  trust?: GraphTrust;
  direction?: 'forward' | 'both' | 'none';
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** Node id the layout centres on. No per-node flag: one way to say it. */
  focus?: string;
  /** How many nodes the builder left out. The card STATES this rather than silently
   *  truncating; see the data model on why that is a new convention here. */
  omitted?: number;
  legend?: string;
}

export type WidgetData =
  | StatData
  | ChartData
  | TableData
  | LogViewData
  | TimelineData
  | GeoData
  | CodeFindingData
  | EventsData
  | GraphData;

export interface WidgetDataByType {
  stat: StatData;
  chart: ChartData;
  table: TableData;
  logView: LogViewData;
  timeline: TimelineData;
  geo: GeoData;
  codeFinding: CodeFindingData;
  events: EventsData;
  graph: GraphData;
}
