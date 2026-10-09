// runtime-closure.test.mjs: the 2026-09-29 Beacon outage guard.
//
// core-api's runtime image pins zod v3 at its root (#2199: its own @modelcontextprotocol/sdk and
// zod-to-openapi need it), while this engine and the Strands SDK it builds every tool with need
// zod v4 (`z.toJSONSchema`). The image used to copy this package's raw source, whose pnpm symlinks
// dangle outside the workspace, so the engine fell through to the root's zod v3 and every Beacon
// run and chat reply failed with "z.toJSONSchema is not a function". The workspace never showed
// it: here every package resolves its own zod.
//
// These tests rebuild the production layout without Docker: the engine installed the way the
// Dockerfile installs it (`pnpm deploy`), under a root whose `zod` is v3, then the same check the
// image build runs (deploy/docker/verify-diagnosis-engine.mjs). A negative control proves the
// check fails on the old layout.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const VERIFY = join(REPO, 'deploy/docker/verify-diagnosis-engine.mjs');
const DOCKERFILE = join(REPO, 'deploy/docker/core-api.Dockerfile');
const { verifyDiagnosisEngine } = await import(VERIFY);

/** The zod v3 core-api itself resolves: what the runtime image's root node_modules holds. */
function coreApiZodDir() {
  const dir = dirname(createRequire(join(REPO, 'apps/core-api/package.json')).resolve('zod/package.json'));
  const { version } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  assert.equal(version.split('.')[0], '3', `test premise: core-api pins zod v3 (#2199), got ${version}`);
  return dir;
}

/** A runtime root like the image's /app: node_modules/zod is core-api's zod v3. */
function hostileRoot(t) {
  const root = mkdtempSync(join(tmpdir(), 'lf-engine-runtime-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'node_modules/@landfall'), { recursive: true });
  symlinkSync(coreApiZodDir(), join(root, 'node_modules/zod'), 'dir');
  return root;
}

/** Runs the image-build check the way the Dockerfile does: `node verify-diagnosis-engine.mjs` in the root. */
function runVerify(root) {
  return spawnSync(process.execPath, [VERIFY, root], { cwd: root, encoding: 'utf8' });
}

test('from core-api\'s own resolution scope, the engine and Strands both get zod v4 and answer a chat turn', async () => {
  const { scopes, text } = await verifyDiagnosisEngine(join(REPO, 'apps/core-api'));
  assert.equal(scopes['@landfall/diagnosis-agent'].hasToJSONSchema, true);
  assert.equal(scopes['@strands-agents/sdk'].hasToJSONSchema, true);
  assert.ok(text.length > 0);
});

test('installed with pnpm deploy, as the image does, the engine answers under a root whose zod is v3', { timeout: 300_000 }, (t) => {
  const root = hostileRoot(t);
  const deployed = spawnSync(
    'pnpm',
    ['--filter', '@landfall/diagnosis-agent', 'deploy', '--prod', '--legacy', '--frozen-lockfile', '--prefer-offline', join(root, 'node_modules/@landfall/diagnosis-agent')],
    { cwd: REPO, encoding: 'utf8' },
  );
  assert.equal(deployed.status, 0, `pnpm deploy failed:\n${deployed.stdout}\n${deployed.stderr}`);

  const run = runVerify(root);
  assert.equal(run.status, 0, `verify failed:\n${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /diagnosis engine OK/);
  assert.match(run.stdout, /@strands-agents\/sdk -> zod 4\./);
});

test('negative control: the raw source copy the image used to make falls through to the root zod v3 and fails', (t) => {
  const root = hostileRoot(t);
  // Exactly what `COPY --from=builder /app/libs/diagnosis-agent` produced: the package with its
  // workspace-relative pnpm symlinks, which point nowhere once the package is moved.
  cpSync(join(REPO, 'libs/diagnosis-agent'), join(root, 'node_modules/@landfall/diagnosis-agent'), {
    recursive: true,
    verbatimSymlinks: true,
  });

  const run = runVerify(root);
  assert.notEqual(run.status, 0, 'the check must reject an engine that resolves zod v3');
  assert.match(run.stderr, /@landfall\/diagnosis-agent resolves zod 3\.\d+\.\d+, which has no toJSONSchema/);
});

test('the core-api image installs the engine with its own closure and runs the check at build time', () => {
  const dockerfile = readFileSync(DOCKERFILE, 'utf8');
  assert.match(dockerfile, /pnpm --filter @landfall\/diagnosis-agent deploy --prod --legacy --frozen-lockfile (\S+)/);
  const target = dockerfile.match(/deploy --prod --legacy --frozen-lockfile (\S+)/)[1];
  assert.ok(
    dockerfile.includes(`COPY --from=builder ${target} ./node_modules/@landfall/diagnosis-agent`),
    'the runtime stage must copy the pnpm deploy output, not the raw libs/diagnosis-agent source',
  );
  assert.doesNotMatch(dockerfile, /COPY --from=builder \/app\/libs\/diagnosis-agent /);
  assert.match(dockerfile, /RUN node verify-diagnosis-engine\.mjs/);
});
