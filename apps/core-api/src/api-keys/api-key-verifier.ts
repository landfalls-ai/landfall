// api-key-verifier.ts — feature 102, T004. research.md R2/R3.
//
// Verification is a single indexed hash lookup (`api_keys.key_hash` is
// `@unique`) — the same direct-hash-lookup shape `McpAuthorizationCode.codeHash`
// already proves works at this codebase's scale (no two-part id.secret token
// needed). It runs BEFORE any tenant context exists — that is what this call
// establishes — so the read is bare, matching how `oauth-provider.ts` reads
// `mcpAuthorizationCode`/`mcpGrant` by hash outside `withTenant`. The row's own
// `tenant_id` is the tenant, verified correct by construction (RLS's
// permissive-when-unset policy on this table, 0034, is exactly what allows
// this bare read to succeed).
//
// Refusal is uniform (FR-009): every reason — malformed, unknown hash,
// revoked, membership lost — returns `null`. `SessionAuthGuard` turns `null`
// into the SAME `authentication_failed` 401 every other credential failure
// produces; nothing here ever reveals which check failed to the caller.
import { PrismaService, withTenant } from '@landfall/persistence';
import type { Principal } from '@landfall/auth';
import { API_KEY_PREFIX, hashApiKey } from './api-key-crypto';

/**
 * Verify a presented `Authorization: Bearer` value as an API key. Returns
 * `null` on ANY refusal reason — see the file header. The caller
 * (`SessionAuthGuard`) is expected to have already confirmed the
 * `lf_key_` prefix before calling this; it is re-checked here defensively
 * so this function is safe to call directly (e.g. from a unit test) without
 * that precondition.
 */
export async function verifyApiKey(
  presented: string,
  prisma: PrismaService,
): Promise<Principal | null> {
  if (!presented.startsWith(API_KEY_PREFIX)) return null;

  const keyHash = hashApiKey(presented);
  const key = await prisma.apiKey.findUnique({
    where: { keyHash },
    include: { user: { select: { email: true, displayName: true } } },
  });
  if (!key || key.revokedAt) return null;

  // FR-008: a key's authority is void the moment its owner is no longer an
  // active member of the organization it was scoped to, even if the key
  // itself was never explicitly revoked. Re-read from the authoritative
  // record on every use, under `withTenant` — the same discipline `McpGrant`
  // resolution already applies (086).
  const member = await withTenant(prisma, key.tenantId, (tx) =>
    tx.membership.findFirst({
      where: { tenantId: key.tenantId, userId: key.userId },
      select: { status: true },
    }),
  );
  if (!member || member.status !== 'active') return null;

  // Best-effort, fire-and-forget: `lastUsedAt` is a convenience shown in the
  // owner's key list, never authoritative for anything security-relevant, so
  // it must not add latency to every authenticated request (data-model.md).
  prisma.apiKey
    .update({ where: { id: key.id }, data: { lastUsedAt: new Date() } })
    .catch(() => {
      // Deliberately swallowed — see comment above. A failed timestamp write
      // must never fail or slow down the request it is merely annotating.
    });

  return {
    sub: key.userId,
    email: key.user.email,
    displayName: key.user.displayName ?? undefined,
    kind: 'member',
    issuer: 'api-key',
    tid: key.tenantId,
    amr: 'api_key',
    // FR-012: the audit trail must trace to THIS key, not just its owner.
    apiKeyId: key.id,
  };
}
