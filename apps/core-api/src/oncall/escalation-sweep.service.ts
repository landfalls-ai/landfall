// escalation-sweep.service.ts — the periodic "notice silence" tick (feature
// 056, epic #191 "P0-2"). Reads every tenant with a plausibly-open incident,
// derives "outstanding past timeout" purely from the timeline (FR-002/FR-007),
// and — only when a valid standing approval exists (Constitution Principle V,
// plan.md's Constitution Check) — drafts, approves, and sends the next-level
// page via the already-shipped chain-resolution logic
// (`buildEscalationChain`/`resolveNextEscalation`, `libs/oncall/src/escalation.ts`).
//
// No escalation-timer state is ever held only in process memory: every fact
// this service acts on is re-derived from the timeline (or from
// `organizations`/`oncall_escalation_approvals`, both read fresh) on every
// tick, so a restart or a different replica recomputes the identical answer
// (Principle III, research.md R1).
import { AppConfigService } from '@landfall/config';
import { ConflictException, Injectable, Logger, Optional } from '@nestjs/common';
import { CronExpression } from '@nestjs/schedule';
import { ScheduledJobProvider, type ScheduledJob } from '@landfall/observability';
import { PrismaService, orgByTenantId, withTenant } from '@landfall/persistence';
import {
  ONCALL_EVENT_TYPES,
  attemptedEscalationLevels,
  buildEscalationChain,
  chainIdentity,
  escalationExhaustedEvent,
  escalationRefusedEvent,
  escalationSkippedEvent,
  isOutstandingPastTimeout,
  resolveNextEscalation,
  type EscalationChain,
  type EscalationConfig,
  type EscalationStep,
  type FallbackResponder,
  type OnCallEvent,
  type OnCallResponder,
  type StandingApprovalStatus,
} from '@landfall/oncall';
import { nativeOrgSettings } from '../native-oncall/native-oncall-data';
import { IncidentsService } from '../incidents/incidents.service';
import { OnCallService } from './oncall.service';
import { EscalationConfigService } from './escalation-config.service';
import { EscalationApprovalService } from './escalation-approval.service';
import { AutoPageService } from './auto-page.service';
import type { AutoPageAuthority } from '../native-oncall/routing-data';

const SWEEP_ACTOR = 'escalation-sweep';

@ScheduledJobProvider()
@Injectable()
export class EscalationSweepService implements ScheduledJob {
  // pluggable-core US2 (research R11): this service IS its scheduled job. The
  // registry discovers it, gates it on BACKGROUND_ROLES ownership, and runs it
  // under a distributed lock; the cron expression is unchanged from the @Cron
  // decorator it replaces.
  readonly name = 'oncall-escalation-sweep';
  readonly cron = CronExpression.EVERY_MINUTE;
  readonly ownedBy = 'sweeps' as const;
  run(): Promise<void> {
    return this.sweep();
  }

  private readonly logger = new Logger(EscalationSweepService.name);

  constructor(
    // Kept as a constructor parameter so the injection order (and every spec's
    // positional fake) is unchanged; its only reader was the BACKGROUND_ROLES guard,
    // which now lives in ScheduledJobRegistry (pluggable-core US2).
    _appConfig: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly incidents: IncidentsService,
    private readonly oncall: OnCallService,
    private readonly config: EscalationConfigService,
    private readonly approvals: EscalationApprovalService,
    // specs/20261017-oncall-routing-autopage: the routing backstop and the
    // routed chain tier. Optional (last) so every spec's positional fake keeps
    // compiling; absent means no routing at all, exactly as before.
    @Optional() private readonly autoPage?: AutoPageService,
  ) {}

