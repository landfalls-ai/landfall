import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ScimTokenGuard, type ScimRequest } from './scim-token.guard';
import { ScimService } from './scim.service';
import {
  scimError,
  SCIM_SERVICE_PROVIDER_CONFIG_SCHEMA,
  type ScimGroupPayload,
  type ScimListResponse,
  type ScimPatchOp,
  type ScimUserPayload,
  type ScimUserResource,
} from './scim.types';

/**
 * Inbound SCIM 2.0 service (US6, T063/T064), scoped to one tenant by the
 * `:orgSlug` path and authenticated per-org by {@link ScimTokenGuard}. Implements
 * the RFC 7643/7644 subset the contract (`contracts/scim.md`) requires: Users
 * (create/link, read, filter, patch/deprovision, delete), a minimal Groups
 * lifecycle, and the discovery stubs.
 */
@Controller('scim/v2/:orgSlug')
@UseGuards(ScimTokenGuard)
export class ScimController {
  constructor(private readonly scim: ScimService) {}

  /** Provision (or idempotently link) a user → active member. */
  @Post('Users')
  @HttpCode(201)
  async createUser(
    @Body() body: ScimUserPayload,
    @Req() req: ScimRequest,
  ): Promise<ScimUserResource> {
    return this.scim.provisionUser(this.org(req), body);
  }

  /** Read a provisioned user, or list/filter with `?filter=userName eq "…"`. */
  @Get('Users')
  async listUsers(
    @Req() req: ScimRequest,
    @Query('filter') filter?: string,
  ): Promise<ScimListResponse<ScimUserResource>> {
    return this.scim.listUsers(this.org(req), filter);
  }

  @Get('Users/:id')
  async getUser(
    @Param('id') id: string,
    @Req() req: ScimRequest,
  ): Promise<ScimUserResource> {
    return this.scim.getUser(this.org(req), id);
  }

  /** Update attributes; `active:false` deprovisions, groups re-map the role. */
  @Patch('Users/:id')
  async patchUser(
    @Param('id') id: string,
    @Body() body: ScimPatchOp,
    @Req() req: ScimRequest,
  ): Promise<ScimUserResource> {
    return this.scim.patchUser(this.org(req), id, body);
  }

  /** Deprovision (hard) — prompt revocation. */
  @Delete('Users/:id')
  @HttpCode(204)
  async deleteUser(
    @Param('id') id: string,
    @Req() req: ScimRequest,
  ): Promise<void> {
    await this.scim.deleteUser(this.org(req), id);
  }

  /** Minimal Group create → registers a group→role mapping. */
  @Post('Groups')
  @HttpCode(201)
  async createGroup(
    @Body() body: ScimGroupPayload,
    @Req() req: ScimRequest,
  ): Promise<Record<string, unknown>> {
    return this.scim.upsertGroup(this.org(req), body);
  }

  /** Minimal Group patch → registers/updates a group→role mapping. */
  @Patch('Groups/:id')
  async patchGroup(
    @Body() body: ScimGroupPayload,
    @Req() req: ScimRequest,
  ): Promise<Record<string, unknown>> {
    return this.scim.upsertGroup(this.org(req), body);
  }

  // --- Discovery (RFC 7644 §4) -------------------------------------------

  @Get('ServiceProviderConfig')
  serviceProviderConfig(): Record<string, unknown> {
    return {
      schemas: [SCIM_SERVICE_PROVIDER_CONFIG_SCHEMA],
      documentationUri: 'https://landfall.app/docs/scim',
      patch: { supported: true },
      bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
      filter: { supported: true, maxResults: 200 },
      changePassword: { supported: false },
      sort: { supported: false },
      etag: { supported: false },
      authenticationSchemes: [
        {
          type: 'oauthbearertoken',
          name: 'OAuth Bearer Token',
          description: 'Per-organization SCIM bearer token.',
          primary: true,
        },
      ],
    };
  }

  @Get('Schemas')
  schemas(): Record<string, unknown> {
    return {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:ListResponse'],
      totalResults: 2,
      itemsPerPage: 2,
      startIndex: 1,
      Resources: [
        { id: 'urn:ietf:params:scim:schemas:core:2.0:User', name: 'User' },
        { id: 'urn:ietf:params:scim:schemas:core:2.0:Group', name: 'Group' },
      ],
    };
  }

  @Get('ResourceTypes')
  resourceTypes(): Record<string, unknown> {
    return {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:ListResponse'],
      totalResults: 2,
      itemsPerPage: 2,
      startIndex: 1,
      Resources: [
        {
          id: 'User',
          name: 'User',
          endpoint: '/Users',
          schema: 'urn:ietf:params:scim:schemas:core:2.0:User',
        },
        {
          id: 'Group',
          name: 'Group',
          endpoint: '/Groups',
          schema: 'urn:ietf:params:scim:schemas:core:2.0:Group',
        },
      ],
    };
  }

  /** The tenant resolved by {@link ScimTokenGuard}; 401 if somehow absent. */
  private org(req: ScimRequest) {
    if (!req.scimOrg) {
      throw scimError(401, 'SCIM authentication required');
    }
    return req.scimOrg;
  }
}
