import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { Prisma, PrismaService } from '@landfall/persistence';
import {
  verifyLandfallToken,
  keycloakVerifyInput,
  edgeScopeFromClaims,
  assertOrgPin,
  LANDFALL_SESSION_ISSUER,
  EDGE_SESSION_AUDIENCE,
  type AuthMethod,
  type AuthenticatedRequest,
  type EdgeScope,
  type Principal,
  type PrincipalKind,
} from '@landfall/auth';
import { KeycloakPersonnelGate } from './keycloak-personnel.gate';
import { API_KEY_PREFIX } from '../api-keys/api-key-crypto';
import { verifyApiKey } from '../api-keys/api-key-verifier';

// Re-exported for the modules that historically imported these from the guard
// (edge-share.service, realtime.gateway) — one source of truth now lives in
// @landfall/auth (feature 024, US1).
export { LANDFALL_SESSION_ISSUER, EDGE_SESSION_AUDIENCE, edgeScopeFromClaims };
export type { EdgeScope };

/** The caller resolved from a verified token (native session OR Keycloak). */
export interface SessionUser {
  /** Landfall user id (native `sub`) or Keycloak subject. */
  sub: string;
  /** Verified email address, when present. */
  email: string;
  /** Human name, when the token carried one (Keycloak `name`). */
  displayName?: string;
  /** member | guest — drives capability + display. */
  kind?: PrincipalKind;
  /** Present iff the token is an incident-scoped edge/guest session (021/024). */
  edge?: EdgeScope;
  /**
   * Which token family verified this caller (feature 043).
   *
   * This field USED TO BE DROPPED here, and that omission is why identity
   * resolution downstream was issuer-blind: `me.service` could not tell a
   * Landfall-minted `sub` from an external one, so it tried both — resolving
   * the subject against `User.id` FIRST. Harmless while every subject was a
   * Landfall uuid or a Keycloak subject; an impersonation primitive the moment
   * a customer can mint their own. Propagating it is what lets the resolver
   * pick the right lookup instead of guessing.
   */
  issuer?: Principal['issuer'];
  /** The organization pin (FR-019). Present on a tenant-OIDC session. */
  tid?: string;
  /** How this person authenticated (FR-020). */
  amr?: AuthMethod;
  /** Session generation at issue time, for org-wide revocation (FR-044). */
  sgen?: number;
  /** Feature 103, FR-012. Present iff `issuer === 'api-key'` — see `Principal.apiKeyId`. */
  apiKeyId?: string;
}

/**
 * THE UNIFORM AUTHENTICATION REFUSAL (feature 043, FR-029;
 * contracts/auth-flows.md §7).
 *
 * Every authentication failure on every surface returns exactly this — same
 * status, same body, same headers — whatever the cause: a missing token, a
 * malformed one, a bad signature, an expired one, an edge session on the wrong
 * incident, a pinned session on another organization, or a revoked generation.
 *
 * This used to be Nest's default `{ message, error, statusCode }`, which
 * differed from the body the sign-in callback returns. The isolation battery's
 * byte-identical check (T056) caught the divergence: two distinguishable
 * refusal shapes on the authentication surface are an enumeration oracle,
 * because the shape tells an attacker which layer refused them and therefore
 * which check they got past. The reason still exists — in the audit record and
 * the debug log, neither of which the caller can see.
 */
export function authenticationRefused(): UnauthorizedException {
  return new UnauthorizedException({ error: 'authentication_failed' });
}

/** Minimal structural request shape the session guard reads/writes. */
export interface SessionRequest {
  headers: Record<string, string | string[] | undefined>;
  params?: Record<string, string | undefined>;
  user?: SessionUser;
  /** The organization PoliciesGuard checked (read it with `@OrgTenantId()`). */
  orgTenant?: AuthenticatedRequest['orgTenant'];
}

