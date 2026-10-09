// trigger-webhook.guard.ts — THE trust boundary of the public trigger surface
// (pluggable-core US4, research.md R17). One guard, dispatching on the
// provider's `auth.mode`, absorbing the six per-provider guards that preceded
// it:
//
//   hmac-sha256    ← pagerduty-signature.guard.ts (per-tenant secrets, tenant
//                    from the URL slug) and github-webhook-signature.guard.ts
//                    (one platform secret, tenant from the verified body)
//   shared-header  ← opsgenie-webhook.guard.ts, alertmanager-webhook.guard.ts,
//                    buzz-webhook.guard.ts ("pattern A": a static header whose
//                    SHA-256 selects the tenant)
//   ingest-token   ← ingest-token.guard.ts (`Authorization: Bearer`, the shared
//                    `POST /triggers` surface)
//
// NOT absorbed: `slack-signature.guard.ts` guards a Slack interactivity
// endpoint served by core-api through `EdgeModule` — a vote, not a trigger
// (review F6).
//
// The six files still exist as THIN SUBCLASSES pinned to their provider, so
// every existing route, spec and module registration keeps its class; the
// verification logic below is theirs, moved, and the invariants they each
// documented are properties of the endpoint CLASS, restated once:
//
//   1. THE 401 BODY IS UNIFORM AND REASON-FREE. A missing credential, a
//      malformed one, a well-formed one matching no organization, an unknown
//      slug and a valid secret against the wrong slug all return the
//      byte-identical `{"error":"unauthorized"}`. Anything else makes the
//      endpoint an oracle for which organizations exist or which have
//      connected a provider. The reason goes to the audit log, never the wire.
//   2. IT FAILS CLOSED. No configured secret, an unresolvable slug or
//      installation, a secret store that is down, a provider whose secret
//      reference this guard has no resolver for — all REFUSE. No branch treats
//      "could not verify" as "verified".
//   3. THE ORDER OF THE CHECKS IS THE CONTRACT: pure string work first, the raw
//      body under a hard cap second, the one indexed Postgres read only after a
//      request could possibly be genuine — so an unauthenticated flood is shed
//      before it reaches Postgres or the secret store.
//
// WHICH SECRET IS CHECKED is what the provider's `auth.secretRef` NAMES; the
// resolver table in `resolveByHash`/`hmac*` below is the only place that maps
// a reference to a store. A provider therefore never touches Prisma, config or
// the secret cache — it says "organization.opsgenieWebhookSecretHash" and this
// guard knows that means migration 0039's SECURITY DEFINER lookup (a bare
// `organization.findFirst` matches ZERO rows under the least-privilege
// `landfall_app` role, the defect the Opsgenie and ingest-token guards both
// shipped with once).

import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { AppConfigService } from '@landfall/config';
import { AuditService } from '@landfall/observability';
import {
  PrismaService,
  orgByTenantId,
  resolveGithubInstallation,
  resolveOrgByAlertmanagerSecretHash,
  resolveOrgByBuzzSecretHash,
  resolveOrgByIngestTokenHash,
  resolveOrgByOpsgenieSecretHash,
  resolveTenantIdBySlug,
} from '@landfall/persistence';
import type { TriggerSource } from '@landfall/contracts';
import {
  GITHUB_DELIVERY_HEADER,
  GITHUB_EVENT_HEADER,
  parsePdSignatureHeader,
  parsePdWebhookEnvelope,
  isWellFormedCortexXdrSignature,
  verifyCortexXdrSignature,
  verifyGithubSignature,
  verifyPdSignature,
  type PdWebhookEvent,
  type TriggerAuthMode,
  type TriggerProvider,
} from '@landfall/triggers';
import { CortexXdrWebhookSecrets } from './cortex-xdr-secrets';
import type { GithubTriggerOrg } from './github-webhook.types';
import { PagerDutyWebhookSecrets } from './pagerduty-secrets';
import { TriggerProviderRegistry } from './registry';
import { WebhookRejectionAudit } from './webhook-rejection-audit';
import { errorMessage } from '../common/error-message';

/** The single, reason-free body every authentication failure returns. */
const UNIFORM_UNAUTHORIZED = { error: 'unauthorized' } as const;
const UNIFORM_BAD_REQUEST = { error: 'bad_request' } as const;
const UNIFORM_NOT_FOUND = { error: 'not_found' } as const;

/**
 * Hard cap on the header bytes this guard will hash for an unauthenticated
 * caller. Issued secrets are 64 hex characters (32 random bytes); 4 KB leaves
 * absurd headroom while keeping the pre-authentication CPU cost bounded, so a
 * multi-megabyte header cannot buy an attacker a large SHA-256 per request.
 */
