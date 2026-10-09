// buzz-connection.service.spec.ts — key custody and the admin lifecycle through
// the in-memory ConfigStore: connect generates an identity and stores the secret
// beside a public-only row, no public method ever returns the key, the
// attestation is verified before it is stored, rotation replaces the key and
// clears membership, and the standing approval is bound to the template version.
import { BadRequestException } from '@nestjs/common';
import { TEMPLATE_VERSION, generateIdentity, signAttestation, type AuthTag, type RelayClient } from '@landfall/buzz-bridge';
import { InMemoryConfigStore } from '@landfall/integrations';
import { BuzzConnectionService } from './buzz-connection.service';

const TENANT = '00000000-0000-4000-8000-000000000001';
const SLUG = 'acme';
const CHANNEL = '11111111-2222-4333-8444-555555555555';
const admin = { userId: 'user-1', name: 'Ada' };

function build(
  opts: {
    relay?: Partial<RelayClient>;
    realEgress?: boolean;
    /** specs/106-url-ssrf-boundary (senior design review M2): override to
     * simulate a real url-policy refusal without touching the network. */
    checkUrlFields?: (id: string, config: Record<string, unknown>) => Promise<{ error: 'url_refused'; field: string; reason: string } | undefined>;
  } = {},
) {
  const store = new InMemoryConfigStore();
  const audit: Array<Record<string, unknown>> = [];
  const prisma = {} as never;
  const config = { nodeEnv: 'test' } as never;
  const auditService = { record: async (e: Record<string, unknown>) => void audit.push(e) } as never;
  const integrations = {
    getEgressStatus: async () => ({ realEgressEnabled: Boolean(opts.realEgress) }),
    // Default: the real address/scheme check would pass for an ordinary
    // https relay — every EXISTING test in this file uses exactly that
    // shape, so the default must be a no-op refusal (`undefined`).
    checkUrlFields: opts.checkUrlFields ?? (async () => undefined),
  } as never;
  const svc = new BuzzConnectionService(prisma, store, config, auditService, integrations);
  // tenant + org-row lookups are Prisma calls; stub the two private helpers the
  // way the rest of the repo's unit specs do for slug resolution.
  (svc as unknown as { tenantId: () => Promise<string> }).tenantId = async () => TENANT;
  (svc as unknown as { triggerSecretIssued: () => Promise<boolean> }).triggerSecretIssued = async () => false;
  const relay: RelayClient = { publish: async () => ({ ok: true }), query: async () => [], count: async () => 3, ...opts.relay };
  svc.relayClientFactory = () => relay;
  return { svc, store, audit };
}

function attestFor(pubkey: string): { tag: AuthTag; ownerPubkey: string } {
  const owner = generateIdentity();
  return { tag: signAttestation(owner.secretKey, pubkey), ownerPubkey: owner.pubkey };
}

