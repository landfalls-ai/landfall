import { Injectable, Logger } from '@nestjs/common';
import {
  TRIGGER_EVENT_TYPES,
  type ChangeDetectedPayload,
  type SignalThresholdCrossedPayload,
  type TimelineEvent,
} from '@landfall/contracts';
import type { EntityRef, LogEntry, RawResult, RawSeries } from '@landfall/signals';
import { entriesOf, seriesOf, shapeAdaptersFor } from '../../signals/shape-adapters';
import { SignalsService } from '../../signals/signals.service';
import { IncidentsService } from '../incidents.service';
import {
  monitoredForEntity,
  type MonitoredChangeSource,
  type MonitoredThreshold,
  type WatchWindow,
} from './watcher.types';

/** The actor a watcher-appended timeline event is attributed to. */
const WATCHER_ACTOR = 'signals';

/** The source every existing monitored row reads from when it names none. */
const DEFAULT_SOURCE = 'cloudwatch';

/** A single CloudWatch `GetMetricStatistics` datapoint (raw, un-normalized), for the structural fallback only. */
interface CwDatapoint {
  Average?: number;
  Maximum?: number;
  Minimum?: number;
}

/** A single CloudWatch Logs `FilterLogEvents` event (raw, un-normalized), for the structural fallback only. */
interface CwLogEvent {
  message?: string;
  timestamp?: number;
}

/** Summary of what one {@link WatcherService.evaluate} pass appended. */
export interface WatchOutcome {
  thresholdsCrossed: number;
  changesDetected: number;
  /** The timeline events appended this pass, in append order. */
  appended: TimelineEvent[];
}

/**
 * The read-only timeline watcher (feature 002, US5).
 *
 * Given an incident (its entity is resolved from the `incident.triggered`
 * event), a monitored threshold set, and a time window, it OBSERVES the incident
 * by reading the relevant provider signals through the read-only
 * {@link SignalsService} — never writing to any external system. When a metric
 * crosses a defined threshold it appends a `signal.threshold_crossed` timeline
 * event; when a correlated change (e.g. the seeded "14:32 deploy") is present in
 * the change log source it appends a `change.detected` event. Every appended
 * event carries `payload.provenance` linking it back to the exact
 * `{ source, operation, params }` it derived from (constitution IV — no
 * unsourced entries). Appends go through {@link IncidentsService.appendSystemEvent}
 * so the existing realtime fan-out delivers them to subscribers (FR-020/FR-021).
 */
@Injectable()
export class WatcherService {
  private readonly logger = new Logger(WatcherService.name);

  constructor(
    private readonly signals: SignalsService,
    private readonly incidents: IncidentsService,
  ) {}

  /**
   * Evaluate an incident's monitored signals over `window` and append a timeline
   * event for every threshold crossing / correlated change observed. Read-only:
   * it records observations, it does not act. Returns the appended events in
   * order (also delivered live over realtime by the append path).
   */
  async evaluate(
    slug: string,
    incidentId: string,
    window: WatchWindow,
    actorId: string = WATCHER_ACTOR,
  ): Promise<WatchOutcome> {
    // Resolve the tenant ctx + the entity the incident is about (from the
    // incident.triggered event). The signal reads run under this ctx.
    const { ctx, entity } = await this.signals.resolveContext(
      slug,
      incidentId,
      actorId,
    );

    const { thresholds, changeSources } = monitoredForEntity(entity);
    if (thresholds.length === 0 && changeSources.length === 0) {
      this.logger.debug(
        `No monitored signals for entity kind=${entity.kind}; nothing to watch`,
      );
      return { thresholdsCrossed: 0, changesDetected: 0, appended: [] };
    }

    // Start appending after the current tail so seq stays contiguous with the
    // trigger events already on the stream.
    let nextSeq = await this.nextSeq(slug, incidentId);
    const appended: TimelineEvent[] = [];
    let thresholdsCrossed = 0;
    let changesDetected = 0;

    // --- Threshold crossings (metric reads). ---
    for (const threshold of thresholds) {
      const event = await this.evaluateThreshold(
        slug,
        incidentId,
        entity,
        threshold,
        window,
        ctx,
        actorId,
        nextSeq,
      );
      if (event) {
        appended.push(event);
        nextSeq += 1;
        thresholdsCrossed += 1;
      }
    }

    // --- Correlated changes (log reads). ---
    for (const source of changeSources) {
      const event = await this.evaluateChange(
        slug,
        incidentId,
        entity,
        source,
        window,
        ctx,
        actorId,
        nextSeq,
      );
      if (event) {
        appended.push(event);
        nextSeq += 1;
        changesDetected += 1;
      }
    }

    return { thresholdsCrossed, changesDetected, appended };
  }

