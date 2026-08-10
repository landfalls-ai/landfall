# Data Model: A Global, Org-Agnostic Connector Entry Point

**Feature**: 086 | **Date**: 2026-08-10

**No stored entities are added or changed.** Zero migrations. `McpAuthorizationCode` and
`McpGrant` already store `resource` as free text and `tenantId` as a column; the global flow
populates the same columns, with `tenantId` resolved one step later in the flow than the per-org
case (research D1).

## Changed types (`apps/core-api/src/mcp-gateway/oauth-provider.ts`)

### `parseResourceUrl` — widened return shape

```
{ slug?: string; incidentNumber?: number } | null
```

`slug` is now optional. `null` is still returned for anything off-origin or unrecognized. The
bare-`/mcp` global form parses to `{ slug: undefined }`.

### `buildResourceUrl(publicBaseUrl, slug?, incidentNumber?)`

`slug` becomes optional. Existing call sites (which always pass a slug) are unaffected.
`buildResourceUrl(base)` with no arguments beyond the base returns `{base}/mcp`.

### `ConsentEnvelope`

```
interface ConsentEnvelope {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state?: string;
  scopes: string[];
  resource: string;
  slug?: string;              // now optional — absent ⇒ global (was: string, always present)
  incidentNumber?: number;
}
```

## New request/response shape (`POST /mcp/authorize/decision`)

```
Request body (widened): { req: string; approve?: boolean; scopes?: string[]; slug?: string }
```

`slug` is a NEW, optional field. It is:
- **ignored** when `envelope.slug` is present (the existing per-org/incident path — FR-008);
- **the org-resolution input** only when `envelope.slug` is absent AND the session is unpinned
  (no `tid`) — in that case it is REQUIRED and re-verified as an active membership (FR-007);
  a request reaching this branch with no `slug` is refused with the existing uniform
  `authentication_failed` shape (never a distinct "you forgot to pick an org" body that would
  differ in kind from every other refusal on this surface).

No change to the response shape (`{ redirectTo: string }`).

## Web-side types (`apps/web/src/api/assistants.ts`)

```
interface ConsentDecision {
  req: string;
  approve: boolean;
  scopes: string[];
  slug?: string;   // new, optional — sent only when the page resolved/picked one itself
}
```

## `ConnectAssistantPage` — new local state, no new page

The page already distinguishes "not signed in" from "signed in" (`getAccessToken()`). It gains one
more distinction, entered only when `env.slug` (decoded from the envelope preview) is absent:

```
type OrgResolution =
  | { kind: 'from-envelope'; slug: string }        // today's path, unchanged
  | { kind: 'session-pinned'; slug: string; name: string }   // GET /me → sessionOrganization
  | { kind: 'picker'; options: MyOrganization[] }  // GET /me/organizations, length > 1
  | { kind: 'auto'; slug: string; name: string }   // GET /me/organizations, length === 1
  | { kind: 'none' };                              // GET /me/organizations, length === 0
```

Nothing here is persisted; it is component state for the duration of one consent-screen visit,
matching the existing page's total lack of any store beyond React state.