describe('BuzzConnectionService', () => {
  it('connect() generates the identity server-side and never returns the key', async () => {
    const { svc, store, audit } = build();
    const status = await svc.connect(SLUG, admin, { relayUrl: 'https://relay.example/', channelId: CHANNEL });
    expect(status.state).toBe('needsMembership');
    expect(status.pubkey).toMatch(/^[0-9a-f]{64}$/);
    expect(status.npub).toMatch(/^npub1/);
    expect(status.commands.addMember).toBe(`buzz channels add-member --channel ${CHANNEL} --pubkey ${status.pubkey} --role bot`);
    expect(JSON.stringify(status)).not.toMatch(/secretKey/);
    const entry = await store.get(TENANT, 'buzz', 'default');
    expect(entry?.secretKeys).toEqual(['secretKey']);
    expect(entry?.secrets.secretKey).toMatch(/^[0-9a-f]{64}$/);
    expect((await store.list(TENANT))[0]).not.toHaveProperty('secrets');
    expect(audit[0]).toMatchObject({ action: 'buzz.connection.created', actorId: 'user-1', tenantId: TENANT });
    expect(JSON.stringify(audit)).not.toContain(entry!.secrets.secretKey);
  });

  it('refuses a non-https relay and a non-UUID channel', async () => {
    const { svc } = build();
    await expect(svc.connect(SLUG, admin, { relayUrl: 'ftp://x', channelId: CHANNEL })).rejects.toThrow(/https/);
    await expect(svc.connect(SLUG, admin, { relayUrl: 'https://x', channelId: 'nope' })).rejects.toThrow(/UUID/);
  });

  // specs/106-url-ssrf-boundary (senior design review M2): `connect()` is
  // Buzz's OWN admin route and never went through `IntegrationsService
  // .configure` — `isAcceptableRelayUrl` only checks the scheme, so a
  // forbidden ADDRESS (a link-local/private relay) was completely
  // unvalidated before this fix. Proven here via the real `IntegrationsService
  // .checkUrlFields` call this service now makes, and separately end-to-end
  // in `integrations.service.spec.ts` against the real `buzz` adapter schema.
  it("refuses a relayUrl the address-policy check refuses, and never writes the connection (M2)", async () => {
    const { svc, store } = build({
      checkUrlFields: async (id, config) =>
        id === 'buzz' && config.relayUrl === 'https://169.254.169.254'
          ? { error: 'url_refused', field: 'relayUrl', reason: 'link-local' }
          : undefined,
    });
    let caught: unknown;
    try {
      await svc.connect(SLUG, admin, { relayUrl: 'https://169.254.169.254/', channelId: CHANNEL });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(BadRequestException);
    expect((caught as BadRequestException).getResponse()).toEqual({ error: 'url_refused', field: 'relayUrl', reason: 'link-local' });
    expect(await store.get(TENANT, 'buzz', 'default')).toBeUndefined();
  });

  it('verify() records membership and moves the state forward', async () => {
    const { svc } = build();
    await svc.connect(SLUG, admin, { relayUrl: 'https://relay.example', channelId: CHANNEL });
    const v = await svc.verify(SLUG);
    expect(v).toMatchObject({ ok: true, status: 'connected' });
    const status = await svc.status(SLUG);
    expect(status.membershipVerifiedAt).toBeTruthy();
    // Admitted but not yet approved: active for reads, and the approval says why posts wait.
    expect(status.state).toBe('active');
    expect(status.approval.valid).toBe(false);
    expect((await svc.approvalFor(TENANT)).reason).toBe('not-approved');
  });

  it('verify() translates a relay refusal into the add-member instruction', async () => {
    const { svc } = build({
      relay: {
        count: async () => {
          throw new Error('buzz relay /count responded 403: not a member');
        },
      },
    });
    await svc.connect(SLUG, admin, { relayUrl: 'https://relay.example', channelId: CHANNEL });
    const v = await svc.verify(SLUG);
    expect(v.ok).toBe(false);
    expect(v.message).toMatch(/add-member/);
    expect((await svc.status(SLUG)).state).toBe('needsMembership');
  });

  it('approve() binds the standing approval to the current template version', async () => {
    const { svc } = build();
    await svc.connect(SLUG, admin, { relayUrl: 'https://relay.example', channelId: CHANNEL });
    await expect(svc.approve(SLUG, admin, 'v0')).rejects.toThrow(/current template version/);
    const status = await svc.approve(SLUG, admin, TEMPLATE_VERSION);
    expect(status.approval).toMatchObject({ valid: true, templateVersion: TEMPLATE_VERSION, approvedByName: 'Ada' });
    expect(await svc.approvalFor(TENANT)).toMatchObject({ valid: true, approvedByUserId: 'user-1' });
  });

  it('setAttestation() verifies the tag against this pubkey before storing it', async () => {
    const { svc } = build();
    const created = await svc.connect(SLUG, admin, { relayUrl: 'https://relay.example', channelId: CHANNEL });
    const other = attestFor(generateIdentity().pubkey);
    await expect(svc.setAttestation(SLUG, admin, other.tag)).rejects.toThrow(/does not verify/);
    const mine = attestFor(created.pubkey!);
    const status = await svc.setAttestation(SLUG, admin, mine.tag);
    expect(status.attestation).toEqual({ present: true, ownerPubkey: mine.ownerPubkey });
    const resolved = await svc.resolvedConfigFor(TENANT);
    expect(resolved?.authTag).toEqual(mine.tag);
  });

  it('rotate() replaces the key, clears membership and the attestation, and audits by value only', async () => {
    const { svc, store, audit } = build();
    const first = await svc.connect(SLUG, admin, { relayUrl: 'https://relay.example', channelId: CHANNEL });
    await svc.setAttestation(SLUG, admin, attestFor(first.pubkey!).tag);
    await svc.verify(SLUG);
    const before = (await store.get(TENANT, 'buzz', 'default'))!.secrets.secretKey;
    const rotated = await svc.rotate(SLUG, admin);
    const after = (await store.get(TENANT, 'buzz', 'default'))!.secrets.secretKey;
    expect(after).not.toBe(before);
    expect(rotated.pubkey).not.toBe(first.pubkey);
    expect(rotated.state).toBe('needsMembership');
    expect(rotated.attestation.present).toBe(false);
    const entry = audit.find((a) => a.action === 'buzz.key.rotated')!;
    expect(entry.metadata).toEqual({ previousPubkey: first.pubkey, pubkey: rotated.pubkey });
    expect(JSON.stringify(audit)).not.toContain(String(before));
    expect(JSON.stringify(audit)).not.toContain(String(after));
  });

  it('resolvedConfigFor() is the only key reader and honours the dev relay override', async () => {
    const { svc } = build();
    await svc.connect(SLUG, admin, { relayUrl: 'https://relay.example', channelId: CHANNEL });
    process.env.BUZZ_RELAY_URL_OVERRIDE = 'http://localhost:8084/';
    try {
      const cfg = await svc.resolvedConfigFor(TENANT);
      expect(cfg?.relayUrl).toBe('http://localhost:8084');
      expect(cfg?.secretKey).toMatch(/^[0-9a-f]{64}$/);
    } finally {
      delete process.env.BUZZ_RELAY_URL_OVERRIDE;
    }
    expect((await svc.resolvedConfigFor(TENANT))?.relayUrl).toBe('https://relay.example');
  });

  it('a connected-but-unapproved org reads as simulated egress', async () => {
    const { svc } = build({ realEgress: true });
    await svc.connect(SLUG, admin, { relayUrl: 'https://relay.example', channelId: CHANNEL });
    expect((await svc.status(SLUG)).egress.effective).toBe('simulated');
    await svc.verify(SLUG);
    await svc.approve(SLUG, admin, TEMPLATE_VERSION);
    expect((await svc.status(SLUG)).egress.effective).toBe('real');
  });

  it('changing the channel clears the owner attestation along with membership and approval', async () => {
    const { svc } = build();
    const st = await svc.connect(SLUG, admin, { relayUrl: 'https://relay.example', channelId: CHANNEL });
    const mine = attestFor(st.pubkey!);
    await svc.setAttestation(SLUG, admin, mine.tag);
    expect((await svc.resolvedConfigFor(TENANT))?.authTag).toEqual(mine.tag);
    const other = '22222222-2222-4333-8444-555555555555';
    const after = await svc.connect(SLUG, admin, { relayUrl: 'https://relay.example', channelId: other });
    expect(after.channelId).toBe(other);
    expect(after.attestation.present).toBe(false);
    expect((await svc.resolvedConfigFor(TENANT))?.authTag).toBeNull();
    expect(after.membershipVerifiedAt).toBeNull();
  });
});