  /**
   * Every 60 seconds (research.md R1 — `CronExpression.EVERY_MINUTE`, no
   * custom cron string). Under N replicas, N ticks run; that is harmless —
   * every action below is at-most-once via the timeline itself (the
   * idempotency key for a page, an existing-event check for
   * exhaustion/refusal), the same posture `selfmon-reconcile.service.ts`
   * already documents for this exact class of periodic job. A tick-level
   * Redis lock is a cost optimization to add later, not a correctness
   * requirement (research.md R1 addendum).
   */
  async sweep(): Promise<void> {
    // 20260825-service-extraction-roadmap US4: role-gated — an unset
    // BACKGROUND_ROLES means legacy (tick here exactly as before); 'none'
    // means the background-worker owns this sweep (spec FR-010/FR-011).
    // Ownership (BACKGROUND_ROLES) and the cross-process lock are enforced by
    // ScheduledJobRegistry (pluggable-core US2); this method itself is unguarded
    // so an operator can fire it through the registry or a test can call it.
    const tenantIds = await this.prisma.$queryRaw<Array<{ tenant_id: string }>>`
      SELECT * FROM landfall_list_open_incident_tenant_ids()
    `;
    for (const { tenant_id: tenantId } of tenantIds) {
      try {
        await this.sweepTenant(tenantId);
      } catch (e) {
        // One tenant's failure must never stop the sweep for every other
        // tenant (Principle III — statelessness/isolation under load).
        this.logger.error(`escalation sweep failed for tenant ${tenantId}: ${(e as Error).message}`);
      }
    }
  }

  /**
   * PUBLIC (mirrors `SloEvaluatorService.evaluateOne()`'s split from
   * `evaluateAll()`): the integration-test harness applies the Prisma SCHEMA
   * via `prisma db push` only (see `bootstrap.ts`'s `applySchema` doc
   * comment) — it never runs raw migration SQL, so
   * `landfall_list_open_incident_tenant_ids()` does not exist there. Tests
   * call this method directly with a known tenant id, exercising every real
   * per-tenant code path (config, approval status, per-incident sweep) with
   * no dependency on that function — the same reason `evaluateOne()` is
   * public. Only `sweep()` itself (the tenant-discovery step) is uncovered
   * by an automated test, matching `evaluateAll()`'s own accepted gap.
   */
  async sweepTenant(tenantId: string): Promise<void> {
    const org = await orgByTenantId(this.prisma, tenantId, { slug: true });
    if (!org?.slug) return;
    const slug = org.slug;

    // specs/20261017-oncall-routing-autopage (FR-012, review 6): route what the
    // reactor missed and release held pages, BEFORE escalating, so a round the
    // backstop just paged is the one the timer then follows. A failure here
    // never stops the escalation sweep.
    if (this.autoPage) {
      try {
        await this.autoPage.backstop(tenantId, slug);
      } catch (e) {
        this.logger.error(`routing backstop failed for tenant ${tenantId}: ${(e as Error).message}`);
      }
    }

    // Re-enter RLS (withTenant) for the real per-incident read, per
    // research.md R1/R2 — the SECURITY DEFINER discovery function above only
    // narrowed which tenants to look at, it never returned row data.
    // Epic #640, senior design review S2: `category`/`categoryConfirmed`
    // (#639's read-model columns) are threaded through from THIS existing
    // query's own `select` — no separate `getState()` call per incident, per
    // tick, on top of the two reads `sweepIncident` already makes.
    const incidentRows = await withTenant(this.prisma, tenantId, (tx) =>
      tx.incident.findMany({
        where: { tenantId, OR: [{ status: null }, { status: { notIn: ['resolved', 'closed'] } }] },
        select: { id: true, category: true, categoryConfirmed: true },
      }),
    );
    if (incidentRows.length === 0) return;

    // Read config + approval status ONCE per tenant per tick, not once per
    // incident — both are cheap tenant-scoped reads and every incident in
    // this tenant shares the same answer.
    const config = await this.config.getByTenantId(tenantId);
    const approvalStatus = await this.approvals.getStatusByTenantId(tenantId);

    // specs/20261017-130858-native-oncall (review #1, #12): an org on native
    // on-call escalates along its default policy. Its chain is built ONCE per
    // tenant per tick, at one instant, from database reads only. Every other
    // org skips this entirely and is swept exactly as before.
    let native: NativeSweepContext | undefined;
    if ((await nativeOrgSettings(this.prisma, tenantId)).source === 'landfall') {
      const nowMs = Date.now();
      const policy = await this.oncall.resolveDefaultEscalationPolicy(slug, nowMs);
      native = {
        nowMs,
        chain: buildEscalationChain({
          ...(policy ? { policyRef: policy.policyRef, providerId: policy.providerId, policyLevels: policy.levels, stableLevels: true } : {}),
          orgFallback: config.fallbackResponders.map(widenFallbackResponder),
        }),
      };
    }

    // specs/20261017-oncall-routing-autopage (review 3, 9): an incident whose
    // routing decision paged follows the ROUTED policy, a tier above category,
    // default and fallback, under the auto-page approval. Every other incident
    // is swept exactly as before.
    const routedPolicies = this.autoPage ? await this.autoPage.routedPolicies(tenantId, incidentRows.map((r) => r.id)) : new Map();
    const routedChains = new Map<string, Promise<RoutedChain | undefined>>();
    let routedAuthority: Promise<AutoPageAuthority & { enabled: boolean }> | undefined;
    const routedFor = async (incidentId: string): Promise<RoutedSweep | undefined> => {
      const policy = routedPolicies.get(incidentId);
      if (!policy || !this.autoPage) return undefined;
      const key = `${policy.provider}:${policy.id}`;
      if (!routedChains.has(key)) routedChains.set(key, this.routedChain(slug, policy, native?.nowMs));
      const chain = await routedChains.get(key)!;
      if (!chain) return undefined;
      routedAuthority ??= this.autoPage.routedAuthority(tenantId);
      return { ...chain, authority: await routedAuthority };
    };

    for (const { id: incidentId, category, categoryConfirmed } of incidentRows) {
      try {
        const routed = routedPolicies.has(incidentId) ? await routedFor(incidentId) : undefined;
        if (routedPolicies.has(incidentId) && !routed) continue; // a routed chain that cannot be read this tick waits
        if (native) {
          await this.sweepNativeIncident(slug, incidentId, category, categoryConfirmed, config, approvalStatus, native, routed);
          continue;
        }
        await this.sweepIncident(slug, incidentId, category, categoryConfirmed, config, approvalStatus, routed);
      } catch (e) {
        this.logger.error(`escalation sweep failed for incident ${incidentId} (tenant ${tenantId}): ${(e as Error).message}`);
      }
    }
  }

