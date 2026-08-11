# Contract: URL field address-policy guard

Governs two existing endpoints. No new route is added by this story.

## `POST /o/:slug/integrations/:id/configure`

**Unchanged**: request shape (`{ config?: Record<string, unknown>, connectionId?: string, label?: string }`), success response shape, admin-gate (`SessionAuthGuard` + `PoliciesGuard` + `RequirePermission('admin', ...)`), and the existing `BadRequestException` behaviors for missing required fields and provider-credential refusal.

**New failure mode**, inserted immediately after the existing required-field validation and before the single-connection-provider cap check, the `VERIFY_BEFORE_SAVE` provider call, and `store.save()`:

```
HTTP 400
{
  "statusCode": 400,
  "message": {
    "error": "url_not_permitted",
    "field": "endpoint",
    "reason": "link-local"
  }
}
```

(NestJS's default `BadRequestException` envelope wraps the thrown body under `message`; the object passed to the exception constructor is exactly `{ error, field, reason }` as defined in `data-model.md`.)

**Trigger**: any field in the adapter's `configSchema` where `type === 'url'` is present, non-empty, and — as a literal address or by DNS resolution of a hostname — classifies as forbidden (loopback / RFC 1918 private / link-local / carrier-grade NAT / multicast / other reserved space), OR is a non-`https` URL and the request is being evaluated under a production configuration (no dev/CI exemption in effect).

**Guarantee**: on this failure mode, nothing is persisted (`store.save()` is never reached) and no outbound network request tied to the refused value is made (the check runs strictly before `VERIFY_BEFORE_SAVE`'s provider call).

## `POST /o/:slug/integrations/:id/health-check`

**Unchanged**: request shape (`{ config?: Record<string, unknown>, connectionId?: string }`), `HttpCode(200)` on success, admin-gate, the existing stored-config fallback when `config` is empty but a connection is already configured.

**New failure mode**: identical shape and trigger to `configure()` above, evaluated against `effective` (the request's `config`, or — when empty and a connection is already stored — the merged stored `nonSecrets`/`secrets`), inserted before `this.registry.runHealthCheck(...)` is called. This closes the "pre-save Test connection" SSRF-oracle loop the epic names explicitly: a health-check against config that will never be saved is refused exactly as `configure()` refuses it.

**Note on status code**: unlike a normal successful health-check (`HttpCode(200)`), a guard refusal on this route still surfaces as an HTTP 400 (the guard throws before the method reaches its normal `HttpCode(200)` return path) — consistent with how a validation failure already behaves on this route today (NestJS exception handling short-circuits the configured success status).

## Derivation contract (User Story 2 / SC-002)

The set of fields checked by both endpoints above, for a given provider `id`, is defined as:

```
guardedFields(id) = registry.get(id).configSchema.fields.filter(f => f.type === 'url').map(f => f.key)
```

No other source of truth for this set exists anywhere in the codebase. A structural test asserts this by constructing the real, production-composed `IntegrationRegistry` and confirming every one of its adapters' `type: 'url'` fields is reachable only through this derivation — the same "derive from the real registry" discipline story #276's `telemetry-readable.spec.ts` already established for a structurally similar problem.

## Non-goals of this contract (covered by sibling stories under epic #331)

- Re-validating a *stored* URL at the moment a later read actually happens (story #333).
- The AWS adapter's SDK-level (non-`fetch`) request path (story #334).
- Whether `MockIntegrationAdapter` should exist in the production registry at all (story #335).
