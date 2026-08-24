import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { Prisma, PrismaService, withTenant, resolveTenantIdBySlug } from '@landfall/persistence';
import { AuditService } from '@landfall/observability';
import {
  TRIGGER_EVENT_TYPES,
  type ExternalTriggerRef,
  type IncidentTriggeredPayload,
  type SeverityProposedPayload,
  type TriggerResult,
} from '@landfall/contracts';
import { createHash, randomBytes } from 'node:crypto';
import { IncidentsService } from '../incidents/incidents.service';
import { DiagnosisLauncher } from '../diagnosis/diagnosis-launcher';
import { normalizeManual } from './normalize';
import { resolveTrigger } from './resolve';
import type {
  NormalizedOpsgenieAction,
  NormalizedTrigger,
} from './triggers.types';
import type { TriggerOrg } from './ingest-token.guard';
import { OpsgenieLinkService } from './opsgenie-link.service';

/**
 * How the trigger was admitted — an ingest token, a user session, or (feature
 * 040) a signature-verified AWS SNS delivery on Landfall's own pinned alerts
 * topic. The `sns` path deliberately does NOT flow through this service: it
 * proves a different thing (that AWS SNS published the message on our topic,
 * rather than that a caller knows a per-tenant secret) and so has its own guard
 * in `apps/core-api/src/selfmon/`. See contracts/sns-ingest.md §10 for why
 * merging the two guards would weaken both.
 */
export type IngestPath =
  | 'token'
  | 'session'
  | 'sns'
  | 'pagerduty'
  // Story #207. A per-organization shared secret presented by that org's own
  // Opsgenie webhook — a third kind of proof again, distinct from `token` (the
  // general ingest surface) and from `pagerduty` (an HMAC over the body).
  | 'opsgenie'
  // Feature 20260818 (US6). A platform-level (not per-tenant) HMAC over the
  // body, verified against the GitHub App's own webhook secret — a fourth
  // kind of proof, distinct from `pagerduty`'s per-tenant HMAC because the
  // tenant is resolved AFTER verification here (research D8(a)).
  | 'github'
  // 20260824-otel-collector (US3). A per-organization shared secret presented by that org's own
  // Alertmanager `webhook_configs` receiver — Opsgenie's exact shape (a static header, since
  // Alertmanager cannot compute an HMAC), and a DIFFERENT credential from `opsgenie`'s: it admits
  // Alertmanager payloads only, never the general ingest surface or Opsgenie's own webhook.
  | 'alertmanager';

/**
 * The trigger gateway (feature 002, US1).
 *
 * Turns a normalized trigger into a tenant-scoped incident seeded on the
 * event-sourced timeline: it creates the incident via the existing
 * {@link IncidentsService} backbone, then appends `incident.triggered` (the
 * first timeline event, FR-002) and `severity.proposed` (FR-003) as
 * system-actor events carrying provenance, records an audit entry, and returns
 * the incident id + resolved entity + proposed severity + workspace URL.
 * Creating the incident is the only side effect (read-only downstream).
 */
@Injectable()
export class TriggersService {
  private readonly logger = new Logger(TriggersService.name);

  constructor(
    private readonly incidents: IncidentsService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
    private readonly diagnosis: DiagnosisLauncher,
    private readonly opsgenieLinks: OpsgenieLinkService,
  ) {}

  /**
   * (Re)issue the per-tenant ingest token for the org identified by `slug`.
   * Only the SHA-256 hash is persisted; the raw token is returned exactly once
   * (mirrors the SCIM enable flow). Audited as `trigger.ingest_token.issued`.
   */
  async issueIngestToken(
    actorUserId: string,
    slug: string,
  ): Promise<{ token: string }> {
    const org = await this.resolveOrgBySlug(slug);
    const rawToken = randomBytes(32).toString('hex');
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');

    await withTenant(this.prisma, org.id, (tx) =>
      tx.organization.update({
        where: { id: org.id },
        data: { triggerIngestTokenHash: tokenHash },
      }),
    );

    await this.audit.record({
      tenantId: org.id,
      actorType: 'human',
      actorId: actorUserId,
      action: 'trigger.ingest_token.issued',
      targetType: 'organization',
      targetId: org.id,
      outcome: 'allowed',
    });

    return { token: rawToken };
  }

