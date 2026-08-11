# Quickstart: Re-validate provider URLs at the moment of the outbound request

## Verify the fix locally (once implemented)

1. **Mock adapter, DNS-rebinding scenario** (US1 scenario 2):
   - Configure the `mock` integration with `baseUrl` pointed at a hostname a test DNS stub
     resolves to a permitted address.
   - Flip the stub's answer for the same hostname to a forbidden (loopback/RFC1918) address,
     without touching the stored config.
   - Call `POST :id/health-check` with no body (the "test what's stored" path). Expect
     `{ ok:false, status:'failed', detail: <address-policy reason> }` — not a raw fetch error, not
     a hang, not a success.

2. **Datadog plugin, forbidden `apiBase`** (US1 scenario 1):
   - Resolve a tenant's Datadog connection whose `apiBase` currently resolves to a forbidden
     address (either configured that way directly in a test resolver, or via a DNS stub).
   - Call `PluginRegistry.invoke('datadog', 'queryMetrics', {...}, ctx)`. Expect
     `{ partial:true, error: <address-policy reason>, raw: undefined }` — never a thrown/unhandled
     exception out of `invoke()`.

3. **Redirect re-validation** (SC-003, mock adapter path):
   - Point a test server at a URL that 302-redirects to a forbidden address.
   - Confirm the mock adapter's health-check refuses at the redirect hop, never connecting to the
     forbidden target.

4. **Existing test suites pass unmodified** (US3, SC-005):
   - `pnpm nx test integrations` (or the relevant Jest project for `libs/integrations`)
   - `pnpm nx test signals` (or the relevant Jest project for `libs/signals`)
   - Confirm zero diff needed in either suite's existing test files.

5. **Permitted address, no regression** (SC-006):
   - Run the existing Datadog/mock-adapter happy-path tests (pointed at a real or stubbed public
     address) and confirm unchanged behavior — same data, same shape, no new failure.

## What "done" looks like

- A stored Datadog `apiBase` or mock-adapter `baseUrl` whose DNS answer changes between save and
  read is refused at read time, every time, with the refusal visible through each call site's
  existing "source unavailable" shape (`RawResult.error` / `HealthResult.detail`).
- No existing test file for either in-scope adapter needed a single line changed to keep passing.
- The AWS/CloudWatch path is untouched — confirmed by an empty `git diff` on
  `libs/integrations/src/aws-adapter.ts` and `libs/signals/src/plugins/cloudwatch/cloudwatch.plugin.ts`.
