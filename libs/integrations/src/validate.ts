// validate.ts — config validation + secret partitioning for the wizard (feature 018a).

import type { ConfigField, IntegrationConfigSchema, IntegrationConfigValues } from './types';

export interface ValidationResult {
  ok: boolean;
  missing: string[]; // required fields not provided
}

/** All `required` fields must be present + non-empty; unknown keys are ignored (forward-compatible). */
export function validateConfig(schema: IntegrationConfigSchema, values: IntegrationConfigValues): ValidationResult {
  const missing = schema.fields
    .filter((f) => f.required)
    .filter((f) => {
      const v = values[f.key];
      return v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
    })
    .map((f) => f.key);
  return { ok: missing.length === 0, missing };
}

/**
 * Split provided config into secret vs non-secret by the schema, so the caller can
 * route secrets to the vault and keep non-secrets in plain config. Keys not in the
 * schema are treated as non-secret.
 */
export function partitionSecrets(schema: IntegrationConfigSchema, values: IntegrationConfigValues): {
  secrets: IntegrationConfigValues;
  nonSecrets: IntegrationConfigValues;
} {
  const secretKeys = new Set(schema.fields.filter((f) => f.type === 'secret').map((f) => f.key));
  const secrets: IntegrationConfigValues = {};
  const nonSecrets: IntegrationConfigValues = {};
  for (const [k, v] of Object.entries(values)) {
    if (secretKeys.has(k)) secrets[k] = v;
    else nonSecrets[k] = v;
  }
  return { secrets, nonSecrets };
}

/**
 * specs/106-url-ssrf-boundary (FR-*, data-model.md, senior design review S1):
 * every field the address/scheme SSRF check must cover — `type === 'url'`
 * (the common case, driving the wizard's URL input) PLUS any field explicitly
 * marked `urlPolicy: true` regardless of render type (S1: a credential-shaped
 * webhook URL declared `type: 'secret'` so it is never echoed to the client,
 * but still an admin-supplied network destination). Schema order is
 * preserved; a schema with no such field returns `[]`.
 */
export function findUrlFields(schema: IntegrationConfigSchema): ConfigField[] {
  return schema.fields.filter((f) => f.type === 'url' || f.urlPolicy === true);
}