  private async sweepIncident(
    slug: string,
    incidentId: string,
    category: string | null,
    categoryConfirmed: boolean,
    config: EscalationConfig,
    approvalStatus: StandingApprovalStatus,
    routed?: RoutedSweep,
  ): Promise<void> {
    // The off switch stops a routed chain (review 10); a 056 chain is unaffected.
    if (routed && !routed.authority.enabled) return;
    // FR-012: never evaluate/escalate an incident that is not OPEN. This is
    // the AUTHORITATIVE check — the SECURITY DEFINER function's narrowing by
    // `Incident.status` (a read-model projection column) is only a cheap
    // pre-filter (research.md R1).
    if (!(await this.oncall.isOpen(slug, incidentId))) return;

    const { resolution, joinStates, sentAtByResponder } = await this.oncall.assembleJoinState(slug, incidentId);
    if (resolution.outcome !== 'resolved' || resolution.responders.length === 0) return; // no active paging round at all

    const timeline = await this.oncall.timeline(slug, incidentId);
    const roundEvents = timeline as OnCallEvent[]; // structurally compatible: {seq?, type, occurredAt?, payload}

    // The org-fallback-only chain: used for the OUTSTANDING-TIMEOUT gate below
    // (timing must stay chain-agnostic — research.md R0) and as the fallback
    // chain fed to resolveNextEscalation when there is no category policy to
    // route by this tick. Epic #640, senior design review S1: the category
    // policy itself is deliberately NOT resolved here — only once the gate
    // below confirms a page is actually possible this tick.
    const chain = buildEscalationChain({
      orgFallback: config.fallbackResponders.map(widenFallbackResponder),
    });

    // "Outstanding past timeout" is gated on whichever level is CURRENTLY
    // being waited on, not always the original roster (a bug caught by
    // oncall-escalation.integration-spec.ts's US3 test): once level 1 has
    // been escalated to, level 2's OWN send/page timestamp — not level 1's,
    // long-stale one — is what must age past the timeout before advancing
    // further. Otherwise a freshly-escalated responder would be judged
    // "exhausted" on literally the next sweep tick, never getting their own
    // timeout window at all.
    const attemptedLevels = attemptedEscalationLevels(roundEvents, resolution.lookupSeq);
    const now = new Date();
    let outstanding: boolean;
    if (attemptedLevels.length === 0) {
      // Nobody has been escalated to yet — gate on the ORIGINAL roster's own
      // outstanding status (their real ack/join state + real send time).
      outstanding = joinStates.some((js) => {
        const sentAt = sentAtByResponder.get(js.responderId);
        if (!sentAt) return false; // never actually SENT (FR-007a) -- never outstanding
        return isOutstandingPastTimeout(js.join, sentAt, config.timeoutMinutes, now);
      });
    } else {
      // Someone has already been escalated to — gate on THAT level's own
      // `oncall.escalation.paged` timestamp (recorded right after the real
      // send succeeded — see OnCallService.sendEscalationPage). A currently-
      // escalated fallback responder has no roster-based JoinState of their
      // own (join-state.ts folds only the PD-resolved roster) — a known,
      // honestly-recorded limitation (plan.md): ack support for a fallback
      // responder is a follow-up, not implemented by this feature. Time
      // alone gates further escalation along this path.
      const currentLevel = Math.max(...attemptedLevels);
      const lastPagedAt = [...timeline]
        .reverse()
        .find(
          (e) =>
            e.type === ONCALL_EVENT_TYPES.escalationPaged &&
            Number((e.payload as Record<string, unknown>)?.resolutionSeq) === resolution.lookupSeq &&
            Number((e.payload as Record<string, unknown>)?.level) === currentLevel,
        );
      const pagedAt = String((lastPagedAt?.payload as Record<string, unknown>)?.at ?? '');
      outstanding = pagedAt ? isOutstandingPastTimeout('not-joined', pagedAt, config.timeoutMinutes, now) : false;
    }
    if (!outstanding) return; // nobody has gone silent past the CURRENT level's timeout yet

    // Epic #640, story #645 (senior design review S1): the category policy is
    // resolved ONLY now that we know a page is actually possible this tick —
    // never before the outstanding-timeout gate above, which would otherwise
    // pay a live PagerDuty call + Slack lookups on every minute tick
    // regardless of whether anything could be paged.
    let categoryPolicy: Awaited<ReturnType<OnCallService['resolveCategoryEscalationPolicy']>>;
    if (!routed && categoryConfirmed && category) {
      categoryPolicy = await this.oncall
        .resolveCategoryEscalationPolicy(slug, category)
        .catch(() => undefined); // research.md R5: a lookup failure degrades to "no mapping" for this tick
    }
    // Byte-identical to the pre-this-feature call (`chain`) when there is no
    // category policy this tick — FR-002/FR-007 by construction, not a new
    // special-cased branch.
    const routedChain = routed
      ? routed.chain
      : categoryPolicy
      ? buildEscalationChain({
          policyLevels: categoryPolicy.levels,
          policyRef: categoryPolicy.policyRef,
          providerId: categoryPolicy.providerId,
          orgFallback: config.fallbackResponders.map(widenFallbackResponder),
        })
      : chain;
    // Senior design review M1 (research.md R0): scopes the attempted-level
    // fold (inside resolveNextEscalation) to events recorded against THIS
    // exact chain — a mid-round category confirmation that switches which
    // policy resolves must restart level-numbering at the NEW chain's own
    // level 1, never inherit the OLD chain's attempted count.
    const chainId = chainIdentity(routedChain);

    const step = resolveNextEscalation(routedChain, roundEvents, resolution.lookupSeq, chainId);
    const at = new Date().toISOString();

    if (step.outcome === 'no-chain') return; // FR-006/FR-018: honest no-op, nothing to page with

    if (step.outcome === 'chain-exhausted') {
      // Senior design review M1 (research.md R0): ALSO scoped by chain
      // (chainSource/policyRef), not just resolutionSeq — otherwise an
      // earlier chain's exhaustion in the same round would suppress
      // recording a LATER, genuinely-distinct exhaustion of a
      // newly-selected category policy.
      const already = timeline.some((e) => {
        if (e.type !== ONCALL_EVENT_TYPES.escalationExhausted) return false;
        const p = e.payload as Record<string, unknown>;
        return (
          Number(p?.resolutionSeq) === resolution.lookupSeq &&
          p?.chainSource === step.chainSource &&
          (p?.policyRef || undefined) === (step.policyRef || undefined)
        );
      });
      if (already) return; // FR-011: at most once per round, per chain
      const ev = escalationExhaustedEvent(resolution.lookupSeq, step.attemptedLevels, step.chainSource, step.policyRef || undefined, at, step.providerId);
      await this.appendSystem(slug, incidentId, ev.type, ev.payload);
      return;
    }

    // step.outcome === 'next-level'
    if (routed) {
      // Review 3: the auto-page approval authorizes a routed chain's later steps.
      if (!routed.authority.valid) {
        await this.recordRefusalOnce(slug, incidentId, resolution.lookupSeq, routed.authority.reason, timeline as OnCallEvent[], at);
        return;
      }
      for (const responder of step.responders) {
        await this.oncall.sendEscalationPage(slug, incidentId, this.routedPageArgs(responder, step, resolution.lookupSeq, routed.authority));
      }
      return;
    }
    if (!approvalStatus.valid) {
      const already = timeline.some(
        (e) =>
          e.type === ONCALL_EVENT_TYPES.escalationRefused &&
          Number((e.payload as Record<string, unknown>)?.resolutionSeq) === resolution.lookupSeq &&
          (e.payload as Record<string, unknown>)?.reason === approvalStatus.reason,
      );
      if (already) return; // don't spam an identical refusal every tick
      const ev = escalationRefusedEvent(resolution.lookupSeq, approvalStatus.reason, at);
      await this.appendSystem(slug, incidentId, ev.type, ev.payload);
      return; // NEVER treated as chain-exhausted (FR-009) — refusal short-circuits here.
    }

    for (const responder of step.responders) {
      await this.oncall.sendEscalationPage(slug, incidentId, {
        responder,
        level: step.level!,
        resolutionSeq: resolution.lookupSeq,
        chainSource: step.chainSource,
        policyRef: step.policyRef,
        providerId: step.providerId,
        approvedByUserId: approvalStatus.approvedByUserId,
        standingApprovalVersion: approvalStatus.version,
      });
    }
  }

