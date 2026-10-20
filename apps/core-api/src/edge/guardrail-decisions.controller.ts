// guardrail-decisions.controller.ts — the guardrail-decision route
// (Landfall Edge T162/T163/T166; `contracts/control-plane.md` §7).
//
// ⚠️ MODELLED ON `apps/core-api/src/signals/signals.controller.ts:97-180`, WHICH
// IS THE ONLY PLACE IN THIS CODEBASE THAT ALREADY DOES SYNCHRONOUS, PER-CALL,
// FAIL-CLOSED ALLOW/DENY OF AN AGENT-INITIATED ACTION AND RECORDS IT PROPERLY.
// The ordering below is that route's, step for step, and each step is there
// because that route needed it:
//
//   1. resolve the tenant (never a bare by-slug read — dev runs as
//      `landfall_app` under FORCE RLS, where a pre-tenant read matches ZERO
//      rows and every route 404s for organizations that plainly exist);
//   2. verify a **LIVE** grant on every request — not an un-revoked row, a live
//      one, re-checked here rather than trusted from the guard;
//   3. re-check the incident's own status, for EVERY caller;
//   4. fail closed;
//   5. record;
//   6. append the room-visible timeline event;
//   7. return a real, visible reason.
//
// ⚠️ STEP 2 EXISTS BECAUSE `PoliciesGuard` HAS AN EDGE-SESSION SHORT-CIRCUIT
// (feature 024, `libs/auth/src/policies.guard.ts`) that matches this route's
// `:incidentId` param and grants access WITHOUT an OpenFGA member check — which
// is precisely why `SignalsController` needed its own explicit grant check, and
// why this route needs the same one for the same reason. A war-room GUEST has no
// membership at all and would otherwise reach this route with nothing but a
// redeemed ticket. The short-circuit is now allow-listed to the `member`
// relation only, which stops a ticket clearing an `admin` gate — but `member` is
// exactly what THIS controller declares, so the short-circuit still applies here
// and every route below still has to carry its own check.
//
// ⚠️ AND ALL THREE ROUTES CARRY ONE, NOT JUST THIS METHOD. `guardrailConfig`
// (GET) and `saveGuardrailConfig` (PUT) shipped relying on the class-level
// `@RequirePermission('member', …)` alone, so a redeemed guest ticket reached
// both: the read handed an outsider the organization's whole policy, and the
// WRITE let them replace it with an empty rule set — silently disabling
// guardrail enforcement org-wide, for every incident, from a credential minted
// to be pasted into a coding agent. The read now takes step 2 (a live grant,
// which `EdgeService.join` never mints for a guest); the write refuses every
// edge session outright, because org-wide policy is not an incident-scoped
// decision and no daemon writes it.
//
// ⚠️ T163 — THROTTLED, AND THE GUARD'S OWN HEADER NAMES THE FAILURE THIS IS FOR:
// *"one laptop's misconfigured local matcher — the realistic failure for #233,
// where a bad allow-list entry fires on every command."* A per-tool-call
// decision stream is a higher-volume version of exactly that, and shipping this
// route unthrottled would be a known-mistake repeat. `SessionThrottlerGuard`
// keys on the authenticated subject rather than the IP, so one looping laptop is
// rationed without rationing the office it sits in.
//
// ⚠️ T166 — THIS ROUTE RECORDS A **RULE'S** DECISION AND NOTHING ELSE. A human
// answering a permission request is a DIFFERENT mechanism with a different
// actor and a different latency, and it goes through the existing
// remediation-proposal + war-room approve path, recorded against that human's
// identity. (Named by shape rather than by class on purpose: nothing under
// `apps/core-api/src/edge` may reference that surface at all, and
// `proposals.structural.spec.ts` asserts the absence by scanning source —
// including a mention in a comment, which is the right level of paranoia for a
// Principle-V boundary.) `data-model.md` §11 states the consequence of merging
// the two:
// *"If they share one endpoint or one action name, FR-050 cannot separate 'a
// rule refused this' from 'a named human refused this.'"* The daemon's PDP never
// produces a decision record for `held-for-human` (`pdp.ts`'s `decisionRecord`),
// and `ActionDecisionSchema` has no outcome that could express one, so the
// separation holds structurally on both ends of this wire rather than by
// convention.
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ActionDecisionSchema, type ActionDecision } from '@landfall/contracts';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { PrismaService, withTenant } from '@landfall/persistence';

