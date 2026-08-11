# Data Model: Enforce the SSRF address policy on admin-supplied provider URLs

No database schema change and no migration. This feature adds no Prisma model, no new column, and no new timeline event type — it inserts a validation step ahead of an existing write path. The entities below are TypeScript types/interfaces, not persisted rows.

## `@landfall/net-guard` (new library)

Extracted verbatim (see `research.md` Decision 1) from `libs/tenant-idp`:

- **`IpRefusalReason`** (moved from `ip-policy.ts`) — `'loopback' | 'private' | 'carrier-grade-nat' | 'link-local' | 'unique-local' | 'multicast' | 'reserved' | 'unspecified' | 'unparseable'`. Unchanged.
- **`IpVerdict`** — `{ allowed: true } | { allowed: false; reason: IpRefusalReason }`. Unchanged.
- **`classifyAddress(address: string): IpVerdict`**, **`classifyHostname(hostname: string): IpVerdict`** — unchanged pure functions.
- **`FetchRefusalReason`** (the subset relevant to resolution, moved from `safe-fetch.ts`) — `'scheme_not_https' | 'invalid_url' | 'hostname_refused' | 'address_refused' | 'dns_failure'`. (`too_many_redirects`, `redirect_without_location`, `response_too_large`, `unexpected_content_type`, `timeout`, `transport_error`, `http_error` stay in `libs/tenant-idp/src/safe-fetch.ts`, since they only arise once an actual HTTP transaction is attempted — out of this story's scope per Decision 2.)
- **`SafeFetchError`** — unchanged shape (`reason`, `message`, optional `addressReason`), now defined in `net-guard` and re-exported by `tenant-idp` for source compatibility.
- **`resolveAndValidate(rawUrl, opts): Promise<{ url: URL; address: string; family: number }>`** — unchanged behavior, moved. Its `opts` parameter (`allowInsecureHttp`, `classifyAddressOverride`, `classifyHostnameOverride`) is unchanged.

## `libs/integrations` — new types (`url-field-guard.ts`)

- **`UrlFieldVerdict`**:
  ```ts
  type UrlFieldVerdict =
    | { ok: true }
    | { ok: false; field: string; reason: IpRefusalReason | FetchRefusalReason };
  ```
  The outcome of validating every `type: 'url'` field in a config against a schema. `ok: false` names exactly one offending field (the first found — see research.md Decision 3); FR-003 only requires identifying "the field," not an exhaustive multi-field report.

- **`guardedUrlFields(schema: IntegrationConfigSchema): string[]`** — pure. Returns `schema.fields.filter(f => f.type === 'url').map(f => f.key)`.

- **`validateUrlFields(schema: IntegrationConfigSchema, values: IntegrationConfigValues, opts: { allowInsecureHttp: boolean }): Promise<UrlFieldVerdict>`** — the async guard. For each key in `guardedUrlFields(schema)` whose value is a non-empty string, calls `resolveAndValidate` (via `@landfall/net-guard`, with the dev-only classifier override applied when `opts.allowInsecureHttp` is true — see research.md Decision 5) and returns the first refusal encountered, or `{ ok: true }` if every guarded field passes or is absent.

## `libs/config` — new config surface

- **New env var**: `INTEGRATIONS_ALLOW_INSECURE_URL` — `z.string().default('false')`, added to `config.schema.ts` next to the existing `TENANT_IDP_ALLOW_INSECURE` entry, documented with the same "never set in any deployed environment" note.
- **New `AppConfigService.integrations` getter** (or an additive property on an existing `integrations`-shaped getter if one already exists — none does today, so this is new):
  ```ts
  get integrations(): { allowInsecureUrl: boolean } {
    const requested = this.get('INTEGRATIONS_ALLOW_INSECURE_URL') === 'true';
    return { allowInsecureUrl: this.nodeEnv === 'production' ? false : requested };
  }
  ```
  Mirrors `tenantIdp`'s existing clamp exactly (same rationale comment pattern).

## Existing entities touched (behavior only, no shape change)

- **`IntegrationsService.configure()`** — gains one new async check (calling `validateUrlFields`) between the existing `validateConfig` call and the `SINGLE_CONNECTION_PROVIDERS` check. On refusal, throws `BadRequestException` with the field-naming message from research.md Decision 6. No change to the method's existing parameters or return shape on success.
- **`IntegrationsService.healthCheck()`** — gains the same check, applied to `effective` (the merged wizard-supplied-or-stored config), before `registry.runHealthCheck()` is called. On refusal, returns/throws the same shape `configure()` does (an exception propagated to the controller, which already lets exceptions surface as the corresponding HTTP status — no new error-handling branch needed in the controller).
- **`IntegrationRegistry` / `IntegrationDescriptor`** — unchanged. `describe()` already returns `configSchema`, which is all the new guard needs.
