// entitlements.guard.ts — premium gating (operator decision 2026-08-01,
// FR-057..FR-062). Tasks T092/T093.
//
// ── What is premium, and what is not ──────────────────────────────────────
// EXACTLY two capabilities: the per-tenant identity-provider connection
// (`sso`) and SCIM provisioning (`scim`). Everything else stays free —
// organization creation, email+password auth, invitations, incidents, agents,
// the war room, the edge bridge, the mobile connector. If a capability is not
// "configure an identity provider" or "provision users over SCIM", it is not
// gated by this guard, and adding it here is a defect against FR-058.
//
// ── WHERE this guard is mounted, and why that is the whole design ─────────
// **Configuration endpoints only.** Never the sign-in path.
//
// That is not an implementation detail; it is the mechanism that makes the
// operator's downgrade decision true rather than aspirational. When an
// organization's plan lapses, its people keep signing in through their identity
// provider exactly as before — the organization simply cannot CHANGE anything
// until it upgrades. Landfall is an incident-response tool, and an organization
// locked out of its own war room because a card expired is an unacceptable
// failure mode: the lapse is silent, the outage is not, and the two would meet
// at the worst possible moment.
//
// If this guard ever appears on `/auth/discover`, a sign-in start, a sign-in
// callback, session issuance, the CLI handoff, or the SCIM ingest path, a
// billing event has become a lockout. `entitlements-gating.integration-spec.ts`
// asserts both halves: a lapsed org still completes an SSO sign-in, AND every
// configuration endpoint refuses it with a `402`.

import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import { hasFeature, resolveEntitlements } from '@landfall/entitlements';
import { LANDFALL_CONTACT_EMAIL } from '@landfall/contracts';

/** The entitlement keys this feature introduces. There are exactly two. */
export type EntitlementKey = 'sso' | 'scim';

export const ENTITLEMENT_METADATA_KEY = 'landfall:requires-entitlement';

/**
 * Mark a route (or controller) as requiring a plan entitlement.
 *
 * Only ever applied to ADMINISTRATIVE CONFIGURATION routes — see the file
 * header for why that placement is load-bearing.
 */
export const RequiresEntitlement = (key: EntitlementKey) =>
  SetMetadata(ENTITLEMENT_METADATA_KEY, key);

/**
 * Human-facing copy per entitlement. Specific, actionable, and not scary.
 *
 * 2026-10-06 (operator decision, plan language D4): no paid plan can be bought,
 * so the copy names no plan, price or upgrade. It says the feature is not on
 * yet and who turns it on, at the one contact address (`LANDFALL_CONTACT_EMAIL`
 * in @landfall/contracts). The machine-readable `error: 'plan_upgrade_required'`
 * below is unchanged on purpose: clients branch on it, and it is never shown.
 */
export const ENTITLEMENT_MESSAGES: Record<EntitlementKey, string> = {
  sso: `Single sign-on with your own identity provider is not turned on for your organization yet. Your existing sign-in keeps working. Write to ${LANDFALL_CONTACT_EMAIL} to turn it on.`,
  scim: `SCIM user provisioning is not turned on for your organization yet. Any existing provisioning keeps working. Write to ${LANDFALL_CONTACT_EMAIL} to turn it on.`,
};

@Injectable()
export class EntitlementsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<EntitlementKey | undefined>(
      ENTITLEMENT_METADATA_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!required) return true;

    const request = context.switchToHttp().getRequest<{
      params?: Record<string, string | undefined>;
    }>();
    const slug = request.params?.['slug'];
    if (!slug) return true; // not an organization-scoped route

    const org = await resolveTenantIdBySlug(this.prisma, slug).then((id) =>
      id ? { id } : null,
    );
    // An unknown organization is not this guard's problem: the policy guard
    // that runs alongside it already refuses. Returning true here keeps the
    // refusal shape owned by one guard rather than two.
    if (!org) return true;

    // Inside the tenant context: under the deployed `landfall_app` role every
    // tenant table is FORCE ROW LEVEL SECURITY, and a bare read here matched
    // zero rows, so an organization whose plan carried the entitlement was
    // still refused with 402 (found on production 2026-09-04, the first time
    // the routes were mounted there). The billing service's own reads have
    // always gone through withTenant; this one had not.
    const subscription = await withTenant(this.prisma, org.id, (tx) =>
      tx.subscription.findUnique({
        where: { tenantId: org.id },
        include: { plan: true },
      }),
    );

    // NO SUBSCRIPTION ROW ⇒ REFUSE. Default-deny (Principle II): an
    // organization with no plan has no entitlements, and treating "we could not
    // determine the plan" as "grant it" is how a paywall becomes decorative.
    const entitled =
      subscription !== null && hasFeature(resolveEntitlements(subscription.plan), required);

    if (!entitled) {
      // 402 Payment Required — deliberately NOT a 401 and NOT a 5xx (FR-061).
      // The caller is an authenticated organization administrator; telling them
      // precisely what is missing is useful and harmless. An
      // authentication-shaped refusal here would be actively misleading, and a
      // 5xx would look like an outage they should page someone about.
      throw new HttpException(
        {
          error: 'plan_upgrade_required',
          feature: required,
          message: ENTITLEMENT_MESSAGES[required],
        },
        HttpStatus.PAYMENT_REQUIRED,
      );
    }
    return true;
  }
}
