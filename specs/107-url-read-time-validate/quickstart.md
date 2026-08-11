# Quickstart: Guard fetch-based provider reads at request time

Manual smoke test once the implementation lands. All steps run against a local dev environment
(`pnpm dev:up`, `pnpm nx serve core-api`) with a test organization that has a Datadog connection
configured.

## 1. Baseline — a normal read still works

1. Configure a Datadog connection with `apiBase` pointed at the local mock-Datadog sandbox (or
   `https://api.datadoghq.com` if credentials are available).
2. Trigger a diagnosis-agent read (or call the live-metrics proxy directly) against that connection.
3. **Expect**: the read succeeds and returns data exactly as it did before this feature — no shape
   change to a successful response.

## 2. Read-time refusal — the rebind case

1. With the same connection saved, point the `apiBase` hostname (via a local `/etc/hosts` override
   or a test-only DNS stub, matching whatever mechanism the implementation's test suite uses) at a
   loopback or RFC 1918 address, WITHOUT changing the stored `apiBase` value itself.
2. Trigger the same read.
3. **Expect**: the read is refused before any connection is opened (confirm via the mock/sandboxed
   endpoint's own access log showing zero new connections), and the diagnosis/live-metrics caller
   reports the source as unavailable — not a raw exception, not a hung request.

## 3. `fetchImpl` injection still works

1. Run `libs/integrations`' and `libs/signals`' existing unit test suites unmodified:
   `pnpm nx test integrations` and `pnpm nx test signals`.
2. **Expect**: every test that injects its own `fetchImpl` into `VerifyContext` still passes,
   exercising its own fake rather than the guarded default.

## 4. Scope boundary — AWS is untouched

1. `git diff dev...107-url-read-time-validate -- libs/integrations/src/aws-adapter.ts libs/signals/src/plugins/cloudwatch/`
2. **Expect**: no output — this story's changes do not touch either file.
