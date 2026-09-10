// selfmon.service.ts — turning a VERIFIED alarm notification into an incident
// (feature 040, T025 + T037-T040).
//
// Everything reaching this service has already passed `SnsSignatureGuard`: the
// message is proven to have been published by AWS SNS on OUR pinned topic. What
// remains is the incident semantics — FR-006 replay, FR-003/FR-013 episodes,
// FR-012's circuit breaker, FR-014's allow-list, FR-001/FR-002 seeding, and
// FR-004's refusal to auto-close anything.
//
// It reuses feature 002's pipeline VERBATIM: `IncidentsService.create()` →
// `incident.triggered` (seq 0) → `severity.proposed` (seq 1). A self-monitoring
// incident is an ORDINARY incident; the only thing distinguishing it is a
// `selfmon.marked` event on its timeline (data-model.md §1).

import { Injectable, Logger, Optional } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import {
  Prisma,
  PrismaService,
  resolveTenantIdBySlug,
  withTenant,
  type DbClient,
} from '@landfall/persistence';
import { AuditService, tracedFetch } from '@landfall/observability';
import {
  TRIGGER_EVENT_TYPES,
  type IncidentTriggeredPayload,
  type SeverityProposedPayload,
} from '@landfall/contracts';
import {
  SELFMON_EVENT_TYPES,
  matchAllowedAlarm,
  normalizeAlertMessage,
  routeEpisode,
  validateAwsSnsUrl,
  type AllowedAlarm,
  type NormalizedAlert,
  type SelfMonAlertRaisedPayload,
  type SelfMonAlertRecoveredPayload,
  type SelfMonMarkedPayload,
  type SnsEnvelope,
} from '@landfall/self-monitoring';
import { IncidentsService } from '../incidents/incidents.service';
import { SELF_MONITORING_ALARMS } from './alarm-allowlist';
// specs/20260910-222116-maintenance-suppression-windows (epic #201, M3, senior design review):
// SelfMonService creates incidents DIRECTLY via IncidentsService.create() — it never goes through
// TriggersService.ingest() at all, so it needs its own MaintenanceWindowsService injection to get
// the same suppression coverage every other automated source gets (research.md R2b).
import { MaintenanceWindowsService } from '../maintenance-windows/maintenance-windows.service';

/** The status values that mean "this episode is over" (data-model.md §4.2). */
const CLOSED_STATUSES = ['resolved', 'closed', 'archived'];

/** The response bodies of contracts/sns-ingest.md §7. */
export type IngestOutcome =
  | { status: 'created'; incidentId: string; workspaceUrl: string; httpStatus: 201 }
  | { status: 'appended'; incidentId: string; httpStatus: 200 }
  | { status: 'recovered'; incidentId: string; httpStatus: 200 }
  | { status: 'duplicate'; httpStatus: 200 }
  | { status: 'ignored'; httpStatus: 200 }
  | { status: 'throttled'; incidentId: string; httpStatus: 200 }
  | { status: 'confirmed'; httpStatus: 200 }
  // specs/20260910-222116-maintenance-suppression-windows (epic #201, M3): an active maintenance
  // window matched this alarm's scope — no incident opened.
  | { status: 'suppressed'; httpStatus: 200 };

interface OrgRef {
  id: string;
  slug: string;
}

interface EpisodeLookup {
  /** The newest OPEN incident for this alarmKey, if any. */
  openIncidentId: string | null;
  /** The newest incident for this alarmKey regardless of status. */
  newestIncidentId: string | null;
  /** New incidents created for this alarmKey in the rolling 24h window. */
  incidentsInWindow: number;
}

@Injectable()
export class SelfMonService {
  private readonly logger = new Logger(SelfMonService.name);

