# Quickstart / Manual Verification

## 1. Mint + refresh round trip

```bash
landfall login --save   # mints access + refresh token, cached locally
# (simulate expiry, or just wait an hour)
curl -X POST {api}/auth/cli-refresh -d '{"refreshToken":"<cached>"}'
# → 200, new accessToken + new refreshToken; old refreshToken now dead
```

## 2. Replay detection

```bash
# Refresh once (rotates). Then present the OLD (pre-rotation) token again:
curl -X POST {api}/auth/cli-refresh -d '{"refreshToken":"<the OLD one>"}'
# → 401. The chain is now fully revoked — even the CURRENT (valid) token from
#   step 1 no longer works:
curl -X POST {api}/auth/cli-refresh -d '{"refreshToken":"<the NEW one from step 1>"}'
# → 401 too.
```

## 3. Org-wide revocation cuts off refresh

```bash
# With a tenant-OIDC-pinned CLI session already minted:
# (admin action) revoke all sessions for that organization
curl -X POST {api}/auth/cli-refresh -d '{"refreshToken":"<pinned chain's token>"}'
# → 401, regardless of how much of the 30-day window was left.
```

## 4. Unpinned session unaffected by one org's revocation

```bash
# A native (unpinned, multi-org) CLI session; revoke sessions for ONE org the
# person belongs to:
curl -X POST {api}/auth/cli-refresh -d '{"refreshToken":"<unpinned chain's token>"}'
# → 200, unaffected.
```

## Regression gates (must stay green, unmodified assertions)

- `apps/core-api/test/integration/cli-handoff.integration-spec.ts` (feature 103) — unmodified.
- `apps/core-api/test/integration/cli-handoff-tenant-oidc.integration-spec.ts` (feature 103) —
  unmodified.
- `apps/core-api/test/integration/mcp-connector.integration-spec.ts` (042/086) — unmodified; proves
  this feature didn't touch the MCP gateway's own, separate refresh-token machinery despite reusing
  its design.
