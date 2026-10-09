// buzz-connection.controller.ts — the admin routes for the org's Buzz connection
// (feature 20260905-104436-buzz-acp-integration, contracts/buzz-connection-api.md).
// Same guard stack as `oncall-egress.controller.ts` and `integrations.controller.ts`:
// admin-only on the organization, audited by the global AuditInterceptor, and
// hidden from non-admins by the web app. No route returns or accepts a secret key;
// the attestation tag it accepts is public by construction.
import { Body, Controller, Delete, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { PoliciesGuard, RequirePermission } from '@landfall/auth';
import { SessionAuthGuard, type SessionRequest } from '../onboarding/session-auth.guard';
import { BuzzConnectionService, type BuzzActor } from './buzz-connection.service';

/** Bodies are validated by the service (relay URL shape, channel UUID, the
 * attestation's signature), the way the other integration routes do it — this
 * app registers no global ValidationPipe. */
export interface ConnectBuzzDto {
  relayUrl: string;
  channelId: string;
}

export interface AttestationDto {
  /** `["auth", ownerPubkey, conditions, sig]` — verified against the bot pubkey before storing. */
  authTag: unknown;
}

export interface ApproveBuzzDto {
  templateVersion: string;
}

function actorOf(req: SessionRequest): BuzzActor {
  const user = req.user;
  return { userId: user?.sub ?? 'unknown', name: user?.displayName ?? user?.email ?? null };
}

@Controller('o/:slug/buzz')
@UseGuards(SessionAuthGuard, PoliciesGuard)
@RequirePermission('admin', { objectType: 'organization', param: 'slug' })
export class BuzzConnectionController {
  constructor(private readonly buzz: BuzzConnectionService) {}

  @Get()
  status(@Param('slug') slug: string) {
    return this.buzz.status(slug);
  }

  @Post()
  @HttpCode(200)
  connect(@Param('slug') slug: string, @Body() body: ConnectBuzzDto, @Req() req: SessionRequest) {
    return this.buzz.connect(slug, actorOf(req), { relayUrl: String(body?.relayUrl ?? ''), channelId: String(body?.channelId ?? '') });
  }

  @Post('attestation')
  @HttpCode(200)
  attest(@Param('slug') slug: string, @Body() body: AttestationDto, @Req() req: SessionRequest) {
    return this.buzz.setAttestation(slug, actorOf(req), body?.authTag);
  }

  @Delete('attestation')
  @HttpCode(200)
  clearAttestation(@Param('slug') slug: string, @Req() req: SessionRequest) {
    return this.buzz.clearAttestation(slug, actorOf(req));
  }

  @Post('verify')
  @HttpCode(200)
  verify(@Param('slug') slug: string) {
    return this.buzz.verify(slug);
  }

  @Post('approve')
  @HttpCode(200)
  approve(@Param('slug') slug: string, @Body() body: ApproveBuzzDto, @Req() req: SessionRequest) {
    return this.buzz.approve(slug, actorOf(req), String(body?.templateVersion ?? ''));
  }

  @Post('rotate')
  @HttpCode(200)
  rotate(@Param('slug') slug: string, @Req() req: SessionRequest) {
    return this.buzz.rotate(slug, actorOf(req));
  }

  @Delete()
  @HttpCode(200)
  disconnect(@Param('slug') slug: string, @Req() req: SessionRequest) {
    return this.buzz.disconnect(slug, actorOf(req));
  }
}
