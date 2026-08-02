// no-env-credentials.spec.ts — feature 046, SC-002/SC-006/SC-013/SC-021.
//
// These are STATIC assertions over the source tree, and that is the point. Three
// of the four success criteria they cover say so explicitly:
//
//   SC-013 "Asserted statically: no integration or signals code path reads
//           AWS_ACCESS_KEY_ID … from the environment."
//   SC-021 "Asserted structurally, not by inspection of behaviour."
//   SC-006  "no reference to `config.demoAws` anywhere in the tree."
//
// A behavioural test can only show that the wrong thing did not happen on the
// path it exercised. A structural test shows there is no path.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const REPO_ROOT = resolve(__dirname, '../../../..');

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry.startsWith('.')) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (entry.endsWith('.ts') && !entry.endsWith('.spec.ts')) out.push(full);
  }
  return out;
}

function grep(dirs: string[], pattern: RegExp): Array<{ file: string; line: string }> {
  const hits: Array<{ file: string; line: string }> = [];
  for (const dir of dirs) {
    for (const file of sourceFiles(join(REPO_ROOT, dir))) {
      const text = readFileSync(file, 'utf8');
      for (const line of text.split('\n')) {
        // Skip comments — this file's own guarantees are documented in prose all
        // over the tree, and prose is not a code path.
        const trimmed = line.trim();
        if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) continue;
        if (pattern.test(line)) hits.push({ file: file.slice(REPO_ROOT.length + 1), line: trimmed });
      }
    }
  }
  return hits;
}

const TELEMETRY_DIRS = ['libs/signals/src', 'libs/integrations/src', 'apps/core-api/src/signals', 'apps/core-api/src/integrations'];

describe('SC-013 / FR-028 — no tenant integration credential comes from the environment', () => {
  it('no signals or integrations source reads an AWS or Datadog credential from process.env', () => {
    const hits = grep(TELEMETRY_DIRS, /process\.env\.(AWS_ACCESS_KEY_ID|AWS_SECRET_ACCESS_KEY|AWS_SESSION_TOKEN|DATADOG_API_KEY|DATADOG_APP_KEY)/);
    expect(hits).toEqual([]);
  });

  it('no signals or integrations source reads a credential env var by string lookup either', () => {
    const hits = grep(TELEMETRY_DIRS, /['"`](AWS_ACCESS_KEY_ID|AWS_SECRET_ACCESS_KEY|DATADOG_API_KEY|DATADOG_APP_KEY)['"`]/);
    expect(hits).toEqual([]);
  });
});

describe('SC-002 — no createPluginRegistry caller passes environment-derived credentials', () => {
  it('nothing in the tree builds a registry from AppConfigService.aws / .datadog', () => {
    const hits = grep(
      ['libs', 'apps'],
      /createPluginRegistry\s*\(\s*\{?\s*(aws|datadog)\s*:\s*(config|this\.config)\./,
    );
    expect(hits).toEqual([]);
  });

  it('`AppConfigService.datadog` no longer exists to be read (FR-009/FR-028)', () => {
    // Asserted at the DEFINITION, not by grepping for `.datadog` — the signals
    // proxy legitimately reads `config.datadog` off its OWN parameter object,
    // which is a per-tenant credential set, not the process-wide one. What must
    // not exist is the global getter.
    const appConfig = readFileSync(join(REPO_ROOT, 'libs/config/src/app-config.service.ts'), 'utf8');
    expect(appConfig).not.toMatch(/get datadog\(\)/);

    const schema = readFileSync(join(REPO_ROOT, 'libs/config/src/config.schema.ts'), 'utf8');
    for (const key of ['DATADOG_API_BASE:', 'DATADOG_API_KEY:', 'DATADOG_APP_KEY:']) {
      expect(schema).not.toContain(key);
    }
  });
});

describe('SC-006 / FR-016 — the superseded parallel mechanism is absent', () => {
  it('there is no reference to config.demoAws anywhere in the tree', () => {
    expect(grep(['libs', 'apps'], /\bdemoAws\b/)).toEqual([]);
  });

  it('there is no DEMO_PLUGIN_REGISTRY', () => {
    expect(grep(['libs', 'apps'], /DEMO_PLUGIN_REGISTRY/)).toEqual([]);
  });

  it('there is no isSynthetic parameter threaded through any read path', () => {
    expect(grep(['libs', 'apps'], /\bisSynthetic\b/)).toEqual([]);
  });
});

describe('SC-021 — the sandbox has no credential, no database and no cloud egress, asserted STRUCTURALLY', () => {
  const SANDBOX = ['apps/sandbox-worker/src'];

  it('imports no AWS or Datadog SDK — there is no route from this process to a cloud provider', () => {
    expect(grep(SANDBOX, /from\s+['"]@(aws-sdk|datadog)\//)).toEqual([]);
  });

  it('imports no PluginRegistry and never builds one — the third global construction site is gone', () => {
    expect(grep(SANDBOX, /PluginRegistry|createPluginRegistry|@landfall\/signals/)).toEqual([]);
  });

  it('has no database access', () => {
    expect(grep(SANDBOX, /PrismaService|@landfall\/persistence|withTenant/)).toEqual([]);
  });

  it('has no secret-store access', () => {
    expect(grep(SANDBOX, /SecretsBackend|secretRef|SecretsManager/)).toEqual([]);
  });

  it('reads no credential from its own environment', () => {
    expect(grep(SANDBOX, /process\.env\.(AWS_|DATADOG_|DATABASE_)/)).toEqual([]);
  });
});
