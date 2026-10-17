import { ConflictException, Inject, Injectable, Logger, NotFoundException, Optional, UnprocessableEntityException } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { Prisma, PrismaService, withTenant, resolveTenantIdBySlug } from '@landfall/persistence';
import { AuditService } from '@landfall/observability';
import { DEFAULT_RESOLVED_STATUSES } from '@landfall/org-metrics';
import {
  TRIGGER_EVENT_TYPES,
  type ExternalTriggerRef,
  type IncidentTriggeredPayload,
  type TriggerIgnoredReason,
  type TriggerRecoveredPayload,
  type TriggerRepeatedPayload,
  type SeverityProposedPayload,
  type TriggerResult,
  type CategorySuggestedPayload,
  type IncidentRoutingFacts,
  suggestCategoryForSource,
  entityKey,
} from '@landfall/contracts';
import { createHash, randomBytes } from 'node:crypto';
import { IncidentsService } from '../incidents/incidents.service';
import { DiagnosisLauncher } from '../diagnosis/diagnosis-launcher';
import { AiGuardrailException } from '../ai-guardrails/ai-guardrail.exception';
import { normalizeManual } from './normalize';
import { toOpsgenieTrigger } from './providers/opsgenie.provider';
import { remoteConnectionIdOf } from './providers/remote.provider';
import { resolveTrigger } from './resolve';
import type { ConfigStore } from '@landfall/integrations';
import { CONFIG_STORE } from '../integrations/config-store.token';
// 20260906-204144-data-source-sdk (US5, T066): the marketplace's install state and the
// source-name to integration-id map the install rows are keyed by.
import { SourceInstallService } from '../marketplace/source-install.service';
import { SOURCE_TO_INTEGRATION } from '../signals/tenant-credential-resolver';
import type {
  NormalizedOpsgenieAction,
  NormalizedTrigger,
} from './triggers.types';
import type { TriggerOrg } from './ingest-token.guard';
import { OpsgenieLinkService } from './opsgenie-link.service';
// specs/20260910-222116-maintenance-suppression-windows (epic #201, M1/M4): the maintenance-
// window suppression check, gated on an explicit `suppressible` argument each caller states —
// NEVER on `IngestPath` (see the M1 note further down, and research.md R2).
import { MaintenanceWindowsService } from '../maintenance-windows/maintenance-windows.service';
import { errorMessage } from '../common/error-message';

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
  | 'alertmanager'
  // 20260905-104436-buzz-acp-integration (US4). A per-organization shared secret presented by
  // that org's own Buzz workflow `call_webhook` step — again Opsgenie's shape (a static header;
  // Buzz cannot sign) and again a DIFFERENT credential: it admits Buzz workflow bodies on
  // `POST /triggers/buzz/:slug` only.
  | 'buzz'
  // pluggable-core US4 (research.md R17). Grafana's webhook contact point presents a static
  // header (Opsgenie's shape; a contact point cannot sign a body) on the generic
  // `POST /triggers/grafana` route. Until a dedicated secret column exists the header carries
  // the organization's ingest token — see `providers/grafana.provider.ts`'s header.
  | 'grafana'
  // specs/20260825-vendor-status-watch (senior design review, M4): which CREDENTIAL PATH
  // admitted the trigger, not which source it came from (that is `normalized.source`, already
  // 'vendor-status' via `INTERNAL_TRIGGER_SOURCES`). A background poller inside Landfall has no
  // credential path at all — unlike `manual`/`edge-investigation` above, which both stamp
  // 'session' because a human's own session admitted them. 'internal' is reusable by any future
  // poller-originated internal source without inventing a new member each time.
  | 'internal';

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
    // 20260906-204144-data-source-sdk (research R7): the org's integration connections, read
    // to attribute a remote source's trigger to a connection that exists and is healthy.
    // Optional so the spec files that construct this class positionally are untouched; absent
    // means a remote trigger is refused (fail closed), never admitted unchecked.
    @Optional() @Inject(CONFIG_STORE) private readonly configStore?: ConfigStore,
    // 20260906-204144-data-source-sdk (US5, T066): the marketplace's install state. Optional
    // for the same reason; absent means every source counts as installed (`resolveInstalled`).
    @Optional() private readonly installs?: SourceInstallService,
    // specs/20260910-222116-maintenance-suppression-windows (epic #201). Optional for the same
    // reason `configStore`/`installs` are — a spec file constructing this class positionally
    // keeps compiling. Absent means the suppression FEATURE isn't wired up (fail-open on the
    // feature, not on any security-relevant check — the opposite fail direction from
    // `assertRemoteConnection`'s fail-closed credential check above, because an absent service
    // here means "this feature isn't wired up," not "an unproven credential was presented").
    @Optional() private readonly maintenanceWindows?: MaintenanceWindowsService,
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

  /**
   * (Re)issue the per-organization Buzz trigger shared secret (feature
   * 20260905-104436-buzz-acp-integration, US4). Audited as
   * `trigger.buzz_webhook_secret.issued`.
   *
   * Mirrors {@link issueOpsgenieWebhookSecret} EXACTLY — same 32 random bytes,
   * same SHA-256-hash-only-persisted shape, same one-time raw return, same
   * overwrite-with-no-dual-valid-window re-issue — because the credential model
   * is Opsgenie's (research.md R6): a Buzz workflow's `call_webhook` can present
   * a static header but cannot compute an HMAC. A DIFFERENT credential from
   * every other webhook secret, deliberately: rotating one never revokes another,
   * and this one admits Buzz workflow bodies on `POST /triggers/buzz/:slug` only.
   */
  async issueBuzzWebhookSecret(
    actorUserId: string,
    slug: string,
  ): Promise<{ secret: string }> {
    const org = await this.resolveOrgBySlug(slug);
    const rawSecret = randomBytes(32).toString('hex');
    const secretHash = createHash('sha256').update(rawSecret).digest('hex');

    await withTenant(this.prisma, org.id, (tx) =>
      tx.organization.update({
        where: { id: org.id },
        data: { buzzWebhookSecretHash: secretHash },
      }),
    );

    await this.audit.record({
      tenantId: org.id,
      actorType: 'human',
      actorId: actorUserId,
      action: 'trigger.buzz_webhook_secret.issued',
      targetType: 'organization',
      targetId: org.id,
      outcome: 'allowed',
    });

    // The ONLY time the raw secret exists outside the caller's response — never
    // logged, never audited by value, never read back.
    return { secret: rawSecret };
  }

  /**
   * Ingest an automated (ingest-token) trigger: open, attach, record, or ignore
   * (20260904-090804, alert dedup and recovery).
   *
   * A source that states no alert identity (`normalized.externalRef` absent —
   * every automated source but Datadog and CloudWatch today) opens an incident
   * exactly as before. For the two that do, the DECISION runs in one short
   * tenant transaction ({@link decideForExternalRef}: advisory lock, open-room
   * lookup, replay check) and the WRITE runs after it — the same split
   * `PagerDutyWebhookService.decide()` makes. Holding the lock across
   * {@link ingest} would time out Prisma's 5 s interactive transaction while
   * the room was already created elsewhere, and the provider's retry would then
   * open the duplicate this feature exists to prevent.
   *
   * KNOWN RESIDUAL RACE, recorded rather than papered over (same posture as
   * `ingestAlertmanager` and `PagerDutyWebhookService.decide`): between this
   * decision's "no open room" and `ingest()` appending the `incident.triggered`
   * entry a later decision finds, a second FIRST delivery for the same alert can
   * also decide to open. Datadog re-notifies minutes apart and CloudWatch sends
   * one message per state change, so the window is not reached in practice;
   * closing it fully means appending the seed events inside the create
   * transaction, a refactor of `ingest()` deliberately out of this feature's
   * scope. A REPLAYED delivery (same provider-supplied delivery id) never opens
   * twice: that is the check the lock does cover.
   *
   * A recovery never resolves the room. A provider saying its alert recovered is
   * a fact about the provider; closing the war room is a human's decision — the
   * rule `PagerDutyWebhookService.appendFollowUp` already records.
   */
  async ingestAutomated(
    normalized: NormalizedTrigger,
    org: TriggerOrg,
  ): Promise<TriggerResult> {
    if (normalized.source === 'remote') {
      await this.assertRemoteConnection(normalized, org);
    }
    return this.ingestIdentityBearing(normalized, org, 'token');
  }

  /**
   * 20260906-204144-data-source-sdk (research R7): a remote source's trigger is
   * admitted only for a connection this organization has configured, installed
   * and last saw healthy; anything else is 422 with a `trigger.rejected` audit
   * row (the ingest guard's own shape), so an incident is never attributed to a
   * connection that does not exist or has gone dark. `normalizeAutomated` is
   * pure and has no tenant, which is why the check lives here.
   */
  private async assertRemoteConnection(normalized: NormalizedTrigger, org: TriggerOrg): Promise<void> {
    const connectionId = remoteConnectionIdOf(normalized);
    const reject = async (reason: string): Promise<never> => {
      await this.auditRejection(org.id, reason, connectionId);
      throw new UnprocessableEntityException(`Remote source trigger refused: ${reason}`);
    };
    if (!connectionId) return reject('no connection id');
    if (!this.configStore) return reject('connection lookup unavailable');
    const connection = await this.configStore.get(org.id, 'remote-source', connectionId);
    if (!connection?.configured) return reject(`no configured remote-source connection "${connectionId}"`);
    if (!(await this.isSourceInstalled(org.id, 'remote'))) return reject('the remote source is not installed for this organization');
    if (connection.lastHealthStatus !== 'connected') {
      return reject(`remote-source connection "${connectionId}" is not healthy (last health: ${connection.lastHealthStatus ?? 'never checked'})`);
    }
  }

  /**
   * Install-state hook (20260906-204144-data-source-sdk, data-model §3, T066): whether the
   * organization has the source installed from the marketplace. `source` is the signals
   * source name (`remote`); the install rows are keyed by integration id (`remote-source`),
   * so the map translates. Without the service (a positional construction in a spec) every
   * source counts as installed, the same default `resolveInstalled()` gives a row-less org.
   */
  protected async isSourceInstalled(tenantId: string, source: string): Promise<boolean> {
    if (!this.installs) return true;
    return this.installs.isInstalled(tenantId, SOURCE_TO_INTEGRATION[source] ?? source);
  }

  /** Best-effort `trigger.rejected` audit row, the ingest guard's own shape (never blocks the 422). */
  private async auditRejection(tenantId: string, reason: string, connectionId?: string): Promise<void> {
    try {
      await this.audit.record({
        tenantId,
        actorType: 'system',
        actorId: 'trigger-ingest',
        action: 'trigger.rejected',
        targetType: 'trigger',
        targetId: null,
        outcome: 'denied',
        metadata: { reason, source: 'remote', ...(connectionId ? { connectionId } : {}) },
      });
    } catch (error) {
      this.logger.warn(`Failed to audit trigger rejection: ${errorMessage(error)}`);
    }
  }

  /**
   * Seed an incident from an authenticated Buzz workflow delivery (feature
   * 20260905-104436-buzz-acp-integration, US4, FR-019). The SAME open / attach /
   * repeat decision as {@link ingestAutomated} — `normalizeBuzz` always states an
   * `externalRef` (the Buzz message id) with a DERIVED delivery id, so a second
   * delivery for the same message attaches to the open room as a repeat and a
   * new message opens a room — with `ingest: 'buzz'` on the seed event so the
   * credential path is recorded truthfully. The Story 3 reactor keys its
   * in-thread reply on that seed event; nothing here posts back to Buzz.
   *
   * `channelId`/`messageId`/`authorPubkey`/`emoji` ride on the seed payload as
   * `buzz: {…}` (contracts/buzz-trigger-webhook.md) so the reactor needs no
   * second lookup to find the thread.
   */
  async ingestBuzz(
    normalized: NormalizedTrigger,
    org: TriggerOrg,
  ): Promise<TriggerResult> {
    const raw = normalized.rawPayload;
    const buzz = {
      channelId: typeof raw['channel_id'] === 'string' ? raw['channel_id'] : '',
      messageId: normalized.externalRef?.id ?? '',
      authorPubkey:
        typeof raw['author_pubkey'] === 'string'
          ? raw['author_pubkey']
          : typeof raw['author'] === 'string'
            ? raw['author']
            : '',
      ...(typeof raw['emoji'] === 'string' ? { emoji: raw['emoji'] } : {}),
    };
    return this.ingestIdentityBearing(normalized, org, 'buzz', { buzz });
  }

  /**
   * Seed an incident from an authenticated Grafana alerting delivery on the
   * generic provider route (pluggable-core US4). The SAME open / attach /
   * repeat / recovery decision as {@link ingestAutomated} — `normalizeGrafana`
   * always states an `externalRef` (the alert group, else the rule) with a
   * DERIVED delivery id — with `ingest: 'grafana'` on the seed event so the
   * credential path is recorded truthfully.
   */
  async ingestGrafana(
    normalized: NormalizedTrigger,
    org: TriggerOrg,
  ): Promise<TriggerResult> {
    return this.ingestIdentityBearing(normalized, org, 'grafana');
  }

  /**
   * Seed an incident from the vendor-status watch poller's own match decision
   * (specs/20260825-vendor-status-watch). Senior design review M2 fix: the
   * ORIGINAL draft called {@link ingest} directly here, which unconditionally
   * opens a new incident with no dedup lookup at all — every poll of a
   * still-open advisory would have opened ANOTHER incident forever, and a
   * vendor's own "resolved" update would never have produced
   * `trigger.recovered`. `decideForExternalRef`'s open/attach/repeat/recovery
   * decision lives ONLY inside {@link ingestIdentityBearing}, so this is a
   * one-line wrapper over it — the SAME method `ingestAutomated`/`ingestBuzz`/
   * `ingestGrafana` already funnel through.
   *
   * `ingestIdentityBearing` is a private method of THIS class; `TypeScript`
   * privacy is class-scoped, so a sibling method needs no visibility change to
   * call it.
   *
   * The caller (`VendorStatusPollJob`) is responsible for setting
   * `normalized.externalRef` ({@link ExternalTriggerRef} with ALL of `system:
   * 'vendor-status'`, `id: '<provider>:<providerAdvisoryId>'`, `deliveryId:
   * '<provider>:<providerAdvisoryId>:<providerUpdatedAtIso>'` — M3, all three
   * are required by the schema), `normalized.deliveryIdSource = 'provider'`
   * (so the replay check actually runs), and `normalized.kind` (`'trigger'`
   * for an open/still-open match, `'recovery'` for a vendor's own `resolved`
   * status update).
   *
   * `humanInitiated` (specs/20260910-222116-maintenance-suppression-windows, M1, REQUIRED — no
   * default): this is the ONE method shared by a genuinely human caller
   * (`VendorStatusService.declare()`, the FR-012 "Declare incident" button, session-authenticated
   * and audited `actorType: 'human'`) and the automated poller (`VendorStatusPollJob`), and both
   * have always stamped the SAME `ingestPath: 'internal'` — `IngestPath` records which credential
   * admitted the trigger, never who initiated it, so it cannot discriminate the two callers here.
   * `declare()` MUST pass `true`; the poller MUST pass `false`. No default is given deliberately,
   * so a future caller cannot inherit a silently-wrong value.
   */
  async ingestVendorStatus(
    normalized: NormalizedTrigger,
    org: TriggerOrg,
    humanInitiated: boolean,
  ): Promise<TriggerResult> {
    return this.ingestIdentityBearing(normalized, org, 'internal', undefined, !humanInitiated);
  }

  /**
   * Seed/append/recover an incident from a heartbeat's own silence or resumed ping
   * (specs/067-heartbeat-sweep, epic #199). Byte-for-byte the same shape as {@link
   * ingestVendorStatus} — the open/attach/repeat/recovery decision lives entirely inside
   * {@link ingestIdentityBearing}, so this is a one-line wrapper over it.
   *
   * Callers: `HeartbeatSweepJob.run()` (`kind: 'trigger'`, for a heartbeat found silent) and
   * sibling story #224's `HeartbeatsService.recordPing()` (`kind: 'recovery'`, called
   * UNCONDITIONALLY on every successful ping — `ingestIdentityBearing`'s own no-open-episode
   * no-op already satisfies FR-006, so `recordPing()` needs no pre-check).
   *
   * `humanInitiated` is always `false` for both of today's callers (research.md R3) — carried for
   * the same reason `ingestVendorStatus` carries it: a future human-initiated heartbeat action
   * (not in this spec's scope) could pass `true` and thereby be exempt from maintenance-window
   * suppression, the same way a human's action already is for vendor-status.
   */
  async ingestHeartbeatSilence(
    normalized: NormalizedTrigger,
    org: TriggerOrg,
    humanInitiated: boolean,
  ): Promise<TriggerResult> {
    return this.ingestIdentityBearing(normalized, org, 'internal', undefined, !humanInitiated);
  }

  /**
   * The shared open / attach / repeat / recovery decision for a delivery that
   * states an alert identity (20260904-090804), parameterized on the credential
   * path recorded on the seed event and on any extra provenance the source
   * wants stamped onto `incident.triggered`. `ingestAutomated` and `ingestBuzz`
   * are the two callers; the body is unchanged from the original
   * `ingestAutomated`.
   */
  private async ingestIdentityBearing(
    normalized: NormalizedTrigger,
    org: TriggerOrg,
    ingestPath: IngestPath,
    extraTriggeredPayload?: Record<string, unknown>,
    // specs/20260910-222116-maintenance-suppression-windows (epic #201, M1). Default `true` —
    // every existing caller of this method (`ingestAutomated`, `ingestBuzz`, `ingestGrafana`) is
    // unconditionally automated; only `ingestVendorStatus` passes a computed value, since it is
    // the one caller shared by a human (`VendorStatusService.declare()`) and the automated poller.
    suppressible = true,
  ): Promise<TriggerResult> {
    const ref = normalized.externalRef;
    // The two `ingest` call shapes below stay byte-for-byte what `ingestAutomated`
    // always passed when there is no extra payload AND `suppressible` is the default `true`
    // (`triggers.service.dedup.spec.ts` asserts the exact argument lists for exactly those
    // callers) — the trailing `suppressible` argument is appended only when a caller (today, only
    // `ingestVendorStatus`) states a non-default value.
    if (!ref) {
      if (suppressible === true) {
        return extraTriggeredPayload
          ? this.ingest(normalized, org, normalized.source, ingestPath, true, undefined, undefined, extraTriggeredPayload)
          : this.ingest(normalized, org, normalized.source, ingestPath);
      }
      return extraTriggeredPayload
        ? this.ingest(normalized, org, normalized.source, ingestPath, true, undefined, undefined, extraTriggeredPayload, suppressible)
        : this.ingest(normalized, org, normalized.source, ingestPath, true, undefined, undefined, undefined, suppressible);
    }
    const kind = normalized.kind ?? 'trigger';
    const decision = await this.decideForExternalRef(org.id, ref, normalized.deliveryIdSource === 'provider');

    if (decision.replay && decision.existingIncidentId) {
      return kind === 'trigger'
        ? this.followUpResult(normalized, org, decision.existingIncidentId, 'attached')
        : this.ignoredResult(normalized, org, 'replay');
    }

    if (!decision.existingIncidentId) {
      if (kind === 'trigger') {
        if (suppressible === true) {
          return extraTriggeredPayload
            ? this.ingest(normalized, org, normalized.source, ingestPath, true, ref, undefined, extraTriggeredPayload)
            : this.ingest(normalized, org, normalized.source, ingestPath, true, ref);
        }
        return extraTriggeredPayload
          ? this.ingest(normalized, org, normalized.source, ingestPath, true, ref, undefined, extraTriggeredPayload, suppressible)
          : this.ingest(normalized, org, normalized.source, ingestPath, true, ref, undefined, undefined, suppressible);
      }
      return this.ignoredResult(normalized, org, 'no-open-incident');
    }

    const incidentId = decision.existingIncidentId;
    if (kind === 'recovery') {
      const payload: TriggerRecoveredPayload = {
        source: normalized.source,
        externalRef: ref,
        occurredAt: normalized.occurredAt,
        message: normalized.rawSummary,
        ...(normalized.severityHints.state ? { state: normalized.severityHints.state } : {}),
      };
      await this.appendFollowUpAtNextSeq(org, incidentId, TRIGGER_EVENT_TYPES.TRIGGER_RECOVERED, { ...payload }, normalized.source);
      await this.recordFollowUp(org, incidentId, normalized, 'recovered');
      return this.followUpResult(normalized, org, incidentId, 'recorded');
    }

    const payload: TriggerRepeatedPayload = {
      source: normalized.source,
      externalRef: ref,
      occurredAt: normalized.occurredAt,
      message: normalized.rawSummary,
      kind: kind === 'no-data' ? 'no-data' : 'repeat',
      ...(normalized.severityHints.state ? { state: normalized.severityHints.state } : {}),
    };
    await this.appendFollowUpAtNextSeq(org, incidentId, TRIGGER_EVENT_TYPES.TRIGGER_REPEATED, { ...payload }, normalized.source);
    await this.recordFollowUp(org, incidentId, normalized, payload.kind);
    return this.followUpResult(normalized, org, incidentId, kind === 'trigger' ? 'attached' : 'recorded');
  }

  /**
   * The decision transaction for an identity-bearing delivery. Serialized per
   * `(tenant, alert identity)` by a transaction-scoped advisory lock; finds the
   * newest incident whose trigger entry carries this identity and whose status
   * is neither resolved (the metrics fold's vocabulary) nor archived; then, only
   * for a provider-supplied delivery id, checks whether that delivery was
   * already recorded on the room (trigger entry, repeat, or recovery).
   *
   * The explicit `tenant_id` predicate is not redundant with RLS (see
   * `findAlertmanagerIncidentByGroupKey`'s note).
   */
  private async decideForExternalRef(
    tenantId: string,
    ref: ExternalTriggerRef,
    providerDeliveryId: boolean,
  ): Promise<{ existingIncidentId: string | null; replay: boolean }> {
    const endedStatuses = [...DEFAULT_RESOLVED_STATUSES, 'archived'].map((x) => x.toLowerCase());
    return withTenant(this.prisma, tenantId, async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`trigger:${tenantId}:${ref.id}`}))`;
      const rows = await tx.$queryRaw<Array<{ incident_id: string }>>(
        Prisma.sql`
          SELECT e.incident_id
          FROM timeline_events e
          JOIN incidents i ON i.id = e.incident_id
          WHERE e.tenant_id = ${tenantId}::uuid
            AND e.type = 'incident.triggered'
            AND e.payload->'externalRef'->>'system' = ${ref.system}
            AND e.payload->'externalRef'->>'id' = ${ref.id}
            AND (i.status IS NULL OR lower(i.status) NOT IN (${Prisma.join(endedStatuses)}))
          ORDER BY e.occurred_at DESC
          LIMIT 1
        `,
      );
      const existingIncidentId = rows.length > 0 ? rows[0].incident_id : null;
      if (!existingIncidentId || !providerDeliveryId) {
        return { existingIncidentId, replay: false };
      }
      const replayRows = await tx.$queryRaw<Array<{ one: number }>>(
        Prisma.sql`
          SELECT 1 AS one
          FROM timeline_events e
          WHERE e.tenant_id = ${tenantId}::uuid
            AND e.incident_id = ${existingIncidentId}::uuid
            AND e.type IN ('incident.triggered', 'trigger.repeated', 'trigger.recovered')
            AND e.payload->'externalRef'->>'deliveryId' = ${ref.deliveryId}
          LIMIT 1
        `,
      );
      return { existingIncidentId, replay: replayRows.length > 0 };
    });
  }

  /**
   * Append a follow-up (repeat, recovery, PagerDuty escalation/resolution) at
   * the next free seq, retrying the optimistic-concurrency 409
   * `IncidentsService.appendSystemEvent` raises when another writer took it.
   * One copy, shared with `PagerDutyWebhookService` (20260904-090804); same
   * three-attempt bound as feature 040's `SelfMonService.appendAtNextSeq`.
   */
  async appendFollowUpAtNextSeq(
    org: TriggerOrg,
    incidentId: string,
    type: string,
    payload: Record<string, unknown>,
    actorId: string,
  ): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await this.incidents.appendSystemEvent(
          org.slug,
          incidentId,
          { type, expectedSeq: await this.nextSeq(org.id, incidentId), payload },
          actorId,
        );
        return;
      } catch (error) {
        const conflict =
          error instanceof ConflictException ||
          (error instanceof Error && /expectedSeq stale/i.test(error.message));
        if (!conflict || attempt === 2) {
          throw error;
        }
      }
    }
  }

  /** The next timeline sequence number for an incident (optimistic concurrency). */
  private async nextSeq(tenantId: string, incidentId: string): Promise<number> {
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.timelineEvent.aggregate({
        where: { incidentId, tenantId },
        _max: { seq: true },
      }),
    );
    const max = rows._max.seq;
    return max === null || max === undefined ? 0 : Number(max) + 1;
  }

  private async recordFollowUp(
    org: TriggerOrg,
    incidentId: string,
    normalized: NormalizedTrigger,
    kind: 'repeat' | 'no-data' | 'recovered',
  ): Promise<void> {
    await this.audit.record({
      tenantId: org.id,
      actorType: 'system',
      actorId: normalized.source,
      action: 'trigger.followed-up',
      targetType: 'incident',
      targetId: incidentId,
      outcome: 'allowed',
      metadata: { source: normalized.source, kind, externalRef: normalized.externalRef ?? null },
    });
  }

  private followUpResult(
    normalized: NormalizedTrigger,
    org: TriggerOrg,
    incidentId: string,
    outcome: 'attached' | 'recorded',
  ): TriggerResult {
    const { entity, proposedSeverity } = resolveTrigger(normalized);
    return {
      outcome,
      incidentId,
      tenantId: org.id,
      entity: { kind: entity.kind, id: entity.id },
      proposedSeverity,
      workspaceUrl: `${this.config.webBaseUrl}/o/${org.slug}/incidents/${incidentId}`,
    };
  }

  private ignoredResult(normalized: NormalizedTrigger, org: TriggerOrg, reason: TriggerIgnoredReason): TriggerResult {
    const { entity, proposedSeverity } = resolveTrigger(normalized);
    this.logger.debug(`Trigger (${normalized.source}) ignored for tenant ${org.id}: ${reason}`);
    return {
      outcome: 'ignored',
      reason,
      incidentId: '',
      tenantId: org.id,
      entity: { kind: entity.kind, id: entity.id },
      proposedSeverity,
      workspaceUrl: '',
    };
  }

  /**
   * specs/20260910-222116-maintenance-suppression-windows (epic #201). Mirrors
   * {@link ignoredResult}'s shape exactly — `incidentId: ''`, `workspaceUrl: ''` — every caller of
   * a trigger-ingest method MUST branch on `outcome === 'suppressed'` explicitly rather than
   * assume "the call returned" means "opened" (senior design review M2).
   */
  private suppressedResult(
    normalized: NormalizedTrigger,
    org: TriggerOrg,
    entity: { kind: string; id: string },
    proposedSeverity: string,
  ): TriggerResult {
    this.logger.debug(`Trigger (${normalized.source}) suppressed by an active maintenance window for tenant ${org.id}`);
    return {
      outcome: 'suppressed',
      incidentId: '',
      tenantId: org.id,
      entity: { kind: entity.kind, id: entity.id },
      proposedSeverity,
      workspaceUrl: '',
    };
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
    // M1: `suppressible: false`, explicit — a human declaring a local investigation is never
    // suppressed by a maintenance window (FR-008/SC-005), stated here rather than inferred from
    // `ingestPath: 'session'` alone.
    return this.ingest(normalized, org, actorUserId, 'session', false, undefined, undefined, undefined, false);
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
   * Deliberately NOT time-bounded, but a room a person has ended no longer takes a repeat (see
   * `findAlertmanagerIncidentByGroupKey`). Not time-bounded matches PagerDuty's own attach lookup, unlike its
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
  ): Promise<{ outcome: 'opened' | 'attached' | 'suppressed'; incidentId: string; workspaceUrl: string }> {
    const existingIncidentId = await this.findAlertmanagerIncidentByGroupKey(org.id, groupKey);
    if (existingIncidentId !== null) {
      return {
        outcome: 'attached',
        incidentId: existingIncidentId,
        workspaceUrl: `${this.config.webBaseUrl}/o/${org.slug}/incidents/${existingIncidentId}`,
      };
    }

    const result = await this.ingest(normalized, org, 'alertmanager', 'alertmanager', true, externalRef);
    // M2 (senior design review): an earlier draft hardcoded `outcome: 'opened'` here regardless
    // of what `result.outcome` actually said — a suppressed call would have reported `'opened'`
    // with an empty `incidentId` and a malformed `workspaceUrl` ending `/incidents/`. Branch on
    // the real outcome instead.
    return { outcome: result.outcome === 'suppressed' ? 'suppressed' : 'opened', incidentId: result.incidentId, workspaceUrl: result.workspaceUrl };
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
    // A room that was resolved, closed or archived does not take a repeat: the same alert firing
    // again later is a new situation, the rule every other automated source already follows
    // ({@link decideForExternalRef}). Without this the first room an alert ever opened would
    // absorb every later firing of it, however long ago a person closed it.
    const endedStatuses = [...DEFAULT_RESOLVED_STATUSES, 'archived'].map((x) => x.toLowerCase());
    const rows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.$queryRaw<Array<{ incident_id: string }>>(
        Prisma.sql`
          SELECT e.incident_id
          FROM timeline_events e
          JOIN incidents i ON i.id = e.incident_id
          WHERE e.tenant_id = ${tenantId}::uuid
            AND e.type = 'incident.triggered'
            AND e.payload->'externalRef'->>'system' = 'alertmanager'
            AND e.payload->'externalRef'->>'id' = ${groupKey}
            AND (i.status IS NULL OR lower(i.status) NOT IN (${Prisma.join(endedStatuses)}))
          ORDER BY e.occurred_at DESC
          LIMIT 1
        `,
      ),
    );
    return rows.length > 0 ? rows[0].incident_id : null;
  }

  /**
   * Open a Demo sandbox room (specs/20261002-124029-practice-rooms) from the alert
   * its scenario raises. A thin wrapper over {@link ingest}, the same core every
   * other entry point ends in, so a demo room is a real incident with a real
   * `incident.triggered` at seq 0. It is its own entry point for three reasons:
   *
   *   - NOT `ingestAutomated`: that one is suppressible, so a maintenance window
   *     could swallow a demo a person just asked for (`suppressible: false` here),
   *     and it runs the dedup decision, which a demo has no use for (the alarm ARN
   *     carries the run's own account id, so it could never match a real alarm).
   *   - Beacon is not started here. The caller marks the room as a demo first and
   *     launches the investigation itself, whatever `DIAGNOSIS_AUTOSTART` says.
   *   - `afterCreate` runs INSIDE the incident's creation transaction, which is
   *     where the caller points its room-scoped connection at the new incident, so
   *     that connection exists from the instant the incident does.
   *
   * `marker` is merged onto the seq-0 `incident.triggered` payload (additive only,
   * like Buzz's provenance: it can never override a field the schema names). The
   * caller passes `{ synthetic: true, practice: { runId } }`, so the room reads as
   * a demo from its first event and no reactor woken by that event can send
   * anything outside the product before `demo.marked` lands.
   *
   * The actor is the alert's source and the credential path is `internal`: no
   * token or session admitted this trigger, the product raised it itself.
   */
  async ingestPractice(
    normalized: NormalizedTrigger,
    org: TriggerOrg,
    afterCreate: (incidentId: string, tx: Prisma.TransactionClient) => Promise<unknown>,
    marker?: Record<string, unknown>,
  ): Promise<TriggerResult> {
    return this.ingest(normalized, org, normalized.source, 'internal', false, normalized.externalRef, afterCreate, marker, false);
  }

  /** Ingest a manual (session) trigger and seed an incident. */
  async ingestManual(
    body: Parameters<typeof normalizeManual>[0],
    slug: string,
    actorUserId: string,
  ): Promise<TriggerResult> {
    const org = await this.resolveOrgBySlug(slug);
    const normalized = normalizeManual(body);
    // M1: `suppressible: false`, explicit — a member's manual trigger is never suppressed by a
    // maintenance window (FR-008/SC-005), stated here rather than inferred from
    // `ingestPath: 'session'` alone.
    return this.ingest(normalized, org, actorUserId, 'session', true, undefined, undefined, undefined, false);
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
    /**
     * Source-specific provenance merged onto the `incident.triggered` payload
     * (feature 20260905-104436-buzz-acp-integration: `buzz: {channelId,
     * messageId, authorPubkey, emoji}`). Additive only — it can never override
     * a field the schema names, because the schema's fields are spread LAST.
     */
    extraTriggeredPayload?: Record<string, unknown>,
    /**
     * specs/20260910-222116-maintenance-suppression-windows (epic #201, story #230). Default
     * `true` — every existing automated call site is unconditionally suppressible; the human
     * callers (`ingestManual`, `ingestEdgeInvestigation`) and `ingestVendorStatus`'s
     * `humanInitiated`-derived call pass `false` explicitly.
     *
     * SENIOR DESIGN REVIEW M1 (feature-blocking): the first draft of this gate keyed on
     * `ingest !== 'session'` instead of a dedicated parameter. That is wrong on this codebase's
     * own terms — `IngestPath`'s doc comment above states plainly it records WHICH CREDENTIAL
     * admitted a trigger, never who/what initiated it, and `ingestVendorStatus` proves the gap
     * concretely: it is called by both a human (`VendorStatusService.declare()`, the FR-012
     * "Declare incident" button) and the automated poller, and both have always stamped the SAME
     * `ingestPath: 'internal'`. Gating on `ingestPath` would have silently suppressed a human
     * clicking "Declare incident" during an active window. `suppressible` is threaded explicitly
     * by every caller instead — see each call site's own comment for why it passes what it does.
     */
    suppressible = true,
  ): Promise<TriggerResult> {
    const { entity, entityDerived, proposedSeverity, severityBasis } =
      resolveTrigger(normalized);

    // Maintenance-window suppression (epic #201, story #230). `this.maintenanceWindows` is
    // `@Optional()` (research.md R4) — absent means every trigger opens exactly as it does today
    // (fail-open on the suppression FEATURE, matching how `configStore`/`installs` already
    // default when absent).
    if (suppressible && this.maintenanceWindows) {
      const matched = await this.maintenanceWindows.isSuppressed(org.id, {
        source: normalized.source,
        entityId: entity.id,
      });
      if (matched.length > 0) {
        await this.maintenanceWindows.recordSuppressed(org.id, matched, {
          source: normalized.source,
          entityKind: entity.kind,
          entityId: entity.id,
          rawSummary: normalized.rawSummary,
          occurredAt: normalized.occurredAt,
        });
        return this.suppressedResult(normalized, org, entity, proposedSeverity);
      }
    }

    // `afterCreate` (story #207) runs INSIDE the incident-creation transaction,
    // so a caller's own row commits with the incident or not at all. Without it
    // the call is exactly what it has always been — one `incidents.create()`,
    // owning its own transaction — so no existing trigger path changes.
    // A Demo sandbox room says so on its seq-0 alert (`ingestPractice`); the create
    // is told too, so `incident.created` reports `is_demo: true`. Every other caller
    // reaches `create` with exactly the arguments it always did.
    const synthetic = extraTriggeredPayload?.['synthetic'] === true;
    const incident = afterCreate
      ? await withTenant(this.prisma, org.id, async (tx) => {
          const created = synthetic
            ? await this.incidents.create(org.slug, actorId, tx, 'trigger', undefined, true)
            : await this.incidents.create(org.slug, actorId, tx, 'trigger');
          await afterCreate(created.id, tx);
          return created;
        })
      : await this.incidents.create(org.slug, actorId, undefined, 'trigger');

    // `incident.triggered` is the incident's first timeline event (seq 0).
    // 20260921-112107 (research R1, FR-003). The FULL resolved entity — `kind`
    // verbatim (nothing flattens it any more), `relations` when the provider
    // resolved a chain (this line used to write `{kind, id}` only, which is
    // where the ALB → service chain was lost), `label` when it has one — and
    // `entityKey` ONLY when the entity came from a real hint with a non-empty
    // id. A title placeholder (`{ kind: 'unknown', id: title }`) keeps its
    // display shape on the wire but never forms a key, so it can never reach
    // a resource page.
    const hasKey = entityDerived === 'hint' && entity.id.trim().length > 0;
    const triggeredPayload: IncidentTriggeredPayload = {
      source: normalized.source,
      title: normalized.title,
      entity: {
        kind: entity.kind,
        id: entity.id,
        ...(entity.label ? { label: entity.label } : {}),
        ...(entity.relations && entity.relations.length > 0
          ? { relations: entity.relations.map((r) => ({ kind: r.kind, id: r.id })) }
          : {}),
      },
      ...(hasKey ? { entityKey: entityKey(entity) } : {}),
      rawSummary: normalized.rawSummary,
      ingest,
      ...(externalRef ? { externalRef } : {}),
      // specs/20260921-101054-war-room-chat-context (FR-026): the provider's
      // runbook/dashboard/alert links, already http(s)-only and capped by
      // `normalizeTriggerLinks`; omitted (not `[]`) when the source found none.
      ...(normalized.links?.length ? { links: normalized.links } : {}),
      // specs/20261017-oncall-routing-autopage (review 4): the facts routing
      // rules read, capped, never the raw payload.
      routing: routingFactsOf(normalized, proposedSeverity),
    };
    await this.incidents.appendSystemEvent(
      org.slug,
      incident.id,
      {
        type: TRIGGER_EVENT_TYPES.INCIDENT_TRIGGERED,
        expectedSeq: 0,
        payload: { ...(extraTriggeredPayload ?? {}), ...triggeredPayload },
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

    // `category.suggested` (seq 2) — 639-incident-classification (FR-002/
    // FR-005). Omitted entirely when the source has no mapped category
    // (FR-004: absence of an event, not a null-payload event) — the literal
    // `2` is illustrative of "the next seq after severity.proposed", not a
    // global invariant; `expectedSeq` is enforced per-append against the
    // incident's actual tail, so a future event lands wherever the tail
    // actually is regardless of whether this one fired.
    //
    // S3 (senior design review): wrapped non-fatally. This classification
    // carries no information the incident actually needs to exist — a 409/
    // failure here must never abort ingest of a REAL alert (whose row and
    // `incident.triggered`/`severity.proposed` already committed above) or
    // 500 the provider's webhook over a badge. A logged skip is enough;
    // the incident simply stays unclassified, exactly as if the source had
    // no mapping at all.
    const suggestedCategory = suggestCategoryForSource(normalized.source);
    if (suggestedCategory) {
      const categoryPayload: CategorySuggestedPayload = {
        category: suggestedCategory,
        source: normalized.source,
      };
      try {
        await this.incidents.appendSystemEvent(
          org.slug,
          incident.id,
          {
            type: TRIGGER_EVENT_TYPES.CATEGORY_SUGGESTED,
            expectedSeq: 2,
            payload: { ...categoryPayload },
          },
          actorId,
        );
      } catch (e) {
        this.logger.warn(
          `category.suggested append failed for incident ${incident.id} (non-fatal, incident stays unclassified): ${(e as Error).message}`,
        );
      }
    }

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
      this.autostartDiagnosis(org, incident.id, actorId);
    }

    return {
      outcome: 'opened',
      incidentId: incident.id,
      tenantId: org.id,
      entity: { kind: entity.kind, id: entity.id },
      proposedSeverity,
      workspaceUrl: `${this.config.webBaseUrl}/o/${org.slug}/incidents/${incident.id}`,
    };
  }

  /**
   * Fire-and-forget start of the Diagnosis Agent for a freshly opened incident. It must never block or fail
   * the trigger response. When the AI guard REFUSES the run (a cap, the kill switch, an unverified owner),
   * the incident is still open and intake is unaffected, but the room used to learn nothing: only a log
   * line was written (review S2 of PR #2354). The trigger-ingest process runs the launcher inline, so the
   * refusal surfaces here as an exception, and the room is told as the queue consumer's path already does:
   * an `agent.run.gaveup` event carrying the reason.
   */
  private autostartDiagnosis(org: TriggerOrg, incidentId: string, actorId: string): void {
    void this.diagnosis.launch(org.slug, incidentId, actorId, org.id).catch(async (e: unknown) => {
      if (e instanceof AiGuardrailException) {
        this.logger.log(`auto-start diagnosis refused by an AI guardrail (${e.refusal.code}) on incident ${incidentId}`);
        await this.diagnosis.recordRefused(org.slug, incidentId, e.refusal).catch(() => undefined);
        return;
      }
      this.logger.warn(`auto-start diagnosis failed: ${(e as Error).message}`);
    });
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
 * The routing facts stamped on `incident.triggered` (specs/20261017-oncall-routing-autopage,
 * review 4): the proposed severity, the alert's own state and priority strings, and its
 * bounded tags. Each string is cut to 64 characters; the tags were already bounded by
 * `normalizeTriggerTags`. Nothing else from the delivery is carried.
 */
export function routingFactsOf(normalized: NormalizedTrigger, proposedSeverity: string): IncidentRoutingFacts {
  const cut = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 64) : undefined);
  const state = cut(normalized.severityHints?.state);
  const priority = cut(normalized.severityHints?.priority);
  return {
    severity: String(proposedSeverity).slice(0, 16),
    ...(state ? { state } : {}),
    ...(priority ? { priority } : {}),
    ...(normalized.tags && Object.keys(normalized.tags).length ? { tags: { ...normalized.tags } } : {}),
  };
}