  /**
   * (Re)issue the per-tenant Opsgenie webhook shared secret for `slug` (story
   * #207, task #382). Audited as `trigger.opsgenie_webhook_secret.issued`.
   *
   * Deliberately a SEPARATE credential from the ingest token above, not a
   * second use of it (research.md Decision 1): the two have different blast
   * radii — this one admits Opsgenie action payloads only, never the general
   * ingest surface — so rotating either must never silently revoke the other.
   * Everything else is the ingest-token shape, verbatim: 32 random bytes, only
   * the SHA-256 hash persisted, the raw value returned exactly once and
   * unrecoverable afterwards.
   *
   * Re-issuing OVERWRITES the stored hash, so the previous secret stops working
   * the moment this returns. There is deliberately no dual-valid window: the
   * ingest-token precedent sets that expectation, and a second live secret is a
   * second thing that can be leaked while nobody is watching it. The cost —
   * deliveries fail between issuing and pasting the new value into Opsgenie —
   * is bounded and visible, which is the safer direction for a credential that
   * can open an incident.
   */
  async issueOpsgenieWebhookSecret(
    actorUserId: string,
    slug: string,
  ): Promise<{ secret: string }> {
    const org = await this.resolveOrgBySlug(slug);
    const rawSecret = randomBytes(32).toString('hex');
    const secretHash = createHash('sha256').update(rawSecret).digest('hex');

    await withTenant(this.prisma, org.id, (tx) =>
      tx.organization.update({
        where: { id: org.id },
        data: { opsgenieWebhookSecretHash: secretHash },
      }),
    );

    await this.audit.record({
      tenantId: org.id,
      actorType: 'human',
      actorId: actorUserId,
      action: 'trigger.opsgenie_webhook_secret.issued',
      targetType: 'organization',
      targetId: org.id,
      outcome: 'allowed',
    });

    // The ONLY time the raw secret exists outside the caller's response. Note
    // what is absent: it is never logged, never audited (the audit entry above
    // records that a secret was issued, never which one), and never read back.
    return { secret: rawSecret };
  }

  /**
   * (Re)issue the per-organization Alertmanager webhook shared secret (20260824-otel-collector,
   * FR-008b). Audited as `trigger.alertmanager_webhook_secret.issued`.
   *
   * Mirrors {@link issueOpsgenieWebhookSecret} EXACTLY — same 32 random bytes, same SHA-256-hash-
   * only-persisted shape, same one-time raw return, same overwrite-with-no-dual-valid-window
   * re-issue semantics — because the credential model is Opsgenie's (research.md R4):
   * Alertmanager's `http_config` can present a static header but cannot compute an HMAC, so
   * PagerDuty's per-connection-secret-plus-signature shape is structurally unavailable to it.
   *
   * A DIFFERENT credential from Opsgenie's own, deliberately: rotating one must never silently
   * revoke the other, and this one admits Alertmanager payloads only, never the general ingest
   * surface or Opsgenie's own webhook.
   */
  async issueAlertmanagerWebhookSecret(
    actorUserId: string,
    slug: string,
  ): Promise<{ secret: string }> {
    const org = await this.resolveOrgBySlug(slug);
    const rawSecret = randomBytes(32).toString('hex');
    const secretHash = createHash('sha256').update(rawSecret).digest('hex');

    await withTenant(this.prisma, org.id, (tx) =>
      tx.organization.update({
        where: { id: org.id },
        data: { alertmanagerWebhookSecretHash: secretHash },
      }),
    );

    await this.audit.record({
      tenantId: org.id,
      actorType: 'human',
      actorId: actorUserId,
      action: 'trigger.alertmanager_webhook_secret.issued',
      targetType: 'organization',
      targetId: org.id,
      outcome: 'allowed',
    });

    // The ONLY time the raw secret exists outside the caller's response — never logged, never
    // audited by value (the audit entry above records that a secret was issued, never which
    // one), and never read back.
    return { secret: rawSecret };
  }

