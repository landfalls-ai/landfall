// widget-request.ts — the single, trusted mapping from a Diagnosis Agent widget
// request (feature 004) to the feature-003 engine's inputs (feature 005).
//
// The agent emits a UI-level request (type, title, the read it wants charted, a
// window, a transform). This mapper is the ONE place that narrows the signed
// scope to exactly the single source/operation/resource the widget needs, carries
// the agent's own provider params + window into the SIGNED scope (feature
// 20260904-130050), and rejects anything outside the run's scope BEFORE any module
// is built or executed. Keeping this server-side (never client-supplied) is what
// makes the descriptor trustworthy; the wall still re-checks it against the signed
// manifest at render.
import {
  WIDGET_TRANSFORMS,
  type Scope,
  type WidgetIntent,
  type WidgetTransform,
  type WidgetType,
} from '@landfall/dashboard-engine';
import { WIDGET_CATALOG, isTimeWindow, isWidgetType, parseWindow, queryBackedTypes, type TimeWindow } from '@landfall/widget-catalog';
import { entityKey, parseEntityKey } from '@landfall/contracts';
import type { DescriptorConfig } from './dashboards.engine';

/** The structured widget request the agent's add_widget tool emits (via codegen.mjs). */
export interface AgentWidgetSpec {
  widgetId: string;
  type: string;
  title: string;
  request: {
    /**
     * 20260921-140000: a PLATFORM-BUILT widget (a catalog type whose options say
     * `built: 'platform'`) names the thing it is about instead of a query, because
     * Landfall builds it from its own records rather than from a telemetry read.
     * Mutually exclusive with `query` in practice: the platform branch never looks
     * at `query` and the query branch never looks at this.
     */
    subject?: { entityKey: string };
    query?: {
      source: string;
      operation: string;
      resource: string;
      /** Feature 20260904-130050: the provider params the agent read with, verbatim. */
      params?: Record<string, unknown>;
      connection?: string;
      account?: string;
    };
    transform: string;
    /** The widget's own default window (data-model.md TimeWindow). */
    window?: TimeWindow;
    /** A labeling hint (e.g. "Region") for split series. */
    groupBy?: string;
  };
  rationale?: string;
  provenance?: { resource: string };
}

export interface RunScopeForWidgets {
  resources?: string[];
  /** The run's capability catalog (source ↔ operations). When present, the pairing
   * is checked exactly like `query_metric`'s `inScope` guard (review finding 6). */
  capabilities?: Array<{
    source: string;
    operations: Array<{ operation: string }>;
    /** Which connection this capability is, when the catalog says. */
    connectionId?: string;
    /** Demo sandbox: this connection exists for this incident room only. */
    roomScoped?: boolean;
  }>;
}

export interface MappedWidget {
  ok: true;
  widgetId: string;
  type: WidgetType;
  transform: WidgetTransform;
  intent: WidgetIntent;
  scope: Scope;
  descriptor: DescriptorConfig;
  source: string;
  operation: string;
  resource: string;
  window?: TimeWindow;
  /**
   * 20260921-140000: present ONLY for a platform-built widget. Its presence is what
   * `WidgetBuildService` branches on to call a builder instead of the executor; the
   * `scope` above is empty for these, because there is no signed query to scope.
   */
  subject?: { kind: string; id: string; key: string };
}
export interface RejectedWidget {
  ok: false;
  widgetId: string;
  stage: 'scope';
  error: string;
}
export type WidgetMapping = MappedWidget | RejectedWidget;

function asTransform(t: string): WidgetTransform {
  return (WIDGET_TRANSFORMS as readonly string[]).includes(t) ? (t as WidgetTransform) : 'passthrough';
}

const MAX_PARAMS_BYTES = 8 * 1024;

/**
 * Map an agent widget request to engine inputs (feature 013 — dynamic, no fixed
 * catalog). The signed `scope` is narrowed to exactly this widget's single
 * (source, operation, resource) — which may be ANY discovered value, not a
 * compile-time enum entry. The descriptor is therefore all-zero: index 0 into each
 * single-element per-run scope array (the credential wall resolves indices against
 * the signed scope).
 *
 * Fail-closed rules (FR-010, review finding 6): a run scope that names resources
 * rejects a resource outside them; a run scope that names capabilities rejects a
 * source it does not list or an operation that source does not advertise. A type
 * outside the catalog's query-backed set, or an invalid window, is rejected too —
 * before any module is built.
 */