  /**
   * The native-on-call sweep of one incident (specs/20261017-130858-native-oncall,
   * FR-013a, review #1, #2, #3). Same shape as `sweepIncident`, with four
   * differences, each only here:
   *
   *   1. The chain is the default native policy (built once per tick by
   *      `sweepTenant`); a confirmed category's policy still wins, and the org
   *      fallback list applies only when the policy has nobody to page at all.
   *   2. Level 1 IS the round's initial page when the round was resolved from
   *      this policy and was sent, so the timer never pages those people again
   *      (review #2). Its wait is step 1's own wait.
   *   3. Each level waits its own `waitMinutes`, not the org timeout.
   *   4. A step with nobody on call is recorded as `oncall.escalation.skipped`
   *      and the chain moves past it in the same tick (review #3).
   *
   * And an acknowledgement or a join by anyone on the round stops it.
   */
  private async sweepNativeIncident(
    slug: string,
    incidentId: string,
    category: string | null,
    categoryConfirmed: boolean,
    config: EscalationConfig,
    approvalStatus: StandingApprovalStatus,
    native: NativeSweepContext,
    routed?: RoutedSweep,
  ): Promise<void> {
    if (routed && !routed.authority.enabled) return; // review 10
    if (!(await this.oncall.isOpen(slug, incidentId))) return;

    const { resolution, joinStates, sentAtByResponder } = await this.oncall.assembleJoinState(slug, incidentId);
    if (resolution.outcome !== 'resolved' || resolution.responders.length === 0) return;
    // Someone on the round answered: the page is answered (US3 scenario 6).
    if (joinStates.some((js) => js.join !== 'not-joined')) return;

    const timeline = await this.oncall.timeline(slug, incidentId);
    let events = timeline as OnCallEvent[];
    const seq = resolution.lookupSeq;
    const now = new Date(native.nowMs);

    // A routed incident's chain is its routed policy (review 9).
    const base = routed?.chain ?? native.chain;
    const basePre = this.initialRoundLevels(base, resolution.responders, sentAtByResponder);
    const baseId = chainIdentity(base);
    const waitOf = (chain: EscalationChain, level: number) =>
      chain.levels.find((l) => l.level === level)?.waitMinutes ?? config.timeoutMinutes;

    // The outstanding gate, on the level currently being waited on.
    const attempted = [...new Set([...attemptedEscalationLevels(events, seq, baseId), ...basePre])];
    const rosterOutstanding = (waitMinutes: number) =>
      joinStates.some((js) => {
        const sentAt = sentAtByResponder.get(js.responderId);
        return sentAt ? isOutstandingPastTimeout(js.join, sentAt, waitMinutes, now) : false;
      });
    let outstanding: boolean;
    if (attempted.length === 0) {
      outstanding = rosterOutstanding(base.stableLevels ? waitOf(base, 1) : config.timeoutMinutes);
    } else {
      const currentLevel = Math.max(...attempted);
      const last = [...events].reverse().find((e) => {
        if (e.type !== ONCALL_EVENT_TYPES.escalationPaged && e.type !== ONCALL_EVENT_TYPES.escalationSkipped) return false;
        const p = e.payload ?? {};
        const id = chainIdentity({
          source: p.chainSource as EscalationChain['source'] | undefined,
          providerId: p.providerId as string | undefined,
          policyRef: p.policyRef as string | undefined,
        });
        return Number(p.resolutionSeq) === seq && Number(p.level) === currentLevel && id === baseId;
      });
      if (!last) outstanding = basePre.includes(currentLevel) ? rosterOutstanding(waitOf(base, currentLevel)) : false;
      else if (last.type === ONCALL_EVENT_TYPES.escalationSkipped) outstanding = true;
      else {
        const pagedAt = String(last.payload?.at ?? '');
        outstanding = pagedAt ? isOutstandingPastTimeout('not-joined', pagedAt, waitOf(base, currentLevel), now) : false;
      }
    }
    if (!outstanding) return;

    // Category routing keeps its precedence (FR-013a), resolved only past the gate.
    let categoryPolicy: Awaited<ReturnType<OnCallService['resolveCategoryEscalationPolicy']>>;
    if (!routed && categoryConfirmed && category) {
      categoryPolicy = await this.oncall.resolveCategoryEscalationPolicy(slug, category).catch(() => undefined);
    }
    const chainOf = categoryPolicy
      ? buildEscalationChain({
          policyLevels: categoryPolicy.levels,
          policyRef: categoryPolicy.policyRef,
          providerId: categoryPolicy.providerId,
          orgFallback: config.fallbackResponders.map(widenFallbackResponder),
        })
      : base;
    const routedId = chainIdentity(chainOf);
    const pre = chainOf === base ? basePre : [];

    // Bounded: at most one skip per level, then a page, exhaustion or a refusal.
    for (let guard = 0; guard <= chainOf.levels.length; guard++) {
      const step = resolveNextEscalation(chainOf, events, seq, routedId, pre);
      const at = new Date().toISOString();
      if (step.outcome === 'no-chain') return;
      if (step.outcome === 'chain-exhausted') {
        await this.recordExhaustedOnce(slug, incidentId, seq, step, events, at);
        return;
      }
      if (step.skipped) {
        const ev = escalationSkippedEvent(
          seq,
          step.level!,
          step.chainSource,
          step.policyRef,
          routedId,
          step.skipped.scheduleIds,
          at,
          step.providerId,
          step.skipped.scheduleNames,
        );
        const already = events.some(
          (e) =>
            e.type === ONCALL_EVENT_TYPES.escalationSkipped &&
            Number(e.payload?.resolutionSeq) === seq &&
            Number(e.payload?.level) === step.level &&
            e.payload?.chainId === routedId,
        );
        if (!already) await this.appendSystem(slug, incidentId, ev.type, ev.payload);
        events = [...events, { type: ev.type, payload: ev.payload }];
        continue;
      }
      if (routed) {
        // Review 3: the auto-page approval authorizes a routed chain's later steps.
        if (!routed.authority.valid) {
          await this.recordRefusalOnce(slug, incidentId, seq, routed.authority.reason, events, at);
          return;
        }
        const routedResponders = chainOf.stableLevels ? await this.oncall.withReachability(slug, step.responders) : step.responders;
        for (const responder of routedResponders) {
          await this.oncall.sendEscalationPage(slug, incidentId, this.routedPageArgs(responder, step, seq, routed.authority));
        }
        return;
      }
      if (!approvalStatus.valid) {
        await this.recordRefusalOnce(slug, incidentId, seq, approvalStatus.reason, events, at);
        return;
      }
      const responders = chainOf.stableLevels ? await this.oncall.withReachability(slug, step.responders) : step.responders;
      for (const responder of responders) {
        await this.oncall.sendEscalationPage(slug, incidentId, {
          responder,
          level: step.level!,
          resolutionSeq: seq,
          chainSource: step.chainSource,
          policyRef: step.policyRef,
          providerId: step.providerId,
          approvedByUserId: approvalStatus.approvedByUserId,
          standingApprovalVersion: approvalStatus.version,
        });
      }
      return;
    }
  }