  /**
   * Per-alarmKey in-process serialization.
   *
   * The database-level `pg_advisory_xact_lock` below covers the DECISION reads
   * across replicas, but the writes necessarily happen in `IncidentsService`'s
   * own transactions (feature 002's pipeline is reused verbatim, per T038, and
   * Prisma will not nest `$transaction`). This mutex closes the gap WITHIN a
   * replica, which is the realistic case — dev and prod each run a single
   * core-api container (035 Decision 1).
   *
   * RESIDUAL, stated rather than hidden: with N>1 replicas AND two notifications
   * bearing DIFFERENT MessageIds for the SAME alarm arriving in the same instant,
   * two incidents could be created. That requires an alarm to change state twice
   * simultaneously; every allow-listed alarm has `period = 86400,
   * evaluation_periods = 1` and can change state at most once per day. FR-012's
   * circuit breaker bounds the damage regardless. Same posture as
   * `slo-evaluator.service.ts`'s documented multi-replica caveat.
   */
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly incidents: IncidentsService,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
    // specs/20260910-222116-maintenance-suppression-windows (epic #201, M3). Optional for the
    // same reason `TriggersService`'s own `maintenanceWindows` dependency is — a spec file
    // constructing this class positionally keeps compiling, and an unwired instance simply never
    // suppresses (fail-open on the FEATURE, not on a security check).
    @Optional() private readonly maintenanceWindows?: MaintenanceWindowsService,
  ) {}

  /** Routes a verified envelope by type. */
  async handle(envelope: SnsEnvelope): Promise<IngestOutcome> {
    switch (envelope.Type) {
      case 'SubscriptionConfirmation':
        return this.confirmSubscription(envelope);
      case 'UnsubscribeConfirmation':
        return this.recordUnsubscribe(envelope);
      default:
        return this.handleNotification(envelope);
    }
  }

  // --- US2: the subscription handshake (T025, contracts §8) ------------------

  /**
   * Auto-confirms a subscription — but ONLY on a signature-verified message for
   * the pinned topic whose `SubscribeURL` passes the SAME anchored host check as
   * `SigningCertURL`. An unchecked `SubscribeURL` is a second SSRF primitive:
   * the endpoint would be issuing an arbitrary outbound GET because an anonymous
   * caller told it to.
   */
  private async confirmSubscription(
    envelope: Extract<SnsEnvelope, { Type: 'SubscriptionConfirmation' }>,
  ): Promise<IngestOutcome> {
    const selfmon = this.config.selfMonitoring;
    const checked = validateAwsSnsUrl(envelope.SubscribeURL, selfmon.region, false);
    if (!checked.ok) {
      // Individually audited by the caller's rejection path — this throws so the
      // controller returns the uniform 401 with no outbound request made.
      throw new SubscribeUrlRejected(checked.reason);
    }

    let httpStatus: number | 'error' = 'error';
    try {
      const response = await tracedFetch(checked.url.toString(), {
        signal: AbortSignal.timeout(5_000),
        redirect: 'error',
      });
      httpStatus = response.status;
    } catch (error) {
      this.logger.warn(
        `SNS subscription confirmation GET failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      // No retry loop. SNS re-sends the confirmation on its own schedule, and a
      // self-driven retry here would be an unauthenticated caller's amplifier.
      throw new SubscribeUrlRejected('confirm_request_failed');
    }

    await this.audit.record({
      tenantId: null,
      actorType: 'system',
      actorId: 'selfmon-ingest',
      action: 'selfmon.subscription.confirmed',
      targetType: 'trigger',
      targetId: null,
      outcome: 'allowed',
      metadata: {
        topicArn: envelope.TopicArn,
        httpStatus,
        messageId: envelope.MessageId,
      },
    });

    return { status: 'confirmed', httpStatus: 200 };
  }

  /**
   * An `UnsubscribeConfirmation` is LOGGED AND AUDITED, NEVER ACTED ON.
   * Landfall must not be able to talk itself out of its own alert subscription.
   */
  private async recordUnsubscribe(
    envelope: Extract<SnsEnvelope, { Type: 'UnsubscribeConfirmation' }>,
  ): Promise<IngestOutcome> {
    this.logger.warn(
      `received an UnsubscribeConfirmation for ${envelope.TopicArn} — recorded, NOT acted on`,
    );
    await this.audit.record({
      tenantId: null,
      actorType: 'system',
      actorId: 'selfmon-ingest',
      action: 'selfmon.unsubscribe.received',
      targetType: 'trigger',
      targetId: null,
      outcome: 'denied',
      metadata: { topicArn: envelope.TopicArn, messageId: envelope.MessageId },
    });
    return { status: 'ignored', httpStatus: 200 };
  }

  // --- US1: an alarm becomes an incident (T037-T040) -------------------------

  private async handleNotification(
    envelope: Extract<SnsEnvelope, { Type: 'Notification' }>,
  ): Promise<IngestOutcome> {
    const org = await this.resolveOrg();
    const normalized = normalizeAlertMessage(envelope.Message, envelope.Subject);

    if (normalized.kind === 'ignore') {
      // NOT silent: a verified alert we do not model still leaves a trace, so a
      // new alarm's existence stays discoverable (FR-014).
      await this.auditAlert(org, 'selfmon.alert.ignored', 'allowed', {
        reason: normalized.reason,
        alarmName: normalized.alarmName,
        messageId: envelope.MessageId,
      });
      return { status: 'ignored', httpStatus: 200 };
    }

    // Step 11 — the allow-list (FR-014). Default-deny: anything not enumerated
    // is recorded and dropped with a 200.
    const entry = matchAllowedAlarm(normalized.alarmName, SELF_MONITORING_ALARMS);
    if (!entry) {
      await this.auditAlert(org, 'selfmon.alert.ignored', 'allowed', {
        reason: 'not_allowlisted',
        alarmName: normalized.alarmName,
        alarmKey: normalized.alarmKey,
        messageId: envelope.MessageId,
      });
      return { status: 'ignored', httpStatus: 200 };
    }

    return this.withAlarmLock(normalized.alarmKey, () =>
      this.processAlert(org, envelope, normalized, entry),
    );
  }

  private async processAlert(
    org: OrgRef,
    envelope: Extract<SnsEnvelope, { Type: 'Notification' }>,
    normalized: Exclude<NormalizedAlert, { kind: 'ignore' }>,
    entry: AllowedAlarm,
  ): Promise<IngestOutcome> {
    // Steps 10 + 12 + the episode lookup, all inside ONE transaction holding the
    // advisory lock, so the decision is taken against a consistent snapshot.
    const decision = await withTenant(this.prisma, org.id, async (tx) => {
      // Transaction-scoped: releases on commit OR rollback with no cleanup path,
      // needs no table and no Redis, and serializes only same-alarm deliveries.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${normalized.alarmKey}))`;

      if (await this.isReplay(tx, envelope.MessageId)) {
        return { replay: true as const };
      }
      return {
        replay: false as const,
        episode: await this.lookupEpisode(tx, normalized.alarmKey),
      };
    });

    // FR-006: a replayed delivery is a 200, NEVER a non-2xx. A non-2xx makes SNS
    // retry, which would turn one duplicate into a retry storm.
    if (decision.replay) {
      return { status: 'duplicate', httpStatus: 200 };
    }

    const { episode } = decision;
    const action = routeEpisode({
      alert: normalized.kind,
      hasOpenEpisode: episode.openIncidentId !== null,
      incidentsInWindow: episode.incidentsInWindow,
      maxIncidentsPerDay: this.config.selfMonitoring.maxIncidentsPerDay,
      hasAnyIncident: episode.newestIncidentId !== null,
    });

    switch (action.kind) {
      case 'create':
        return this.createIncident(org, envelope, normalized, entry);

      case 'append_raise': {
        const incidentId = episode.openIncidentId as string;
        await this.appendRaise(org, incidentId, envelope, normalized, entry, true);
        await this.auditAlert(org, 'selfmon.incident.appended', 'allowed', {
          incidentId,
          alarmKey: normalized.alarmKey,
          repeat: true,
        });
        return { status: 'appended', incidentId, httpStatus: 200 };
      }

      case 'append_recover': {
        const incidentId = episode.openIncidentId as string;
        await this.appendRecover(org, incidentId, envelope, normalized);
        await this.auditAlert(org, 'selfmon.incident.appended', 'allowed', {
          incidentId,
          alarmKey: normalized.alarmKey,
          recovery: true,
        });
        return { status: 'recovered', incidentId, httpStatus: 200 };
      }

      case 'circuit_breaker': {
        const incidentId = episode.newestIncidentId as string;
        // Still RECORDED, just not as a new room. Dropping it silently would be
        // worse than the noise the breaker exists to prevent.
        await this.appendRaise(org, incidentId, envelope, normalized, entry, true);
        await this.auditAlert(org, 'selfmon.circuit_breaker.tripped', 'denied', {
          incidentId,
          alarmKey: normalized.alarmKey,
          incidentsInWindow: episode.incidentsInWindow,
          max: this.config.selfMonitoring.maxIncidentsPerDay,
        });
        this.logger.warn(
          `selfmon circuit breaker tripped for ${normalized.alarmKey} — appended to ${incidentId}`,
        );
        return { status: 'throttled', incidentId, httpStatus: 200 };
      }

      case 'noop':
      default:
        // An OK for an alarm with no open episode: nothing to recover.
        await this.auditAlert(org, 'selfmon.alert.ignored', 'allowed', {
          reason: 'no_open_episode',
          alarmKey: normalized.alarmKey,
          messageId: envelope.MessageId,
        });
        return { status: 'ignored', httpStatus: 200 };
    }
  }

  /** FR-001/FR-002/FR-015 — feature 002's pipeline, plus the two 040 markers.
   *
   * M3 (senior design review, specs/20260910-222116-maintenance-suppression-windows): this method
   * — and ONLY this method, not `appendRaise`/`appendRecover`/`circuit_breaker`'s callers above,
   * which all append to an incident that is ALREADY open (FR-008's last sentence exempts an
   * already-open incident's own follow-ups) — is the one place `SelfMonService` opens a brand-new
   * incident. It does so by calling `IncidentsService.create()` DIRECTLY, never through
   * `TriggersService.ingest()`, so it needs the identical suppression check wired in separately.
   */
  private async createIncident(
    org: OrgRef,
    envelope: Extract<SnsEnvelope, { Type: 'Notification' }>,
    normalized: Exclude<NormalizedAlert, { kind: 'ignore' }>,
    entry: AllowedAlarm,
  ): Promise<IngestOutcome> {
    const actorId = 'selfmon';
    const source = 'cloudwatch';
    const entityId = `landfall-${entry.environment}`;

    if (this.maintenanceWindows) {
      const matched = await this.maintenanceWindows.isSuppressed(org.id, { source, entityId });
      if (matched.length > 0) {
        // `MaintenanceWindowsService.recordSuppressed` already writes the `trigger.suppressed`
        // audit row — nothing further to audit here.
        await this.maintenanceWindows.recordSuppressed(org.id, matched, {
          source,
          entityKind: 'service',
          entityId,
          rawSummary: normalized.reason ?? normalized.alarmName,
          occurredAt: new Date().toISOString(),
        });
        this.logger.debug(`selfmon alarm ${normalized.alarmKey} suppressed by an active maintenance window`);
        return { status: 'suppressed', httpStatus: 200 };
      }
    }

    const incident = await this.incidents.create(org.slug, actorId, undefined, 'trigger');

    // seq 0 — `incident.triggered`, byte-identical in shape to feature 002's,
    // with the new `ingest: 'sns'` discriminator. This is the event the
    // projection now folds `title`/`status` from (T006a).
    const triggered: IncidentTriggeredPayload = {
      source: 'cloudwatch',
      title: this.buildTitle(normalized, entry),
      entity: { kind: 'service', id: `landfall-${entry.environment}` },
      rawSummary: normalized.reason ?? normalized.alarmName,
      ingest: 'sns',
    };
    await this.incidents.appendSystemEvent(
      org.slug,
      incident.id,
      { type: TRIGGER_EVENT_TYPES.INCIDENT_TRIGGERED, expectedSeq: 0, payload: { ...triggered } },
      actorId,
    );

    // seq 1 — `severity.proposed`. A PROPOSAL, deliberately: the projection does
    // not promote it to `severity` (Principle V). `basis` names the allow-list
    // entry as its provenance, so the number is traceable to a decision someone
    // wrote down rather than to a heuristic.
    const severity: SeverityProposedPayload = {
      severity: entry.severity,
      basis: `self-monitoring allow-list entry for ${entry.match}`,
    };
    await this.incidents.appendSystemEvent(
      org.slug,
      incident.id,
      { type: TRIGGER_EVENT_TYPES.SEVERITY_PROPOSED, expectedSeq: 1, payload: { ...severity } },
      actorId,
    );

    // seq 2 — the marker the episode lookup queries.
    const marked: SelfMonMarkedPayload = {
      selfMonitoring: true,
      alarmKey: normalized.alarmKey,
      alarmName: normalized.alarmName,
      environment: entry.environment,
      snsTopicArn: envelope.TopicArn,
    };
    await this.incidents.appendSystemEvent(
      org.slug,
      incident.id,
      { type: SELFMON_EVENT_TYPES.MARKED, expectedSeq: 2, payload: { ...marked } },
      actorId,
    );

    // seq 3 — the alert itself, carrying everything FR-002/SC-002 require.
    await this.appendRaise(org, incident.id, envelope, normalized, entry, false, 3);

    await this.auditAlert(org, 'selfmon.incident.created', 'allowed', {
      incidentId: incident.id,
      alarmKey: normalized.alarmKey,
      alarmName: normalized.alarmName,
      environment: entry.environment,
      messageId: envelope.MessageId,
    });

    return {
      status: 'created',
      incidentId: incident.id,
      workspaceUrl: `${this.config.webBaseUrl}/o/${org.slug}/incidents/${incident.id}`,
      httpStatus: 201,
    };
  }

  /** Appends `selfmon.alert.raised` (FR-003 repeat included). */
  private async appendRaise(
    org: OrgRef,
    incidentId: string,
    envelope: Extract<SnsEnvelope, { Type: 'Notification' }>,
    normalized: Exclude<NormalizedAlert, { kind: 'ignore' }>,
    entry: AllowedAlarm,
    repeat: boolean,
    knownSeq?: number,
  ): Promise<void> {
    if (normalized.kind !== 'raise') {
      return;
    }
    const payload: SelfMonAlertRaisedPayload = {
      alarmKey: normalized.alarmKey,
      alarmName: normalized.alarmName,
      environment: entry.environment,
      state: 'ALARM',
      previousState: normalized.previousState,
      shape: normalized.shape,
      metric: normalized.metric,
      namespace: normalized.namespace,
      statistic: normalized.statistic,
      comparisonOperator: normalized.comparisonOperator,
      threshold: normalized.threshold,
      period: normalized.period,
      dimensions: normalized.dimensions,
      reason: normalized.reason,
      subject: normalized.subject,
      rawMessage: normalized.rawMessage,
      firedAt: normalized.firedAt,
      region: normalized.region,
      snsMessageId: envelope.MessageId,
      repeat,
    };
    await this.appendAtNextSeq(
      org,
      incidentId,
      SELFMON_EVENT_TYPES.ALERT_RAISED,
      payload as unknown as Record<string, unknown>,
      knownSeq,
    );
  }

  /**
   * Appends `selfmon.alert.recovered` — and DELIBERATELY NOT `status.changed`.
   *
   * FR-004 / Principle V: an alarm returning to OK means the metric recovered.
   * It does not mean the incident is understood, the cause is fixed, or that a
   * human has even looked. Auto-closing here would be the system making a
   * judgement that belongs to a person.
   */
  private async appendRecover(
    org: OrgRef,
    incidentId: string,
    envelope: Extract<SnsEnvelope, { Type: 'Notification' }>,
    normalized: Exclude<NormalizedAlert, { kind: 'ignore' }>,
  ): Promise<void> {
    if (normalized.kind !== 'recover') {
      return;
    }
    const payload: SelfMonAlertRecoveredPayload = {
      alarmKey: normalized.alarmKey,
      state: 'OK',
      previousState: normalized.previousState,
      reason: normalized.reason,
      recoveredAt: normalized.recoveredAt,
      snsMessageId: envelope.MessageId,
    };
    await this.appendAtNextSeq(
      org,
      incidentId,
      SELFMON_EVENT_TYPES.ALERT_RECOVERED,
      payload as unknown as Record<string, unknown>,
    );
  }

  /**
   * Appends at the next free seq, retrying once on the optimistic-concurrency
   * 409 that `IncidentsService` raises when another writer took that seq.
   */
  private async appendAtNextSeq(
    org: OrgRef,
    incidentId: string,
    type: string,
    payload: Record<string, unknown>,
    knownSeq?: number,
  ): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const seq =
        attempt === 0 && knownSeq !== undefined
          ? knownSeq
          : await this.nextSeq(org.id, incidentId);
      try {
        await this.incidents.appendSystemEvent(
          org.slug,
          incidentId,
          { type, expectedSeq: seq, payload },
          'selfmon',
        );
        return;
      } catch (error) {
        const conflict =
          error instanceof Error && /expectedSeq stale/i.test(error.message);
        if (!conflict || attempt === 2) {
          throw error;
        }
      }
    }
  }

  private async nextSeq(tenantId: string, incidentId: string): Promise<number> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.timelineEvent.aggregate({
        where: { incidentId },
        _max: { seq: true },
      }),
    );
    const max = rows._max.seq;
    return max === null || max === undefined ? 0 : Number(max) + 1;
  }

  // --- Lookups ---------------------------------------------------------------

  /**
   * FR-006 delivery dedup on the SNS `MessageId` (data-model.md §4.1).
   *
   * Bounded to 2 hours, which is safe precisely because the verifier already
   * enforced a ±1h freshness window — anything older than that never gets here.
   */
  private async isReplay(tx: DbClient, messageId: string): Promise<boolean> {
    const rows = await tx.$queryRaw<Array<{ one: number }>>(
      Prisma.sql`
        SELECT 1 AS one
        FROM timeline_events
        WHERE payload->>'snsMessageId' = ${messageId}
          AND occurred_at > now() - interval '2 hours'
        LIMIT 1
      `,
    );
    return rows.length > 0;
  }

  /** Episode identity (data-model.md §4.2) + the circuit-breaker window count. */
  private async lookupEpisode(tx: DbClient, alarmKey: string): Promise<EpisodeLookup> {
    const rows = await tx.$queryRaw<
      Array<{ incident_id: string; status: string | null; created_at: Date }>
    >(
      Prisma.sql`
        SELECT i.id AS incident_id, i.status, i.created_at
        FROM timeline_events e
        JOIN incidents i ON i.id = e.incident_id
        WHERE e.type = 'selfmon.marked'
          AND e.payload->>'alarmKey' = ${alarmKey}
        ORDER BY i.created_at DESC
      `,
    );

    const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
    let openIncidentId: string | null = null;
    let incidentsInWindow = 0;

    for (const row of rows) {
      const open =
        row.status === null || !CLOSED_STATUSES.includes(row.status);
      if (open && openIncidentId === null) {
        openIncidentId = row.incident_id;
      }
      if (row.created_at.getTime() >= dayAgo) {
        incidentsInWindow += 1;
      }
    }

    return {
      openIncidentId,
      newestIncidentId: rows[0]?.incident_id ?? null,
      incidentsInWindow,
    };
  }

  /**
   * Resolves the operator's org. Never 404s to the caller — an unresolvable slug
   * surfaces as a 503, because a 404 would leak slug existence to an
   * unauthenticated caller (data-model.md §8).
   *
   * Bug found live 2026-08-09 enabling this on dev: a direct
   * `organization.findUnique` under the least-privilege `landfall_app` role
   * (`FORCE ROW LEVEL SECURITY`, no BYPASSRLS) matches ZERO rows regardless of
   * whether the org exists — RLS default-deny on a pre-tenant lookup, exactly
   * the chicken-and-egg `resolveTenantIdBySlug`'s own header describes
   * (`libs/persistence/src/tenant/resolve-tenant.ts`), which every other
   * pre-tenant slug resolver in the app (TenantContextMiddleware, PoliciesGuard,
   * OrganizationsService) was already fixed to use. This call site was missed —
   * invisible in tests because the integration suite runs as the superuser,
   * where RLS is inert, so it was never actually exercised against dev's
   * landfall_app-scoped database until self-monitoring was live-verified there.
   */
  private async resolveOrg(): Promise<OrgRef> {
    const slug = this.config.selfMonitoring.orgSlug;
    const id = await resolveTenantIdBySlug(this.prisma, slug);
    if (!id) {
      throw new OrgNotConfigured(slug);
    }
    return { id, slug };
  }

  private buildTitle(
    normalized: Exclude<NormalizedAlert, { kind: 'ignore' }>,
    entry: AllowedAlarm,
  ): string {
    // FR-002 / Acceptance Scenario 1: the title must identify the alarm.
    return `${normalized.alarmName} (${entry.environment})`;
  }

  private async auditAlert(
    org: OrgRef,
    action: string,
    outcome: 'allowed' | 'denied',
    metadata: Record<string, unknown>,
  ): Promise<void> {
    try {
      await this.audit.record({
        tenantId: org.id,
        actorType: 'system',
        actorId: 'selfmon-ingest',
        action,
        targetType: 'incident',
        targetId: (metadata['incidentId'] as string | undefined) ?? null,
        outcome,
        metadata: metadata as Prisma.InputJsonValue,
      });
    } catch (error) {
      this.logger.debug(
        `failed to audit ${action}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** Serializes work for one alarmKey within this replica (see `locks`). */
  private withAlarmLock<T>(alarmKey: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(alarmKey) ?? Promise.resolve();
    const next = previous.then(fn, fn);
    this.locks.set(
      alarmKey,
      next.then(
        () => undefined,
        () => undefined,
      ),
    );
    void next.finally(() => {
      // Drop the entry once this is the tail, so the map cannot grow unbounded.
      if (this.locks.get(alarmKey) === undefined) {
        this.locks.delete(alarmKey);
      }
    });
    return next;
  }
}

/** Thrown when `SELFMON_ORG_SLUG` names an org that does not exist → 503. */
export class OrgNotConfigured extends Error {
  constructor(readonly slug: string) {
    super(`self-monitoring org not found: ${slug}`);
  }
}

/** Thrown when a `SubscribeURL` fails the anchored host check → uniform 401. */
export class SubscribeUrlRejected extends Error {
  constructor(readonly reason: string) {
    super(`SubscribeURL rejected: ${reason}`);
  }
}
