# Local-dev Keycloak realm

`landfall-realm.json` is imported automatically by the `keycloak` service in
`deploy/docker/docker-compose.yml`, which runs `start-dev --import-realm` with this whole
directory mounted at `/opt/keycloak/data/import`.

> ⚠️ **Do not put comment keys in `landfall-realm.json`.**
>
> Keycloak deserializes the realm into `RealmRepresentation` with Jackson configured to **fail on
> unknown properties**. Any extra key — including a `"_comment"` used for documentation — makes the
> import throw and Keycloak **exit(1)**, which crash-loops the container:
>
> ```
> ERROR: Failed to run import
> ERROR: Unrecognized field "_comment" (class org.keycloak.representations.idm.ClientRepresentation),
>        not marked as ignorable (44 known properties: …)
> ```
>
> JSON has no comment syntax and Keycloak provides no `_comment` escape hatch. **Document the realm
> here instead.** That is why this file exists.
>
> The same strictness applies to **misspelled or invented field names** — see the note on
> `clientRegistrationAllowed` below. If you change this file, verify the import actually succeeds
> (`pnpm dev:up` and check the `keycloak` container reaches a running state rather than restarting).

## Clients

| Client | Type | Purpose |
|---|---|---|
| `landfall-core` | confidential | The web app / core API. Dev-only secret, loopback redirects. |
| `landfall-cli` | public + PKCE S256 | The `landfall` CLI and stdio Edge Bridge (feature 024). Loopback redirects, since the CLI runs on the user's own machine. |
| `landfall-mobile` | public + PKCE S256 | Feature 030 — the hosted, remote MCP gateway used by mobile AI clients (Claude iOS / ChatGPT). |

### On `landfall-mobile` specifically

Public client, PKCE **S256**, authorization-code only (implicit and direct-grant both disabled).

Mobile clients that support **Dynamic Client Registration** auto-register instead of using this
entry (see the DCR policies below); this pre-registered client is the safe default / fallback.

Its redirect URIs are `https` / universal-link / custom-scheme rather than loopback, because the
loopback redirects `landfall-cli` relies on are unusable from a phone.

## Dynamic Client Registration policies

Anonymous DCR (RFC 7591) lets mobile AI clients register themselves.

> ℹ️ **There is no realm-level flag for this.** This file previously carried
> `"clientRegistrationAllowed": true`, which **is not a field on `RealmRepresentation`** — Keycloak
> rejected it exactly like `_comment` did, so the realm never imported at all. It has been removed.
>
> Keycloak always exposes the client-registration endpoint at
> `/realms/landfall/clients-registrations/openid-connect`; what actually governs anonymous
> registration is the **`subType: "anonymous"` policy set below**. Those policies *are* the control.
> Removing them does not disable DCR — it makes DCR unrestricted.

This is **intentionally constrained, not opened up**, and is defended in two independent layers:

1. **The gateway's `/mcp/register` proxy**, which pins public-client + PKCE-S256 +
   authorization-code-only + a restricted set of redirect schemes.
2. **The Keycloak policies in this realm** — `trusted-hosts` (restricted to `claude.ai` and
   `chatgpt.com`, with both `host-sending-registration-request-must-match` and
   `client-uris-must-match` enabled), `consent-required`, `scope` (full scope disabled),
   `max-clients` (200), `allowed-client-templates`, and `allowed-protocol-mappers`.

> 🔒 **Do NOT replace these with a permissive or empty policy set.** Anonymous DCR with no policies
> would let anyone create arbitrary clients in this realm.

## Scope

This realm is **local development only** — note the hard-coded `dev-only-not-a-real-secret` and the
`localhost` redirect URIs. Per feature 035, the `dev` AWS environment runs **without Keycloak** at
all (native auth only); only `prod` includes it, configured separately.