  /**
   * Read one monitored metric over the window via the read-only plugin (the
   * source's own native operation and params, `cloudwatch` by default), take the
   * crossing value from the source's `toSeries` view (the peak for `above`, the
   * trough for `below`), and append a `signal.threshold_crossed` event (with
   * provenance) if the threshold was crossed. Returns the appended event, or
   * `undefined` if not crossed / the read degraded. 20260906-204144-data-source-sdk
   * (research R3): the read stays on `invoke()`; only the parsing moved to the plugin,
   * with the old structural parse kept as the fallback when no adapter answers.
   */
  private async evaluateThreshold(
    slug: string,
    incidentId: string,
    entity: EntityRef,
    threshold: MonitoredThreshold,
    window: WatchWindow,
    ctx: { tenantId: string; actorId: string },
    actorId: string,
    seq: number,
  ): Promise<TimelineEvent | undefined> {
    const params: Record<string, unknown> = {
      Namespace: threshold.namespace,
      MetricName: threshold.metricName,
      Dimensions: threshold.dimensions,
      StartTime: window.from,
      EndTime: window.to,
      Period: 60,
      Statistics: ['Average', 'Maximum', 'Minimum'],
    };

    const source = threshold.source ?? DEFAULT_SOURCE;
    const result = await this.signals.invoke(
      source,
      'getMetricStatistics',
      params,
      ctx,
      incidentId,
    );
    if (result.partial) {
      // Graceful degradation: a missing/failed read is never a silent crossing.
      this.logger.debug(
        `Metric read degraded for ${threshold.metricName}: ${result.error ?? 'unknown'}`,
      );
      return undefined;
    }

    // Resolved for THIS room, as the read above was (demo sandbox, R2): a demo room's
    // adapter comes from its own sandbox connection, never the organization's.
    const series = seriesOf(await shapeAdaptersFor(this.signals, { ...ctx, incidentId }, source), result.raw);
    const crossingValue = series
      ? extremeOf(series, threshold.direction)
      : extractCrossingValue(result, threshold.direction);
    if (crossingValue === undefined || !crossed(crossingValue, threshold)) {
      return undefined;
    }

    const payload: SignalThresholdCrossedPayload = {
      metric: threshold.metric,
      entity: { kind: entity.kind, id: entity.id },
      value: crossingValue,
      threshold: threshold.threshold,
      direction: threshold.direction,
      window: { from: window.from, to: window.to },
      // Provenance: the exact source + query this crossing was derived from.
      provenance: {
        source: result.source,
        query: { operation: result.operation, ...result.params },
      },
    };

    return this.append(
      slug,
      incidentId,
      TRIGGER_EVENT_TYPES.SIGNAL_THRESHOLD_CROSSED,
      { ...payload },
      seq,
      actorId,
    );
  }

  /**
   * Scan a change log source over the window via the read-only logs plugin
   * (`cloudwatch` by default) and append a `change.detected` event (with
   * provenance) for the first matching line (e.g. the seeded deploy). Returns the
   * appended event, or `undefined` if no change line is present / the read
   * degraded. 20260906-204144-data-source-sdk: the line search runs over the
   * source's `toEntries` view, with the structural parse as the fallback.
   */
  private async evaluateChange(
    slug: string,
    incidentId: string,
    entity: EntityRef,
    source: MonitoredChangeSource,
    window: WatchWindow,
    ctx: { tenantId: string; actorId: string },
    actorId: string,
    seq: number,
  ): Promise<TimelineEvent | undefined> {
    const params: Record<string, unknown> = {
      logGroupName: source.logGroupName,
      startTime: window.startMs,
      endTime: window.endMs,
    };

    const sourceName = source.source ?? DEFAULT_SOURCE;
    const result = await this.signals.invoke(
      sourceName,
      'filterLogEvents',
      params,
      ctx,
      incidentId,
    );
    if (result.partial) {
      this.logger.debug(
        `Change read degraded for ${source.logGroupName}: ${result.error ?? 'unknown'}`,
      );
      return undefined;
    }

    const entries = entriesOf(await shapeAdaptersFor(this.signals, { ...ctx, incidentId }, sourceName), result.raw);
    const match = entries
      ? findChangeEntry(entries, source.matches)
      : findChangeLine(result, source.matches);
    if (!match) {
      return undefined;
    }

    const payload: ChangeDetectedPayload = {
      changeType: source.changeType,
      at: match.at ?? window.from,
      entity: { kind: entity.kind, id: entity.id },
      summary: match.line ?? `${source.changeType} change detected`,
      provenance: { source: result.source },
    };

    return this.append(
      slug,
      incidentId,
      TRIGGER_EVENT_TYPES.CHANGE_DETECTED,
      { ...payload },
      seq,
      actorId,
    );
  }