  /** Ingest an automated (ingest-token) trigger and seed an incident. */
  async ingestAutomated(
    normalized: NormalizedTrigger,
    org: TriggerOrg,
  ): Promise<TriggerResult> {
    return this.ingest(normalized, org, normalized.source, 'token');
  }

  /**
   * Seed a PROVISIONAL incident from a member's declared local investigation
   * (story #192, task #235). Called only by the edge resolver, only after
   * join-before-create has failed to find a match.
   *
   * It goes through the same {@link ingest} core as every other trigger — same
   * incident creation, same two seed events with provenance, same audit entry —
   * so a provisional incident is an ordinary incident in every respect except
   * the marker its caller appends next and the severity floor `resolveTrigger`
   * gives an `edge-investigation` source. That sameness is the point: nothing
   * downstream (the war room, the timeline, the postmortem, the connector) has
   * to learn a second kind of incident.
   *
   * `startDiagnosis: false` is the one deliberate difference, and it is not a
   * detail. `DIAGNOSIS_AUTOSTART` firing here would mean every `kubectl` an
   * engineer runs against production launches an investigator agent against a
   * room nobody has confirmed is about anything — the compute cost of the
   * feature's weakest signal, paid on its most common path, and a stream of
   * agent events that would then corroborate the very incident the sweep is
   * waiting to archive. A provisional incident earns an agent when a human
   * confirms it is real, not before.
   */
  async ingestEdgeInvestigation(
    normalized: NormalizedTrigger,
    slug: string,
    actorUserId: string,
  ): Promise<TriggerResult> {
    const org = await this.resolveOrgBySlug(slug);
    return this.ingest(normalized, org, actorUserId, 'session', false);
  }

  /**
   * Seed an incident from a signature-verified PagerDuty Webhooks v3 delivery
   * (story #206, task #238).
   *
   * Goes through the SAME {@link ingest} core as every other trigger — same
   * incident creation, same two seed events with provenance, same audit entry —
   * with one addition: the `externalRef` stamped onto `incident.triggered` is
   * what a later PagerDuty delivery finds the room by, so a follow-up never
   * opens a second one. `PagerDutyWebhookService` owns that lookup; this method
   * only writes the reference it reads.
   */
  async ingestPagerDuty(
    normalized: NormalizedTrigger,
    org: TriggerOrg,
    externalRef: ExternalTriggerRef,
  ): Promise<TriggerResult> {
    return this.ingest(normalized, org, 'pagerduty', 'pagerduty', true, externalRef);
  }

  /**
   * Seed an incident from a signature-verified GitHub App webhook delivery
   * (feature 20260818, US6). Same shape as {@link ingestPagerDuty} exactly —
   * same incident creation, same two seed events with provenance, same audit
   * entry — with the `externalRef` a redelivery is deduplicated by
   * (research D8(c)). `GithubWebhookService` owns the dedup lookup that reads
   * this reference back; this method only writes it.
   */
  async ingestGithub(
    normalized: NormalizedTrigger,
    org: TriggerOrg,
    externalRef: ExternalTriggerRef,
  ): Promise<TriggerResult> {
    return this.ingest(normalized, org, 'github', 'github', true, externalRef);
  }

