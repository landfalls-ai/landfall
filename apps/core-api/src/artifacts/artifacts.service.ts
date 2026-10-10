// artifacts.service.ts — share / list / open a locally-created artifact in a
// war room (feature 025). Event-sourced: a successful, policy-passing upload
// stores the BYTES in the object store (content-addressed, tenant+incident
// prefixed) and appends ONE `artifact.shared` event to the incident timeline
// (the authoritative record + realtime fan-out). Bytes + filenames are
// UNTRUSTED; the server enforces the size/type policy BEFORE any write, so a
// rejected upload shares nothing (SC-003). humanActorId ALWAYS comes from the
// verified session (passed by the controller, never the body).
import {
  BadRequestException,
  ConflictException,
  GoneException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnprocessableEntityException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import { REDIS_CLIENT } from '@landfall/kv';
import {
  artifactSharedEvent,
  checkUploadPolicy,
  classifySafeRenderMode,
  contentAddress,
  extForContentType,
  extractTextExcerpt,
  objectKey,
  projectArtifacts,
  sanitizeFilename,
  type ArtifactTimelineEvent,
  type ArtifactView,
  type SharedArtifact,
  type SharerIdentity,
} from '@landfall/artifacts';
import {
  initialsOf,
  sanitizeDisplayName,
  type ParticipantKind,
} from '@landfall/edge-consolidation';
import { PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
import { AppConfigService } from '@landfall/config';
// specs/20261010-cost-guardrails: the per-organization cap on shared files (count and bytes).
import { AiGuardrailsService } from '../ai-guardrails/ai-guardrails.service';
import { IncidentsService } from '../incidents/incidents.service';
import { ObjectStore } from '../object-store/object-store.port';

/** The body a participant/agent uploads (bytes are base64; see contracts). */
export interface UploadArtifactInput {
  filename?: unknown;
  contentType?: unknown;
  dataBase64?: unknown;
  /** Optional agent label for attribution when shared by an edge agent. */
  edgeAgentLabel?: unknown;
  agentInstanceId?: unknown;
}

/** The 201 response returned to the sharer (contracts/http-api.md). */
export interface SharedArtifactResult {
  artifactId: string;
  filename: string;
  contentType: string;
  size: number;
  safeRenderMode: SharedArtifact['safeRenderMode'];
  sharer: Pick<SharerIdentity, 'displayName' | 'initials' | 'kind'>;
  sharedAt: string;
}

/** Bytes + headers for the safe-fetch open endpoint (US2). */
export interface OpenArtifact {
  bytes: Buffer;
  contentType: string;
  filename: string;
  safeRenderMode: SharedArtifact['safeRenderMode'];
}

/** Grant TTL (contracts/artifact-grants.md): 5 minutes, single object, single use. */
const GRANT_TTL_SECONDS = 300;

/** Redis key for one grant — tenant scoping baked into the key itself. */
const grantKey = (tenantId: string, grantId: string): string =>
  `artifact-grant:${tenantId}:${grantId}`;

/** What a stored grant carries (20260825-service-extraction-roadmap US5). */
interface UploadGrantRecord {
  incidentId: string;
  /** PENDING-prefix upload key (PR #2008 review, blocking finding 3): the
   *  client PUTs here, never at a canonical content-addressed key — finalize
   *  verifies the bytes, writes them to the canonical key via the shared
   *  share path, and deletes this one. An abandoned grant's object sits only
   *  under `pending/`, which the bucket's lifecycle rule expires after a day
   *  (deploy/aws/modules/app_instance/artifacts.tf), so nothing orphans. */
  uploadKey: string;
  filename: string;
  contentType: string;
  sha256: string;
  sizeBytes: number;
  maxBytes: number;
  createdBy: string;
}

/** Where a grant's bytes land until finalize verifies them. */
const pendingUploadKey = (tenantId: string, incidentId: string, grantId: string): string =>
  `pending/${tenantId}/${incidentId}/${grantId}`;

@Injectable()
export class ArtifactsService {
  private readonly logger = new Logger(ArtifactsService.name);

  constructor(
    private readonly incidents: IncidentsService,
    private readonly prisma: PrismaService,
    private readonly objectStore: ObjectStore,
    private readonly config: AppConfigService,
    @Inject(REDIS_CLIENT) private readonly redisClient: Redis | null,
    // specs/20261010-cost-guardrails: optional so a unit spec can build the service without it;
    // `ai-guardrails-wiring.spec.ts` proves it resolves in the real module graphs.
    @Optional() private readonly guardrails?: AiGuardrailsService,
  ) {}

  /**
   * Grant state lives on the process's shared `REDIS_CLIENT` (pluggable-core
   * T045; the client provider owns the mandatory 'error' listener PR #2008
   * review finding 2 asked for). The RAW client, not the `KeyValueStore`
   * port, because `finalizeGrant` consumes a grant with one atomic `GETDEL`
   * (single-use) and `issueGrant` writes with `NX` — neither is expressible
   * through the port, and a get-then-del pair would let two finalizes of the
   * same grant both succeed. Per-call failures surface to the caller as
   * ordinary rejections, which the two call sites turn into 503s.
   *
   * `KV_STORE=memory` provides no client: the grant routes then fail closed
   * naming the selector rather than recording a grant nowhere.
   */
  private get grantRedis(): Redis {
    if (!this.redisClient) {
      throw new Error(
        'artifact grant store needs the shared Redis client, but KV_STORE=memory provides none',
      );
    }
    return this.redisClient;
  }

  /**
   * Share an artifact into the incident (US1/US3). Decodes the base64 body,
   * enforces the size/type policy (US3) BEFORE any store/append, content-
   * addresses the bytes, stores them under a tenant+incident-scoped key, resolves
   * the sharer's name/initials (feature 024), and appends `artifact.shared`.
   */
  async share(
    slug: string,
    incidentId: string,
    humanActorId: string,
    body: UploadArtifactInput,
  ): Promise<SharedArtifactResult> {
    // Decode + validate the transport. Bad/missing base64 shares nothing (400).
    const bytes = this.decodeBase64(body.dataBase64);
    return this.shareValidatedBytes(slug, incidentId, humanActorId, body, bytes);
  }

  /**
   * The post-transport half of {@link share}, shared verbatim with the
   * grant-finalize path (20260825-service-extraction-roadmap US5): policy
   * gate, content addressing, store write (idempotent for identical bytes —
   * the key IS the hash), sharer resolution, `artifact.shared` append. Every
   * invariant the base64 path enforces holds for direct uploads because this
   * IS the same code.
   */
  private async shareValidatedBytes(
    slug: string,
    incidentId: string,
    humanActorId: string,
    body: Pick<
      UploadArtifactInput,
      'filename' | 'edgeAgentLabel' | 'agentInstanceId' | 'contentType'
    >,
    bytes: Buffer,
  ): Promise<SharedArtifactResult> {
    const contentType = String(body.contentType ?? '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    const size = bytes.length;

    // Server-side policy gate (US3, FR-005) — runs BEFORE any object write or
    // event append. On rejection: store nothing, append nothing (SC-003). The
    // global AuditInterceptor still records the rejected request.
    const policy = checkUploadPolicy({ contentType, size }, this.config.artifacts.maxBytes);
    if (!policy.ok) {
      if (policy.code === 'too_large')
        throw new PayloadTooLargeException({ reason: policy.reason });
      if (policy.code === 'unsupported_type')
        throw new UnsupportedMediaTypeException({ reason: policy.reason });
      throw new BadRequestException({ reason: policy.reason });
    }

    const tenantId = await this.resolveTenantId(slug);
    // specs/20261010-cost-guardrails: the organization's total count and bytes of shared files, checked
    // before any object is written. Runs for the direct-upload finalize too, which shares this code.
    await this.guardrails?.assertArtifactAllowed(tenantId, size, humanActorId);
    const sha256 = contentAddress(bytes);
    const ext = extForContentType(contentType);
    const storageKey = objectKey(tenantId, incidentId, sha256, ext);

    // Store the bytes (content-addressed → identical bytes dedupe automatically).
    // T036 (US3): a storage-layer failure — `ensureBucket()`'s own typed
    // ServiceUnavailableException (T035), or any other raw exception the SDK
    // might still throw from `put()` itself — must never reach the caller as
    // a bodiless 500 the way incident #27's confirmed live AccessDenied did.
    try {
      await this.objectStore.put(storageKey, bytes, contentType);
    } catch (error) {
      if (error instanceof HttpException) throw error; // already typed (e.g. ServiceUnavailableException)
      throw new ServiceUnavailableException('artifact storage unavailable');
    }

    const sharer = await this.resolveSharer(humanActorId, body);
    const artifact: SharedArtifact = {
      artifactId: randomUUID(),
      incidentId,
      tenantId,
      filename: sanitizeFilename(body.filename),
      contentType,
      size,
      sha256,
      storageKey,
      safeRenderMode: classifySafeRenderMode(contentType),
      sharer,
      sharedAt: new Date().toISOString(),
      // The words inside a text-like file, bounded, so a teammate's agent can
      // find the file by what it says, not only by its name (2026-09-13).
      textExcerpt: extractTextExcerpt(bytes, contentType),
    };

    const ev = artifactSharedEvent(artifact);
    await this.append(slug, incidentId, ev.type, ev.payload, humanActorId);

    return {
      artifactId: artifact.artifactId,
      filename: artifact.filename,
      contentType: artifact.contentType,
      size: artifact.size,
      safeRenderMode: artifact.safeRenderMode,
      sharer: { displayName: sharer.displayName, initials: sharer.initials, kind: sharer.kind },
      sharedAt: artifact.sharedAt,
    };
  }

  // ── 20260825-service-extraction-roadmap US5: presigned upload grants ─────
  // Grants are 5-minute OPERATIONAL state, deliberately in Redis rather than
  // a new FORCE-RLS table (design-review F15): the timeline stays the durable
  // truth (nothing is recorded until finalize appends `artifact.shared`),
  // TTL expiry is native, and single-use is one atomic GETDEL. Tenant scoping
  // is baked into the key, and the objectKey a grant carries was derived
  // server-side from the resolved tenant, never from client input.

  /**
   * Issue a single-use direct-upload grant (contracts/artifact-grants.md).
   * The declared sha256 makes the object key content-addressed BEFORE the
   * bytes exist server-side, and is signed into the PUT as
   * `x-amz-checksum-sha256`; finalize re-verifies it regardless.
   */
  async issueGrant(
    slug: string,
    incidentId: string,
    humanActorId: string,
    input: { filename?: unknown; contentType?: unknown; sizeBytes?: unknown; sha256?: unknown },
  ): Promise<{
    grantId: string;
    uploadUrl: string;
    method: 'PUT';
    headers: Record<string, string>;
    expiresAt: string;
    maxBytes: number;
  }> {
    const contentType = String(input.contentType ?? '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    const sizeBytes = Number(input.sizeBytes);
    const sha256 = String(input.sha256 ?? '').toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(sha256)) {
      throw new BadRequestException({ reason: 'sha256 (hex digest of the bytes) is required' });
    }
    const policy = checkUploadPolicy(
      { contentType, size: sizeBytes },
      this.config.artifacts.maxBytes,
    );
    if (!policy.ok) {
      if (policy.code === 'too_large')
        throw new PayloadTooLargeException({ reason: policy.reason });
      if (policy.code === 'unsupported_type')
        throw new UnsupportedMediaTypeException({ reason: policy.reason });
      throw new BadRequestException({ reason: policy.reason });
    }
    // Membership/incident scope: same effective check the share path gets via
    // its timeline append — done here up front so no grant exists for an
    // incident the caller cannot read.
    await this.timeline(slug, incidentId);
    const tenantId = await this.resolveTenantId(slug);
    // specs/20261010-cost-guardrails: refuse before a presigned URL is handed out, or the bytes would be
    // uploaded to the bucket first and only refused when the upload is finalized.
    await this.guardrails?.assertArtifactAllowed(tenantId, sizeBytes);

    const grantId = randomUUID();
    const uploadKey = pendingUploadKey(tenantId, incidentId, grantId);
    const checksumBase64 = Buffer.from(sha256, 'hex').toString('base64');
    const uploadUrl = await this.objectStore.presignPut(
      uploadKey,
      contentType,
      checksumBase64,
      sizeBytes,
      GRANT_TTL_SECONDS,
    );

    const record: UploadGrantRecord = {
      incidentId,
      uploadKey,
      filename: sanitizeFilename(input.filename),
      contentType,
      sha256,
      sizeBytes,
      maxBytes: this.config.artifacts.maxBytes,
      createdBy: humanActorId,
    };
    try {
      await this.grantRedis.set(
        grantKey(tenantId, grantId),
        JSON.stringify(record),
        'EX',
        GRANT_TTL_SECONDS,
        'NX',
      );
    } catch (error) {
      // Fail CLOSED as a deliberate 503, the SignInStateStore posture
      // (review round 2, non-blocking): a grant the server cannot record is
      // a grant that must not exist.
      this.logger.warn(`grant store write failed: ${(error as Error).message}`);
      throw new ServiceUnavailableException('artifact grant store unavailable');
    }

    return {
      grantId,
      uploadUrl,
      method: 'PUT',
      headers: {
        'content-type': contentType,
        'content-length': String(sizeBytes),
        'x-amz-checksum-sha256': checksumBase64,
      },
      expiresAt: new Date(Date.now() + GRANT_TTL_SECONDS * 1000).toISOString(),
      maxBytes: this.config.artifacts.maxBytes,
    };
  }

  /**
   * Finalize a grant: atomically consume it (GETDEL — reuse and expiry both
   * read as ABSENT and refuse 410), fetch the uploaded bytes, verify size +
   * digest + type server-side (mismatch deletes the object, 422), then run
   * the EXACT share path on the verified bytes.
   */
  async finalizeGrant(
    slug: string,
    incidentId: string,
    humanActorId: string,
    grantId: unknown,
  ): Promise<SharedArtifactResult> {
    const id = String(grantId ?? '');
    if (!/^[0-9a-f-]{36}$/.test(id)) {
      throw new BadRequestException({ reason: 'grantId is required' });
    }
    const tenantId = await this.resolveTenantId(slug);
    let raw: string | null;
    try {
      raw = await this.grantRedis.getdel(grantKey(tenantId, id));
    } catch (error) {
      this.logger.warn(`grant store read failed: ${(error as Error).message}`);
      throw new ServiceUnavailableException('artifact grant store unavailable');
    }
    if (!raw) {
      throw new GoneException({ reason: 'grant expired or already used' });
    }
    const grant = JSON.parse(raw) as UploadGrantRecord;
    if (grant.incidentId !== incidentId) {
      // A grant is incident-pinned; presenting it elsewhere is a 404-shaped
      // refusal (never confirms the other incident's existence).
      throw new NotFoundException('grant not found');
    }

    const stored = await this.objectStore.get(grant.uploadKey);
    if (!stored) {
      throw new BadRequestException({ reason: 'nothing was uploaded for this grant' });
    }
    if (stored.bytes.length > grant.maxBytes || contentAddress(stored.bytes) !== grant.sha256) {
      // The signed checksum + content-length already block this on a
      // signature-enforcing store; LocalStack is laxer, and the server's own
      // verification is the authority either way. The pending object is
      // removed immediately (and would age out via the lifecycle rule
      // regardless).
      await this.objectStore.delete(grant.uploadKey);
      throw new UnprocessableEntityException({ reason: 'uploaded bytes do not match the grant' });
    }

    // The SAME share path as the base64 route writes the canonical
    // content-addressed key from the verified bytes; only then is the
    // pending object dropped. A crash between the two leaves a pending
    // object the lifecycle rule expires — never a dangling timeline event.
    const shared = await this.shareValidatedBytes(
      slug,
      incidentId,
      humanActorId,
      { filename: grant.filename, contentType: grant.contentType },
      stored.bytes,
    );
    await this.objectStore.delete(grant.uploadKey).catch(() => undefined);
    return shared;
  }

  /** List shared artifacts (US1), optionally narrowed to one participant. */
  async list(
    slug: string,
    incidentId: string,
    humanActorId?: string,
  ): Promise<{ artifacts: ArtifactView[] }> {
    const tl = await this.timeline(slug, incidentId);
    const artifacts = projectArtifacts(tl, {
      humanActorId,
      openUrlFor: (artifactId) => `/o/${slug}/incidents/${incidentId}/artifacts/${artifactId}/open`,
    });
    return { artifacts };
  }

  /**
   * Fetch the bytes for the sandboxed viewer (US2). Re-checks incident scope +
   * tenant by reading THIS incident's timeline (RLS-enforced) and finding the
   * matching `artifact.shared`. An unknown / cross-incident / cross-tenant
   * artifactId is 404 — never leaked (SC-004).
   */
  async open(slug: string, incidentId: string, artifactId: string): Promise<OpenArtifact> {
    const tl = await this.timeline(slug, incidentId);
    const ev = tl.find(
      (e) => e.type === 'artifact.shared' && String(e.payload.artifactId ?? '') === artifactId,
    );
    if (!ev) throw new NotFoundException('artifact not found');

    const storageKey = String(ev.payload.storageKey ?? '');
    const contentType = String(ev.payload.contentType ?? 'application/octet-stream');
    const stored = storageKey ? await this.objectStore.get(storageKey) : null;
    if (!stored) throw new NotFoundException('artifact not found');

    return {
      bytes: stored.bytes,
      // Serve the DECLARED (validated) type, never the store's sniffed guess.
      contentType,
      filename: sanitizeFilename(ev.payload.filename),
      safeRenderMode: classifySafeRenderMode(contentType),
    };
  }

  // ---- internals ----

  /** Decode the base64 transport; reject missing/empty/malformed bodies (400). */
  private decodeBase64(raw: unknown): Buffer {
    if (typeof raw !== 'string' || raw.length === 0) {
      throw new BadRequestException({ reason: 'dataBase64 is required' });
    }
    let bytes: Buffer;
    try {
      bytes = Buffer.from(raw, 'base64');
    } catch {
      throw new BadRequestException({ reason: 'dataBase64 is not valid base64' });
    }
    if (bytes.length === 0)
      throw new BadRequestException({ reason: 'artifact is empty (zero bytes)' });
    return bytes;
  }

  /**
   * Resolve the sharer's name + initials + kind (feature 024) from the VERIFIED
   * session. Mirrors EdgeService.resolveIdentity: a member resolves from their
   * profile, a `guest:` id is a named guest, anything else is a named agent.
   */
  private async resolveSharer(
    humanActorId: string,
    body: UploadArtifactInput,
  ): Promise<SharerIdentity> {
    const label = sanitizeDisplayName(body.edgeAgentLabel);
    const agentInstanceId = body.agentInstanceId ? String(body.agentInstanceId) : undefined;
    let displayName: string;
    let kind: ParticipantKind;

    if (humanActorId.startsWith('guest:')) {
      displayName = label || 'Guest';
      kind = 'guest';
    } else {
      const user = await this.prisma.user
        .findUnique({ where: { id: humanActorId } })
        .catch(() => null);
      if (user) {
        displayName = sanitizeDisplayName(user.displayName) || user.email.split('@')[0] || 'Member';
        kind = 'member';
      } else {
        displayName = label || 'Agent';
        kind = 'agent';
      }
    }

    return {
      humanActorId,
      agentInstanceId,
      edgeAgentLabel: label || undefined,
      displayName,
      initials: initialsOf(displayName),
      kind,
    };
  }

  private async timeline(slug: string, incidentId: string): Promise<ArtifactTimelineEvent[]> {
    const tl = await this.incidents.getTimeline(slug, incidentId);
    return tl.map((e) => ({
      seq: e.seq,
      type: e.type ?? '',
      occurredAt: e.occurredAt ?? undefined,
      payload: (e.payload ?? {}) as Record<string, unknown>,
    }));
  }

  private async resolveTenantId(slug: string): Promise<string> {
    const org = await resolveTenantIdBySlug(this.prisma, slug).then((id) => (id ? { id } : null));
    if (!org) throw new NotFoundException(`Organization not found: ${slug}`);
    return org.id;
  }

  /** Optimistic-concurrency append (mirrors EdgeService.append). */
  private async append(
    slug: string,
    incidentId: string,
    type: string,
    payload: Record<string, unknown>,
    actor: string,
  ): Promise<void> {
    for (let attempt = 0; attempt < 6; attempt++) {
      const tl = await this.incidents.getTimeline(slug, incidentId);
      const expectedSeq = tl.length ? Math.max(...tl.map((e) => e.seq ?? 0)) + 1 : 0;
      try {
        await this.incidents.appendEvent(slug, incidentId, { type, expectedSeq, payload }, actor);
        return;
      } catch (e) {
        if (e instanceof ConflictException) continue;
        throw e;
      }
    }
    throw new ConflictException('could not append artifact event after retries');
  }
}
