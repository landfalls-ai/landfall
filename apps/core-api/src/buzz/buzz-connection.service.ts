// buzz-connection.service.ts — the org's ONE Buzz connection (feature
// 20260905-104436-buzz-acp-integration, research.md R5, data-model.md §1,
// contracts/buzz-connection-api.md).
//
// ⚠️ THE KEY IS BORN HERE AND NEVER LEAVES THE SECRETS BACKEND. `connect()`
// generates the bot's secp256k1 identity server-side and hands it to
// `PrismaConfigStore.save`, whose write order stores the secret FIRST and only
// then the row (FR-016). Every public method returns non-secrets only; the only
// code that ever reads the key back is `resolvedConfigFor()`, the server-side
// port the comms adapter and the signals plugin go through, and it is never
// reachable from a controller. Rotation is the same act again with a fresh key:
// the old thread roots stay attributed to the old pubkey, the next post starts
// a new root, and the admin re-admits the new pubkey in Buzz (spec edge case).
//
// The two Buzz-side steps an admin performs are surfaced as exact commands, not
// prose: `add-member --role bot` admits the pubkey, and — for a closed channel —
// the owner attestation (NIP-OA) is pasted back here and VERIFIED before it is
// stored (research.md R1), so a tag signed for a different pubkey fails at paste
// time rather than as a silently dropped post.
import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AppConfigService } from '@landfall/config';
import { effectiveRelayUrl } from './relay-url';
import {
  FetchRelayClient,
  KIND_CHANNEL_MESSAGE,
  TEMPLATE_VERSION,
  generateIdentity,
  isAuthTag,
  publicIdentityOf,
  verifyAuthTag,
  type AuthTag,
  type RelayClient,
} from '@landfall/buzz-bridge';
import { BUZZ_INTEGRATION_ID, isAcceptableRelayUrl, type ConfigStore, type StoredIntegrationWithSecrets } from '@landfall/integrations';
import type { BuzzResolvedConfig } from '@landfall/comms';
import { AuditService } from '@landfall/observability';
import { Prisma, PrismaService, resolveTenantIdBySlug, withTenant } from '@landfall/persistence';
import { CONFIG_STORE } from '../integrations/config-store.token';
import { DEFAULT_CONNECTION_ID } from '../integrations/secrets-backend.port';
import { IntegrationsService } from '../integrations/integrations.service';
import { BUZZ_AUDIT_ACTIONS } from './buzz.audit';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Who performed an admin action — the session user, for attribution only. */
export interface BuzzActor {
  userId: string;
  name?: string | null;
}

/** The non-secret half of the connection row, as stored. */
export interface BuzzNonSecrets {
  relayUrl: string;
  channelId: string;
  pubkey: string;
  npub: string;
  authTag?: AuthTag | null;
  templateVersion?: string | null;
  approvedAt?: string | null;
  approvedByUserId?: string | null;
  approvedByName?: string | null;
  membershipVerifiedAt?: string | null;
  rotatedAt?: string | null;
}

export type BuzzConnectionState = 'unconfigured' | 'needsMembership' | 'active' | 'paused';

/** contracts/buzz-connection-api.md `GET /o/:slug/buzz`. Never a secret. */
export interface BuzzConnectionStatus {
  state: BuzzConnectionState;
  relayUrl: string | null;
  channelId: string | null;
  pubkey: string | null;
  npub: string | null;
  membershipVerifiedAt: string | null;
  rotatedAt: string | null;
  attestation: { present: boolean; ownerPubkey: string | null };
  approval: {
    templateVersion: string | null;
    currentTemplateVersion: string;
    approvedAt: string | null;
    approvedByName: string | null;
    valid: boolean;
  };
  egress: { realEgressEnabled: boolean; effective: 'real' | 'simulated' };
  commands: { addMember: string | null; attest: string | null };
  trigger: { secretIssued: boolean; webhookPath: string };
}

/** What the reactor needs to know about the standing approval, nothing more. */
export interface BuzzApproval {
  valid: boolean;
  approvedByUserId: string | null;
  templateVersion: string | null;
  reason?: 'not-configured' | 'not-approved' | 'template-changed';
}

/** Builds the relay client a health probe reads through; tests inject a fake. */
export type RelayClientFactory = (relayUrl: string, secretKey: string) => RelayClient;