/**
 * Authenticates `Authorization: Bearer` against the unified verifier
 * (@landfall/auth): a native HS256 Landfall session OR a Keycloak RS256 access
 * token (the CLI's OAuth 2.1 + PKCE flow). Edge/guest sessions stay scoped to
 * their one incident. Default-deny on any missing/invalid/mis-scoped token.
 */
@Injectable()
export class SessionAuthGuard implements CanActivate {
  private readonly logger = new Logger(SessionAuthGuard.name);

  /**
   * Feature 043 slice 6 (FR-050). Built here rather than injected — see
   * `keycloak-personnel.gate.ts`'s header for why twenty module edits was the
   * alternative. Lazily, so a guard instance that never sees a Keycloak token
   * never constructs it.
   */
  private keycloakGate?: KeycloakPersonnelGate;

  constructor(
    private readonly config: AppConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<SessionRequest>();
    const token = this.extractBearerToken(request);
    if (!token) throw authenticationRefused();

    // Feature 103 (research.md R2): an API key is recognized by its `lf_key_`
    // prefix and verified on a SEPARATE path — checked BEFORE attempting JWT
    // parsing (never a try/catch fallback around a failed decode, which would
    // make key-shaped and malformed-JWT inputs indistinguishable in logs).
    if (token.startsWith(API_KEY_PREFIX)) {
      try {
        const principal = await verifyApiKey(token, this.prisma);
        if (!principal) throw authenticationRefused();
        await this.assertPin(principal, request);
        request.user = {
          sub: principal.sub,
          email: principal.email ?? '',
          displayName: principal.displayName,
          kind: principal.kind,
          issuer: principal.issuer,
          tid: principal.tid,
          amr: principal.amr,
          apiKeyId: principal.apiKeyId,
        };
        return true;
      } catch (error) {
        if (error instanceof UnauthorizedException) throw error;
        this.logger.debug(
          `API key verification failed: ${error instanceof Error ? error.message : String(error)}`,
        );
        throw authenticationRefused();
      }
    }

    try {
      // Feature 043 (T004): Keycloak is optional. `dev` runs without one, and
      // an absent configuration must mean "there is no personnel branch" — not
      // a boot failure, and not a fallback.
      const kc = this.config.keycloakOptional;
      const principal = await verifyLandfallToken(token, {
        sessionSecret: new TextEncoder().encode(this.config.authSessionSecret),
        // Feature 043 slice 6 (T076): the Keycloak branch now also has to answer
        // "may Keycloak speak for this person's organization?" — internal only,
        // plus FR-049's dated window. An authentic token is no longer enough.
        ...(kc
          ? {
              keycloak: {
                ...keycloakVerifyInput(kc.url, kc.realm),
                authorize: this.personnelGate().authorizer(),
              },
            }
          : {}),
      });
      if (principal.edge) {
        // Edge/guest session (021/024): only valid on routes bound to ITS incident.
        const params = request.params ?? {};
        const slug = params['slug'];
        const incidentId = params['incidentId'] ?? params['id'];
        if (slug !== principal.edge.slug || incidentId !== principal.edge.incidentId) {
          throw new Error('edge session not valid for this resource');
        }
      }

      // ⚠️ THE ORGANIZATION PIN (feature 043, FR-019/FR-030, task T047).
      //
      // Asserted HERE, in the application layer, BEFORE any query runs —
      // because row-level security is inert on `dev` (the connection is a
      // database superuser, and Postgres exempts superusers from RLS). If this
      // check lived in the database, it would not exist on the only
      // environment this feature actually runs on. The isolation battery runs
      // with RLS disabled precisely to prove that this line is what holds.
      await this.assertPin(principal, request);

      request.user = {
        sub: principal.sub,
        email: principal.email ?? '',
        displayName: principal.displayName,
        kind: principal.kind,
        ...(principal.edge ? { edge: principal.edge } : {}),
        // Propagated, no longer discarded — see the note on `SessionUser.issuer`.
        issuer: principal.issuer,
        ...(principal.tid ? { tid: principal.tid } : {}),
        ...(principal.amr ? { amr: principal.amr } : {}),
        ...(principal.sgen !== undefined ? { sgen: principal.sgen } : {}),
      };
      return true;
    } catch (error) {
      this.logger.debug(
        `Session token verification failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw authenticationRefused();
    }
  }

  /**
   * Resolve the tenant this request targets and hand both facts to the shared
   * {@link assertOrgPin} predicate, which the WebSocket handshake also uses.
   *
   * An unpinned (native) session returns immediately: it legitimately spans
   * every organization its owner belongs to, and is constrained by the
   * membership + OpenFGA checks that already exist.
   */
  private async assertPin(principal: Principal, request: SessionRequest): Promise<void> {
    if (!principal.tid) return;

    // Resolved through the `SECURITY DEFINER` resolver (migration 0026), not a
    // direct read: pin validation happens BEFORE the request has any tenant
    // scope — deciding the tenant is its purpose — so under `landfall_app` a
    // direct `organizations` read is RLS default-denied and resolves nothing,
    // which refuses every pinned session. The resolver prefers the route's
    // `:slug`; with no slug the route is not tenant-scoped by path (e.g.
    // `/me`), and the pinned session is validated against its own organization
    // so the generation check still applies.
    const slug = request.params?.['slug'] ?? null;
    const { routeTenantId, currentSessionGeneration } = await this.resolveOrgPin(
      slug,
      principal.tid,
    );

    assertOrgPin({
      pinnedTenantId: principal.tid,
      // Feature 103: an API key is not a session and carries no `sgen` — it
      // is deliberately NOT subject to the org-wide "revoke all sessions"
      // action (FR-011's separate-credential-class decision, extended to
      // this axis; a key has its own explicit revocation, FR-006). Treating
      // it as always-current-generation is what excludes it from that check
      // without weakening `assertOrgPin` itself for every other caller.
      sessionGeneration:
        principal.issuer === 'api-key' ? currentSessionGeneration : principal.sgen,
      routeTenantId,
      currentSessionGeneration,
    });
  }

  /**
   * `organizations.{id, session_generation}` by route slug (preferred) or by
   * the session's pinned tenant id, from outside any tenant scope.
   *
   * Falls back to the direct read only when the resolver has not been migrated
   * in (`42883`) — local dev and CI provision with `prisma db push`, which
   * applies no raw-SQL migration and connects as a superuser, so RLS is not in
   * force there and the direct read is both correct and the only option. Any
   * other error propagates: swallowing one would silently refuse every session.
   */
  private async resolveOrgPin(
    slug: string | null,
    pinnedTenantId: string,
  ): Promise<{ routeTenantId?: string; currentSessionGeneration?: number }> {
    try {
      const rows = await this.prisma.$queryRaw<
        Array<{ id: string; session_generation: number }>
      >`SELECT id, session_generation FROM landfall_resolve_org_pin(${slug}::citext, ${pinnedTenantId}::uuid)`;
      const row = rows[0];
      return {
        routeTenantId: row?.id,
        currentSessionGeneration: row?.session_generation,
      };
    } catch (error) {
      const undefinedFunction =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.meta as { code?: string } | undefined)?.code === '42883';
      if (!undefinedFunction) throw error;
      const org = await this.prisma.organization.findUnique({
        where: slug ? { slug } : { id: pinnedTenantId },
        select: { id: true, sessionGeneration: true },
      });
      return {
        routeTenantId: org?.id,
        currentSessionGeneration: org?.sessionGeneration,
      };
    }
  }

  private personnelGate(): KeycloakPersonnelGate {
    this.keycloakGate ??= new KeycloakPersonnelGate(this.prisma, this.config);
    return this.keycloakGate;
  }

  private extractBearerToken(request: SessionRequest): string | undefined {
    const header = request.headers['authorization'];
    const value = Array.isArray(header) ? header[0] : header;
    if (!value) return undefined;
    const [scheme, token] = value.split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !token) return undefined;
    return token.trim();
  }
}