  /** A routed policy as a chain (review 2, 9): the policy alone, no org
   * fallback, built the way the automatic page built it. */
  private async routedChain(slug: string, policy: { provider: 'native' | 'pagerduty'; id: string }, nowMs?: number): Promise<RoutedChain | undefined> {
    const resolved = await this.oncall.resolveRoutedEscalationPolicy(slug, policy, nowMs).catch(() => undefined);
    if (!resolved) return undefined;
    const chain = buildEscalationChain({
      policyRef: resolved.policyRef,
      providerId: resolved.providerId,
      policyLevels: resolved.levels,
      ...(resolved.stableLevels ? { stableLevels: true } : {}),
    });
    return chain.source === 'provider-policy' ? { chain } : undefined;
  }

  /** A routed chain's later step, paged under the auto-page approval (review 3, 7, 8). */
  private routedPageArgs(
    responder: OnCallResponder,
    step: EscalationStep,
    resolutionSeq: number,
    authority: Extract<AutoPageAuthority, { valid: true }>,
  ): Parameters<OnCallService['sendEscalationPage']>[2] {
    return {
      responder,
      level: step.level!,
      resolutionSeq,
      chainSource: step.chainSource,
      policyRef: step.policyRef,
      providerId: step.providerId,
      approvedByUserId: authority.approvedByUserId,
      standingApprovalVersion: '',
      routing: { rulesVersion: authority.rulesVersion },
    };
  }