  /**
   * Seed an incident from an authenticated Opsgenie `Create` action webhook
   * (story #207, task #390), and link the Opsgenie alert to it.
   *
   * Goes through the SAME {@link ingest} core as every other trigger — same
   * incident creation, same `incident.triggered` + `severity.proposed` seed
   * pair with provenance, same audit entry — with `source`/`ingest` both
   * `'opsgenie'`. The caller (`OpsgenieWebhookController`) has already decided
   * this alert has no open room to attach to; this method only opens one.
   *
   * THE LINK ROW IS WRITTEN IN THE INCIDENT'S OWN TRANSACTION, via `ingest`'s
   * `afterCreate` hook. Writing it afterwards would leave a window in which the
   * incident exists and the link does not — and every Opsgenie redelivery
   * landing in that window opens ANOTHER war room for the same alert, which is
   * the precise duplicate-incident failure this story exists to prevent. Making
   * it atomic costs one hook and removes the window entirely; the surviving
   * failure mode is a rollback that leaves neither, which a redelivery simply
   * retries.
   */
  async ingestOpsgenie(
    normalized: NormalizedOpsgenieAction,
    org: TriggerOrg,
    /**
     * The incident this alert's link pointed at when the caller read it, when a
     * link ALREADY exists and its incident is no longer open — the alert has
     * re-fired after its room was resolved. `null` means the caller found no
     * link at all.
     *
     * It is the incident id and not a boolean because the re-point is a
     * compare-and-swap against exactly this value: two overlapping re-fire
     * deliveries would otherwise both succeed and leave one of the two rooms
     * they opened orphaned. The existing row is re-pointed rather than a second
     * one inserted, which `@@unique([tenantId, opsgenieAlertId])` would refuse
     * anyway. See `OpsgenieLinkService.relinkAlert` for why these are two
     * methods and not one upsert.
     */
    previousIncidentId: string | null = null,
  ): Promise<TriggerResult> {
    return this.ingest(
      toOpsgenieTrigger(normalized),
      org,
      'opsgenie',
      'opsgenie',
      true,
      undefined,
      (incidentId, tx) =>
        previousIncidentId !== null
          ? this.opsgenieLinks.relinkAlert(
              org.id,
              normalized.opsgenieAlertId,
              incidentId,
              previousIncidentId,
              tx,
            )
          : this.opsgenieLinks.createLink(
              org.id,
              normalized.opsgenieAlertId,
              incidentId,
              tx,
            ),
    );
  }

  /**
   * Seed an incident from an authenticated Alertmanager `firing` delivery, or attach to the
   * already-open incident for the same alert group (20260824-otel-collector, US3, FR-008).
   *
   * `groupKey` is Alertmanager's own grouping key — stable across every repeat notification for
   * the same still-firing group (Alertmanager's `repeat_interval`), which is what makes it the
   * ATTACH identity in the {@link ExternalTriggerRef} data-model.md settled on: `externalRef.id`,
   * looked up in `incident.triggered.externalRef` the same way `PagerDutyWebhookService.decide`
   * looks up a PagerDuty incident id (`payload->'externalRef'->>'id'` on `timeline_events`). This
   * is the LIGHTER of the two dedup shapes in this codebase (PagerDuty/GitHub's `externalRef`
   * versus Opsgenie's own link table) — chosen because Alertmanager already supplies both
   * identities `externalRef` wants, with no extra table needed.
   *
   * Every attach WRITES NOTHING — a second `incident.triggered` on one timeline would give the
   * projection two seq-0-shaped events to fold, and the whole point of finding the existing room
   * is to append nothing to it.
   *
   * Deliberately NOT time-bounded (matching PagerDuty's own attach lookup, and unlike its
   * SEPARATE replay-window check): a Prometheus alert can stay firing for hours, and a repeat
   * notification must still find its room regardless of how long ago it opened. There is no
   * companion "replay" check the way `PagerDutyWebhookService` has one — this route only ever
   * opens or attaches (never appends a follow-up event the way PagerDuty's
   * escalated/resolved handling does), so a replayed `firing` delivery is already indistinguishable
   * from a genuine repeat notification, and both correctly attach rather than duplicate.
   *
   * KNOWN RESIDUAL RACE, recorded rather than papered over (same posture
   * `PagerDutyWebhookService.decide`'s own header documents for its class of problem): two
   * `firing` deliveries for a brand-new group arriving within milliseconds of each other on two
   * replicas can both find no existing incident and both open one. Alertmanager's own grouping
   * and `group_wait` make this exceptionally unlikely in practice (it groups alerts before
   * sending, rather than firing one webhook per alert), and closing it fully would need the same
   * advisory-lock-around-the-decision PagerDuty's guard takes — deferred rather than speculatively
   * added, since nothing in this feature's spec/tasks calls for it and there is no evidence yet
   * that it is a real problem at this deployment's scale.
   */
  async ingestAlertmanager(
    normalized: NormalizedTrigger,
    org: TriggerOrg,
    groupKey: string,
    externalRef: ExternalTriggerRef,
  ): Promise<{ outcome: 'opened' | 'attached'; incidentId: string; workspaceUrl: string }> {
    const existingIncidentId = await this.findAlertmanagerIncidentByGroupKey(org.id, groupKey);
    if (existingIncidentId !== null) {
      return {
        outcome: 'attached',
        incidentId: existingIncidentId,
        workspaceUrl: `${this.config.webBaseUrl}/o/${org.slug}/incidents/${existingIncidentId}`,
      };
    }

    const result = await this.ingest(normalized, org, 'alertmanager', 'alertmanager', true, externalRef);
    return { outcome: 'opened', incidentId: result.incidentId, workspaceUrl: result.workspaceUrl };
  }