export function mapWidgetRequest(spec: AgentWidgetSpec, tenantId: string, runScope?: RunScopeForWidgets): WidgetMapping {
  const q = spec.request?.query ?? { source: '', operation: '', resource: '' };
  const { source, operation, resource } = q;
  const reject = (error: string): RejectedWidget => ({ ok: false, widgetId: spec.widgetId, stage: 'scope', error });

  // ---- platform-built widgets (20260921-140000, research R5a) ----------------
  //
  // A catalog type whose options say `built: 'platform'` is assembled by Landfall
  // from its OWN records (today: the architecture map), so it has no source, no
  // operation, no resource and no signed query, and every check below this block
  // would refuse it on the first line. It names a SUBJECT instead.
  //
  // This branch exists because there was otherwise no path at all by which such a
  // widget could reach a canvas: `add_widget` is the only agent entry point, it goes
  // through this function first, and `codeFinding` (the other non-query-backed type)
  // is not a precedent because nothing ever asks for one — it is synthesised as a
  // side effect of a finding that carries a code reference.
  if (isWidgetType(spec.type) && WIDGET_CATALOG[spec.type].options.built === 'platform') {
    const key = spec.request?.subject?.entityKey;
    if (!key) return reject(`widget type "${spec.type}" is built by Landfall and must name a subject (an entity key)`);
    const parsed = parseEntityKey(key);
    if (!parsed) return reject(`subject "${key}" is not a valid entity key (expected "kind:id")`);
    return {
      ok: true,
      widgetId: spec.widgetId,
      type: spec.type,
      transform: 'passthrough',
      intent: { kind: 'platform' } as unknown as WidgetIntent,
      // No signed query, so nothing to scope. The builder reads tenant-scoped records
      // through a store port; it never touches a credential or an external source.
      scope: { sources: [], operations: [], resources: [] } as unknown as Scope,
      descriptor: { sourceIndex: 0, operationIndex: 0, resourceIndex: 0 } as unknown as DescriptorConfig,
      source: 'landfall',
      operation: 'architecture-map',
      resource: key,
      subject: { kind: parsed.kind, id: parsed.id, key: entityKey(parsed) },
    };
  }

  if (!source || !operation || !resource) return reject('widget query must name a source, operation, and resource');
  if (runScope?.resources && !runScope.resources.includes(resource)) {
    return reject(`resource "${resource}" is outside the incident scope`);
  }
  if (runScope?.capabilities) {
    const caps = runScope.capabilities.filter((c) => c.source === source);
    if (!caps.length) return reject(`source "${source}" is not connected for this incident`);
    if (!caps.some((c) => c.operations.some((o) => o.operation === operation))) {
      return reject(`operation "${operation}" is not one "${source}" advertises`);
    }
  }
  if (!isWidgetType(spec.type)) return reject(`unknown widget type "${spec.type}"`);
  if (!queryBackedTypes().includes(spec.type)) return reject(`widget type "${spec.type}" cannot be backed by a query`);
  if (q.params !== undefined && (typeof q.params !== 'object' || q.params === null || Array.isArray(q.params))) {
    return reject('widget params must be an object');
  }
  if (q.params && Buffer.byteLength(JSON.stringify(q.params), 'utf8') > MAX_PARAMS_BYTES) return reject('widget params exceed 8 KB');
  let window: TimeWindow | undefined;
  if (spec.request.window !== undefined) {
    if (!isTimeWindow(spec.request.window)) return reject('widget window must be { lookback } or { from, to }');
    const parsed = parseWindow(spec.request.window);
    if ('error' in parsed) return reject(`widget window rejected: ${parsed.error}`);
    window = spec.request.window;
  }

  // Demo sandbox: a run that has room-scoped connections for this source (a demo
  // room's sandbox) builds widgets on THOSE and nothing else. The wall renders a
  // widget from its signed scope, with a connection id and no incident, so the
  // scope is the only place this can be held:
  //   - a connection the agent named that is not one of the room's is REJECTED
  //     (it would put the organization's real account on a demo wall);
  //   - with exactly one room connection and none named, that one is PINNED (the
  //     organization-level inference that would otherwise run at build time knows
  //     only organization-level connections);
  //   - with several and none named, the request is REJECTED rather than left
  //     unpinned for that inference to fill.
  // A run with no room-scoped connection, every real incident, is untouched.
  const roomConnections = [
    ...new Set(
      (runScope?.capabilities ?? [])
        .filter((c) => c.source === source && c.roomScoped === true && typeof c.connectionId === 'string' && c.connectionId.length > 0)
        .map((c) => c.connectionId as string),
    ),
  ];
  let pinned: string | undefined;
  if (roomConnections.length > 0) {
    if (q.connection) {
      if (!roomConnections.includes(q.connection)) {
        return reject(`connection "${q.connection}" is not this demo room's sandbox connection; a demo room charts its own sandbox only`);
      }
    } else if (roomConnections.length === 1) {
      pinned = roomConnections[0];
    } else {
      return reject(`this room has more than one sandbox connection for "${source}"; name one of: ${roomConnections.join(', ')}`);
    }
  }

  const type = spec.type;
  const transform = asTransform(spec.request.transform);
  const query = {
    ...(q.params ? { params: q.params } : {}),
    ...(q.account ? { account: q.account } : {}),
    ...(window ? { window } : {}),
    ...(spec.request.groupBy ? { groupBy: spec.request.groupBy } : {}),
  };
  return {
    ok: true,
    widgetId: spec.widgetId,
    type,
    transform,
    // `name` is what the template compiles under and what moduleId derives from:
    // the widget id, never the title (review finding 4).
    intent: { type, title: spec.title, question: spec.rationale ?? '', name: spec.widgetId },
    // per-run scope narrowed to this single (source, operation, resource) — any value.
    scope: {
      tenantId,
      sources: [source],
      operations: [operation],
      resources: [resource],
      ...(q.connection
        ? { connectionId: q.connection, connectionEvidence: 'named by the agent' }
        : pinned
          ? { connectionId: pinned, connectionEvidence: "the room's own sandbox connection" }
          : {}),
      ...(Object.keys(query).length ? { query } : {}),
    },
    // descriptor indexes into the single-element scope arrays above (all 0).
    descriptor: { sourceId: 0, operationId: 0, resourceId: 0, tenantId: 0 },
    source,
    operation,
    resource,
    ...(window ? { window } : {}),
  };
}
