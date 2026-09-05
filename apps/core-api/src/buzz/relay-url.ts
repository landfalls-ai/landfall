// relay-url.ts — the one place the dev relay override is read (feature
// 20260905-104436-buzz-acp-integration; PR #2185 review).
//
// Local development may point the real Buzz adapter, the signals plugin and the
// connection service at the MockServer relay from `pnpm dev:up` with
// `BUZZ_RELAY_URL_OVERRIDE`. Three copies of that rule drifted within one PR (one
// read `process.env.NODE_ENV` directly), which is the same class of bug CLAUDE.md
// records for `DEPLOY_ENV` vs `NODE_ENV`, so the rule lives here and takes the
// runtime mode from `AppConfigService.nodeEnv`, never from the environment.
export interface RelayUrlEnv {
  /** `AppConfigService.nodeEnv`; the override is honoured only when it is not `production`. */
  nodeEnv: string | undefined;
  /** Test seam; defaults to the process environment's `BUZZ_RELAY_URL_OVERRIDE`. */
  override?: string | undefined;
}

export function effectiveRelayUrl(configured: string, env: RelayUrlEnv): string {
  const override = env.override ?? process.env.BUZZ_RELAY_URL_OVERRIDE;
  if (override && env.nodeEnv !== 'production') return override.replace(/\/+$/, '');
  return configured;
}
