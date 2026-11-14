#!/usr/bin/env ts-node
/**
 * apply-integration-preset — connect an organization to a service from a preset file.
 *
 * A preset is data, not code: a JSON file naming connections of Landfall's GENERIC
 * integrations (`mcp-server`, `remote-source`, …) with `${VAR}` placeholders for addresses
 * and secrets. This script fills the placeholders from the environment (or an env file) and
 * makes each connection through the public API, exactly as an administrator would in
 * Settings → Integrations: `POST /o/:slug/integrations/:integration/connections`, which
 * verifies the credentials against the service before anything is stored. Nothing here knows
 * any particular service; the presets under `plugins/` do.
 *
 * Re-running is safe: a connection id that exists is updated in place (verified again).
 *
 * Usage (from the repo root):
 *
 *   LANDFALL_TOKEN=lf_key_… pnpm exec ts-node tools/apply-integration-preset.ts \
 *     --preset plugins/clickland/preset.json --org acme \
 *     [--env-file plugins/clickland/.env.local] [--api http://localhost:3001] [--dry-run]
 *
 * LANDFALL_TOKEN is an organization administrator's API key (Settings → API keys) or a
 * session token. A connection marked `"optional": true` that cannot be made (a placeholder
 * with no value, or the service refusing verification) is reported and skipped; any other
 * failure stops the run with exit code 1. Secret values are never printed.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
// The lib file itself, not the package barrel (which loads every adapter and its SDKs).
import { applyPreset, parseEnvFile, parsePreset } from '../libs/integrations/src/integration-preset';

function arg(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
}

async function main(argv: string[]): Promise<number> {
  const presetPath = arg(argv, 'preset');
  const org = arg(argv, 'org');
  if (!presetPath || !org) {
    console.error('usage: apply-integration-preset --preset <file.json> --org <slug> [--env-file <file>] [--api <url>] [--dry-run]');
    return 2;
  }
  const envFile = arg(argv, 'env-file');
  const env: Record<string, string | undefined> = {
    ...(envFile ? parseEnvFile(readFileSync(resolve(envFile), 'utf8')) : {}),
    ...process.env,
  };
  const token = env['LANDFALL_TOKEN'];
  const dryRun = argv.includes('--dry-run');
  if (!token && !dryRun) {
    console.error('LANDFALL_TOKEN is not set: an organization administrator API key (lf_key_…) or session token');
    return 2;
  }
  const preset = parsePreset(JSON.parse(readFileSync(resolve(presetPath), 'utf8')));
  const apiBase = arg(argv, 'api') ?? env['LANDFALL_API_URL'] ?? 'http://localhost:3001';
  console.log(`preset ${preset.name} → ${org} at ${apiBase}${dryRun ? ' (dry run)' : ''}`);
  const outcomes = await applyPreset({ preset, org, apiBase, token: token ?? '', env, dryRun });
  return outcomes.some((o) => o.status === 'failed') ? 1 : 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e: unknown) => {
      console.error(e instanceof Error ? e.message : String(e));
      process.exit(1);
    },
  );
}
