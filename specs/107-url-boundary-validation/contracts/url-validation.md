# Contract: URL boundary validation on the Integrations API

No new HTTP route. Both existing routes gain a new failure mode.

## `POST /o/:slug/integrations/:id/configure`

**Unchanged**: request body shape (`{ config?, connectionId?, label? }`), success response shape (`{ integrationId, connectionId, label, configured: true, secretKeys }`), existing failure modes (unknown integration → 400, missing required fields → 400, single-connection-provider conflict → 400, provider credential refusal → 400).

**New failure mode**:

- **Trigger**: `config` contains a `type: 'url'` field (per the adapter's `configSchema`) whose value is a literal address or a hostname that resolves to a disallowed range (loopback, RFC 1918, CGNAT, link-local, unique-local, multicast, reserved, unspecified), OR uses a non-`https` scheme outside the development exemption, OR is unparseable/fails DNS resolution.
- **Response**: `400 Bad Request`, body message of the form:
  `"${id}" configuration was refused: field "${field}" ${humanReason}` — e.g. `"aws" configuration was refused: field "endpoint" resolves to a private address`.
- **Side effects**: NOTHING is persisted (no `store.save()` call is reached), and NO outbound network request is made beyond the DNS resolution needed to classify the address (this is not a request to the provider — it is address classification only, per research.md Decision 2). This is checked BEFORE the existing `VERIFY_BEFORE_SAVE` provider-credential check, so an org admin cannot use `configure` to probe an internal address even indirectly through the "does the provider respond" signal.
- **Ordering relative to existing checks**: runs after `validateConfig` (required-ness) and before the `SINGLE_CONNECTION_PROVIDERS` cap check and the `VERIFY_BEFORE_SAVE` provider-verification call — i.e. the cheapest, most information-safe check runs first, consistent with the existing method's fail-fast style.

## `POST /o/:slug/integrations/:id/health-check`

**Unchanged**: request body shape, success response shape (`HealthResult`), the existing "no config supplied → verify what is stored" fallback (`integrations.service.ts:288-291`).

**New failure mode**: identical trigger and response shape to `configure`'s, applied to the *effective* config (whichever of wizard-supplied or stored-then-merged is used) before `registry.runHealthCheck()` is invoked. This closes the "pre-save Test connection" bypass the epic's evidence section calls out by name — a `health-check` against unpersisted config gets the same refusal `configure` would give it.

## Non-goals of this contract

- No change to the response shape of a **successful** `configure`/`health-check` — a legitimate URL produces byte-identical output to today.
- No change to `GET /o/:slug/integrations` (`listProviders`), `GET .../:id/connections`, or `DELETE .../:id/connections/:connectionId` — none of these routes accept a `type: 'url'` value as input.
- No new response header, no new field on `HealthResult` or the `configure` success body — the refusal is communicated entirely through the existing exception → HTTP-400 path, keeping the contract change minimal and the two endpoints' existing consumers (the web wizard) needing no new field to read, only a new message string to display (which they already do for the existing `BadRequestException` messages).
