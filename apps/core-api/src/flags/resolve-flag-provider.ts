// resolve-flag-provider.ts — the FEATURE_FLAGS_PROVIDER selector's resolver
// (pluggable-core T116, research R23): a plain function, unit-testable without
// the DI graph. `builtin` (the default) is the plan + env provider; `flagd` is
// the evaluation hook — recognised, checked for its FLAGD_HOST companion, and
// then refused because `@openfeature/flagd-provider` is not installed in this
// release (fail closed, never a silent fallback to builtin). Anything else
// throws naming the variable and its accepted values.
import type { AppConfigService } from '@landfall/config';
import type { Provider } from '@openfeature/server-sdk';
import { BuiltinFlagProvider } from './builtin-flag-provider';

export const FEATURE_FLAGS_PROVIDER_VALUES = ['builtin', 'flagd'] as const;
export const FLAGD_PROVIDER_PACKAGE = '@openfeature/flagd-provider';

export function resolveFlagProvider(config: Pick<AppConfigService, 'featureFlags'>): Provider {
  const { provider, flagdHost, flagdPort } = config.featureFlags;
  const selected: string = provider;
  switch (selected) {
    case 'builtin':
      return new BuiltinFlagProvider();
    case 'flagd': {
      if (flagdHost.trim() === '') {
        throw new Error('FEATURE_FLAGS_PROVIDER=flagd requires FLAGD_HOST to be set (the flagd host to evaluate against)');
      }
      throw new Error(
        `FEATURE_FLAGS_PROVIDER=flagd is recognized but not installed in this release: ${FLAGD_PROVIDER_PACKAGE} is not a dependency of core-api (would connect to ${flagdHost}:${flagdPort}); install it and wire this arm before selecting it`,
      );
    }
    default:
      throw new Error(
        `FEATURE_FLAGS_PROVIDER=${JSON.stringify(selected)} is not a supported feature-flag provider; accepted values: ${FEATURE_FLAGS_PROVIDER_VALUES.join(', ')}`,
      );
  }
}