  /** Review #2: a native chain's level 1 was already paged by the round itself
   * when the round was resolved from this policy and its pages were sent. */
  private initialRoundLevels(chain: EscalationChain, roster: OnCallResponder[], sentAtByResponder: Map<string, string>): number[] {
    if (!chain.stableLevels) return [];
    const fromPolicy = roster.some((r) => r.escalationPolicyRef === chain.policyRef);
    const sent = roster.some((r) => sentAtByResponder.has(r.responderId));
    return fromPolicy && sent ? [1] : [];
  }

  private async recordExhaustedOnce(
    slug: string,
    incidentId: string,
    seq: number,
    step: EscalationStep,
    events: OnCallEvent[],
    at: string,
  ): Promise<void> {
    const already = events.some((e) => {
      if (e.type !== ONCALL_EVENT_TYPES.escalationExhausted) return false;
      const p = e.payload ?? {};
      return Number(p.resolutionSeq) === seq && p.chainSource === step.chainSource && (p.policyRef || undefined) === (step.policyRef || undefined);
    });
    if (already) return;
    const ev = escalationExhaustedEvent(seq, step.attemptedLevels, step.chainSource, step.policyRef || undefined, at, step.providerId);
    await this.appendSystem(slug, incidentId, ev.type, ev.payload);
  }

