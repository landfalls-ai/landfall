// widget-detail.ts — specs/20260921-092354-widget-menu-info-view (research R4,
// data-model §1). A pure fold from one widget's `agent.widget.*` timeline events
// to the `WidgetDetail` read projection. No DI, no engine, no rendering: the
// caller reads the timeline (RLS-scoped) and hands the rows here.
//
// What each event carries is decided by `widget-build.service.ts`:
//   requested → widgetType, title, rationale, window?, groupBy?
//   validated → moduleId, sha256, type, build.scope (the signed query), window?, entity?
//   executed  → status, fetchedAt, window?, provenance
//   failed    → stage, error
// Only the FIRST `executed` is the widget's first render (a later re-upsert
// appends another `validated`+`executed`; the panel's Freshness section reads
// the live batched result for the latest one). The LATEST `failed` wins.
import { EntityRefSchema, type EntityRef, type WidgetDetail, type WidgetExecutorKind } from '@landfall/contracts';
import { WIDGET_TYPES, type WidgetType } from '@landfall/widget-catalog';

export const DETAIL_EVENT_TYPES = ['agent.widget.requested', 'agent.widget.validated', 'agent.widget.executed', 'agent.widget.failed'] as const;

/** The slice of `TimelineEvent` the fold reads (`type` is optional on the DTO). */
export interface DetailEvent {
  seq?: number;
  type?: string;
  occurredAt?: string | Date;
  payload?: Record<string, unknown> | null;
}

type Rec = Record<string, unknown>;

const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const nonEmpty = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);
const isWidgetType = (v: unknown): v is WidgetType => typeof v === 'string' && (WIDGET_TYPES as readonly string[]).includes(v);

function toIso(v: string | Date | undefined): string | undefined {
  if (v === undefined) return undefined;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? undefined : v.toISOString();
  return v;
}

/** `{lookback}` or `{from,to}` as the build service records it; anything else is dropped. */
function asWindow(v: unknown): WidgetDetail['window'] | undefined {
  if (!isRec(v)) return undefined;
  if (typeof v.lookback === 'string') return { lookback: v.lookback };
  if (typeof v.from === 'string' && typeof v.to === 'string') return { from: v.from, to: v.to };
  return undefined;
}

/** The signed scope (`widget-request.ts` mapWidgetRequest) → the panel's query. */
function queryFromScope(scope: unknown): WidgetDetail['query'] | undefined {
  if (!isRec(scope)) return undefined;
  const first = (arr: unknown): string | undefined => (Array.isArray(arr) ? str(arr[0]) : undefined);
  const source = first(scope.sources);
  const operation = first(scope.operations);
  const resource = first(scope.resources);
  if (source === undefined || operation === undefined || resource === undefined) return undefined;
  const q = isRec(scope.query) ? scope.query : {};
  const window = asWindow(q.window);
  return {
    source,
    operation,
    resource,
    ...(isRec(q.params) ? { params: q.params } : {}),
    ...(nonEmpty(scope.connectionId) ? { connection: scope.connectionId as string } : {}),
    ...(nonEmpty(q.account) ? { account: q.account as string } : {}),
    ...(window ? { window } : {}),
    ...(nonEmpty(q.groupBy) ? { groupBy: q.groupBy as string } : {}),
  };
}

/** 20260921-112107: the entity `WidgetBuildService` derived at build; dropped when it fails the strict schema. */
function asEntity(v: unknown): EntityRef | undefined {
  const parsed = EntityRefSchema.safeParse(v);
  return parsed.success ? parsed.data : undefined;
}

function firstRenderFrom(p: Rec): WidgetDetail['firstRender'] | undefined {
  const status = p.status;
  if (status !== 'rendered' && status !== 'no-data' && status !== 'failed') return undefined;
  const fetchedAt = str(p.fetchedAt);
  if (!fetchedAt) return undefined;
  const w = isRec(p.window) && typeof p.window.from === 'string' && typeof p.window.to === 'string' ? { from: p.window.from, to: p.window.to } : undefined;
  return {
    status,
    fetchedAt,
    ...(w ? { window: w } : {}),
    ...(isRec(p.provenance) ? { provenance: p.provenance } : {}),
  };
}