import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { ReadOnlyRoleGuard } from '../organizations/read-only-role.guard';
import { SignalsProxyGrantService } from '../signals/signals-proxy-grant.service';
import { isIncidentOpen } from '../signals/incident-open.util';
import { GuardrailConfigService } from './guardrail-config.service';
import {
  EDGE_ACTION_DECIDED,
  GuardrailDecisionsService,
  type DecisionContext,
} from './guardrail-decisions.service';
import { SessionThrottlerGuard } from './session-throttle.guard';

/**
 * The one refusal every scope check here throws.
 *
 * A real, visible reason (step 7) — never a silent narrow or degrade. The same
 * shape `SignalsController.outOfScope()` uses, and safe for the same reason:
 * this route already requires a verified session, so a real 403 is not a new
 * enumeration oracle.
 */
function outOfScope(): ForbiddenException {
  return new ForbiddenException('out-of-scope');
}

interface DecisionBody {
  /** The server-issued instance id from `edge/join`. Checked against a LIVE
   * grant before anything is recorded. */
  agentInstanceId?: string;
  /** `'<tool>:<classification>'` — the audit `targetId` (`data-model.md` §11).
   * Bounded and re-sanitized here: it arrives from a laptop. */
  targetId?: string;
  /** T174 (4): which enforcement the session actually had. Absent means
   * `blocking` — see the handler for why that default is the safe one. */
  enforcement?: 'blocking' | 'advisory';
  /** The decision itself, `ActionDecisionSchema`-shaped. */
  decision?: unknown;
  /**
   * Transport metadata the spool stamps on every entry it publishes
   * (`SpoolPublisher.publish`). Declared here so it is a KNOWN field rather
   * than an unexplained extra key — the authoritative copy is
   * `decision.idempotencyKey`, which is what `ActionDecisionSchema` validates
   * and what this route dedupes against via `decision.decisionId`. Same
   * separation `EdgeController.contribute` makes for the same reason.
   */
  idempotencyKey?: string;
}

/** How far back a duplicate flush is looked for. FR-014 purges the outbound
 * spool unconditionally at 7 days, so nothing older than that can still be
 * queued for a retry — a wider window would scan more rows to find something
 * that cannot exist. */
