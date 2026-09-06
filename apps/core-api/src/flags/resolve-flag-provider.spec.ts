// resolve-flag-provider.spec.ts — the FEATURE_FLAGS_PROVIDER selector's three
// outcomes (pluggable-core T117, research R23): builtin, flagd (recognised,
// companion-checked, then refused as not installed), and an unknown value that
// must fail closed naming the variable and its accepted values.
import type { AppConfigService } from '@landfall/config';
import { BuiltinFlagProvider } from './builtin-flag-provider';
import { resolveFlagProvider } from './resolve-flag-provider';

const config = (provider: string, flagdHost = '', flagdPort = 8013) =>
  ({ featureFlags: { provider, flagdHost, flagdPort } }) as unknown as Pick<AppConfigService, 'featureFlags'>;

describe('resolveFlagProvider', () => {
  it('builtin: the plan + env provider', () => {
    const provider = resolveFlagProvider(config('builtin'));
    expect(provider).toBeInstanceOf(BuiltinFlagProvider);
    expect(provider.metadata.name).toBe('landfall-builtin');
  });

  it('flagd without FLAGD_HOST: throws naming both variables', () => {
    expect(() => resolveFlagProvider(config('flagd'))).toThrow(/FEATURE_FLAGS_PROVIDER=flagd.*FLAGD_HOST/);
  });

  it('flagd with a host: recognised but refused because the provider package is not installed', () => {
    expect(() => resolveFlagProvider(config('flagd', 'flagd.internal'))).toThrow(
      /recognized but not installed in this release.*@openfeature\/flagd-provider/,
    );
  });

  it('unknown value: throws naming FEATURE_FLAGS_PROVIDER and the accepted values, never falls back', () => {
    expect(() => resolveFlagProvider(config('launchdarkly'))).toThrow(/FEATURE_FLAGS_PROVIDER="launchdarkly".*builtin, flagd/);
  });
});