  /**
   * The attach lookup {@link ingestAlertmanager} uses — the same `payload->'externalRef'`
   * JSONB-path query `PagerDutyWebhookService.decide` performs against `timeline_events`, scoped
   * to `system: 'alertmanager'`.
   *
   * The explicit `tenant_id` predicate is NOT redundant with RLS (same note
   * `pagerduty.service.ts`'s own `decide()` carries): dev's `DATABASE_URL` connects as a
   * least-privilege, RLS-bound role in real environments, but this filter is what makes the query
   * correct even where that is not true, and is cheap insurance either way.
   */
  private async findAlertmanagerIncidentByGroupKey(
    tenantId: string,
    groupKey: string,
  ): Promise<string | null> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.$queryRaw<Array<{ incident_id: string }>>(
        Prisma.sql`
          SELECT e.incident_id
          FROM timeline_events e
          WHERE e.tenant_id = ${tenantId}::uuid
            AND e.type = 'incident.triggered'
            AND e.payload->'externalRef'->>'system' = 'alertmanager'
            AND e.payload->'externalRef'->>'id' = ${groupKey}
          ORDER BY e.occurred_at DESC
          LIMIT 1
        `,
      ),
    );
    return rows.length > 0 ? rows[0].incident_id : null;
  }

  /** Ingest a manual (session) trigger and seed an incident. */
  async ingestManual(
    body: Parameters<typeof normalizeManual>[0],
    slug: string,
    actorUserId: string,
  ): Promise<TriggerResult> {
    const org = await this.resolveOrgBySlug(slug);
    const normalized = normalizeManual(body);
    return this.ingest(normalized, org, actorUserId, 'session');
  }

  /**
   * Core ingest path shared by the automated and manual entry points. Creates
   * the incident, seeds the two trigger timeline events with provenance, audits,
   * and builds the {@link TriggerResult}.
   */
  private async ingest(
    normalized: NormalizedTrigger,
    org: TriggerOrg,
    actorId: string,
    ingest: IngestPath,
    startDiagnosis = true,
    externalRef?: ExternalTriggerRef,
    afterCreate?: (
      incidentId: string,
      tx: Prisma.TransactionClient,
    ) => Promise<unknown>,
  ): Promise<TriggerResult> {
    const { entity, proposedSeverity, severityBasis } =
      resolveTrigger(normalized);

    // `afterCreate` (story #207) runs INSIDE the incident-creation transaction,
    // so a caller's own row commits with the incident or not at all. Without it
    // the call is exactly what it has always been — one `incidents.create()`,
    // owning its own transaction — so no existing trigger path changes.
    const incident = afterCreate
      ? await withTenant(this.prisma, org.id, async (tx) => {
          const created = await this.incidents.create(org.slug, actorId, tx, 'trigger');
          await afterCreate(created.id, tx);
          return created;
        })
      : await this.incidents.create(org.slug, actorId, undefined, 'trigger');

    // `incident.triggered` is the incident's first timeline event (seq 0).
    const triggeredPayload: IncidentTriggeredPayload = {
      source: normalized.source,
      title: normalized.title,
      entity: { kind: entity.kind, id: entity.id },
      rawSummary: normalized.rawSummary,
      ingest,
      ...(externalRef ? { externalRef } : {}),
    };
    await this.incidents.appendSystemEvent(
      org.slug,
      incident.id,
      {
        type: TRIGGER_EVENT_TYPES.INCIDENT_TRIGGERED,
        expectedSeq: 0,
        payload: { ...triggeredPayload },
      },
      actorId,
    );

    // `severity.proposed` (seq 1) — basis carries the provenance of the proposal.
    const severityPayload: SeverityProposedPayload = {
      severity: proposedSeverity,
      basis: severityBasis,
    };
    await this.incidents.appendSystemEvent(
      org.slug,
      incident.id,
      {
        type: TRIGGER_EVENT_TYPES.SEVERITY_PROPOSED,
        expectedSeq: 1,
        payload: { ...severityPayload },
      },
      actorId,
    );

    await this.audit.record({
      tenantId: org.id,
      actorType: 'system',
      actorId,
      action: 'trigger.ingested',
      targetType: 'incident',
      targetId: incident.id,
      outcome: 'allowed',
      metadata: {
        source: normalized.source,
        ingest,
        entity: { kind: entity.kind, id: entity.id },
        proposedSeverity,
      },
    });

    this.logger.debug(
      `Trigger (${normalized.source}) seeded incident ${incident.id} for tenant ${org.id}`,
    );

    // Feature 014/015: auto-start the propose-only Diagnosis Agent on incident-open,
    // gated by DIAGNOSIS_AUTOSTART (default off). Fire-and-forget: the agent run
    // streams onto the timeline and must never block or fail the trigger response.
    if (startDiagnosis && this.config.diagnosisAutostart) {
      void this.diagnosis
        .launch(org.slug, incident.id, actorId, org.id)
        .catch((e) => this.logger.warn(`auto-start diagnosis failed: ${(e as Error).message}`));
    }

    return {
      incidentId: incident.id,
      tenantId: org.id,
      entity: { kind: entity.kind, id: entity.id },
      proposedSeverity,
      workspaceUrl: `${this.config.webBaseUrl}/o/${org.slug}/incidents/${incident.id}`,
    };
  }

  /** Resolves an org (id + slug) for a slug path param (404 if unknown). */
  private async resolveOrgBySlug(slug: string): Promise<TriggerOrg> {
    // #1166: SECURITY DEFINER resolver — a bare by-slug read matches zero rows
    // under the landfall_app FORCE-RLS role, which 404'd every member-facing
    // trigger on live dev.
    const id = await resolveTenantIdBySlug(this.prisma, slug);
    if (!id) {
      throw new NotFoundException(`Organization not found: ${slug}`);
    }
    return { id, slug };
  }
}

