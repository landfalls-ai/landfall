// governance.service.ts — the read side of Main-Context Governance Visibility
// (specs/20260903-101046-shared-context-governance, T015/T014b; data-model.md
// §1–§2, contracts/governance-view.md).
//
// THIS SERVICE DECIDES NOTHING. `projectGovernance()` in @landfall/vetting is a
// pure fold over the timeline that composes the three existing projections
// (claims, vetting, proposals) plus the pull record; what lives here is only
// the LOADING — the timeline, the effective gate, the joined-humans roster, the
// tenant's retraction setting — and one post-pass that turns raw human ids into
// display names. If the widget and the post-incident record ever disagree
// about what is in the main context, one of them stopped calling the fold.
//
// ── Tenancy ─────────────────────────────────────────────────────────────────
// slug → tenant id pre-tenant (`resolveTenantIdBySlug`), then every read under
// that tenant: the timeline through `getTimelineByTenant` (which opens its own
// `withTenant` transaction and 404s an unknown incident), the setting through a
// `withTenant` read of the org row. `dev` and CI run as `landfall_app` with
// FORCE RLS, where a bare by-slug read matches zero rows — the #1166 correction
// every settings read in `organizations.service.ts` already carries.
// `AdmissionGateService.effectiveGate` keeps its own by-slug read: it runs
// pre-tenant by design and falls back to "off" on a miss, which is its
// documented conservative direction, not a leak.
//
// ── Display names (FR-022's "display names only") ───────────────────────────
// `displayOf()` in the fold never emits an empty name — it falls back to
// 'Member'/'Guest'/'Agent', and `foldRoster` to 'Participant' — because a pure
// lib cannot reach the user table. Those placeholders are exactly the actors
// whose payload lacked a name at write time (a raw `edge.participant.joined`,
// an older row). This service resolves them through ONE seam,
// `ParticipantActorService.resolve` (which is `resolveIdentity` for the
// no-agent path — the identical lookup every vetting WRITE stamps a name
// with), so a read never invents a second copy of "who is this". Deliberately
// generic: it walks the projection for anything ActorDisplay-shaped rather than
// enumerating the fields, so a new `by:` added to the fold cannot ship a raw id.
//
// ── Observability (T014b) ───────────────────────────────────────────────────
// One span, `governance.view`, carrying identifiers and counts only — never a
// statement, a reason or a display name (`edge-telemetry.ts`'s rule, applied
// verbatim). ⚠️ NO METRICS COUNTER IS EMITTED, AND THAT IS THE SAME DECISION
// `edge-telemetry.ts` RECORDS: this repo's `NodeSDK` registers a trace exporter
// only and `libs/observability` exposes no MeterProvider or counter helper, so
// a `metrics.getMeter()` counter here would be a write path with no reader.
// The counts T014b asks for come from the span attributes below
// (`count by governance.*` over `governance.view` spans). If a MeterProvider is
// ever added, this and `edge-telemetry.ts` are the two files to revisit.
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { resolveRetractionDeliveryMode, type TimelineEvent } from '@landfall/contracts';
import { setActiveSpanAttribute, withSpan } from '@landfall/observability';
import { PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import {
  projectGovernance,
  type ActorDisplay,
  type AdmissionPolicy,
  type GateMode,
  type GovernanceProjection,
  type GovernanceRosterInput,
  type VettingEvent,
} from '@landfall/vetting';
import { JoinedHumansService, type JoinedHumansRoster } from '../edge/joined-humans.service';
import { IncidentsService } from '../incidents/incidents.service';
import { AdmissionGateService } from './admission-gate.service';
import { ParticipantActorService } from './participant-actor.service';

/** The span every governance read runs under. Stable: dashboards key on it. */
export const GOVERNANCE_VIEW_SPAN = 'governance.view';

/**
 * The names the fold falls back to when a payload carried none — the signal
 * that a human id still needs resolving. Kept in ONE place so the test that
 * pins them and the walk that consumes them cannot drift.
 */
export const PLACEHOLDER_DISPLAY_NAMES: ReadonlySet<string> = new Set(['', 'Member', 'Guest', 'Participant']);

function isActorDisplay(value: unknown): value is ActorDisplay {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return typeof v['displayName'] === 'string' && typeof v['humanActorId'] === 'string' && typeof v['kind'] === 'string';
}

/** Does this display still carry a fold placeholder for a real human? */
export function needsNameResolution(d: ActorDisplay): boolean {
  return d.kind !== 'agent' && d.humanActorId !== '' && PLACEHOLDER_DISPLAY_NAMES.has(d.displayName);
}

/** `JoinedHumansRoster` → the fold's roster input (data-model.md §2). Pure and
 * exported so the unit spec can pin the mapping without a database. */
export function toRosterInput(roster: JoinedHumansRoster): GovernanceRosterInput {
  return {
    members: roster.members.map((m) => ({
      humanActorId: m.humanActorId,
      displayName: m.displayName,
      kind: m.kind,
      leaseLive: m.leaseLive,
    })),
    // ⚠️ FR-030's denominator: humans whose lease is LIVE, not `members.length`.
    joinedHumanCount: roster.denominator.length,
  };
}

/** `TimelineEventDto` → the fold's event shape — the identical mapping
 * `AdmissionService.timeline` and `VettingService` apply. */
export function toVettingEvents(timeline: readonly TimelineEvent[]): VettingEvent[] {
  return timeline.map((e) => ({
    seq: e.seq,
    type: e.type ?? '',
    actorType: (e.actorType as 'human' | 'system' | undefined) ?? undefined,
    actorId: e.actorId ?? undefined,
    occurredAt: e.occurredAt ?? undefined,
    payload: (e.payload ?? {}) as Record<string, unknown>,
  }));
}

/**
 * What the governance fold needs that the timeline does not carry, resolved
 * ONCE for a (tenant, incident, now) — feature 20260904-095747 (D4, FR-016,
 * research R4). `governance` is what `projectGovernance` takes (the live
 * Context tab and the record's main-context section); `admission` is what
 * `projectClaims` takes (the record's headline and its "considered, not
 * admitted" appendix). Both are derived from the SAME `effectiveGate` read and
 * the SAME roster fold, so a record can never say a different gate mode or a
 * different joined-human count than the widget did.
 *
 * Structurally the shape `@landfall/scribe`'s `BuildPostmortemOptions` takes;
 * declared here rather than imported so this module owns no dependency on the
 * scribe lib (the dependency runs the other way: `ScribeModule` imports
 * `VettingModule`).
 */
export interface GovernanceFoldOptions {
  governance: {
    gate: { mode: GateMode; policy: AdmissionPolicy; gateEnabledAt?: string };
    roster: GovernanceRosterInput;
    now: string;
  };
  admission: {
    gateEnabled: boolean;
    policy: AdmissionPolicy;
    gateEnabledAt?: string;
    now: string;
  };
}

@Injectable()
export class GovernanceService {
  private readonly logger = new Logger(GovernanceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly incidents: IncidentsService,
    private readonly gate: AdmissionGateService,
    private readonly joinedHumans: JoinedHumansService,
    private readonly participants: ParticipantActorService,
  ) {}

  /**
   * The gate and roster the live view is built with, for ANOTHER fold to use
   * (feature 20260904-095747, FR-016). `ScribeService` passes this into
   * `buildPostmortem` so the record's entry reasons, proposal bars and
   * headline eligibility are computed against the organization's real gate
   * mode and the room's real joined-human count, exactly as `view()` is.
   *
   * Reads the timeline itself (the roster is a lease fold over it): the
   * record's own timeline read is a separate, by-slug read, and sharing one
   * would couple two services' tenancy paths for the sake of one query on a
   * read that happens a handful of times per incident.
   */
  async optionsFor(slug: string, incidentId: string): Promise<GovernanceFoldOptions> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new NotFoundException(`Organization not found: ${slug}`);
    const now = new Date();
    const [timeline, gate] = await Promise.all([
      this.incidents.getTimelineByTenant(tenantId, incidentId),
      this.gate.effectiveGate(slug),
    ]);
    return this.foldOptions(timeline, gate, now);
  }

  /** `optionsFor`'s pure half, shared with `view()` so the two cannot drift. */
  private foldOptions(
    timeline: readonly TimelineEvent[],
    gate: { mode: GateMode; gateEnabled: boolean; policy: AdmissionPolicy; gateEnabledAt?: string },
    now: Date,
  ): GovernanceFoldOptions {
    const roster = this.joinedHumans.foldRoster(timeline, now.getTime());
    const enabledAt = gate.gateEnabledAt ? { gateEnabledAt: gate.gateEnabledAt } : {};
    return {
      governance: {
        gate: { mode: gate.mode, policy: gate.policy, ...enabledAt },
        roster: toRosterInput(roster),
        now: now.toISOString(),
      },
      // `gateEnabled` is ENFORCEMENT (false in both `off` and `shadow`), the
      // same value `AdmissionService` and the org-memory extraction reactor
      // hand `projectClaims` — so the record's "in the main context" is the
      // Context tab's, in every gate mode.
      admission: { gateEnabled: gate.gateEnabled, policy: gate.policy, ...enabledAt, now: now.toISOString() },
    };
  }

  /** `GET /o/:slug/incidents/:incidentId/governance` — the whole view, in one
   * fold, for a member or an incident-scoped edge/guest session alike. */
  async view(slug: string, incidentId: string): Promise<GovernanceProjection> {
    const tenantId = await resolveTenantIdBySlug(this.prisma, slug);
    if (!tenantId) throw new NotFoundException(`Organization not found: ${slug}`);

    return withSpan(
      GOVERNANCE_VIEW_SPAN,
      async () => {
        const now = new Date();
        const [timeline, gate, org] = await Promise.all([
          // Opens its own `withTenant` transaction and 404s an unknown incident.
          this.incidents.getTimelineByTenant(tenantId, incidentId),
          this.gate.effectiveGate(slug),
          withTenant(this.prisma, tenantId, (tx) =>
            tx.organization.findUnique({ where: { id: tenantId }, select: { retractionDeliveryMode: true } }),
          ),
        ]);

        const { governance } = this.foldOptions(timeline, gate, now);
        const projection = projectGovernance(toVettingEvents(timeline), {
          ...governance,
          retractionMode: resolveRetractionDeliveryMode(org?.retractionDeliveryMode),
        });

        await this.resolveDisplayNames(slug, incidentId, projection);

        // Counts, not content — see the header. These are what a dashboard
        // derives the "how many waiting / in context" series from.
        setActiveSpanAttribute('governance.items', String(projection.items.length));
        setActiveSpanAttribute('governance.waiting', String(projection.status.waiting));
        setActiveSpanAttribute('governance.in_context', String(projection.status.inContext));
        setActiveSpanAttribute('governance.roster', String(projection.roster.length));
        setActiveSpanAttribute('governance.gate_mode', gate.mode);
        this.logger.debug(
          `governance.view incident=${incidentId} items=${projection.items.length} waiting=${projection.status.waiting} inContext=${projection.status.inContext} roster=${projection.roster.length} headSeq=${projection.headSeq}`,
        );
        return projection;
      },
      { 'incident.id': incidentId, 'tenant.id': tenantId },
    );
  }

  /**
   * Replace every fold placeholder with the resolved human name, IN PLACE, one
   * lookup per distinct human id. Walks the whole projection rather than a
   * field list so the next `by:` the fold grows is covered without an edit here.
   */
  private async resolveDisplayNames(slug: string, incidentId: string, projection: GovernanceProjection): Promise<void> {
    const pending: ActorDisplay[] = [];
    const seen = new Set<object>();
    const walk = (node: unknown): void => {
      if (!node || typeof node !== 'object' || seen.has(node)) return;
      seen.add(node);
      if (Array.isArray(node)) {
        for (const child of node) walk(child);
        return;
      }
      if (isActorDisplay(node)) {
        if (needsNameResolution(node)) pending.push(node);
        return;
      }
      for (const child of Object.values(node as Record<string, unknown>)) walk(child);
    };
    walk(projection);
    if (!pending.length) return;

    const ids = [...new Set(pending.map((d) => d.humanActorId))];
    const resolved = new Map<string, string>();
    await Promise.all(
      ids.map(async (id) => {
        // The no-agent path of `resolve` IS `resolveIdentity` — the same lookup
        // a write uses. A failure keeps the placeholder; a read must not 500
        // because one contributor's account went away.
        const actor = await this.participants.resolve(slug, incidentId, id).catch(() => null);
        if (actor?.displayName) resolved.set(id, actor.displayName);
      }),
    );
    for (const d of pending) {
      const name = resolved.get(d.humanActorId);
      if (name && !PLACEHOLDER_DISPLAY_NAMES.has(name)) d.displayName = name;
    }
  }
}
