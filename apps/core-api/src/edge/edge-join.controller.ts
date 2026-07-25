// edge-join.controller.ts — ticket redemption (feature 021). Deliberately
// UNGUARDED: the caller is a local edge bridge that has no session yet — the
// single-use, short-lived, incident-bound join ticket IS the credential, and
// EdgeShareService verifies it (signature, expiry, binding, single-use) before
// minting the incident-scoped edge session token. Everything else under edge/*
// stays behind SessionAuthGuard + PoliciesGuard on EdgeController.
import { BadRequestException, Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { EdgeShareService } from './edge-share.service';

interface RedeemBody { ticket?: string; guestDisplayName?: string }

@Controller('o/:slug/incidents/:incidentId/edge')
export class EdgeJoinController {
  constructor(private readonly share: EdgeShareService) {}

  @Post('redeem')
  @HttpCode(201)
  redeem(@Param('slug') slug: string, @Param('incidentId') incidentId: string, @Body() body: RedeemBody) {
    if (!body?.ticket || typeof body.ticket !== 'string') {
      throw new BadRequestException('ticket required');
    }
    // feature 024: an optional guestDisplayName redeems as a named GUEST
    // (gated server-side by the org's guest-join setting).
    return this.share.redeem(slug, incidentId, body.ticket, body.guestDisplayName);
  }
}
