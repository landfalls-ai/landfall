// builtin-flag-provider.ts — the default OpenFeature provider (pluggable-core
// T116, research R23). Resolves a BOOLEAN flag from, in order:
//   1. the evaluation context's `plan.featureFlags` — the shape
//      `BillingService.listPlans()` / `resolveEntitlements()` produce
//      (`billing.service.ts:55`); the caller passes the plan into the context,
//      this provider never queries billing itself;
//   2. the same env booleans `validatedFlag()` reads, by the same semantics
//      (schema-validated, the exact string 'true'); `validatedFlag` itself stays
//      for the `static register()` gates that run before DI exists (R23);
//   3. the caller's default.
// String / number / object flags are not modelled by either source, so they
// resolve to the default with reason DEFAULT.
import { validatedFlag, type AppConfig, validate } from '@landfall/config';
import { resolveEntitlements } from '@landfall/entitlements';
import {
  StandardResolutionReasons,
  type EvaluationContext,
  type JsonValue,
  type Provider,
  type ProviderMetadata,
  type ResolutionDetails,
} from '@openfeature/server-sdk';

export const BUILTIN_FLAG_PROVIDER_NAME = 'landfall-builtin';

/** Enabled feature keys carried on the evaluation context under `plan`. */
export function planFeatureFlags(context: EvaluationContext): string[] {
  const plan = context['plan'];
  if (plan === null || typeof plan !== 'object' || Array.isArray(plan)) return [];
  return resolveEntitlements({ featureFlags: (plan as Record<string, unknown>)['featureFlags'] }).featureFlags;
}

function isSchemaKey(key: string): key is keyof AppConfig {
  // `validate()` returns every schema key, defaults included; a key it does not
  // yield is not a configured flag and must fall through to the default.
  return Object.prototype.hasOwnProperty.call(validate(process.env), key);
}

export class BuiltinFlagProvider implements Provider {
  readonly metadata: ProviderMetadata = { name: BUILTIN_FLAG_PROVIDER_NAME };
  readonly runsOn = 'server' as const;

  async resolveBooleanEvaluation(
    flagKey: string,
    defaultValue: boolean,
    context: EvaluationContext,
  ): Promise<ResolutionDetails<boolean>> {
    if (planFeatureFlags(context).includes(flagKey)) {
      return { value: true, reason: StandardResolutionReasons.TARGETING_MATCH, variant: 'plan' };
    }
    if (isSchemaKey(flagKey)) {
      return { value: validatedFlag(flagKey), reason: StandardResolutionReasons.STATIC, variant: 'env' };
    }
    return { value: defaultValue, reason: StandardResolutionReasons.DEFAULT };
  }

  async resolveStringEvaluation(_flagKey: string, defaultValue: string): Promise<ResolutionDetails<string>> {
    return { value: defaultValue, reason: StandardResolutionReasons.DEFAULT };
  }

  async resolveNumberEvaluation(_flagKey: string, defaultValue: number): Promise<ResolutionDetails<number>> {
    return { value: defaultValue, reason: StandardResolutionReasons.DEFAULT };
  }

  async resolveObjectEvaluation<T extends JsonValue>(_flagKey: string, defaultValue: T): Promise<ResolutionDetails<T>> {
    return { value: defaultValue, reason: StandardResolutionReasons.DEFAULT };
  }
}
