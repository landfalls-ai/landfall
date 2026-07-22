# Contract: SCIM 2.0 Inbound Provisioning

**Requirement**: FR-018, FR-024 (automated user lifecycle from a customer IdP), FR-010/FR-013 (tenant scoping).

Landfall exposes a **SCIM 2.0** service so an organization's identity provider (Okta, Entra ID, …) can provision users and groups. Per the research decision (research.md §4), this is fronted by a **maintained Keycloak SCIM extension** or a thin **SCIM adapter** backed by an existing SCIM-server library; either way the contract below is what customer IdPs integrate against. SCIM is **enabled per organization** (`scim_enabled`) and authenticated with a per-organization bearer token issued to that org's IdP connector.

## Base URL & tenant scoping

```
https://landfall.app/scim/v2/{orgSlug}/...
```

The `{orgSlug}` scopes every operation to exactly one tenant; a token issued for one org MUST NOT act on another (FR-020/FR-026). All writes are audited (FR-030).

## Resources & operations (RFC 7643 / 7644 subset)

| Method | Path | Purpose | Maps to |
|---|---|---|---|
| POST | `/Users` | Provision a user → create/link User + `active` Membership (`source=scim`) | FR-024 |
| GET | `/Users/{id}` | Read a provisioned user | |
| GET | `/Users?filter=userName eq "…"` | Look up by userName/email | |
| PUT/PATCH | `/Users/{id}` | Update attributes / group-derived roles → sync Membership role (FR-024) | |
| PATCH | `/Users/{id}` `active:false` | Deprovision → Membership `deprovisioned`, revoke sessions promptly (FR-025) | |
| DELETE | `/Users/{id}` | Deprovision (hard) | |
| POST/PATCH | `/Groups` | Group lifecycle; group→role mapping (configurable per org) | FR-024 |
| GET | `/ServiceProviderConfig`, `/Schemas`, `/ResourceTypes` | Discovery | RFC 7644 |

## Behavior rules

- **Group→role mapping** is per-org configuration; a group maps to a Landfall `Role`. Changing a user's groups changes their effective permissions (US6 scenario 2).
- **Deprovision is prompt**: on `active:false`/DELETE, the Membership becomes `deprovisioned` and existing Sessions are revoked so no protected action succeeds afterward (FR-025, edge case "deprovisioned user with a live session").
- **Coexistence**: SCIM-provisioned members coexist with magic-link/invited members (`source` distinguishes them). If SCIM is disabled, provisioning endpoints are unavailable but the org still works (FR-024 scenario 4).
- **Idempotency & conflicts**: creating a user that already exists (by email) links rather than duplicates (edge case "provisioning conflict").

## Errors

Standard SCIM error responses (`urn:ietf:params:scim:api:messages:2.0:Error`) with appropriate HTTP status (`409` conflict, `404` not found, `401/403` auth). No cross-tenant leakage on any path.