export const MAX_SECRET_HEADER_LENGTH = 4096;

/** The tenant a verified delivery resolved to. */
export interface TriggerOrg {
  id: string;
  slug: string;
}

/**
 * The request shape this guard reads and augments. The generic fields
 * (`triggerProvider`, `triggerOrg`) are what new code reads; the per-provider
 * fields are what the pre-existing controllers read and are attached
 * unchanged, so the old routes keep working for the compatibility release.
 */
export interface TriggerWebhookRequest {
  headers: Record<string, string | string[] | undefined>;
  params?: Record<string, string | undefined>;
  ip?: string;
  /** Express: the path without query string. */
  path?: string;
  url?: string;
  rawBody?: Buffer;
  body?: unknown;
  /** Which provider authenticated this delivery. */
  triggerProvider?: TriggerSource;
  /** The verified tenant — resolved here so no controller re-resolves it. */
  triggerOrg?: TriggerOrg;
  // --- legacy attachments, per provider --------------------------------------
  pdEvent?: PdWebhookEvent | { unsupported: true };
  pdOrg?: TriggerOrg;
  githubOrg?: GithubTriggerOrg;
  githubEventType?: string;
  githubDeliveryId?: string;
  githubBody?: Record<string, unknown>;
  githubPing?: boolean;
  opsgenieOrg?: TriggerOrg;
  alertmanagerOrg?: TriggerOrg;
  buzzOrg?: TriggerOrg;
}

/** Why a delivery was refused. Recorded in the audit log, never returned. */
export type TriggerRejectionReason =
  // shared-header
  | 'missing_secret'
  | 'malformed_secret'
  | 'secret_invalid'
  // hmac-sha256
  | 'missing_signature'
  | 'malformed_signature'
  | 'malformed_body'
  | 'unsupported_event_type'
  | 'not_configured'
  | 'signature_invalid'
  | 'unknown_org'
  | 'unknown_installation';

/**
 * What a thin per-provider subclass pins. A pinned provider skips the URL
 * lookup; a pinned mode (the ingest-token surface, which names no provider)
 * skips the provider entirely.
 */
export interface TriggerGuardPin {
  providerId?: TriggerSource;
  mode?: TriggerAuthMode;
}

/**
 * A collaborator a thin subclass's auth mode never touches. Typed as the
 * class so the base constructor's `design:paramtypes` stay injectable (a
 * `T | undefined` parameter type would emit `Object` and break DI for the
 * generic guard); every use in the base class is optional-chained.
 */
export function absent<T>(): T {
  return undefined as unknown as T;
}