  private async recordRefusalOnce(
    slug: string,
    incidentId: string,
    seq: number,
    reason: Extract<StandingApprovalStatus, { valid: false }>['reason'],
    events: OnCallEvent[],
    at: string,
  ): Promise<void> {
    const already = events.some(
      (e) => e.type === ONCALL_EVENT_TYPES.escalationRefused && Number(e.payload?.resolutionSeq) === seq && e.payload?.reason === reason,
    );
    if (already) return;
    const ev = escalationRefusedEvent(seq, reason, at);
    await this.appendSystem(slug, incidentId, ev.type, ev.payload);
  }

  private async appendSystem(slug: string, incidentId: string, type: string, payload: Record<string, unknown>): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendSystemEvent(slug, incidentId, { type, expectedSeq, payload }, SWEEP_ACTOR);
        return;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    throw new ConflictException('could not append escalation event after retries');
  }
}

/** A routed policy's chain (specs/20261017-oncall-routing-autopage). */
interface RoutedChain {
  chain: EscalationChain;
}

/** A routed incident's chain and the authority its later steps are paged under. */
interface RoutedSweep extends RoutedChain {
  authority: AutoPageAuthority & { enabled: boolean };
}

/** What `sweepTenant` builds once per tick for a native org (review #12). */
interface NativeSweepContext {
  nowMs: number;
  /** The default native policy as a chain, or the org fallback when it has
   * nobody to page (or `none`). */
  chain: EscalationChain;
}

