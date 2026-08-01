// oauth-clients.store.ts — WHO MAY REGISTER (feature 042, FR-006/FR-007).
//
// One of the two adapter interfaces Landfall implements against the MCP SDK's
// authorization server. The SDK owns RFC 7591's protocol shape; this owns the
// policy, and it runs `enforceSafeRegistration` BEFORE anything is persisted, so
// a request that does not fit the safe shape never becomes a row.
//
// A REGISTERED CLIENT CONFERS NO ACCESS. It is a name and a set of redirect
// targets; every byte of incident data still requires a human to sign in and
// consent, which produces an `McpGrant`. That separation is what makes it safe
// to let strangers register on a public endpoint at all.
//
// Three controls the Keycloak-fronted design of feature 030 got for free from a
// realm policy and which have to exist here now that nothing sits behind us:
//   • `MCP_DCR_ENABLED=false` disables registration entirely;
//   • `MCP_DCR_MAX_CLIENTS` caps the total and FAILS CLOSED at the cap;
//   • a registration never used to complete an authorization expires and is swept.

import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AppConfigService } from '@landfall/config';
import { PrismaService } from '@landfall/persistence';
import { enforceSafeRegistration, sanitizeClientName } from '@landfall/mcp-gateway';
import type { OAuthRegisteredClientsStore } from '@modelcontextprotocol/sdk/server/auth/clients.js';
import type { OAuthClientInformationFull } from '@modelcontextprotocol/sdk/shared/auth.js';
import {
  InvalidClientMetadataError,
  ServerError,
} from '@modelcontextprotocol/sdk/server/auth/errors.js';

/** How long an unused registration lives before it is swept (FR-007). */
export const REGISTRATION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

@Injectable()
export class McpOAuthClientsStore implements OAuthRegisteredClientsStore {
  private readonly logger = new Logger(McpOAuthClientsStore.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
  ) {}

  /** Look up a registered client by its public id. Expired ⇒ not found. */
  async getClient(clientId: string): Promise<OAuthClientInformationFull | undefined> {
    const row = await this.prisma.mcpOAuthClient.findUnique({ where: { clientId } });
    if (!row) return undefined;
    if (row.expiresAt.getTime() <= Date.now()) return undefined;
    return {
      client_id: row.clientId,
      client_id_issued_at: Math.floor(row.createdAt.getTime() / 1000),
      client_name: row.clientName,
      redirect_uris: row.redirectUris,
      grant_types: row.grantTypes,
      response_types: row.responseTypes,
      token_endpoint_auth_method: row.tokenEndpointAuthMethod,
      scope: row.scopes.join(' '),
    };
  }

  /**
   * Register a client (RFC 7591).
   *
   * The SDK generates the `client_id` and calls this; the policy gate runs
   * first, so a confidential client, a disallowed grant, a non-loopback plain
   * http redirect or a `javascript:` redirect never reaches the database.
   * Registration REFUSES rather than corrects, so a wrong request fails loudly
   * instead of being silently narrowed into something the client did not ask for.
   */
  async registerClient(
    client: Omit<OAuthClientInformationFull, 'client_id' | 'client_id_issued_at'>,
  ): Promise<OAuthClientInformationFull> {
    const cfg = this.config.mcpGateway;

    if (!cfg.dcrEnabled) {
      // A pre-registered client id still works; self-registration does not.
      throw new InvalidClientMetadataError(
        'dynamic client registration is disabled on this deployment',
      );
    }

    // FAIL CLOSED at the cap. Not "evict the oldest": a cap that silently makes
    // room is not a cap, and eviction would let an attacker recycle the table.
    const count = await this.prisma.mcpOAuthClient.count();
    if (count >= cfg.dcrMaxClients) {
      this.logger.warn(
        `client registration refused: at the cap of ${cfg.dcrMaxClients} registered clients`,
      );
      throw new ServerError('client registration is temporarily unavailable');
    }

    const decision = enforceSafeRegistration({
      redirect_uris: client.redirect_uris,
      token_endpoint_auth_method: client.token_endpoint_auth_method,
      grant_types: client.grant_types,
      response_types: client.response_types,
      client_name: client.client_name,
      scope: client.scope,
    });
    if (!decision.ok) {
      throw new InvalidClientMetadataError(decision.error);
    }

    const clientId = `lf-mcp-${randomUUID()}`;
    const expiresAt = new Date(Date.now() + REGISTRATION_TTL_MS);
    const row = await this.prisma.mcpOAuthClient.create({
      data: {
        clientId,
        clientName: sanitizeClientName(decision.sanitized.client_name),
        redirectUris: decision.sanitized.redirect_uris,
        grantTypes: decision.sanitized.grant_types,
        responseTypes: decision.sanitized.response_types,
        tokenEndpointAuthMethod: decision.sanitized.token_endpoint_auth_method,
        scopes: decision.sanitized.scope.split(' '),
        expiresAt,
      },
    });

    // Never log the client's own registration material.
    this.logger.log(`registered MCP client "${row.clientName}" (${row.clientId})`);

    return {
      client_id: row.clientId,
      client_id_issued_at: Math.floor(row.createdAt.getTime() / 1000),
      client_name: row.clientName,
      redirect_uris: row.redirectUris,
      grant_types: row.grantTypes,
      response_types: row.responseTypes,
      token_endpoint_auth_method: row.tokenEndpointAuthMethod,
      scope: row.scopes.join(' '),
    };
  }

  /** Mark a client used, so the sweep can tell an unused registration apart. */
  async markUsed(clientId: string): Promise<void> {
    await this.prisma.mcpOAuthClient
      .update({ where: { clientId }, data: { lastUsedAt: new Date() } })
      .catch(() => undefined);
  }
}

/**
 * THE SWEEP PREDICATE, pure and separately testable (T022a).
 *
 * A client is swept when it has expired AND has never been used to complete an
 * authorization. `lastUsedAt` being set is the whole protection: a client in
 * active use is never swept however old its registration is, because sweeping
 * one would silently break a manager's working connection with no way for them
 * to tell why.
 */
export function isSweepableClient(
  client: { lastUsedAt: Date | null; expiresAt: Date },
  now: Date,
): boolean {
  if (client.lastUsedAt !== null) return false;
  return client.expiresAt.getTime() <= now.getTime();
}
