// fake-source-adapter.ts, 20260906-204144-data-source-sdk (research R9, T016): the wizard
// door to the deterministic fake source (`libs/signals/src/plugins/fake`). It exists because
// a plugin reaches a tenant only through an integration (`SOURCE_TO_INTEGRATION` plus a
// `buildRegistry` branch), and the conformance/harness story needs one source that a
// developer can connect with no credential at all. Registered by `IntegrationsService`
// only when `LANDFALL_FAKE_SOURCE=1`, the same dev-gate precedent Buzz's http relay uses;
// a production process never lists it.
//
// One non-secret field (`seed`) and a `verify()` that is always connected: there is no
// provider to reach, so "fails closed" here means only that the framework's own required-
// field validation still applies to any field marked required (none is).
import type { HealthResult, IntegrationAdapter, IntegrationConfigValues, VerifyContext } from './types';

export class FakeSourceIntegrationAdapter implements IntegrationAdapter {
  readonly id = 'fake';
  readonly name = 'Fake source (development)';
  readonly capabilities = ['telemetry'] as const;
  readonly configSchema = {
    fields: [
      {
        key: 'seed',
        label: 'Seed',
        type: 'text' as const,
        required: false,
        help: 'Any word or number. The same seed always produces the same metrics and log lines, so a recorded expectation stays valid across runs.',
      },
    ],
  };

  async verify(config: IntegrationConfigValues, _ctx: VerifyContext): Promise<HealthResult> {
    const seed = String(config.seed ?? '').trim() || 'landfall';
    return { ok: true, status: 'connected', detail: `Fake source ready (seed "${seed}")` };
  }
}
