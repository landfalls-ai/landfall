// validate.spec.ts — specs/106-url-ssrf-boundary (data-model.md, senior design
// review S3: this file did not exist before this story; the mock-adapter test
// file is `integrations.spec.ts`, not a dedicated `mock-adapter.spec.ts`).
//
// `findUrlFields` is exercised against the REAL production schemas (AWS,
// Datadog, the mock adapter, Teams) rather than synthetic fixtures, so this
// test is grounded in what the wizard actually ships.
import { AwsIntegrationAdapter } from '../src/aws-adapter';
import { DatadogIntegrationAdapter } from '../src/datadog-adapter';
import { MockIntegrationAdapter } from '../src/mock-adapter';
import { TeamsIntegrationAdapter } from '../src/teams-adapter';
import { findUrlFields } from '../src/validate';
import type { IntegrationConfigSchema } from '../src/types';

describe('findUrlFields', () => {
  it('returns [] for a schema with no url-typed or urlPolicy field', () => {
    const schema: IntegrationConfigSchema = {
      fields: [
        { key: 'apiKey', label: 'API key', type: 'secret' },
        { key: 'domain', label: 'Domain', type: 'select', options: ['a', 'b'] },
      ],
    };
    expect(findUrlFields(schema)).toEqual([]);
  });

  it('returns the one url-typed field for a schema with exactly one', () => {
    const schema: IntegrationConfigSchema = {
      fields: [
        { key: 'apiKey', label: 'API key', type: 'secret' },
        { key: 'baseUrl', label: 'Base URL', type: 'url' },
      ],
    };
    expect(findUrlFields(schema).map((f) => f.key)).toEqual(['baseUrl']);
  });

  it('returns every url-typed AND urlPolicy-marked field, in schema order, for a mixed schema', () => {
    const schema: IntegrationConfigSchema = {
      fields: [
        { key: 'first', label: 'First URL', type: 'url' },
        { key: 'apiKey', label: 'API key', type: 'secret' },
        { key: 'webhook', label: 'Webhook', type: 'secret', urlPolicy: true },
        { key: 'label', label: 'Label', type: 'text' },
        { key: 'second', label: 'Second URL', type: 'url' },
      ],
    };
    expect(findUrlFields(schema).map((f) => f.key)).toEqual(['first', 'webhook', 'second']);
  });

  // ── Grounded against the real production schemas ─────────────────────────
  it('finds AWS.configSchema’s "endpoint" field, and nothing else', () => {
    const adapter = new AwsIntegrationAdapter();
    expect(findUrlFields(adapter.configSchema).map((f) => f.key)).toEqual(['endpoint']);
  });

  it('finds Datadog.configSchema’s "apiBase" field, and nothing else', () => {
    const adapter = new DatadogIntegrationAdapter();
    expect(findUrlFields(adapter.configSchema).map((f) => f.key)).toEqual(['apiBase']);
  });

  it('finds the mock adapter’s "baseUrl" field, and nothing else', () => {
    const adapter = new MockIntegrationAdapter();
    expect(findUrlFields(adapter.configSchema).map((f) => f.key)).toEqual(['baseUrl']);
  });

  it('finds Teams’ "webhookUrl" field via urlPolicy even though it renders as type "secret" (S1)', () => {
    const adapter = new TeamsIntegrationAdapter();
    const field = adapter.configSchema.fields.find((f) => f.key === 'webhookUrl');
    expect(field?.type).toBe('secret');
    expect(findUrlFields(adapter.configSchema).map((f) => f.key)).toEqual(['webhookUrl']);
  });
});
