# Quickstart: Mock provider registry gating

## 1. Absent by default (every real deployment shape)

1. Boot `core-api` without `LANDFALL_MOCK_PROVIDER` set.
2. `GET /o/:slug/integrations` (or the equivalent `listProviders` call) for the `chat` capability.
3. **Expect**: no `mock` entry in the response.
4. `POST /o/:slug/integrations/mock/configure` with any body.
5. **Expect**: the same "unknown provider" refusal an unregistered id already produces.

## 2. Present under the explicit opt-in flag (test/dev shape)

1. Boot `core-api` with `LANDFALL_MOCK_PROVIDER=1` set.
2. Repeat step 1.2 above.
3. **Expect**: `mock` appears, and behaves exactly as it does today (including whatever address/scheme
   validation stories #332/#333 have added to its `baseUrl` by the time this ships).

## 3. Existing Testcontainers suites still pass

1. Run `integrations.integration-spec.ts` and `integration-config-durability.integration-spec.ts` with
   their updated `beforeAll`/`afterAll` setting/restoring `LANDFALL_MOCK_PROVIDER`.
2. **Expect**: all existing assertions about `mock` pass unmodified.

## 4. The unit-level registry test is untouched

1. Run `libs/integrations/test/integrations.spec.ts` with no env var set.
2. **Expect**: passes exactly as before — it builds its own registry directly and never goes through
   `IntegrationsService`'s gated one.
