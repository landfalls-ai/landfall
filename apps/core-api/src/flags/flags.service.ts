// flags.service.ts — the one place core-api evaluates a feature flag at request
// time (pluggable-core T116, research R23). Wraps `OpenFeature.getClient()`
// with the tenant as targeting key and the tenant's plan in the evaluation
// context, so the bound provider (builtin by default) decides. Module-
// composition gates (`static register()`) keep using `validatedFlag()`: no DI
// exists when they run.
import { Injectable } from '@nestjs/common';
import { OpenFeature, type EvaluationContext } from '@openfeature/server-sdk';

export interface FlagEvaluationScope {
  tenantId: string;
  /** The tenant's current plan entitlements (`resolveEntitlements(...)` shape, or a `Plan` row's `featureFlags`). */
  plan?: { featureFlags?: unknown } | null;
}

@Injectable()
export class FlagsService {
  async isEnabled(key: string, scope: FlagEvaluationScope, defaultValue = false): Promise<boolean> {
    return OpenFeature.getClient().getBooleanValue(key, defaultValue, evaluationContext(scope));
  }
}

function evaluationContext(scope: FlagEvaluationScope): EvaluationContext {
  const raw = scope.plan?.featureFlags;
  const featureFlags = Array.isArray(raw)
    ? raw.filter((f): f is string => typeof f === 'string')
    : raw !== null && typeof raw === 'object'
      ? Object.entries(raw as Record<string, unknown>)
          .filter(([, v]) => Boolean(v))
          .map(([k]) => k)
      : [];
  return { targetingKey: scope.tenantId, plan: { featureFlags } };
}