const DEDUPE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * T163's per-user ceiling for the decision stream.
 *
 * ⚠️ DELIBERATELY NOT `INTENT_RATE_LIMIT`'s 20/min, AND THE NUMBER IS REASONED
 * RATHER THAN ROUND. A declared intent is a human keystroke, so 20/min is
 * generous there. A permission decision is one per brokered tool call, and a
 * busy agent doing parallel tool blocks genuinely exceeds 20 in a minute — a
 * limit that tripped on real use would train responders to ignore the guardrail
 * or, worse, to quit Edge mid-incident. 240/min is far above any plausible
 * human-driven agent session and far below the thousands-per-minute a
 * misconfigured local matcher produces, which is the failure the guard's own
 * header names (#233).
 */
export const ACTION_DECISION_RATE_LIMIT = 240;
export const ACTION_DECISION_RATE_TTL_MS = 60_000;

@Controller('o/:slug/incidents/:incidentId/edge')
@UseGuards(SessionAuthGuard, PoliciesGuard, ReadOnlyRoleGuard)
@RequirePermission('member', { objectType: 'organization', param: 'slug' })
export class GuardrailDecisionsController {
  constructor(
    private readonly decisions: GuardrailDecisionsService,
    private readonly grants: SignalsProxyGrantService,
    private readonly guardrails: GuardrailConfigService,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * The rule set this session enforces against (`contracts/control-plane.md`
   * §7's read side).
   *
   * ⚠️ FETCHED AT JOIN AND REFRESHED OVER THE REALTIME CHANNEL — **NEVER PER
   * TOOL CALL**. That is Appendix A6, SC-008 and FR-013 together, and this route
   * exists to make the at-join fetch possible rather than to be polled. The
   * daemon caches the answer in the local mirror (`guardrails/rules.ts`) and a
   * stale cache keeps enforcing.
   *
   * ⚠️ 404 WHEN THE ORG HAS NONE, NOT 403. `data-model.md` §11's posture: a
   * refusal that says "not allowed" also says "this exists and your org could
   * turn it on". (An UNAUTHORIZED caller is a different question and still gets
   * a 403 — see {@link requireLiveGrantForEdgeCaller}.)
   *
   * ⚠️ AN EDGE SESSION MUST NAME ITS `agentInstanceId`, exactly as it does on
   * `SignalsController.invoke` and on `action-decisions` below — the same live
   * `SignalsProxyGrant` tuple, checked the same way, because this is the same
   * short-circuit and the same class of caller. A query param rather than a
   * body because this is a GET; the daemon already holds the id (`edge/join`
   * issues it) and sends it (`control-plane/client.ts`).
   */
  @Get('guardrails')
  async guardrailConfig(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Req() req: SessionRequest,
    @Query('agentInstanceId') agentInstanceId?: string,
  ) {
    await this.requireLiveGrantForEdgeCaller(req, incidentId, agentInstanceId);
    return this.guardrails.read(slug);
  }

  /**
   * Save the tenant's rule set.
   *
   * Gated by the same `RequirePermission` stack the rest of this controller
   * carries; an explicit owner/admin check would belong here if the platform had
   * a finer role for it, and today `member` + the global `AuditInterceptor`
   * matches how `EdgeAutoAttachController` gates its own org-wide setting. The
   * vocabulary check that actually matters — rule targets against a CLOSED
   * server-side enum — happens in the service at save time.
   *
   * ⚠️ AND NEVER FROM AN EDGE/GUEST SESSION, WHATEVER THAT SESSION'S GRANT SAYS.
   * The rule set is ORG-WIDE and replaces the whole previous set
   * (`GuardrailConfigService.write`), so a write from here reaches every
   * incident and every laptop — while an edge ticket is scoped to exactly one
   * incident and lives, by design, inside a coding agent's configuration on
   * somebody's machine. A live grant proves participation in an incident; it is
   * not consent to rewrite the organization's policy. Nothing in `apps/edge`
   * calls this route: the daemon READS the rule set and enforces it, and the
   * admin surface that writes it uses an ordinary session.
   */
  @Put('guardrails')
  saveGuardrailConfig(
    @Param('slug') slug: string,
    @Body() body: unknown,
    @Req() req: SessionRequest,
  ) {
    if (req.user?.edge) throw outOfScope();
    return this.guardrails.write(slug, body);
  }

  /**
   * Record one already-taken permission decision.
   *
   * `202`, not `201`: the decision took effect on the investigator's machine
   * before this request existed, and the server is acknowledging a record rather
   * than creating an outcome. A `201` would suggest the server decided.
   */
  @Post('action-decisions')
  @HttpCode(202)
  // T163, applied to THIS route only and not to the controller. The rule-set
  // read above is fetched once at join; rationing it out of the same bucket as
  // a per-tool-call stream would mean a laptop that hit the decision ceiling
  // could no longer refresh the rules it is enforcing — the guardrail throttled
  // into staleness by its own traffic.
  @UseGuards(SessionThrottlerGuard)
  @Throttle({ default: { limit: ACTION_DECISION_RATE_LIMIT, ttl: ACTION_DECISION_RATE_TTL_MS } })
  async recordDecision(
    @Param('slug') slug: string,
    @Param('incidentId') incidentId: string,
    @Body() body: DecisionBody,
    @Req() req: SessionRequest,
  ): Promise<{ ok: true; deduped: boolean }> {
    // 1. The tenant PoliciesGuard resolved (never a bare by-slug read — see
    // the header); unresolved is refused, not skipped.
    const tenantId = req.orgTenant?.tenantId;
    if (!tenantId) throw outOfScope();

    const parsed = ActionDecisionSchema.safeParse(body.decision);
    if (!parsed.success) {
      // A 400 rather than a silent drop: a daemon whose record was discarded
      // believes a decision is durable when it is not, and would ack and delete
      // its only copy.
      throw new BadRequestException('decision does not match ActionDecisionSchema');
    }
    const decision = parsed.data;

    const humanActorId = req.user!.sub;
    const agentInstanceId = typeof body.agentInstanceId === 'string' ? body.agentInstanceId : '';

    // 2. A LIVE grant for this exact tuple, on EVERY request. Not an
    //    un-revoked row read once at join — see the header on why
    //    `PoliciesGuard` cannot be relied on here.
    if (!agentInstanceId || !(await this.grants.isLive(tenantId, incidentId, humanActorId, agentInstanceId))) {
      throw outOfScope();
    }

    // 3. Re-check the incident's own status, for EVERY caller. A resolved
    //    incident has no guardrails to enforce, so a decision arriving against
    //    one is either a very late flush or a caller that should not be here;
    //    both are refused rather than recorded against a closed incident.
    //
    // ⚠️ REVOKE SYNCHRONOUSLY ON DISCOVERY, exactly as `SignalsController` does
    //    and for its stated reason: a reopen that races ahead of the NATS
    //    resolve-listener would otherwise find the OLD grant still live.
    if (!(await isIncidentOpen(this.prisma, tenantId, incidentId))) {
      await this.grants.revokeAllForIncident(tenantId, incidentId);
      throw outOfScope();
    }

    // 4. Fail closed — everything above throws rather than degrading.

    // At-least-once delivery makes a retry inevitable, so a replay must not
    // append a second audit entry and a second room-visible refusal. See
    // {@link alreadyRecorded} for the cost and the bound.
    if (await this.alreadyRecorded(tenantId, decision.decisionId)) {
      return { ok: true, deduped: true };
    }

    const context: DecisionContext = {
      tenantId,
      slug,
      incidentId,
      humanActorId,
      agentInstanceId,
      targetId: sanitizeTargetId(body.targetId, decision),
      // ⚠️ ABSENT MEANS `blocking`, AND THAT DEFAULT IS THE CONSERVATIVE ONE FOR
      // THE READER OF THE RECORD RATHER THAN FOR THE CALLER. An entry that says
      // `advisory` is an entry saying "this was not actually stopped"; defaulting
      // to that would let a real Full-tier refusal be read as advisory by anyone
      // auditing later. An older daemon that sends nothing was Full-tier
      // blocking, because the Default-tier gate did not exist before this field.
      enforcement: body.enforcement === 'advisory' ? 'advisory' : 'blocking',
    };

    // 5 + 6. Record, then mirror. Both inside the service, in that order.
    await this.decisions.record(context, decision);
    return { ok: true, deduped: false };
  }

  /**
   * Step 2, factored out for the routes that need it without the rest of the
   * ordering — today the rule-set READ.
   *
   * A no-op for an ordinary logged-in caller: they already passed the OpenFGA
   * `member` check `PoliciesGuard` really did perform for them, and nothing
   * about this feature narrows that. It only runs on the branch the guard
   * short-circuits — an edge/guest session — where "the guard let you in" means
   * nothing more than "you hold a redeemed ticket for this incident".
   *
   * The tenant is the one `PoliciesGuard` resolved through the `SECURITY
   * DEFINER` resolver (never a bare by-slug read, for the reason in this file's
   * header), and an unresolved one is refused rather than skipped.
   */
  private async requireLiveGrantForEdgeCaller(
    req: SessionRequest,
    incidentId: string,
    agentInstanceId: string | undefined,
  ): Promise<void> {
    if (!req.user?.edge) return;
    const tenantId = req.orgTenant?.tenantId;
    if (!tenantId) throw outOfScope();
    const instanceId = typeof agentInstanceId === 'string' ? agentInstanceId.trim() : '';
    if (!instanceId || !(await this.grants.isLive(tenantId, incidentId, req.user.sub, instanceId))) {
      throw outOfScope();
    }
  }

  /**
   * Has this exact decision already been recorded?
   *
   * ⚠️ A BOUNDED JSON LOOKUP RATHER THAN A NEW TABLE. `data-model.md` §11 names
   * `Organization.guardrailConfig` as THE ONLY schema change in this feature,
   * and an idempotency table would be a second one — plus a second thing to
   * purge. `ContextAppendIdempotency` was considered and rejected: its `seq`
   * column is non-null and an `allowed` decision produces no timeline event, so
   * there would be no seq to store and the row would have to carry a lie.
   *
   * The cost, stated rather than glossed: this is an unindexed JSON predicate.
   * It is bounded three ways — `tenantId` (an indexed column), the action name,
   * and a 7-day `occurredAt` floor matched to FR-014's unconditional spool purge,
   * beyond which no entry can still be queued for retry. If the decision volume
   * ever makes this the hot path, the fix is a `metadata->>'decisionId'`
   * expression index, not a second table.
   */
  private async alreadyRecorded(tenantId: string, decisionId: string): Promise<boolean> {
    const since = new Date(Date.now() - DEDUPE_WINDOW_MS);
    const existing = await withTenant(this.prisma, tenantId, (tx) =>
      tx.auditLogEntry.findFirst({
        where: {
          tenantId,
          action: EDGE_ACTION_DECIDED,
          occurredAt: { gte: since },
          metadata: { path: ['decisionId'], equals: decisionId },
        },
        select: { id: true },
      }),
    );
    return existing !== null;
  }
}

/**
 * Bound the audit `targetId`.
 *
 * ⚠️ RE-SANITIZED SERVER-SIDE EVEN THOUGH THE DAEMON ALREADY DID IT
 * (`guardrails/classify.ts`'s `auditTargetId`). It arrives from a laptop, and it
 * lands in an append-only hash-chained log that nobody can edit afterwards — a
 * `targetId` able to hold a newline could hold a second log line. When it is
 * missing or unusable the classification alone is used, which is truthful and
 * never blank.
 */
function sanitizeTargetId(raw: string | undefined, decision: ActionDecision): string {
  const cleaned = (raw ?? '').replace(/[^A-Za-z0-9._:-]/g, '').slice(0, 96);
  return cleaned || `unknown:${decision.classification}`;
}
