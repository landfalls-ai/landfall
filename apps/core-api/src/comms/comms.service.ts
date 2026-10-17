// comms.service.ts — stakeholder comms (feature 009). Drafts status updates from
// incident state, and gates every outbound message (draft → HUMAN approval →
// send-at-most-once) through a CommsAdapter — the only registered one is dry-run
// simulation (no real external send). Inbound replies are read-only context.
import { ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import {
  approvedEvent,
  buildMilestoneMessage,
  buildStatusUpdate,
  canSend,
  draftedEvent,
  EmailCommsAdapter,
  failedEvent,
  inboundEvent,
  isHumanOnlyChannel,
  isJiraChannel,
  isPagingChannel,
  JiraCommsAdapter,
  parseJiraTarget,
  parsePagingTarget,
  reduceAll,
  reduceMessage,
  selectAdapter,
  sentEvent,
  SimulationCommsAdapter,
  SlackCommsAdapter,
  BuzzCommsAdapter,
  TeamsCommsAdapter,
  TelegramCommsAdapter,
  MockHttpCommsAdapter,
  PagerDutyCommsAdapter,
  OpsgenieCommsAdapter,
  type CommsAdapter,
  type CommsEvent,
  type EmailSendPort,
  type EstablishedFindingInput,
  type IncidentStateInput,
  type OutboundAction,
  type SystemApprovalRule,
  systemRuleAllows,
} from '@landfall/comms';
import { AppConfigService } from '@landfall/config';
import { sanitizeDisplayName } from '@landfall/edge-consolidation';
import { projectFollowUps } from '@landfall/follow-ups';
import { classifyClaims } from '@landfall/mcp-gateway';
import { projectClaims, projectVetting, type VettingEvent } from '@landfall/vetting';
import type { TimelineEvent } from '@landfall/contracts';
import { AdmissionGateService } from '../vetting/admission-gate.service';
import { toClaimLikes, verifiedSeqsOf } from '../org-memory/claim-mapping';
import { MailTransport } from '../mail/mail-transport.port';
import { IncidentsService } from '../incidents/incidents.service';
import { isSyntheticTimeline } from '../incidents/incident-events';
import { IntegrationsService } from '../integrations/integrations.service';
import { draftMessageOnce, type DraftOnceArgs, type DraftOnceResult } from './draft-once';

/**
 * Where the Comms tab's status update goes when the page names no channel. The
 * tab reads it back from `statusUpdate().delivery.channel`, so the page and the
 * server agree on one channel instead of each hard-coding it.
 */
export const DEFAULT_STATUS_CHANNEL = '#incidents';

/** The system actor a rule-based approval is recorded under. */
const RULE_APPROVER = 'oncall-service';

/** Whether an approved message to `channel` would actually be delivered. */
export interface CommsDelivery {
  channel: string;
  /** True only when the adapter `send()` would pick can actually reach its
   * provider for this tenant (see `deliveryFor`). False otherwise: the message
   * is recorded in the room and goes nowhere a stakeholder would see it. */
  connected: boolean;
}

/** The provider follow-ups that say whether an alert is still firing. */
const FOLLOW_UP_TYPES = new Set(['trigger.recovered', 'trigger.repeated']);

interface DraftBody {
  channel: string;
  body?: string;
  /**
   * The message class. Landfall Edge US8 adds `'bridge-entry'` to the family
   * (`status-update` | `milestone` | `page` | `channel-mirror` | `bridge-entry`)
   * DELIBERATELY rather than opening a parallel path: a bridged entry is an
   * outbound message to a customer workspace, so it must sit inside the SAME
   * `comms.message.*` event family and the SAME draft → approve → send gate
   * every other one does. A second path to a real workspace is exactly what
   * research.md R10 rejects.
   */
  kind?: string;
  milestone?: string;
  detail?: string;
  nextUpdateMins?: number;
  impact?: string;
  /** Interactive affordances (US8), provider-neutral. Part of the VERSIONED
   * content, so an edit to them invalidates an approval given to the old ones. */
  actions?: readonly OutboundAction[];
}

@Injectable()
export class CommsService {
  // Registered adapters, tried in order. Feature 016: when COMMS_WEBHOOK_URL is set
  // (dev/CI), a real HTTP post goes to that LOCAL mock endpoint; otherwise the
  // dry-run SimulationCommsAdapter is the only path. Real providers (Slack/Teams/
  // PagerDuty) plug in behind the feature-018 credential wizard — never here.
  private readonly baseAdapters: CommsAdapter[];

  constructor(
    private readonly incidents: IncidentsService,
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly integrations: IntegrationsService,
    // MailTransport, NOT MailerService (senior design review Finding M2):
    // MailerService.send() never throws, which would make comms.message.failed
    // unreachable for a real mail failure. MailTransport is already
    // @Global()-exported by MailModule, so this needs no CommsModule change
    // at all (research.md R8, revised).
    private readonly mailTransport: MailTransport,
    // 2026-09-28 (comms copy): the draft quotes what the room has ADMITTED, so
    // it reads the same effective gate the Context tab, the postmortem headline
    // and the connector brief read. Provided directly in CommsModule (it needs
    // only the two global modules), the IncidentsModule precedent. Optional so
    // a unit harness that builds this service by hand keeps compiling; without
    // it the draft falls back to the ENFORCING gate, the conservative reading.
    @Optional() private readonly admissionGate?: AdmissionGateService,
  ) {
    const url = this.config.commsWebhookUrl;
    this.baseAdapters = url ? [new MockHttpCommsAdapter(url), new SimulationCommsAdapter()] : [new SimulationCommsAdapter()];
  }

  /**
   * The adapters to try, in order, for a given tenant (feature 028). The dry-run
   * SimulationCommsAdapter is ALWAYS present and last. The real SlackCommsAdapter is
   * prepended ONLY when the tenant has Slack creds configured AND has explicitly
   * enabled real egress (default-OFF, FR-005/SC-004/SC-008); otherwise every send
   * is simulated. A Slack-shaped channel is then served by Slack; everything else
   * (and the unmatched sentinel) still falls through to simulation.
   */
  private async adaptersFor(slug: string): Promise<CommsAdapter[]> {
    const chatAdapters: CommsAdapter[] = [];
    try {
      if (await this.integrations.isRealEgress(slug)) {
        // pluggable-core US4 (research.md R18): every chat adapter takes a
        // RESOLVER that hands back the tenant's already-credential-bound
        // `ChatPort` for one provider (or undefined when that provider is not
        // configured for the tenant, which the adapter records as a failure).
        // The tenant id comes from the SEND context, so a port can only ever be
        // bound to the tenant whose message is being sent (FR-018).
        const chat = (providerId: string) => (tenantId: string) => this.integrations.chatSendPortFor(tenantId, providerId);
        const slack = new SlackCommsAdapter(chat('slack'));
        // 20260905-104436-buzz-acp-integration: Buzz targets (`buzz:<channel>…`) are served
        // by the Buzz adapter; it answers only its own prefix, so a Slack-shaped channel is
        // unaffected and everything else still falls through to simulation.
        const buzz = new BuzzCommsAdapter((cfg) => this.integrations.buzzRelayPort(cfg), this.integrations.buzzConfigResolver());
        // Teams (`teams:` targets) and Telegram (`telegram:` targets) under the SAME
        // real-egress rule as Slack; `selectAdapter` matches them by channel kind.
        const teams = new TeamsCommsAdapter(chat('teams'));
        const telegram = new TelegramCommsAdapter(chat('telegram'));
        // Email (`email:<address>` targets, epic #197): no per-tenant credential
        // to resolve -- one process-wide port bound directly to MailTransport
        // (NOT MailerService, which never throws -- Finding M2). MailTransport
        // DOES throw on a genuine delivery failure (MailTransportRejectedError
        // for a malformed/refused recipient, or any other transport error);
        // caught here so it is recorded as comms.message.failed rather than an
        // unhandled rejection.
        const emailPort: EmailSendPort = async (to, email) => {
          try {
            await this.mailTransport.send(to, email);
            return { ok: true };
          } catch (e) {
            return { ok: false, error: (e as Error).message };
          }
        };
        const email = new EmailCommsAdapter(emailPort);
        chatAdapters.push(slack, buzz, teams, telegram, email);
      }
    } catch {
      // config lookup failed → stay on the safe default (simulation only) for chat.
    }
    // 195-paging-sync (senior design review finding M5): PagerDuty/Opsgenie are
    // registered UNCONDITIONALLY — NOT behind `isRealEgress` above. An org with
    // a paging provider configured and no chat provider configured must still
    // reach a real write once it enables that provider's OWN write flag; each
    // adapter resolves that flag itself at `send()` time (research.md R4) and
    // returns an explicit `failed` result, never `simulated: true`, when
    // disabled or unconfigured (S7) — so registering them always is what makes
    // that explicit rejection reachable at all (a channel they don't claim would
    // otherwise fall through to `SimulationCommsAdapter`'s silent "simulated").
    const pagerduty = new PagerDutyCommsAdapter((tenantId) => this.integrations.pagerDutyWriteAccessFor(tenantId));
    const opsgenie = new OpsgenieCommsAdapter((tenantId) => this.integrations.opsgenieWriteAccessFor(tenantId));
    // specs/20261017-120818-jira-follow-ups: Jira, registered unconditionally for
    // the same reason (its own write flag, an explicit failure when off).
    const jira = new JiraCommsAdapter((tenantId) => this.integrations.jiraWriteAccessFor(tenantId));
    return [...chatAdapters, pagerduty, opsgenie, jira, ...this.baseAdapters];
  }

  /**
   * The Comms tab's read: the status-update draft (sends nothing) plus whether
   * an approved message to the tab's channel would be delivered anywhere, so
   * the page can say so BEFORE a person approves rather than after.
   */
  async statusUpdate(slug: string, incidentId: string, opts?: { impact?: string; nextUpdateMins?: number; channel?: string }) {
    const channel = opts?.channel?.trim() || DEFAULT_STATUS_CHANNEL;
    const [draft, delivery] = await Promise.all([this.buildStatusUpdateDraft(slug, incidentId, opts), this.deliveryFor(slug, channel, incidentId)]);
    return { ...draft, delivery };
  }

  /**
   * Whether this incident is a demo room (specs/20261002-124029-practice-rooms,
   * FR-026): the first-run guided demo or a Demo sandbox run, marked by the server
   * with `demo.marked { synthetic: true }` (a type no client can post). Nothing
   * said in a demo room leaves the product: every send from one goes to the
   * dry-run simulation adapter, whatever the organization has connected and
   * whatever its egress switch says. Channel mirrors, Buzz posts and pages all
   * egress through `send`, so this one gate covers them.
   */
  private async isDemoRoom(slug: string, incidentId: string): Promise<boolean> {
    return isSyntheticTimeline(await this.events(slug, incidentId));
  }

  /**
   * The status-update draft, built from the incident's real state (2026-09-28):
   * its title and room id, its severity (absent, not "SEV-?", when unset), its
   * status and lifecycle stage, whether its alert has since recovered, and the
   * findings the room has established. "Established" is decided exactly as the
   * connector brief decides it (`classifyClaims` over the claims projection
   * under the tenant's effective gate, quarantined claims dropped), which
   * establishes nothing claim-shaped while the gate is off or in shadow.
   */
  private async buildStatusUpdateDraft(slug: string, incidentId: string, opts?: { impact?: string; nextUpdateMins?: number }) {
    const [state, timeline] = await Promise.all([this.incidents.getState(slug, incidentId), this.incidents.getTimeline(slug, incidentId)]);
    const inner = (state.state ?? {}) as {
      title?: string | null;
      displayId?: string | null;
      severity?: string | null;
      status?: string | null;
      stage?: string | null;
      alertEntity?: { id?: string; label?: string } | null;
    };
    const lastFollowUp = [...timeline].reverse().find((e) => FOLLOW_UP_TYPES.has(e.type ?? ''));
    const input: IncidentStateInput = {
      title: inner.title ?? undefined,
      displayId: inner.displayId ?? undefined,
      severity: inner.severity ?? undefined,
      status: inner.status ?? undefined,
      stage: inner.stage ?? undefined,
      alertRecovered: lastFollowUp?.type === 'trigger.recovered',
      entity: inner.alertEntity?.label ?? inner.alertEntity?.id ?? undefined,
      findings: await this.establishedFindings(slug, timeline),
      impact: opts?.impact,
      nextUpdateMins: opts?.nextUpdateMins,
    };
    return buildStatusUpdate(input);
  }

  /**
   * The room's ESTABLISHED findings, oldest first: exactly what `classifyClaims`
   * (the connector brief's and org memory's confidence rule) calls
   * `established`, so the stakeholder draft can never be more confident than
   * the brief a responder's agent reads.
   *
   * That rule is why the gate mode matters here. With the gate `off` or in
   * `shadow`, `projectClaims` puts EVERY claim in `admittedSeqs` as a
   * pass-through (libs/vetting `ClaimsProjection`), so reading that set
   * directly would quote an agent's unreviewed guess as the cause. The
   * classifier's gate-off branch makes nothing claim-shaped established, and
   * so the draft says "investigating" with no cause until the room turns the
   * gate on and admits something. Disabling the check makes the draft more
   * cautious, never less.
   */
  private async establishedFindings(slug: string, timeline: readonly TimelineEvent[]): Promise<EstablishedFindingInput[]> {
    const events: VettingEvent[] = timeline.map((e) => ({
      seq: e.seq,
      type: e.type ?? '',
      actorType: (e.actorType as 'human' | 'system' | undefined) ?? undefined,
      actorId: e.actorId ?? undefined,
      occurredAt: e.occurredAt ?? undefined,
      payload: (e.payload ?? {}) as Record<string, unknown>,
    }));
    const gate = this.admissionGate ? await this.admissionGate.effectiveGate(slug).catch(() => null) : null;
    // No gate read (no service, or the read failed) ⇒ ENFORCING: quote only
    // what was explicitly admitted. A gate that WAS read and is off or shadow
    // is taken at its word, and the classifier then establishes nothing.
    const gateEnabled = gate ? gate.gateEnabled : true;
    const claims = projectClaims(events, {
      ...(gate?.policy ? { policy: gate.policy } : {}),
      gateEnabled,
      ...(gate?.gateEnabledAt ? { gateEnabledAt: gate.gateEnabledAt } : {}),
      now: new Date().toISOString(),
    });
    const established = classifyClaims(toClaimLikes(claims.claims), {
      gateEnabled,
      admittedSeqs: new Set(claims.admittedSeqs),
      quarantinedSeqs: new Set(projectVetting(events).quarantinedSeqs),
      verifiedSeqs: verifiedSeqsOf(events),
    }).filter((c) => c.confidence === 'established');
    return established.map((c) => ({ statement: c.statement, claimClass: c.claimClass }));
  }

  /**
   * Would an approved message to `channel` reach anyone? First the same
   * adapter selection `send()` makes, then whether THAT adapter's provider is
   * usable for this tenant. Selection alone is not enough: every chat adapter
   * is registered once ANY chat provider is connected, and the paging
   * adapters always are, so an org with only Teams would see a `#channel`
   * picked by the Slack adapter that then fails "slack not configured".
   *
   * Connected only when:
   *   - a provider adapter is picked and `commsProviderReady` says the tenant
   *     can send through it (egress or write flag, exactly one connection);
   *   - email is picked and mail goes out over SMTP (the in-memory transport
   *     delivers nothing);
   * and never for the dry-run simulation adapter or the local test webhook
   * (`COMMS_WEBHOOK_URL`, dev and CI only), which reach no stakeholder. A
   * lookup failure reads as not connected: the page must never promise a
   * delivery it cannot vouch for.
   */
  async deliveryFor(slug: string, channel: string, incidentId?: string): Promise<CommsDelivery> {
    try {
      // A demo room delivers nowhere, and the page says so before anyone approves.
      if (incidentId && (await this.isDemoRoom(slug, incidentId))) return { channel, connected: false };
      const adapter = selectAdapter(await this.adaptersFor(slug), channel);
      // A human-only channel (paging or Jira; review finding 3) is answered by
      // its own provider's write readiness and nothing else: never by the
      // simulation adapter, so the page never promises a delivery the send
      // would refuse.
      if (isHumanOnlyChannel(channel)) {
        return { channel, connected: Boolean(adapter && adapter.channelKinds().length) && (await this.integrations.commsProviderReady(slug, adapter!.id)) };
      }
      if (!adapter || adapter.id === 'simulation' || adapter.id === 'mock-http') return { channel, connected: false };
      if (adapter.id === 'email') return { channel, connected: this.mailTransport.name === 'smtp' };
      return { channel, connected: await this.integrations.commsProviderReady(slug, adapter.id) };
    } catch {
      return { channel, connected: false };
    }
  }

  async draft(slug: string, incidentId: string, author: string, b: DraftBody, extra?: Record<string, unknown>) {
    await this.assertDraftAllowed(slug, incidentId, b, extra);
    const body = b.body ?? (b.milestone ? buildMilestoneMessage(b.milestone, b.detail ?? '') : (await this.buildStatusUpdateDraft(slug, incidentId, { impact: b.impact, nextUpdateMins: b.nextUpdateMins })).text);
    const messageId = `msg-${randomUUID()}`;
    const ev = draftedEvent(messageId, b.channel, body, b.kind ?? (b.milestone ? 'milestone' : 'status-update'), new Date().toISOString(), b.actions ?? []);
    // feature 028: paging/mirror drafts carry extra payload fields (idempotencyKey,
    // responderId, dashboardUrl, onboardingSnippet, statusHash) so they stay inside
    // the SAME comms.message.* family + approval gate rather than a parallel path.
    const payload = extra ? { ...ev.payload, ...extra } : ev.payload;
    await this.append(slug, incidentId, ev.type, payload, author);
    return { messageId, version: String(ev.payload.version), status: 'drafted' as const, body };
  }

  /** The draft-time channel checks every draft path runs, before anything is appended. */
  private async assertDraftAllowed(slug: string, incidentId: string, b: { channel: string; kind?: string }, extra?: Record<string, unknown>): Promise<void> {
    if (isPagingChannel(b.channel)) await this.assertPagingDraftAllowed(slug, incidentId, b);
    if (isJiraChannel(b.channel)) await this.assertJiraDraftAllowed(slug, incidentId, b, extra);
  }

  /**
   * An at-most-once draft keyed by `args.idempotencyKey` (review finding 12; see
   * `draft-once.ts`), after the same draft-time channel checks `draft()` runs.
   * Approval and send stay the caller's: `approve` for a person's own approval,
   * `approveByRule` for a named system rule, then `send`.
   */
  async draftOnce(slug: string, incidentId: string, args: DraftOnceArgs): Promise<DraftOnceResult> {
    await this.assertDraftAllowed(slug, incidentId, { channel: args.channel, kind: args.kind }, args.extra);
    return draftMessageOnce(this.incidents, slug, incidentId, args);
  }

  /**
   * Draft-time rejection for a Jira channel (specs/20261017-120818-jira-follow-ups,
   * senior design review finding 1). The generic comms route could otherwise
   * draft `jira:create:<ANY PROJECT>:<anything>` and have a member approve a
   * ticket nobody asked for in a project nobody configured. Refused BEFORE any
   * event is appended, each an explicit `ForbiddenException`:
   *   1. the channel parses (`create` is the only verb);
   *   2. not a demo room (nothing in one leaves the product);
   *   3. Jira write access resolves for this tenant (configured, its write flag
   *      on, the platform switch on);
   *   4. the kind is `jira-create`;
   *   5. the project is the one the organization configured;
   *   6. `extra.followUpId` names the channel's follow-up, and that follow-up
   *      exists on THIS incident and is not linked yet.
   * The FollowUpsService push supplies all of these; the generic route
   * (`CommsController.draft`) passes no `extra`, so it can never pass check 6.
   */
  private async assertJiraDraftAllowed(slug: string, incidentId: string, b: { channel: string; kind?: string }, extra?: Record<string, unknown>): Promise<void> {
    let target;
    try {
      target = parseJiraTarget(b.channel);
    } catch {
      throw new ForbiddenException({ error: 'invalid-jira-channel' });
    }
    const tl = await this.incidents.getTimeline(slug, incidentId);
    if (isSyntheticTimeline(tl)) throw new ForbiddenException({ error: 'jira-not-available-in-practice-room' });
    const access = await this.integrations.jiraWriteAccessFor(await this.resolveTenantId(slug));
    if (!access.ok) throw new ForbiddenException({ error: 'jira-writes-not-enabled', reason: access.reason });
    if ((b.kind ?? '') !== 'jira-create') throw new ForbiddenException({ error: 'kind-not-eligible-for-jira-channel', kind: b.kind ?? '' });
    if (target.projectKey !== access.projectKey) throw new ForbiddenException({ error: 'jira-project-not-configured' });
    if (extra?.['followUpId'] !== target.followUpId) throw new ForbiddenException({ error: 'jira-follow-up-mismatch' });
    const followUp = projectFollowUps(
      tl.map((e) => ({ seq: e.seq, type: e.type ?? '', actorType: e.actorType ?? undefined, occurredAt: e.occurredAt ?? undefined, payload: (e.payload ?? {}) as Record<string, unknown> })),
    ).find((f) => f.followUpId === target.followUpId);
    if (!followUp || followUp.link) throw new ForbiddenException({ error: 'no-unlinked-follow-up' });
  }

  /**
   * Draft-time rejection for a paging channel (195-paging-sync, R11/S7): refuse
   * BEFORE any event is appended, so nothing that could never be approved sits
   * on the timeline. Checked here, not just hidden in the UI, because the UI
   * hiding the button is not a security boundary.
   *
   * Three checks, all explicit `ForbiddenException`s (never a silent no-op):
   *   1. The provider's write-enable flag must be on for this tenant (M5) — an
   *      org that has not opted in must never see a response shaped like a
   *      success (S7).
   *   2. Only `pd-action`/`og-action` kinds, or a `status-update`/`milestone`
   *      addressing the provider's `note` verb specifically (FR-007's
   *      human-explicit mirror), may target a paging channel — any other kind
   *      is refused, reusing the CONCEPT of feature-028's channel-mirror
   *      allow-list discipline (which mirror-eligible kinds exist), not its
   *      mechanism (research.md R9).
   *   3. The channel's external id must match the room's own linked PD
   *      incident / OG alert — there is no "create" flow in v1 (M2/M3), so
   *      every paging draft addresses an EXISTING, already-linked external id.
   */
  private async assertPagingDraftAllowed(slug: string, incidentId: string, b: { channel: string; kind?: string }): Promise<void> {
    const target = parsePagingTarget(b.channel);
    const status = await this.integrations.getPagingWriteStatus(slug);
    const writeEnabled = target.provider === 'pagerduty' ? status.pagerDuty.writeEnabled : status.opsgenie.writeEnabled;
    if (!writeEnabled) {
      throw new ForbiddenException({ error: 'paging-writes-not-enabled', provider: target.provider });
    }
    const kind = b.kind ?? '';
    const pagingKind = target.provider === 'pagerduty' ? 'pd-action' : 'og-action';
    const mirrorEligible = (kind === 'status-update' || kind === 'milestone') && target.action === 'note';
    if (kind !== pagingKind && !mirrorEligible) {
      throw new ForbiddenException({ error: 'kind-not-eligible-for-paging-channel', kind, provider: target.provider });
    }
    const linkedId = await this.resolveLinkedExternalId(slug, incidentId, target.provider);
    if (!linkedId || linkedId !== target.externalId) {
      throw new ForbiddenException({ error: 'no-linked-incident', provider: target.provider });
    }
  }

  /** The room's own linked PD incident id / OG alert id, or `null`. Duplicated
   * (rather than shared with `PagingLinkService`, deliberately: `PagingLinkService`
   * itself calls `CommsService.draft()`, and this method is called FROM
   * `draft()` — importing `PagingLinkService` here would be a circular DI
   * between two providers in the same module) — the query is a few lines and
   * this keeps both services free of a cycle. */
  private async resolveLinkedExternalId(slug: string, incidentId: string, provider: 'pagerduty' | 'opsgenie'): Promise<string | null> {
    if (provider === 'pagerduty') {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      for (const e of tl) {
        if (e.type !== 'incident.triggered') continue;
        const ref = (e.payload as Record<string, unknown> | undefined)?.externalRef as Record<string, unknown> | undefined;
        if (ref?.system === 'pagerduty' && typeof ref.id === 'string' && ref.id) return ref.id;
      }
      return null;
    }
    const tenantId = await this.resolveTenantId(slug);
    const row = await withTenant(this.prisma, tenantId, (tx) => tx.opsgenieAlertLink.findFirst({ where: { tenantId, incidentId }, select: { opsgenieAlertId: true } }));
    return row?.opsgenieAlertId ?? null;
  }

  /**
   * `opts.viaStandingApproval` (195-paging-sync, senior design review finding
   * M4): set ONLY by a programmatic, standing-approval-authorized caller —
   * currently the ONE such caller in the codebase, `ChannelMirrorService.
   * bridgeEntry`'s auto-send branch (feature 056). The real HTTP route
   * (`CommsController.approve`) NEVER sets it, so a genuine per-message human
   * click is completely unaffected by this guard, on every channel, always.
   * When set AND the message addresses a paging channel, this throws BEFORE
   * recording an `approved` event — the one mechanism that could otherwise
   * silently authorize a PD/OG write with no per-message human decision behind
   * it, which is exactly the autonomous-write posture Principle V forbids for
   * this feature (see spec.md's Constitution Check, point 3).
   */
  async approve(slug: string, incidentId: string, author: string, messageId: string, version: string, opts?: { viaStandingApproval?: boolean }) {
    const m = reduceMessage(messageId, await this.events(slug, incidentId));
    if (!m) throw new NotFoundException(`message ${messageId} not found`);
    // Review finding 3: every human-only channel (paging AND Jira), one predicate.
    if (opts?.viaStandingApproval && isHumanOnlyChannel(m.channel)) {
      throw new ForbiddenException('a standing/auto approval cannot authorize a PagerDuty/Opsgenie/Jira write; a human must approve this message directly');
    }
    const ev = approvedEvent(messageId, version || m.version, author, new Date().toISOString(), await this.approverName(author));
    await this.append(slug, incidentId, ev.type, ev.payload, author);
    return { messageId, status: 'approved' as const };
  }

  /**
   * A SYSTEM approval under a named rule (`SYSTEM_APPROVAL_RULES`): the
   * automatic catch-up brief (specs/20261017-103618-handoff-brief, research R3),
   * the business-impact subscriber update (specs/20261017-business-impact-v2
   * slice 6) and the routed automatic page
   * (specs/20261017-oncall-routing-autopage, review 7). It is recorded honestly as `actorType: 'system'` by
   * `oncall-service` with `rule` in the payload, never stamped as a human, and
   * `canSend` accepts it only for a kind the rule lists on a channel that is
   * not human-only. A message the rule cannot open is refused here BEFORE
   * anything is written, so the timeline never holds an approval that could
   * not be honoured.
   */
  async approveByRule(slug: string, incidentId: string, messageId: string, version: string, rule: SystemApprovalRule) {
    const m = reduceMessage(messageId, await this.events(slug, incidentId));
    if (!m) throw new NotFoundException(`message ${messageId} not found`);
    if (isHumanOnlyChannel(m.channel)) {
      throw new ForbiddenException('a rule-based approval cannot authorize a PagerDuty/Opsgenie/Jira write; a human must approve this message directly');
    }
    if (!systemRuleAllows(rule, m.kind, m.channel)) {
      throw new ForbiddenException(`the rule "${rule}" cannot approve a ${m.kind} message to this channel`);
    }
    const ev = approvedEvent(messageId, version || m.version, RULE_APPROVER, new Date().toISOString(), undefined, rule);
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(slug, incidentId, { type: ev.type, expectedSeq, payload: ev.payload }, RULE_APPROVER);
        return { messageId, status: 'approved' as const };
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    throw new ConflictException('could not append rule approval after retries');
  }

  /**
   * The approver's display name, for the ledger (2026-09-28): it used to print
   * the raw user id. The same lookup `ParticipantActorService` stamps names
   * with. `undefined` for a non-user approver (a standing approval's system
   * actor) or on any lookup failure; the name is display only and never part
   * of the gate.
   */
  private async approverName(author: string): Promise<string | undefined> {
    try {
      const user = await this.prisma.user.findUnique({ where: { id: author }, select: { displayName: true, email: true } });
      if (!user) return undefined;
      return sanitizeDisplayName(user.displayName) || user.email.split('@')[0] || undefined;
    } catch {
      return undefined;
    }
  }

  /** Gated send: re-derive state, apply canSend, then invoke the (simulation) adapter. */
  async send(slug: string, incidentId: string, sender: string, messageId: string) {
    const events = await this.events(slug, incidentId);
    const m = reduceMessage(messageId, events);
    if (!m) throw new NotFoundException(`message ${messageId} not found`);
    // A demo room sends nothing outside the product: the dry-run simulation adapter
    // is the only one it is ever offered (see `isDemoRoom`). Decided from the same
    // timeline read the message itself was reduced from.
    const adapters = isSyntheticTimeline(events) ? [new SimulationCommsAdapter()] : await this.adaptersFor(slug);
    const adapter = selectAdapter(adapters, m.channel);
    const decision = canSend(m, adapter !== undefined);
    if (!decision.ok) return { messageId, status: 'rejected' as const, reason: decision.reason };
    const tenantId = await this.resolveTenantId(slug);
    const now = () => new Date().toISOString();
    try {
      // `m.actions` comes off the DRAFTED event, not off the caller — the send
      // path re-derives everything from the timeline so what ships is what was
      // approved, actions included (US8; `versionOf` binds them to the version
      // the approval names).
      const result = await adapter!.send({ channel: m.channel, body: m.body, ...(m.actions ? { actions: m.actions } : {}) }, { tenantId, incidentId, sentBy: sender });
      if (result.ok) {
        const ev = sentEvent(messageId, m.version, m.channel, result, sender, now());
        await this.append(slug, incidentId, ev.type, ev.payload, sender);
        return { messageId, status: 'sent' as const, simulated: result.simulated, output: result.output, egressMode: result.simulated ? ('simulated' as const) : ('real' as const) };
      }
      const fe = failedEvent(messageId, m.version, result.error ?? 'adapter reported failure', sender, now());
      await this.append(slug, incidentId, fe.type, fe.payload, sender);
      return { messageId, status: 'failed' as const, reason: result.error };
    } catch (e) {
      const fe = failedEvent(messageId, m.version, (e as Error).message, sender, now());
      await this.append(slug, incidentId, fe.type, fe.payload, sender);
      return { messageId, status: 'failed' as const, reason: (e as Error).message };
    }
  }

  /** Surface an external reply as READ-ONLY, attributed context (triggers nothing). */
  async inbound(slug: string, incidentId: string, author: string, text: string, channel: string, actor: string) {
    const ev = inboundEvent(author, text, channel, new Date().toISOString());
    await this.append(slug, incidentId, ev.type, ev.payload, actor);
    return { ok: true };
  }

  async list(slug: string, incidentId: string) {
    return { items: reduceAll(await this.events(slug, incidentId)) };
  }

  private async events(slug: string, incidentId: string): Promise<CommsEvent[]> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    return tl.map((e) => ({ seq: e.seq, type: e.type ?? '', actorType: e.actorType as 'human' | 'system' | undefined, occurredAt: e.occurredAt ?? undefined, payload: (e.payload ?? {}) as Record<string, unknown> }));
  }

  private async resolveTenantId(slug: string): Promise<string> {
    const org = await resolveTenantIdBySlug(this.prisma, slug).then((id) =>
      id ? { id } : null,
    );
    if (!org) throw new NotFoundException(`Organization not found: ${slug}`);
    return org.id;
  }

  private async append(slug: string, incidentId: string, type: string, payload: Record<string, unknown>, actor: string): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendEvent(slug, incidentId, { type, expectedSeq, payload }, actor);
        return;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    throw new ConflictException('could not append comms event after retries');
  }
}