/**
 * Fold the events that name `widgetId` into its detail. Returns null when no
 * event names it (the route's 404). Events are folded in the order given, which
 * the timeline read returns by seq.
 */
export function foldWidgetDetail(events: DetailEvent[], widgetId: string, executorKind: WidgetExecutorKind): WidgetDetail | null {
  let seen = false;
  let title: string | undefined;
  let requestedType: WidgetType | undefined;
  let validatedType: WidgetType | undefined;
  let rationale: string | undefined;
  let query: WidgetDetail['query'] | undefined;
  let window: WidgetDetail['window'] | undefined;
  let moduleId: string | undefined;
  let sha256: string | undefined;
  let entity: EntityRef | undefined;
  const seqs: WidgetDetail['seqs'] = {};
  let requestedAt: string | undefined;
  let validatedAt: string | undefined;
  let executedAt: string | undefined;
  let firstRender: WidgetDetail['firstRender'] | undefined;
  let sawExecuted = false;
  let failure: WidgetDetail['failure'] | undefined;

  for (const e of events) {
    const p = e.payload;
    if (!isRec(p) || p.widgetId !== widgetId) continue;
    if (!e.type || !(DETAIL_EVENT_TYPES as readonly string[]).includes(e.type)) continue;
    seen = true;
    const at = toIso(e.occurredAt);
    switch (e.type) {
      case 'agent.widget.requested': {
        title = str(p.title) ?? title;
        if (isWidgetType(p.widgetType)) requestedType = p.widgetType;
        rationale = nonEmpty(p.rationale) ?? rationale;
        window = asWindow(p.window) ?? window;
        if (typeof e.seq === 'number') seqs.requested = e.seq;
        requestedAt = at ?? requestedAt;
        break;
      }
      case 'agent.widget.validated': {
        moduleId = str(p.moduleId) ?? moduleId;
        sha256 = str(p.sha256) ?? sha256;
        if (isWidgetType(p.type)) validatedType = p.type;
        const build = isRec(p.build) ? p.build : undefined;
        query = queryFromScope(build?.scope) ?? query;
        window = asWindow(p.window) ?? window;
        entity = asEntity(p.entity) ?? entity;
        if (typeof e.seq === 'number') seqs.validated = e.seq;
        validatedAt = at ?? validatedAt;
        break;
      }
      case 'agent.widget.executed': {
        // Only the FIRST executed event is the widget's first render, even when
        // its payload cannot be folded (a later one must not stand in for it).
        if (!sawExecuted) {
          sawExecuted = true;
          firstRender = firstRenderFrom(p);
          if (typeof e.seq === 'number') seqs.executed = e.seq;
          executedAt = at ?? executedAt;
        }
        break;
      }
      case 'agent.widget.failed': {
        const stage = str(p.stage);
        const error = str(p.error);
        if (stage !== undefined && error !== undefined) failure = { stage, error };
        if (typeof e.seq === 'number') seqs.failed = e.seq;
        break;
      }
    }
  }
  if (!seen) return null;

  const type = validatedType ?? requestedType;
  if (!type) return null;
  return {
    widgetId,
    type,
    title: title ?? widgetId,
    ...(rationale ? { rationale } : {}),
    ...(query ? { query } : {}),
    ...(window ? { window } : {}),
    ...(moduleId ? { moduleId } : {}),
    ...(sha256 ? { sha256 } : {}),
    ...(entity ? { entity } : {}),
    executor: { kind: executorKind },
    seqs,
    ...(requestedAt ? { requestedAt } : {}),
    ...(validatedAt ? { validatedAt } : {}),
    ...(executedAt ? { executedAt } : {}),
    ...(firstRender ? { firstRender } : {}),
    ...(failure ? { failure } : {}),
  };
}