/**
 * Admin-entered fallback responder -> full `OnCallResponder`, the same
 * widening `OnCallService.mapResponders()` does for PagerDuty-sourced
 * responders (research.md R2/R4).
 *
 * Honest, not fabricated (senior design review Finding 1/S1, 2026-09-11): a
 * fallback-list entry has NEVER been verified against Slack — unlike a
 * PagerDuty-sourced responder, which, under real egress, genuinely goes
 * through `chat.lookupUser` in `OnCallService.mapResponders()`. This used to
 * unconditionally fabricate `slackHandle: r.email, slackReachable: 'reachable'`
 * from an email address, with no real-egress check at all, which — after
 * epic #197's `buildPagingNotification()` fix routes an unmatched-but-emailed
 * responder to a real `email:<address>` channel — would otherwise have kept
 * this exact case wrongly marked "reachable," silently starving it of the new
 * email fallback and (per the sharper edge case a fallback responder's email
 * local part matching Slack's channel-ref shape, e.g. "U2ops@acme.com", would
 * risk) leaving it claimable by SlackCommsAdapter as a live channel ref
 * instead. The correct, honest state is `slackReachable: 'unmatched'`,
 * `slackHandle: undefined`, unconditionally — `email` is preserved so
 * `buildPagingNotification`'s fallback can route it to a real email page
 * instead, under BOTH simulation and real egress.
 *
 * Exported (was module-private) so this behavior has direct unit coverage in
 * escalation-sweep.service.spec.ts — libs/oncall/test/ cannot reach a
 * function defined here.
 */
export function widenFallbackResponder(r: FallbackResponder): OnCallResponder {
  return {
    responderId: r.responderId,
    displayName: r.displayName,
    email: r.email,
    slackHandle: undefined,
    slackReachable: 'unmatched',
    role: 'other',
    escalationPolicyRef: '',
    provenance: { lookupSeq: -1, query: 'org-fallback' },
  };
}