/** `/triggers/<id>[/<slug>]` → `<id>`, or `undefined`. */
export function providerIdFromPath(path: string | undefined): string | undefined {
  if (!path) return undefined;
  const match = /^\/triggers\/([^/?#]+)/.exec(path.split('?')[0]);
  return match?.[1];
}

@Injectable()
export class TriggerWebhookGuard implements CanActivate {
  protected readonly logger = new Logger(TriggerWebhookGuard.name);

  /**
   * What a thin subclass pins (see {@link TriggerGuardPin}); `{}` for the
   * generic guard, which reads the provider from the URL. A PROPERTY rather
   * than a constructor parameter, and the constructor below carries NO
   * parameter decorators, on purpose: Nest reads `self:paramtypes` through the
   * prototype chain, so an `@Inject`/`@Optional` on this class would leak into
   * every subclass and make the container demand the base class's parameter
   * list for them (the "can't resolve dependencies of the AlertmanagerWebhook-
   * Guard (?, …)" failure their container specs would report).
   */
  protected pin: TriggerGuardPin = {};

  /**
   * Every collaborator any auth mode needs. All six are resolvable in
   * `TriggersModule` (the registry is provided there under its class token);
   * a thin subclass passes only the ones its mode uses and `absent()` for the
   * rest, which is why every use below is optional-chained.
   */
  constructor(
    protected readonly registry: TriggerProviderRegistry,
    protected readonly prisma: PrismaService,
    protected readonly rejections: WebhookRejectionAudit,
    protected readonly audit: AuditService,
    protected readonly pdSecrets: PagerDutyWebhookSecrets,
    protected readonly config: AppConfigService,
    // 641-cortex-xdr-integration (M4/M5): the tenant-HMAC collaborator for
    // Cortex XDR's own per-tenant webhook secret, added last so every
    // existing thin subclass's `super()` call needs only one more `absent()`
    // appended, per this file's own "every collaborator is optional-chained"
    // convention.
    protected readonly cortexXdrSecrets: CortexXdrWebhookSecrets,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<TriggerWebhookRequest>();
    const sourceIp = this.sourceIp(request);

    if (this.pin.mode === 'ingest-token' && !this.pin.providerId) {
      // The shared `POST /triggers` surface: the token decides the tenant and
      // the body decides the provider (structurally, in the controller).
      return this.verifyIngestToken(request);
    }

    const provider = this.providerFor(request);
    if (!provider) {
      // Provider ids are public (they are URL segments in the docs), so a 404
      // here is not an enumeration oracle the way a per-tenant answer would be.
      throw new NotFoundException(UNIFORM_NOT_FOUND);
    }
    request.triggerProvider = provider.id;

    switch (provider.auth.mode) {
      case 'ingest-token':
        return this.verifyIngestToken(request);
      case 'shared-header':
        return this.verifySharedHeader(request, provider, sourceIp);
      case 'hmac-sha256':
        return provider.auth.tenantFrom === 'github-installation'
          ? this.verifyPlatformHmac(request, provider, sourceIp)
          : this.verifyTenantHmac(request, provider, sourceIp);
      default: {
        // A mode this guard does not implement can only be a typo in a
        // provider file; refuse rather than guess (invariant 2).
        const mode: never = provider.auth.mode;
        this.logger.error(`trigger provider "${provider.id}" declares an unknown auth mode ${String(mode)}`);
        throw new UnauthorizedException(UNIFORM_UNAUTHORIZED);
      }
    }
  }

  // --- provider selection ----------------------------------------------------

  protected providerFor(request: TriggerWebhookRequest): TriggerProvider | undefined {
    if (this.pin.providerId) {
      return this.registry.require(this.pin.providerId);
    }
    const id = request.params?.provider ?? providerIdFromPath(request.path ?? request.url);
    return id ? this.registry.get(id) : undefined;
  }

  // --- ingest-token (feature 002, T014) -------------------------------------

  /**
   * Mirrors the SCIM token pattern: the presented `Authorization: Bearer
   * <token>` is SHA-256 hashed and matched against an organization's stored
   * `triggerIngestTokenHash`. Because the tenant is resolved FROM the token
   * (the shared endpoint has no slug), a token is intrinsically bound to
   * exactly one tenant — it cannot act cross-tenant. A missing token and a
   * token matching no org (invalid, or rotated away) both yield a uniform 401
   * and an audited rejection (FR-020/FR-026, constitution II).
   */
  protected async verifyIngestToken(request: TriggerWebhookRequest): Promise<boolean> {
    const token = this.extractBearerToken(request);
    if (!token) {
      await this.auditIngestRejection('missing token');
      throw new UnauthorizedException('Missing trigger ingest token');
    }

    const presented = createHash('sha256').update(token).digest('hex');
    // PRE-TENANT read: the token is what decides the tenant, so this necessarily
    // runs before any `withTenant` scope, through the SECURITY DEFINER resolver
    // (migration 0039) — see the file header.
    const org = await resolveOrgByIngestTokenHash(this.prisma, presented);

    if (!org) {
      this.logger.debug('Trigger ingest token matched no organization');
      await this.auditIngestRejection('unknown/invalid token');
      throw new UnauthorizedException('Invalid trigger ingest token');
    }

    request.triggerOrg = { id: org.id, slug: org.slug };
    return true;
  }

  /** Best-effort audit of a rejected ingest attempt (never blocks the 401). */
  private async auditIngestRejection(reason: string): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.record({
        tenantId: null,
        actorType: 'system',
        actorId: 'trigger-ingest',
        action: 'trigger.rejected',
        targetType: 'trigger',
        targetId: null,
        outcome: 'denied',
        metadata: { reason },
      });
    } catch (error) {
      this.logger.warn(
        `Failed to audit trigger rejection: ${
          errorMessage(error)
        }`,
      );
    }
  }

  private extractBearerToken(request: TriggerWebhookRequest): string | undefined {
    const header = request.headers['authorization'];
    const value = Array.isArray(header) ? header[0] : header;
    if (!value) {
      return undefined;
    }
    const [scheme, token] = value.split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !token) {
      return undefined;
    }
    return token.trim();
  }

  // --- shared-header (story #207; 20260824-otel-collector; Buzz US4) ---------

  /**
   *   1. Secret header present, non-empty, plausibly sized — pure string work.
   *   2. SHA-256 of the presented value                    — pure CPU.
   *   3. Hash matches an organization                      — one indexed read.
   *   4. When the route carries a `:slug`, it IS that org  — pure comparison.
   *
   * Step 4 is Buzz's addition (its docs give every team its own URL): the slug
   * is UNTRUSTED input, the secret alone decides the tenant, and a valid secret
   * presented against another organization's URL is refused exactly like a
   * wrong secret. A provider whose `capabilities().urlSlug` is set REQUIRES the
   * slug; any other provider merely has it compared when present.
   *
   * Every reason takes the AGGREGATED audit path: a random header string has
   * no shape to get right, so EVERY forged value reaches step 3 and misses,
   * and auditing each one individually would turn a flood into the
   * hash-chained-INSERT write amplifier `WebhookRejectionAudit` exists to
   * prevent. Probing stays visible as a per-(ip, reason) pattern with a count.
   */
  protected async verifySharedHeader(
    request: TriggerWebhookRequest,
    provider: TriggerProvider,
    sourceIp: string,
  ): Promise<boolean> {
    const headerName = provider.auth.header;
    if (!headerName) {
      this.logger.error(`trigger provider "${provider.id}" is shared-header but names no header`);
      throw new UnauthorizedException(UNIFORM_UNAUTHORIZED);
    }

    // --- Step 1: the secret header, before anything else ---------------------
    const raw = request.headers[headerName];
    const presented = Array.isArray(raw) ? raw[0] : raw;
    if (typeof presented !== 'string' || presented.length === 0) {
      await this.reject(provider.id, 'missing_secret', sourceIp);
      return false; // unreachable; keeps control flow explicit for readers
    }
    if (presented.length > MAX_SECRET_HEADER_LENGTH) {
      // Nothing this long could ever be an issued secret, and rejecting it here
      // keeps the hash below bounded. Same uniform 401 as every other refusal.
      await this.reject(provider.id, 'malformed_secret', sourceIp);
      return false;
    }

    // --- Step 2: hash it -----------------------------------------------------
    // Stored at rest as a SHA-256 hex digest, exactly as `triggerIngestTokenHash`
    // already is, so a database disclosure does not hand over live secrets.
    const hash = createHash('sha256').update(presented).digest('hex');

    // --- Step 3: does that hash belong to anyone? ----------------------------
    const org = await this.resolveByHash(provider, hash);
    // `!org`, NOT `=== null`: the resolvers return `undefined` for an unknown
    // hash. A `=== null` test would be false for `undefined` and let an
    // unrecognized secret through this gate entirely.
    if (!org) {
      // NOTE: the RESPONSE is identical to a missing header's. Do not "improve"
      // this into a 403, or a distinct message — invariant 1.
      await this.reject(provider.id, 'secret_invalid', sourceIp);
      return false;
    }

    // --- Step 4: the URL's slug must be the secret's organization -----------
    const slug = request.params?.slug;
    if (provider.capabilities().urlSlug ? typeof slug !== 'string' || slug !== org.slug : typeof slug === 'string' && slug !== org.slug) {
      await this.reject(provider.id, 'secret_invalid', sourceIp);
      return false;
    }

    // Authenticated. Hand the resolved tenant downstream so the controller never
    // re-resolves it, and so it cannot read a tenant from the untrusted body.
    this.attachOrg(request, provider.id, { id: org.id, slug: org.slug });
    return true;
  }

  /**
   * `auth.secretRef` → the SECURITY DEFINER lookup for that store. The ONLY
   * place a reference string is interpreted. An unknown reference fails
   * CLOSED: it is a provider-file bug, logged at error, and refused as an
   * invalid secret rather than served.
   */
  protected async resolveByHash(
    provider: TriggerProvider,
    hash: string,
  ): Promise<{ id: string; slug: string } | undefined> {
    switch (provider.auth.secretRef) {
      case 'organization.opsgenieWebhookSecretHash':
        return resolveOrgByOpsgenieSecretHash(this.prisma, hash);
      case 'organization.alertmanagerWebhookSecretHash':
        return resolveOrgByAlertmanagerSecretHash(this.prisma, hash);
      case 'organization.buzzWebhookSecretHash':
        return resolveOrgByBuzzSecretHash(this.prisma, hash);
      case 'organization.triggerIngestTokenHash':
        return resolveOrgByIngestTokenHash(this.prisma, hash);
      default:
        this.logger.error(
          `trigger provider "${provider.id}" names a secret reference this guard cannot resolve: ${provider.auth.secretRef}`,
        );
        return undefined;
    }
  }

  // --- hmac-sha256, per-tenant secret, tenant from the URL (story #206;
  // 641-cortex-xdr-integration M4/M5) ----------------------------------------

  /**
   * Dispatches to the scheme-specific verification. Two providers share the
   * "per-tenant secret, tenant from the URL slug" SHAPE (steps 1-2 read a
   * signature header and a raw body; steps 4+ resolve a slug then a secret)
   * but not the same envelope format or secret store, so each scheme gets its
   * own method rather than a shared one riddled with `if (scheme === ...)`
   * branches — the same reasoning `verifyPlatformHmac`'s single-scheme
   * simplicity already demonstrates for GitHub.
   */
  protected async verifyTenantHmac(
    request: TriggerWebhookRequest,
    provider: TriggerProvider,
    sourceIp: string,
  ): Promise<boolean> {
    switch (provider.auth.scheme) {
      case 'pagerduty-v1':
        return this.verifyTenantHmacPagerDuty(request, provider, sourceIp);
      case 'cortex-xdr-sha256':
        return this.verifyTenantHmacCortexXdr(request, provider, sourceIp);
      default:
        // A scheme this guard's tenant-HMAC path does not implement can only
        // be a provider-file bug (github-sha256 goes through
        // `verifyPlatformHmac`, never here); refuse rather than guess
        // (invariant 2).
        this.logger.error(`trigger provider "${provider.id}" declares hmac-sha256/url-slug with an unhandled scheme ${String(provider.auth.scheme)}`);
        throw new UnauthorizedException(UNIFORM_UNAUTHORIZED);
    }
  }

  /**
   *   1. Signature header present and parseable  — pure string work, no I/O.
   *   2. Raw body read, under a hard byte cap    — bounded memory, no I/O.
   *   3. Envelope parses as PagerDuty v3         — pure string work, no I/O.
   *   4. Slug resolves to an organization        — one indexed Postgres read.
   *   5. Tenant has ≥1 webhook secret configured — cached 60s (pagerduty-secrets.ts).
   *   6. HMAC-SHA256 matches one of them         — constant-time.
   *
   * Steps 4-5 are the unavoidable cost of a PER-TENANT secret: we cannot know
   * which secret to check against until we know which tenant is being
   * addressed. That is why the secret lookup is cached and why the route is
   * throttled at the controller. An unknown slug is indistinguishable from a
   * real slug with a wrong signature — the anti-enumeration property.
   */
  protected async verifyTenantHmacPagerDuty(
    request: TriggerWebhookRequest,
    provider: TriggerProvider,
    sourceIp: string,
  ): Promise<boolean> {
    const signatureHeader = provider.auth.signatureHeader ?? '';

    // --- Step 1: the signature header, before anything else ------------------
    // PRESENT *AND PARSEABLE*, both here: a header of literal garbage is as
    // free to reject as a missing one, and deferring the shape check to step 6
    // would buy the sender a Postgres read and a secret-store resolution first.
    const rawHeader = request.headers[signatureHeader];
    const header = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
    if (typeof header !== 'string' || header.length === 0) {
      await this.reject(provider.id, 'missing_signature', sourceIp, 'unauthorized', {});
      return false;
    }
    if (parsePdSignatureHeader(header).length === 0) {
      await this.reject(provider.id, 'malformed_signature', sourceIp, 'unauthorized', {});
      return false;
    }

    // --- Step 2: the raw body, under a hard cap ------------------------------
    // MUST be the exact bytes the sender signed. A re-serialized parsed object
    // would differ in key order and whitespace, and every signature would fail.
    const rawBody = await this.readRawBody(request, provider.maxBodyBytes);
    if (rawBody === undefined) {
      await this.reject(provider.id, 'malformed_body', sourceIp, 'bad_request', {});
      return false;
    }

    // --- Step 3: is it even a PagerDuty v3 envelope? -------------------------
    // Checked BEFORE the tenant lookup so junk never costs a database read.
    const parsed = parsePdWebhookEnvelope(this.parseJson(rawBody));
    if (parsed === null) {
      await this.reject(provider.id, 'malformed_body', sourceIp, 'bad_request', {});
      return false;
    }

    // --- Step 4: the addressed organization ----------------------------------
    // The slug is ATTACKER-SUPPLIED TEXT and authenticates nothing. It selects
    // which secret the signature is checked against; the signature is the proof.
    const slug = request.params?.slug ?? '';
    // #1166: pre-tenant resolution via the SECURITY DEFINER helper.
    const resolvedId =
      slug.length > 0 && slug.length <= 100
        ? await resolveTenantIdBySlug(this.prisma, slug)
        : undefined;
    const org = resolvedId ? { id: resolvedId, slug } : null;
    if (org === null) {
      // The reason recorded is `unknown_org` but the RESPONSE is the same
      // uniform 401 a wrong signature gets. Do not "improve" this into a 404.
      await this.reject(provider.id, 'unknown_org', sourceIp, 'unauthorized', {});
      return false;
    }

    // --- Steps 5-6: the secret, then the signature ---------------------------
    // FAILS CLOSED without a secret resolver: an empty secret list is refused
    // exactly as a bad signature would be (`not_configured`).
    const secrets = this.pdSecrets ? await this.pdSecrets.forTenant(org.id) : [];
    const result = verifyPdSignature({ rawBody, header, secrets });
    if (!result.ok) {
      await this.reject(provider.id, result.reason, sourceIp, 'unauthorized', { slug: org.slug });
      return false;
    }

    // Verified. Hand the parsed envelope and the resolved org downstream so the
    // controller never re-parses, and so it cannot accidentally read the
    // unverified body.
    request.pdEvent = parsed;
    request.pdOrg = org;
    this.attachOrg(request, provider.id, org);
    return true;
  }

  // --- hmac-sha256, per-tenant secret, tenant from the URL, Cortex XDR's own
  // scheme (641-cortex-xdr-integration, research.md Decision 7, M4/M5) ------

  /**
   *   1. Signature header present               — pure string work, no I/O.
   *   2. Raw body read, under a hard byte cap    — bounded memory, no I/O.
   *   3. Slug resolves to an organization        — one indexed Postgres read.
   *   4. Tenant has ≥1 webhook secret configured — cached 60s (cortex-xdr-secrets.ts).
   *   5. HMAC-SHA256 matches one of them         — constant-time.
   *
   * Structurally identical to `verifyTenantHmacPagerDuty` above MINUS step
   * 3's envelope pre-validation: Cortex XDR's webhook body is free-form JSON
   * (no documented, versioned envelope the way PagerDuty's v3 payload has —
   * research.md Decision 4), so shape recognition is left entirely to
   * `provider.detects()` in the controller's `ingestUniform`, AFTER this
   * guard has already verified the signature. An unknown slug is
   * indistinguishable from a real slug with a wrong signature — the same
   * anti-enumeration property PagerDuty's path has.
   */
  protected async verifyTenantHmacCortexXdr(
    request: TriggerWebhookRequest,
    provider: TriggerProvider,
    sourceIp: string,
  ): Promise<boolean> {
    const signatureHeader = provider.auth.signatureHeader ?? '';

    // --- Step 1: the signature header, present AND well-formed, before anything
    // else — mirrors PagerDuty's step 1 exactly: a header of literal garbage is
    // as free to reject as a missing one, and deferring the shape check would
    // buy the sender a Postgres read (org resolution) first.
    const rawHeader = request.headers[signatureHeader];
    const header = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
    if (typeof header !== 'string' || header.length === 0) {
      await this.reject(provider.id, 'missing_signature', sourceIp, 'unauthorized', {});
      return false;
    }
    if (!isWellFormedCortexXdrSignature(header)) {
      await this.reject(provider.id, 'malformed_signature', sourceIp, 'unauthorized', {});
      return false;
    }

    // --- Step 2: the raw body, under a hard cap ------------------------------
    const rawBody = await this.readRawBody(request, provider.maxBodyBytes);
    if (rawBody === undefined) {
      await this.reject(provider.id, 'malformed_body', sourceIp, 'bad_request', {});
      return false;
    }

    // --- Step 3: the addressed organization ----------------------------------
    const slug = request.params?.slug ?? '';
    const resolvedId =
      slug.length > 0 && slug.length <= 100
        ? await resolveTenantIdBySlug(this.prisma, slug)
        : undefined;
    const org = resolvedId ? { id: resolvedId, slug } : null;
    if (org === null) {
      await this.reject(provider.id, 'unknown_org', sourceIp, 'unauthorized', {});
      return false;
    }

    // --- Steps 4-5: the secret, then the signature ---------------------------
    // The header is already known well-formed (step 1); verifyCortexXdrSignature's
    // own malformed-signature branch is unreachable from here, kept only because
    // the pure function is also called/tested standalone.
    const secrets = this.cortexXdrSecrets ? await this.cortexXdrSecrets.forTenant(org.id) : [];
    const result = verifyCortexXdrSignature({ rawBody, header, secrets });
    if (!result.ok) {
      await this.reject(provider.id, result.reason ?? 'signature_invalid', sourceIp, 'unauthorized', { slug: org.slug });
      return false;
    }

    // Verified. Unlike PagerDuty/GitHub's bespoke controllers, Cortex XDR has
    // no dedicated controller of its own — it goes through
    // `TriggerProviderController`'s generic `ingestUniform` path, which reads
    // `@Body() body: unknown` (already parsed by the route's registered JSON
    // parser, the same body this guard read the raw bytes of above) and
    // calls `provider.detects()`/`provider.normalize()` directly. Attaching
    // the resolved org is therefore the only thing left to do here.
    this.attachOrg(request, provider.id, org);
    return true;
  }

  // --- hmac-sha256, platform secret, tenant from the body (20260818 US6) ----

  /**
   *   1. Signature header present and well-formed  — pure string work, no I/O.
   *   2. Raw body read, under a hard byte cap       — bounded memory, no I/O.
   *   3. HMAC verified against the platform secret  — in-process config read.
   *   4. Body parsed as JSON, installation.id read  — pure, no I/O.
   *   5. installation.id → tenant, via the migration `0041` SECURITY DEFINER
   *      resolver — one indexed Postgres read, ONLY once the delivery is
   *      already proven authentic.
   *
   * The load-bearing difference from the per-tenant flow above: a GitHub App
   * has exactly ONE webhook URL and ONE secret platform-wide, and the tenant
   * is only discoverable from `installation.id` INSIDE the (until then
   * unverified) body — so the signature is checked FIRST. A `ping` is the one
   * deliberate exception: it must still pass steps 1-3 (a real HMAC-verified
   * delivery), it just never reaches step 5.
   */
  protected async verifyPlatformHmac(
    request: TriggerWebhookRequest,
    provider: TriggerProvider,
    sourceIp: string,
  ): Promise<boolean> {
    const signatureHeader = provider.auth.signatureHeader ?? '';

    // --- Step 1: the signature header, before anything else -----------------
    const rawHeader = request.headers[signatureHeader];
    const header = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
    if (typeof header !== 'string' || header.length === 0) {
      await this.reject(provider.id, 'missing_signature', sourceIp, 'unauthorized', {});
      return false;
    }

    // --- Step 2: the raw body, under a hard cap ------------------------------
    const rawBody = await this.readRawBody(request, provider.maxBodyBytes);
    if (rawBody === undefined) {
      await this.reject(provider.id, 'malformed_body', sourceIp, 'bad_request', {});
      return false;
    }

    // --- Step 3: HMAC against the platform's single App webhook secret ------
    // FAILS CLOSED without config: an empty secret is `not_configured`.
    const secret = this.platformSecret(provider);
    const result = verifyGithubSignature({ rawBody, header, secret });
    if (!result.ok) {
      await this.reject(provider.id, result.reason ?? 'signature_invalid', sourceIp, 'unauthorized', {});
      return false;
    }

    // --- Step 4: parse the now-TRUSTED body ----------------------------------
    const parsedValue = this.parseJson(rawBody);
    const parsed = this.asRecord(parsedValue);
    if (parsedValue === undefined) {
      // Verified-but-not-JSON should not happen for a real GitHub delivery;
      // fail closed rather than guess.
      await this.reject(provider.id, 'malformed_body', sourceIp, 'bad_request', {});
      return false;
    }

    const eventType = this.headerValue(request, GITHUB_EVENT_HEADER) ?? '';
    const deliveryId = this.headerValue(request, GITHUB_DELIVERY_HEADER) ?? '';

    if (eventType === 'ping') {
      request.githubPing = true;
      request.githubEventType = eventType;
      request.githubDeliveryId = deliveryId;
      request.githubBody = parsed;
      return true;
    }

    // --- Step 5: installation.id → tenant, only now that it's trustworthy ---
    const installation = this.asRecord(parsed.installation);
    const installationId = typeof installation.id === 'number' || typeof installation.id === 'string'
      ? String(installation.id)
      : '';
    const resolved = installationId ? await resolveGithubInstallation(this.prisma, installationId) : undefined;
    // `orgByTenantId` reads the org row inside the tenant's own RLS scope
    // (issue #1303's by-id resolver) — a second, tiny read.
    const org = resolved ? await orgByTenantId(this.prisma, resolved.tenantId, { slug: true }) : null;
    if (!resolved || !org) {
      // Same uniform 401 as a bad signature — an unresolvable installation
      // must not be distinguishable from a forged one (research D8(a)).
      await this.reject(provider.id, 'unknown_installation', sourceIp, 'unauthorized', { installationId });
      return false;
    }

    request.githubOrg = { id: resolved.tenantId, slug: org.slug, connectionId: resolved.connectionId };
    request.githubEventType = eventType;
    request.githubDeliveryId = deliveryId;
    request.githubBody = parsed;
    this.attachOrg(request, provider.id, { id: resolved.tenantId, slug: org.slug });
    return true;
  }

  /** `auth.secretRef` → the platform secret; `''` (→ `not_configured`) when unset. */
  protected platformSecret(provider: TriggerProvider): string {
    switch (provider.auth.secretRef) {
      case 'platform:githubApp.webhookSecret':
        return this.config?.githubApp.webhookSecret ?? '';
      default:
        this.logger.error(
          `trigger provider "${provider.id}" names a platform secret this guard cannot resolve: ${provider.auth.secretRef}`,
        );
        return '';
    }
  }

  // --- shared plumbing -------------------------------------------------------

  /** The generic attachment plus the legacy per-provider field the old controllers read. */
  protected attachOrg(request: TriggerWebhookRequest, providerId: TriggerSource, org: TriggerOrg): void {
    request.triggerOrg = org;
    switch (providerId) {
      case 'opsgenie':
        request.opsgenieOrg = org;
        break;
      case 'alertmanager':
        request.alertmanagerOrg = org;
        break;
      case 'buzz':
        request.buzzOrg = org;
        break;
      default:
        break;
    }
  }

  /**
   * Records the reason and throws the UNIFORM response. `never` return type so
   * TypeScript understands control flow does not continue past a rejection.
   *
   * Best-effort, and belt-and-braces: `WebhookRejectionAudit.record()` already
   * swallows its own failures, but the 401 must not DEPEND on that promise. An
   * audit store outage turning every refusal into a 500 would both leak that
   * something internal broke and hand the sender a reason to retry.
   */
  protected async reject(
    source: TriggerSource,
    reason: TriggerRejectionReason,
    sourceIp: string,
    kind: 'unauthorized' | 'bad_request' = 'unauthorized',
    metadata?: Record<string, unknown>,
  ): Promise<never> {
    try {
      if (metadata === undefined) {
        await this.rejections?.record(source, reason, sourceIp);
      } else {
        await this.rejections?.record(source, reason, sourceIp, metadata);
      }
    } catch {
      // Deliberately silent: logging here would re-introduce the per-request
      // log line the aggregation in WebhookRejectionAudit exists to remove.
    }
    throw kind === 'bad_request'
      ? new BadRequestException(UNIFORM_BAD_REQUEST)
      : new UnauthorizedException(UNIFORM_UNAUTHORIZED);
  }

  /**
   * The exact bytes of the request, as a string; `undefined` when absent or over
   * the cap. `rawBody: true` in the entrypoints captures the bytes for any
   * content type a registered parser handled; the stream fallback covers a body
   * no parser touched, and carries the same hard cap, because an unbounded read
   * on a public endpoint is a memory-exhaustion vector reachable before any
   * authentication.
   */
  protected async readRawBody(request: TriggerWebhookRequest, maxBytes: number): Promise<string | undefined> {
    if (request.rawBody && request.rawBody.length > 0) {
      return request.rawBody.length > maxBytes ? undefined : request.rawBody.toString('utf8');
    }
    if (typeof request.body === 'string' && request.body.length > 0) {
      return request.body.length > maxBytes ? undefined : request.body;
    }
    return this.readStream(request, maxBytes);
  }

  private async readStream(request: TriggerWebhookRequest, maxBytes: number): Promise<string | undefined> {
    const stream = request as unknown as AsyncIterable<Buffer> & {
      readable?: boolean;
      readableEnded?: boolean;
    };
    if (stream.readableEnded === true || stream.readable === false) {
      return undefined;
    }
    try {
      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of stream) {
        total += chunk.length;
        if (total > maxBytes) {
          return undefined;
        }
        chunks.push(chunk);
      }
      return total === 0 ? undefined : Buffer.concat(chunks).toString('utf8');
    } catch {
      return undefined;
    }
  }

  private parseJson(raw: string): unknown {
    try {
      return JSON.parse(raw);
    } catch {
      return undefined;
    }
  }

  private asRecord(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private headerValue(request: TriggerWebhookRequest, name: string): string | undefined {
    const raw = request.headers[name];
    const value = Array.isArray(raw) ? raw[0] : raw;
    return typeof value === 'string' && value.length > 0 ? value : undefined;
  }

  protected sourceIp(request: TriggerWebhookRequest): string {
    // Behind Caddy, so prefer the forwarded chain's first hop. Used ONLY as an
    // aggregation key for audit records — never for an authorization decision —
    // so its spoofability is not a weakness.
    const forwarded = request.headers['x-forwarded-for'];
    const value = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    if (typeof value === 'string' && value.length > 0) {
      return value.split(',')[0].trim().slice(0, 64);
    }
    return (request.ip ?? 'unknown').slice(0, 64);
  }
}
