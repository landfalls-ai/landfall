// selfmon-reconcile.service.ts — the retrospective safety net (US3 / FR-011, T044).
//
// The self-monitoring paradox: a system cannot record its own unavailability.
// While Landfall is down, SNS's delivery fails and NOTHING inside Landfall
// notices — and "no self-monitoring incidents this week" then reads identically
// to "everything was fine".
//
// This sweep closes that window RETROSPECTIVELY, once Landfall is back: every 15
// minutes it asks CloudWatch what it believes happened and diffs that against
// what Landfall actually recorded. A transition AWS knows about that we have no
// `selfmon.alert.raised` for becomes a `selfmon.gap.detected` entry — so the
// period is visibly UNRECORDED rather than visibly healthy.
//
// The REAL-TIME half deliberately lives OUTSIDE Landfall (research.md Decision
// 12.2): the email subscription on the alerts topic, and an SNS
// delivery-failure alarm that publishes to a SEPARATE topic with no HTTPS
// subscriber. Nothing inside a system can be the honest witness to that system's
// own death.
//
// Gated by `SELFMON_RECONCILE_ENABLED`, which is deliberately SEPARATE from
// `SELFMON_ENABLED`: the safety net should keep running even when ingest is
// temporarily switched off.

import { Inject, Injectable, Logger } from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';
import { ScheduledJobProvider, type ScheduledJob } from '@landfall/observability';
import { KV_STORE, type KeyValueStore } from '@landfall/kv';
import {
  CloudWatchClient,
  DescribeAlarmHistoryCommand,
} from '@aws-sdk/client-cloudwatch';
import { AppConfigService } from '@landfall/config';
import { Prisma, PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import { AuditService } from '@landfall/observability';
import {
  SELFMON_EVENT_TYPES,
  diffAlarmHistory,
  type AlarmHistoryTransition,
  type RecordedRaise,
  type SelfMonGapDetectedPayload,
} from '@landfall/self-monitoring';
import { SELF_MONITORING_ALARMS } from './alarm-allowlist';

/** How far back each sweep looks. AWS retains 2 weeks of alarm history. */
export const RECONCILE_WINDOW_MS = 24 * 60 * 60 * 1000;
/** The sweep interval, used to compute `sweepStale`. */
export const RECONCILE_INTERVAL_MS = 15 * 60 * 1000;

export interface AlarmCoverage {
  alarmName: string;
  environment: string;
  severity: string;
  lastAlertAt: string | null;
  openIncidentId: string | null;
}

@ScheduledJobProvider()
@Injectable()
export class SelfMonReconcileService implements ScheduledJob {
  // pluggable-core US2 (research R11): this service IS its scheduled job. The
  // registry discovers it, gates it on BACKGROUND_ROLES ownership, and runs it
  // under a distributed lock; the cron expression is unchanged from the @Cron
  // decorator it replaces.
  readonly name = 'selfmon-reconcile';
  readonly cron = CronExpression.EVERY_10_MINUTES;
  readonly ownedBy = 'sweeps' as const;
  run(): Promise<void> {
    return this.sweep();
  }

  private readonly logger = new Logger(SelfMonReconcileService.name);

  /**
   * The last sweep's stamp lives in Redis, written by whichever process runs
   * the sweep and read by whichever process answers `GET .../coverage`. In the
   * deployed stack those are DIFFERENT containers (the API runs with
   * `BACKGROUND_ROLES=none`, the worker owns `sweeps`), so an in-process field
   * here could never be observed by the API and the Incidents banner read
   * "sweep stale" permanently (2026-09-03 error sweep on dev). The stamp
   * expires after three intervals, so a worker that stops sweeping still shows
   * as stale, and a process that cannot reach Redis falls back to its own
   * in-memory copy (which resets on restart, the original US3 posture).
   *
   * Pluggable-core T045: the stamp is a plain get/set-with-TTL, so it goes
   * through the `KeyValueStore` port. The port's Redis implementation is
   * fail-open (a failed read resolves `null`, a failed write resolves and is
   * logged once per outage), which is exactly the "fall back to the local
   * copy" posture above — the previous private client's `enableOfflineQueue:
   * false` made a write during an outage fail instantly; the shared client
   * lets it wait out two bounded retries first, a difference of milliseconds.
   */
  private lastSweepAt: Date | null = null;
  private lastGapDetectedAt: Date | null = null;

  private client: CloudWatchClient | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly audit: AuditService,
    @Inject(KV_STORE) private readonly kv: KeyValueStore,
  ) {}

  async getLastSweepAt(): Promise<Date | null> {
    return (await this.readStamp()).lastSweepAt;
  }

  async getLastGapDetectedAt(): Promise<Date | null> {
    return (await this.readStamp()).lastGapDetectedAt;
  }

  /** `true` when no sweep has been recorded, or the last one ran more than 2 intervals ago. */
  async isSweepStale(now: number = Date.now()): Promise<boolean> {
    const last = (await this.readStamp()).lastSweepAt;
    return last === null || now - last.getTime() > 2 * RECONCILE_INTERVAL_MS;
  }

  private stampKey(): string {
    return `selfmon:sweep:${this.config.selfMonitoring.orgSlug || 'default'}`;
  }

  private async writeStamp(): Promise<void> {
    try {
      const body = JSON.stringify({ lastSweepAt: this.lastSweepAt?.toISOString() ?? null, lastGapDetectedAt: this.lastGapDetectedAt?.toISOString() ?? null });
      await this.kv.set(this.stampKey(), body, 3 * RECONCILE_INTERVAL_MS);
    } catch (error) {
      this.logger.warn(`self-monitoring sweep stamp not written: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async readStamp(): Promise<{ lastSweepAt: Date | null; lastGapDetectedAt: Date | null }> {
    const local = { lastSweepAt: this.lastSweepAt, lastGapDetectedAt: this.lastGapDetectedAt };
    try {
      const raw = await this.kv.get(this.stampKey());
      if (!raw) return local;
      const parsed = JSON.parse(raw) as { lastSweepAt?: string | null; lastGapDetectedAt?: string | null };
      const toDate = (v: string | null | undefined): Date | null => (v ? new Date(v) : null);
      return { lastSweepAt: toDate(parsed.lastSweepAt) ?? local.lastSweepAt, lastGapDetectedAt: toDate(parsed.lastGapDetectedAt) ?? local.lastGapDetectedAt };
    } catch (error) {
      this.logger.warn(`self-monitoring sweep stamp not read: ${error instanceof Error ? error.message : String(error)}`);
      return local;
    }
  }

  /**
   * Runs every 15 minutes.
   *
   * DOCUMENTED MULTI-REPLICA CAVEAT (plan.md Complexity Tracking, same posture as
   * `slo-evaluator.service.ts`): with N replicas, N sweeps run. `DescribeAlarmHistory`
   * is free and read-only so the cost is nil, and gap events de-duplicate on
   * (alarmKey, missedTransitionAt), so a duplicate sweep is harmless — it just
   * recomputes the same answer.
   */
  async sweep(): Promise<void> {
    // 20260825-service-extraction-roadmap US4: role-gated — an unset
    // BACKGROUND_ROLES means legacy (tick here exactly as before); 'none'
    // means the background-worker owns this sweep (spec FR-010/FR-011).
    // Ownership (BACKGROUND_ROLES) and the cross-process lock are enforced by
    // ScheduledJobRegistry (pluggable-core US2); this method itself is unguarded
    // so an operator can fire it through the registry or a test can call it.
    const selfmon = this.config.selfMonitoring;
    if (!selfmon.reconcileEnabled || selfmon.orgSlug === '') {
      return;
    }

    try {
      // A direct organization.findUnique matches zero rows under landfall_app's
      // FORCE ROW LEVEL SECURITY — same pre-tenant RLS chicken-and-egg
      // resolveTenantIdBySlug exists to solve (see selfmon.service.ts's
      // resolveOrg() for the full story of this bug, found live 2026-08-09).
      const orgId = await resolveTenantIdBySlug(this.prisma, selfmon.orgSlug);
      if (!orgId) {
        this.logger.warn(
          `self-monitoring org "${selfmon.orgSlug}" not found — sweep skipped`,
        );
        return;
      }
      const org = { id: orgId, slug: selfmon.orgSlug };

      const windowEnd = new Date();
      const windowStart = new Date(windowEnd.getTime() - RECONCILE_WINDOW_MS);

      const transitions = await this.describeTransitions(windowStart, windowEnd);
      const recorded = await this.loadRecordedRaises(org.id, windowStart);
      const gaps = diffAlarmHistory(transitions, recorded, { windowStart, windowEnd });

      for (const gap of gaps) {
        await this.recordGap(org.id, gap.alarmKey, gap.alarmName, gap.missedTransitionAt);
      }

      this.lastSweepAt = new Date();
      if (gaps.length > 0) {
        this.lastGapDetectedAt = this.lastSweepAt;
        this.logger.warn(
          `self-monitoring reconciliation found ${gaps.length} unrecorded alarm transition(s)`,
        );
      }
      await this.writeStamp();
    } catch (error) {
      // A failing sweep must NOT update `lastSweepAt` — leaving it stale is what
      // makes the failure visible through `GET .../coverage`.
      this.logger.warn(
        `self-monitoring reconciliation sweep failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /**
   * Asks CloudWatch for `→ ALARM` transitions on each allow-listed alarm.
   *
   * Both sides of the diff are keyed by ALARM NAME, not by the episode
   * `alarmKey`. `DescribeAlarmHistory` is queried BY name and does not return the
   * ARN, whereas a delivered notification's episode key IS the ARN — so keying
   * the diff on `alarmKey` would compare `landfall-dev-log-ingest-daily` against
   * `arn:aws:cloudwatch:…:alarm:landfall-dev-log-ingest-daily` and report a
   * fabricated gap on every single sweep. The name is unique per account+region,
   * which is exactly the scope this sweep operates in.
   */
  private async describeTransitions(
    windowStart: Date,
    windowEnd: Date,
  ): Promise<AlarmHistoryTransition[]> {
    const client = this.cloudwatch();
    const transitions: AlarmHistoryTransition[] = [];

    // T053 (Polish, feature 20260812-010632, incidental pitfall P6): each
    // allowlist entry already carries its own `environment` (`alarm-
    // allowlist.ts`) — it was read for display (`environment: entry.environment`
    // a few lines below in `coverage()`) but never used to SCOPE this sweep, so
    // e.g. `dev`'s app-instance role — correctly restricted to `landfall-dev-*`
    // by `iam.tf`'s `cloudwatch_alarms_read` policy — spent every 10-minute
    // sweep asking about `landfall-prod-log-ingest-daily` too, and getting a
    // correctly-refused `AccessDenied` every time. `DEPLOY_ENV` (Terraform's own
    // tier signal, `dev-service-login.module.ts`'s established precedent for
    // reading it) is unset outside AWS (local dev, CI, integration tests) — an
    // unset value must never be read as "no cross-environment noise exists",
    // so filtering is skipped entirely rather than guessed at in that case.
    const deployEnv = process.env.DEPLOY_ENV;
    const scoped =
      deployEnv !== undefined && deployEnv !== ''
        ? SELF_MONITORING_ALARMS.filter((entry) => entry.environment === deployEnv || entry.environment === 'all')
        : SELF_MONITORING_ALARMS;

    for (const entry of scoped) {
      // Budget notifications have no CloudWatch alarm to describe, so there is
      // nothing to reconcile them against.
      if (entry.match.startsWith('budget:')) {
        continue;
      }
      const response = await client.send(
        new DescribeAlarmHistoryCommand({
          AlarmName: entry.match,
          HistoryItemType: 'StateUpdate',
          StartDate: windowStart,
          EndDate: windowEnd,
          MaxRecords: 100,
        }),
      );

      for (const item of response.AlarmHistoryItems ?? []) {
        if (!item.Timestamp) {
          continue;
        }
        // `HistorySummary` reads e.g. "Alarm updated from OK to ALARM".
        if (!/to ALARM/i.test(item.HistorySummary ?? '')) {
          continue;
        }
        transitions.push({
          alarmName: entry.match,
          alarmKey: entry.match,
          transitionedAt: item.Timestamp.toISOString(),
        });
      }
    }

    return transitions;
  }

  /**
   * What Landfall actually recorded in the window, keyed by alarm NAME to match
   * `describeTransitions` (see its comment for why the ARN is not usable here).
   */
  private async loadRecordedRaises(
    tenantId: string,
    windowStart: Date,
  ): Promise<RecordedRaise[]> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.$queryRaw<Array<{ alarm_name: string | null; fired_at: string | null }>>(
        Prisma.sql`
          SELECT payload->>'alarmName' AS alarm_name,
                 payload->>'firedAt'   AS fired_at
          FROM timeline_events
          WHERE type = ${SELFMON_EVENT_TYPES.ALERT_RAISED}
            AND occurred_at > ${windowStart}
        `,
      ),
    );
    return rows
      .filter(
        (r): r is { alarm_name: string; fired_at: string } =>
          r.alarm_name !== null && r.fired_at !== null,
      )
      .map((r) => ({ alarmKey: r.alarm_name, firedAt: r.fired_at }));
  }

  /**
   * Records a gap, IDEMPOTENTLY on `(alarmKey, missedTransitionAt)`.
   *
   * Audit-only, deliberately: the sweep re-examines the same 24h window every
   * tick, so the same gap is re-derived up to 96 times a day. Opening an incident
   * for "we might have missed something" — repeatedly — would be exactly the
   * cry-wolf noise SC-006 forbids, and the gap's whole job is to make a window
   * DISCOVERABLE, which the audit trail plus `GET .../coverage` already do.
   */
  private async recordGap(
    tenantId: string,
    alarmKey: string,
    alarmName: string,
    missedTransitionAt: string,
  ): Promise<void> {
    const duplicates = await this.prisma.auditLogEntry.count({
      where: {
        tenantId,
        action: 'selfmon.gap.detected',
        AND: [
          { metadata: { path: ['alarmKey'], equals: alarmKey } },
          { metadata: { path: ['missedTransitionAt'], equals: missedTransitionAt } },
        ],
      },
    });
    if (duplicates > 0) {
      return;
    }

    const payload: SelfMonGapDetectedPayload = {
      alarmKey,
      alarmName,
      missedTransitionAt,
      detectedAt: new Date().toISOString(),
      source: 'cloudwatch:DescribeAlarmHistory',
      note:
        'Alarm transitioned to ALARM while Landfall had no record of receiving the notification.',
    };

    await this.audit.record({
      tenantId,
      actorType: 'system',
      actorId: 'selfmon-reconcile',
      action: 'selfmon.gap.detected',
      targetType: 'trigger',
      targetId: null,
      outcome: 'allowed',
      metadata: { ...payload },
    });
  }

  /** Per-alarm coverage rows for `GET .../coverage`. */
  async describeCoverage(tenantId: string): Promise<AlarmCoverage[]> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.$queryRaw<Array<{ alarm_key: string; last_alert_at: string | null }>>(
        Prisma.sql`
          SELECT payload->>'alarmKey' AS alarm_key,
                 MAX(payload->>'firedAt') AS last_alert_at
          FROM timeline_events
          WHERE type = ${SELFMON_EVENT_TYPES.ALERT_RAISED}
          GROUP BY payload->>'alarmKey'
        `,
      ),
    );
    const open = await withTenant(this.prisma, tenantId, (tx) =>
      tx.$queryRaw<Array<{ alarm_key: string; incident_id: string }>>(
        Prisma.sql`
          SELECT e.payload->>'alarmKey' AS alarm_key, i.id AS incident_id
          FROM timeline_events e
          JOIN incidents i ON i.id = e.incident_id
          WHERE e.type = ${SELFMON_EVENT_TYPES.MARKED}
            AND (i.status IS NULL OR i.status NOT IN ('resolved', 'closed', 'archived'))
          ORDER BY i.created_at DESC
        `,
      ),
    );

    const lastByKey = new Map(rows.map((r) => [r.alarm_key, r.last_alert_at]));
    const openByKey = new Map<string, string>();
    for (const row of open) {
      if (!openByKey.has(row.alarm_key)) {
        openByKey.set(row.alarm_key, row.incident_id);
      }
    }

    return SELF_MONITORING_ALARMS.map((entry) => {
      // A CloudWatch alarm's key is its ARN, which we only learn from a delivered
      // notification — so match on the ARN suffix as well as the literal name.
      const key =
        [...lastByKey.keys()].find(
          (k) => k === entry.match || k.endsWith(`:alarm:${entry.match}`),
        ) ??
        [...openByKey.keys()].find(
          (k) => k === entry.match || k.endsWith(`:alarm:${entry.match}`),
        ) ??
        entry.match;
      return {
        alarmName: entry.match,
        environment: entry.environment,
        severity: entry.severity,
        lastAlertAt: lastByKey.get(key) ?? null,
        openIncidentId: openByKey.get(key) ?? null,
      };
    });
  }

  /** Gap count in the last 24h, read from the audit trail. */
  async countGapsLast24h(tenantId: string): Promise<number> {
    const since = new Date(Date.now() - RECONCILE_WINDOW_MS);
    return this.prisma.auditLogEntry.count({
      where: { tenantId, action: 'selfmon.gap.detected', occurredAt: { gt: since } },
    });
  }

  private cloudwatch(): CloudWatchClient {
    if (!this.client) {
      // Credentials come from the instance role (035/039 pattern) — no static
      // keys. The scoped grant is `cloudwatch:DescribeAlarmHistory` +
      // `DescribeAlarms` on this environment's own alarms only.
      this.client = new CloudWatchClient({
        region: this.config.selfMonitoring.region,
      });
    }
    return this.client;
  }
}
