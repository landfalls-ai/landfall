// terminal/credentials.ts — sign a harness person's `landfall` CLI in.
//
// A person at a keyboard runs `landfall login` once; the harness has no
// browser to hand a session back through, but it already holds each person's
// own session token (collab/fleet.ts). So it writes the file `landfall login`
// would have written, in that person's own XDG config home, and their CLI acts
// as them: `landfall vote` (the mod's key 5) records the vote as the person,
// and `/wall` reads query-backed widgets through the person's own session.
// Without it the live run's key-5 vote was refused with "Sign in to vote as
// yourself: run landfall login."
//
// THE FILE FORMAT IS THE GO CLI'S, NOT OURS (landfall-cli
// internal/auth/credentials.go, `Credentials`): snake_case keys,
// `expires_at` in MILLISECONDS, `org_slug`, `iss`, and `instance`
// {name, web, api, docs, source} recording which Landfall minted the token.
// The instance is what the CLI itself resolves for the same environment
// (internal/instance Resolve): with LANDFALL_BASE_URL (and LANDFALL_WEB_URL)
// set and nothing nominated, the hosted addresses with those overridden, named
// "local". A mismatch there makes the CLI refuse the token for a join, so it
// is computed the same way rather than guessed.
//
// No refresh token: the harness's session cannot be refreshed through the
// CLI's own route, so the file expires with the token (its JWT `exp`). A run
// is far shorter than that.
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** internal/instance.Hosted. */
const HOSTED = { web: 'https://app.landfalls.ai', api: 'https://api.landfalls.ai', docs: 'https://docs.landfalls.ai' } as const;

/** Just under an hour: the CLI's own fallback when no expiry is known. */
const DEFAULT_LIFETIME_MS = 3_540_000;

export interface CliInstance {
  name: string;
  web: string;
  api: string;
  docs: string;
  source: string;
}

/** The environment the CLI resolves its instance from. */
export interface CliInstanceEnv {
  LANDFALL_URL?: string;
  LANDFALL_WEB_URL?: string;
  LANDFALL_BASE_URL?: string;
}

/** internal/instance.ParseAddress, for the addresses a harness uses. */
function address(value: string): string {
  return new URL(value.trim()).toString().replace(/\/+$/, '');
}

/** internal/instance.Resolve for a fresh config home (nothing persisted). */
export function cliInstanceFor(env: CliInstanceEnv): CliInstance {
  let inst: CliInstance = { name: 'hosted', ...HOSTED, source: 'default' };
  if (env.LANDFALL_URL) {
    const a = address(env.LANDFALL_URL);
    inst = { name: 'custom', web: a, api: a, docs: HOSTED.docs, source: 'env:LANDFALL_URL' };
  }
  const overrides: string[] = [];
  if (env.LANDFALL_WEB_URL) {
    inst.web = address(env.LANDFALL_WEB_URL);
    overrides.push('LANDFALL_WEB_URL');
  }
  if (env.LANDFALL_BASE_URL) {
    inst.api = address(env.LANDFALL_BASE_URL);
    overrides.push('LANDFALL_BASE_URL');
  }
  if (overrides.length > 0) {
    inst.name = 'local';
    inst.source = `env:${overrides.join('+')}`;
  }
  return inst;
}

/** A JWT's `exp` in milliseconds, or null when the token is not a JWT. */
export function jwtExpiryMs(token: string): number | null {
  const part = token.split('.')[1];
  if (!part) return null;
  try {
    const claims = JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')) as { exp?: unknown };
    return typeof claims.exp === 'number' && Number.isFinite(claims.exp) ? claims.exp * 1000 : null;
  } catch {
    return null;
  }
}

/** The credentials.json body, keys in the Go struct's order. */
export function cliCredentials(accessToken: string, orgSlug: string, env: CliInstanceEnv, nowMs = Date.now()): Record<string, unknown> {
  return {
    access_token: accessToken,
    instance: cliInstanceFor(env),
    refresh_token: null,
    expires_at: jwtExpiryMs(accessToken) ?? nowMs + DEFAULT_LIFETIME_MS,
    org_slug: orgSlug,
    iss: 'landfall-core',
  };
}

/** Write `<configHome>/landfall/credentials.json` (0600, its directory 0700),
 * as `landfall login` does. Returns the file's path. */
export function writeCliCredentials(configHome: string, accessToken: string, orgSlug: string, env: CliInstanceEnv): string {
  const dir = join(configHome, 'landfall');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, 'credentials.json');
  writeFileSync(path, `${JSON.stringify(cliCredentials(accessToken, orgSlug, env), null, 2)}`, { mode: 0o600 });
  chmodSync(path, 0o600);
  return path;
}