/**
 * `NormalizedOpsgenieAction` → the {@link NormalizedTrigger} the shared ingest
 * core speaks (story #207, task #390).
 *
 * A deliberately thin, total mapping. Note what it does NOT do: it re-derives
 * nothing. `normalizeOpsgenie` already decided what the title, entity hint and
 * severity bucket are; re-reading `alert.priority` here would put the
 * Opsgenie-priority→severity table in two places, and two copies of a mapping
 * table drift. `resolveSeverity`'s `opsgenie` arm translates the bucket this
 * carries into the timeline's own `sev1..sev4` vocabulary, exactly as the
 * `pagerduty` arm translates `pdSeverity`'s.
 *
 * `occurredAt` is when LANDFALL received the delivery, not when the underlying
 * condition started: Opsgenie's action payload does not carry the alert's
 * `createdAt`, and inventing a more precise-looking timestamp than we have
 * would be a false claim on a timeline whose whole contract is provenance.
 */
function toOpsgenieTrigger(
  normalized: NormalizedOpsgenieAction,
): NormalizedTrigger {
  return {
    source: 'opsgenie',
    title: normalized.title,
    occurredAt: normalized.receivedAt,
    // One hint, verbatim: `service:checkout-service` resolves to that service,
    // while a bare tag like `prod` deliberately does not resolve to anything —
    // the honest outcome the normalizer's own header calls out.
    entityHints: [normalized.entity],
    severityHints: { priority: normalized.severity },
    rawSummary: `Opsgenie alert (${normalized.signal}): ${normalized.title}`,
    rawPayload: normalized.raw,
  };
}