@Injectable()
export class BuzzConnectionService {
  /** Replaced by unit tests; production reads through NIP-98 over fetch. */
  relayClientFactory: RelayClientFactory = (relayUrl, secretKey) => new FetchRelayClient(relayUrl, secretKey);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(CONFIG_STORE) private readonly store: ConfigStore,
    private readonly config: AppConfigService,
    private readonly audit: AuditService,
    private readonly integrations: IntegrationsService,
  ) {}

  // ---- reads ----

  async status(slug: string): Promise<BuzzConnectionStatus> {
    const tenantId = await this.tenantId(slug);
    const entry = await this.entry(tenantId);
    const ns = entry ? this.nonSecrets(entry) : null;
    const approval = this.approvalOf(ns);
    const egress = await this.integrations.getEgressStatus(slug).catch(() => ({ realEgressEnabled: false }));
    const secretIssued = await this.triggerSecretIssued(tenantId);
    const state = this.stateOf(ns, approval);
    const authTag = ns && isAuthTag(ns.authTag) ? ns.authTag : null;
    return {
      state,
      relayUrl: ns?.relayUrl ?? null,
      channelId: ns?.channelId ?? null,
      pubkey: ns?.pubkey ?? null,
      npub: ns?.npub ?? null,
      membershipVerifiedAt: ns?.membershipVerifiedAt ?? null,
      rotatedAt: ns?.rotatedAt ?? null,
      attestation: { present: authTag !== null, ownerPubkey: authTag ? authTag[1] : null },
      approval: {
        templateVersion: ns?.templateVersion ?? null,
        currentTemplateVersion: TEMPLATE_VERSION,
        approvedAt: ns?.approvedAt ?? null,
        approvedByName: ns?.approvedByName ?? null,
        valid: approval.valid,
      },
      egress: {
        realEgressEnabled: Boolean(egress.realEgressEnabled),
        effective: egress.realEgressEnabled && state === 'active' ? 'real' : 'simulated',
      },
      commands: {
        addMember: ns ? `buzz channels add-member --channel ${ns.channelId} --pubkey ${ns.pubkey} --role bot` : null,
        attest: ns
          ? `# channel owner: sign "nostr:agent-auth:${ns.pubkey}:" with your key and paste the [\"auth\", …] tag here`
          : null,
      },
      trigger: { secretIssued, webhookPath: `/triggers/buzz/${encodeURIComponent(slug)}` },
    };
  }

  /** The reactor's view of the standing approval (research.md D10). */
  async approvalFor(tenantId: string): Promise<BuzzApproval> {
    const entry = await this.entry(tenantId);
    return this.approvalOf(entry ? this.nonSecrets(entry) : null);
  }

  /** The connected channel id, or undefined when not configured. Non-secret. */
  async channelFor(tenantId: string): Promise<{ channelId: string; relayUrl: string } | undefined> {
    const entry = await this.entry(tenantId);
    if (!entry?.configured) return undefined;
    const ns = this.nonSecrets(entry);
    return { channelId: ns.channelId, relayUrl: ns.relayUrl };
  }

  /**
   * SERVER-SIDE ONLY: the config-with-secrets the comms adapter and the signals
   * plugin sign with. Undefined when not configured. Never returned by a route.
   */
  async resolvedConfigFor(tenantId: string): Promise<BuzzResolvedConfig | undefined> {
    const entry = await this.entry(tenantId);
    if (!entry?.configured) return undefined;
    const ns = this.nonSecrets(entry);
    const secretKey = typeof entry.secrets.secretKey === 'string' ? entry.secrets.secretKey : '';
    if (!secretKey) return undefined;
    return {
      relayUrl: this.effectiveRelayUrl(ns.relayUrl),
      channelId: ns.channelId,
      secretKey,
      authTag: isAuthTag(ns.authTag) ? ns.authTag : null,
    };
  }

  // ---- writes (admin, audited by value) ----

  async connect(slug: string, actor: BuzzActor, input: { relayUrl: string; channelId: string }): Promise<BuzzConnectionStatus> {
    const tenantId = await this.tenantId(slug);
    const relayUrl = String(input.relayUrl ?? '').trim().replace(/\/+$/, '');
    const channelId = String(input.channelId ?? '').trim().toLowerCase();
    if (!isAcceptableRelayUrl(relayUrl, this.allowInsecureRelay())) {
      throw new BadRequestException('relayUrl must be an https URL');
    }
    // specs/106-url-ssrf-boundary (senior design review M2): this route is
    // Buzz's OWN admin route and never goes through `IntegrationsService
    // .configure`/`configureForTenant` — `isAcceptableRelayUrl` above checks
    // only the SCHEME, so `relayUrl`'s address was completely unvalidated
    // before this. Buzz keeps the strict `'public-only'` AddressPolicy tier
    // (E1) — a relay URL is an attacker-reachable, admin-typed destination,
    // not infrastructure the org self-hosts privately.
    const urlRefusal = await this.integrations.checkUrlFields(BUZZ_INTEGRATION_ID, { relayUrl });
    if (urlRefusal) throw new BadRequestException(urlRefusal);
    if (!UUID.test(channelId)) throw new BadRequestException('channelId must be a UUID');

    const existing = await this.entry(tenantId);
    const now = new Date().toISOString();
    if (existing?.configured) {
      const ns = this.nonSecrets(existing);
      if (ns.relayUrl !== relayUrl) {
        // Membership is per relay; a different relay is a different connection.
        throw new ConflictException('disconnect Buzz before changing the relay');
      }
      const channelChanged = ns.channelId !== channelId;
      await this.save(tenantId, existing, {
        ...ns,
        channelId,
        // A new channel needs a fresh admission, and the standing approval
        // covered the old channel only. The owner attestation goes too: the
        // relay checks it against the channel owner's membership, and the new
        // channel may have a different owner, so the admin re-pastes one.
        ...(channelChanged ? { membershipVerifiedAt: null, approvedAt: null, approvedByUserId: null, approvedByName: null, templateVersion: null, authTag: null } : {}),
      });
      await this.record(tenantId, actor, BUZZ_AUDIT_ACTIONS.connectionUpdated, { channelId, channelChanged });
      return this.status(slug);
    }

    const identity = generateIdentity();
    await this.store.save(tenantId, {
      integrationId: BUZZ_INTEGRATION_ID,
      connectionId: DEFAULT_CONNECTION_ID,
      configured: true,
      nonSecrets: {
        relayUrl,
        channelId,
        pubkey: identity.pubkey,
        npub: identity.npub,
        authTag: null,
        templateVersion: null,
        approvedAt: null,
        approvedByUserId: null,
        approvedByName: null,
        membershipVerifiedAt: null,
        rotatedAt: null,
      } satisfies BuzzNonSecrets as Record<string, unknown>,
      secretKeys: ['secretKey'],
      secrets: { secretKey: identity.secretKey },
      configuredAt: now,
    });
    await this.record(tenantId, actor, BUZZ_AUDIT_ACTIONS.connectionCreated, { channelId, pubkey: identity.pubkey });
    return this.status(slug);
  }

  async setAttestation(slug: string, actor: BuzzActor, authTag: unknown): Promise<BuzzConnectionStatus> {
    const tenantId = await this.tenantId(slug);
    const existing = await this.requireEntry(tenantId);
    const ns = this.nonSecrets(existing);
    if (!verifyAuthTag(ns.pubkey, authTag)) {
      throw new BadRequestException('the attestation does not verify for this connection’s public key');
    }
    await this.save(tenantId, existing, { ...ns, authTag });
    await this.record(tenantId, actor, BUZZ_AUDIT_ACTIONS.attestationRecorded, { pubkey: ns.pubkey, ownerPubkey: authTag[1] });
    return this.status(slug);
  }

  async clearAttestation(slug: string, actor: BuzzActor): Promise<BuzzConnectionStatus> {
    const tenantId = await this.tenantId(slug);
    const existing = await this.requireEntry(tenantId);
    const ns = this.nonSecrets(existing);
    await this.save(tenantId, existing, { ...ns, authTag: null });
    await this.record(tenantId, actor, BUZZ_AUDIT_ACTIONS.attestationRemoved, { pubkey: ns.pubkey });
    return this.status(slug);
  }

  /** A signed READ of the channel: proves the relay admitted this pubkey. */
  async verify(slug: string): Promise<{ ok: boolean; status: 'connected' | 'failed'; message: string }> {
    const tenantId = await this.tenantId(slug);
    const existing = await this.requireEntry(tenantId);
    const ns = this.nonSecrets(existing);
    const secretKey = typeof existing.secrets.secretKey === 'string' ? existing.secrets.secretKey : '';
    if (!secretKey) return { ok: false, status: 'failed', message: 'no bot identity stored' };
    const now = new Date().toISOString();
    try {
      const client = this.relayClientFactory(this.effectiveRelayUrl(ns.relayUrl), secretKey);
      await client.count([{ kinds: [KIND_CHANNEL_MESSAGE], '#h': [ns.channelId], limit: 1 }]);
      await this.save(tenantId, existing, { ...ns, membershipVerifiedAt: now });
      await this.store.recordHealth(tenantId, BUZZ_INTEGRATION_ID, DEFAULT_CONNECTION_ID, 'connected', now);
      return { ok: true, status: 'connected', message: 'the relay accepted a signed read of the channel' };
    } catch (e) {
      await this.store.recordHealth(tenantId, BUZZ_INTEGRATION_ID, DEFAULT_CONNECTION_ID, 'failed', now);
      const message = (e as Error).message;
      return {
        ok: false,
        status: 'failed',
        message: /\b(401|403)\b/.test(message)
          ? 'the relay refused this identity — run the add-member command (and attest it for a closed channel)'
          : message.slice(0, 200),
      };
    }
  }

  async approve(slug: string, actor: BuzzActor, templateVersion: string): Promise<BuzzConnectionStatus> {
    const tenantId = await this.tenantId(slug);
    const existing = await this.requireEntry(tenantId);
    if (templateVersion !== TEMPLATE_VERSION) {
      throw new BadRequestException(`the current template version is ${TEMPLATE_VERSION}`);
    }
    const ns = this.nonSecrets(existing);
    const now = new Date().toISOString();
    await this.save(tenantId, existing, {
      ...ns,
      templateVersion: TEMPLATE_VERSION,
      approvedAt: now,
      approvedByUserId: actor.userId,
      approvedByName: actor.name ?? null,
    });
    await this.record(tenantId, actor, BUZZ_AUDIT_ACTIONS.approvalRecorded, { templateVersion: TEMPLATE_VERSION });
    return this.status(slug);
  }

  async rotate(slug: string, actor: BuzzActor): Promise<BuzzConnectionStatus> {
    const tenantId = await this.tenantId(slug);
    const existing = await this.requireEntry(tenantId);
    const ns = this.nonSecrets(existing);
    const identity = generateIdentity();
    const now = new Date().toISOString();
    await this.store.save(tenantId, {
      ...existing,
      nonSecrets: {
        ...ns,
        pubkey: identity.pubkey,
        npub: identity.npub,
        // The attestation and the membership named the OLD pubkey.
        authTag: null,
        membershipVerifiedAt: null,
        rotatedAt: now,
      } satisfies BuzzNonSecrets as Record<string, unknown>,
      secretKeys: ['secretKey'],
      secrets: { secretKey: identity.secretKey },
    });
    await this.record(tenantId, actor, BUZZ_AUDIT_ACTIONS.keyRotated, { previousPubkey: ns.pubkey, pubkey: identity.pubkey });
    return this.status(slug);
  }

  async disconnect(slug: string, actor: BuzzActor): Promise<{ ok: true }> {
    const tenantId = await this.tenantId(slug);
    const existing = await this.entry(tenantId);
    if (!existing) return { ok: true };
    const ns = this.nonSecrets(existing);
    await this.store.remove(tenantId, BUZZ_INTEGRATION_ID, DEFAULT_CONNECTION_ID);
    await withTenant(this.prisma, tenantId, (tx) =>
      tx.buzzDelivery.updateMany({ where: { tenantId, status: 'pending' }, data: { status: 'abandoned', lastError: 'connection removed' } }),
    );
    await this.record(tenantId, actor, BUZZ_AUDIT_ACTIONS.connectionRemoved, { pubkey: ns.pubkey });
    return { ok: true };
  }

  // ---- helpers ----

  /** Local dev may point the real adapter at the MockServer relay (T056). Never in production. */
  effectiveRelayUrl(relayUrl: string): string {
    return effectiveRelayUrl(relayUrl, { nodeEnv: this.config.nodeEnv });
  }

  private allowInsecureRelay(): boolean {
    return this.config.nodeEnv !== 'production';
  }

  private approvalOf(ns: BuzzNonSecrets | null): BuzzApproval {
    if (!ns) return { valid: false, approvedByUserId: null, templateVersion: null, reason: 'not-configured' };
    if (!ns.approvedByUserId || !ns.templateVersion) {
      return { valid: false, approvedByUserId: null, templateVersion: ns.templateVersion ?? null, reason: 'not-approved' };
    }
    if (ns.templateVersion !== TEMPLATE_VERSION) {
      return { valid: false, approvedByUserId: ns.approvedByUserId, templateVersion: ns.templateVersion, reason: 'template-changed' };
    }
    return { valid: true, approvedByUserId: ns.approvedByUserId, templateVersion: ns.templateVersion };
  }

  private stateOf(ns: BuzzNonSecrets | null, approval: BuzzApproval): BuzzConnectionState {
    if (!ns) return 'unconfigured';
    if (!ns.membershipVerifiedAt) return 'needsMembership';
    if (approval.reason === 'template-changed') return 'paused';
    return 'active';
  }

  private nonSecrets(entry: StoredIntegrationWithSecrets): BuzzNonSecrets {
    const ns = entry.nonSecrets as Partial<BuzzNonSecrets>;
    const pubkey = typeof ns.pubkey === 'string' ? ns.pubkey : '';
    return {
      relayUrl: String(ns.relayUrl ?? ''),
      channelId: String(ns.channelId ?? ''),
      pubkey,
      npub: typeof ns.npub === 'string' ? ns.npub : pubkey ? publicIdentityOf(String(entry.secrets.secretKey ?? '')).npub : '',
      authTag: isAuthTag(ns.authTag) ? ns.authTag : null,
      templateVersion: ns.templateVersion ?? null,
      approvedAt: ns.approvedAt ?? null,
      approvedByUserId: ns.approvedByUserId ?? null,
      approvedByName: ns.approvedByName ?? null,
      membershipVerifiedAt: ns.membershipVerifiedAt ?? null,
      rotatedAt: ns.rotatedAt ?? null,
    };
  }

  /** Re-save with the SAME secret set (the store replaces secrets wholesale). */
  private async save(tenantId: string, existing: StoredIntegrationWithSecrets, nonSecrets: BuzzNonSecrets): Promise<void> {
    await this.store.save(tenantId, {
      ...existing,
      nonSecrets: { ...nonSecrets } as Record<string, unknown>,
      secretKeys: Object.keys(existing.secrets),
      secrets: existing.secrets,
    });
  }

  private async entry(tenantId: string): Promise<StoredIntegrationWithSecrets | undefined> {
    return this.store.get(tenantId, BUZZ_INTEGRATION_ID, DEFAULT_CONNECTION_ID);
  }

  private async requireEntry(tenantId: string): Promise<StoredIntegrationWithSecrets> {
    const entry = await this.entry(tenantId);
    if (!entry?.configured) throw new NotFoundException('Buzz is not connected for this organization');
    return entry;
  }

  private async triggerSecretIssued(tenantId: string): Promise<boolean> {
    try {
      const org = await withTenant(this.prisma, tenantId, (tx) =>
        tx.organization.findUnique({ where: { id: tenantId }, select: { buzzWebhookSecretHash: true } }),
      );
      return Boolean(org?.buzzWebhookSecretHash);
    } catch {
      return false;
    }
  }

  private async tenantId(slug: string): Promise<string> {
    const id = await resolveTenantIdBySlug(this.prisma, slug);
    if (!id) throw new NotFoundException(`Organization not found: ${slug}`);
    return id;
  }

  private async record(tenantId: string, actor: BuzzActor, action: string, metadata: Record<string, unknown>): Promise<void> {
    await this.audit.record({
      tenantId,
      actorType: 'human',
      actorId: actor.userId,
      action,
      targetType: 'integration',
      targetId: BUZZ_INTEGRATION_ID,
      outcome: 'allowed',
      metadata: metadata as Prisma.InputJsonValue,
    });
  }
}
