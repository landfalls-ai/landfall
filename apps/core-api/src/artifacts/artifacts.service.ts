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
  HttpException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  artifactSharedEvent,
  checkUploadPolicy,
  classifySafeRenderMode,
  contentAddress,
  extForContentType,
  objectKey,
  projectArtifacts,
  sanitizeFilename,
  type ArtifactTimelineEvent,
  type ArtifactView,
  type SharedArtifact,
  type SharerIdentity,
} from '@landfall/artifacts';
import { initialsOf, sanitizeDisplayName, type ParticipantKind } from '@landfall/edge-consolidation';
import { PrismaService, resolveTenantIdBySlug } from '@landfall/persistence';
import { AppConfigService } from '@landfall/config';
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

@Injectable()
export class ArtifactsService {
  constructor(
    private readonly incidents: IncidentsService,
    private readonly prisma: PrismaService,
    private readonly objectStore: ObjectStore,
    private readonly config: AppConfigService,
  ) {}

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
    const contentType = String(body.contentType ?? '').split(';')[0].trim().toLowerCase();
    const size = bytes.length;

    // Server-side policy gate (US3, FR-005) — runs BEFORE any object write or
    // event append. On rejection: store nothing, append nothing (SC-003). The
    // global AuditInterceptor still records the rejected request.
    const policy = checkUploadPolicy({ contentType, size }, this.config.artifacts.maxBytes);
    if (!policy.ok) {
      if (policy.code === 'too_large') throw new PayloadTooLargeException({ reason: policy.reason });
      if (policy.code === 'unsupported_type') throw new UnsupportedMediaTypeException({ reason: policy.reason });
      throw new BadRequestException({ reason: policy.reason });
    }

    const tenantId = await this.resolveTenantId(slug);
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

  /** List shared artifacts (US1), optionally narrowed to one participant. */
  async list(slug: string, incidentId: string, humanActorId?: string): Promise<{ artifacts: ArtifactView[] }> {
    const tl = await this.timeline(slug, incidentId);
    const artifacts = projectArtifacts(tl, {
      humanActorId,
      openUrlFor: (artifactId) =>
        `/o/${slug}/incidents/${incidentId}/artifacts/${artifactId}/open`,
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
    if (bytes.length === 0) throw new BadRequestException({ reason: 'artifact is empty (zero bytes)' });
    return bytes;
  }

  /**
   * Resolve the sharer's name + initials + kind (feature 024) from the VERIFIED
   * session. Mirrors EdgeService.resolveIdentity: a member resolves from their
   * profile, a `guest:` id is a named guest, anything else is a named agent.
   */
  private async resolveSharer(humanActorId: string, body: UploadArtifactInput): Promise<SharerIdentity> {
    const label = sanitizeDisplayName(body.edgeAgentLabel);
    const agentInstanceId = body.agentInstanceId ? String(body.agentInstanceId) : undefined;
    let displayName: string;
    let kind: ParticipantKind;

    if (humanActorId.startsWith('guest:')) {
      displayName = label || 'Guest';
      kind = 'guest';
    } else {
      const user = await this.prisma.user.findUnique({ where: { id: humanActorId } }).catch(() => null);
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
    const org = await resolveTenantIdBySlug(this.prisma, slug).then((id) =>
      id ? { id } : null,
    );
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