  /** Append a system-actor timeline event (realtime fan-out happens on append). */
  private append(
    slug: string,
    incidentId: string,
    type: string,
    payload: Record<string, unknown>,
    expectedSeq: number,
    actorId: string,
  ): Promise<TimelineEvent> {
    return this.incidents.appendSystemEvent(
      slug,
      incidentId,
      { type, expectedSeq, payload },
      actorId,
    );
  }

  /** The next free seq on the incident stream (tail + 1). */
  private async nextSeq(slug: string, incidentId: string): Promise<number> {
    const timeline = await this.incidents.getTimeline(slug, incidentId);
    const tail = timeline.reduce(
      (max, event) => Math.max(max, event.seq ?? -1),
      -1,
    );
    return tail + 1;
  }
}

/**
 * The crossing candidate over the source's shaped series: the peak of every point for
 * an `above` threshold, the trough for a `below` one. `undefined` with no points.
 */
function extremeOf(
  series: RawSeries[],
  direction: 'above' | 'below',
): number | undefined {
  const values = series.flatMap((s) => s.points.map((p) => p.v)).filter((v) => Number.isFinite(v));
  if (values.length === 0) {
    return undefined;
  }
  return direction === 'above' ? Math.max(...values) : Math.min(...values);
}

/**
 * Structural fallback when the source offered no `toSeries`: the crossing candidate
 * from a raw CloudWatch statistics answer, the peak (`Maximum`) for an `above`
 * threshold, the trough (`Minimum`) for a `below` one, falling back to `Average`.
 * Returns `undefined` when there are no datapoints.
 */
function extractCrossingValue(
  result: RawResult,
  direction: 'above' | 'below',
): number | undefined {
  const datapoints = (result.raw as { Datapoints?: CwDatapoint[] } | undefined)?.Datapoints ?? []; // vendor-fallback: only reached when the source has no shape adapter.
  const values = datapoints
    .map((d) =>
      direction === 'above'
        ? (d.Maximum ?? d.Average)
        : (d.Minimum ?? d.Average),
    )
    .filter((v): v is number => typeof v === 'number');
  if (values.length === 0) {
    return undefined;
  }
  return direction === 'above' ? Math.max(...values) : Math.min(...values);
}

/** Whether `value` crosses the threshold in the configured direction. */
function crossed(value: number, threshold: MonitoredThreshold): boolean {
  return threshold.direction === 'above'
    ? value > threshold.threshold
    : value < threshold.threshold;
}

/** A matched change line: when it happened (if known) and what it said. */
interface ChangeMatch {
  at?: string;
  line?: string;
}

function matchesAny(line: string, needles: string[]): boolean {
  const lower = line.toLowerCase();
  return needles.some((needle) => lower.includes(needle));
}

/** The first shaped log entry whose line contains any match substring. */
function findChangeEntry(
  entries: LogEntry[],
  matches: string[],
): ChangeMatch | undefined {
  const needles = matches.map((m) => m.toLowerCase());
  const entry = entries.find((e) => matchesAny(e.line, needles));
  return entry ? { at: entry.t, line: entry.line } : undefined;
}

/** Structural fallback: the first raw `events[]` item whose message contains any match substring. */
function findChangeLine(
  result: RawResult,
  matches: string[],
): ChangeMatch | undefined {
  const raw = result.raw as { events?: CwLogEvent[] } | undefined;
  const events = raw?.events ?? [];
  const needles = matches.map((m) => m.toLowerCase());
  const event = events.find((e) => matchesAny(e.message ?? '', needles));
  if (!event) {
    return undefined;
  }
  return {
    ...(typeof event.timestamp === 'number' ? { at: new Date(event.timestamp).toISOString() } : {}),
    ...(event.message !== undefined ? { line: event.message } : {}),
  };
}
