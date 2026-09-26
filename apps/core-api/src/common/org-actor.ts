// org-actor.ts — the tenant and acting user for an organization-admin route.
//
// The tenant is the one PoliciesGuard resolved and checked for this request
// (never a second slug lookup); the acting user is the caller's own user row.
import { NotFoundException } from '@nestjs/common';
import { orgTenantIdOf } from '@landfall/auth';
import type { MeService } from '../onboarding/me.service';
import type { SessionRequest } from '../onboarding/session-auth.guard';

export async function resolveOrgActor(
  me: MeService,
  req: SessionRequest,
): Promise<{ tenantId: string; actorUserId: string }> {
  const tenantId = orgTenantIdOf(req);
  const actorUserId = await me.resolveUserId(req.user!.sub, req.user!.issuer);
  if (!actorUserId) throw new NotFoundException({ error: 'not_found' });
  return { tenantId, actorUserId };
}
