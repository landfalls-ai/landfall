// credentials.test.ts — the harness signs each person's `landfall` CLI in by
// writing the file `landfall login` writes (local-harness/terminal/
// credentials.ts). The format is the Go CLI's, so it is checked against the
// Go CLI where one is at hand:
//   - the Credentials struct's JSON tags in internal/auth/credentials.go
//     (LANDFALL_CLI_SRC, else the external/landfall-cli submodule);
//   - the instance the real binary resolves for the same environment
//     (`landfall instance`, LANDFALL_BIN).
// Each of those is skipped, saying so, when it is not available.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { cliCredentials, cliInstanceFor, jwtExpiryMs, writeCliCredentials } from '../../local-harness/terminal/credentials';

const LOCAL = { LANDFALL_BASE_URL: 'http://localhost:3013' };
const LOCAL_WEB = { LANDFALL_BASE_URL: 'http://localhost:3013/', LANDFALL_WEB_URL: 'http://localhost:5173' };

function jwt(claims: Record<string, unknown>): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(claims)}.sig`;
}

test('the instance is what the CLI resolves for LANDFALL_BASE_URL alone', () => {
  assert.deepEqual(cliInstanceFor(LOCAL), {
    name: 'local',
    web: 'https://app.landfalls.ai',
    api: 'http://localhost:3013',
    docs: 'https://docs.landfalls.ai',
    source: 'env:LANDFALL_BASE_URL',
  });
});

test('both per-endpoint variables: both overridden, trailing slash dropped, named local', () => {
  assert.deepEqual(cliInstanceFor(LOCAL_WEB), {
    name: 'local',
    web: 'http://localhost:5173',
    api: 'http://localhost:3013',
    docs: 'https://docs.landfalls.ai',
    source: 'env:LANDFALL_WEB_URL+LANDFALL_BASE_URL',
  });
  assert.equal(cliInstanceFor({}).name, 'hosted');
});

test('the file: snake_case keys in the Go order, expires_at in ms from the JWT, owner-only', () => {
  const exp = 1_791_470_000;
  const token = jwt({ sub: 'u-alice', exp });
  assert.equal(jwtExpiryMs(token), exp * 1000);
  assert.equal(jwtExpiryMs('not-a-jwt'), null);

  const dir = mkdtempSync(join(tmpdir(), 'lf-cred-'));
  const path = writeCliCredentials(dir, token, 'collab-harness', LOCAL);
  assert.equal(path, join(dir, 'landfall', 'credentials.json'));
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(statSync(join(dir, 'landfall')).mode & 0o777, 0o700);
  const body = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  assert.deepEqual(Object.keys(body), ['access_token', 'instance', 'refresh_token', 'expires_at', 'org_slug', 'iss']);
  assert.equal(body['access_token'], token);
  assert.equal(body['expires_at'], exp * 1000);
  assert.equal(body['org_slug'], 'collab-harness');
  assert.equal(body['iss'], 'landfall-core');
  assert.equal(body['refresh_token'], null);
  assert.deepEqual(body['instance'], cliInstanceFor(LOCAL));

  // A token that is not a JWT expires just under an hour from now, as the CLI's own fallback.
  const opaque = cliCredentials('opaque', 'collab-harness', LOCAL, 1_000);
  assert.equal(opaque['expires_at'], 1_000 + 3_540_000);
});

test("the keys are the Go Credentials struct's JSON tags", (t) => {
  const roots = [process.env.LANDFALL_CLI_SRC, resolve(__dirname, '../../../../external/landfall-cli')].filter(Boolean) as string[];
  const src = roots.map((r) => join(r, 'internal', 'auth', 'credentials.go')).find((p) => existsSync(p));
  if (!src) {
    t.skip('no landfall-cli source (set LANDFALL_CLI_SRC, or init the external/landfall-cli submodule)');
    return;
  }
  const go = readFileSync(src, 'utf8');
  const struct = /type Credentials struct \{([\s\S]*?)\n\}/.exec(go)?.[1] ?? '';
  const tags = [...struct.matchAll(/json:"([^",]+)/g)].map((m) => m[1]);
  assert.deepEqual(tags, ['access_token', 'instance', 'refresh_token', 'expires_at', 'org_slug', 'iss']);
  const inst = readFileSync(join(src, '..', '..', 'instance', 'instance.go'), 'utf8');
  const instStruct = /type Instance struct \{([\s\S]*?)\n\}/.exec(inst)?.[1] ?? '';
  assert.deepEqual([...instStruct.matchAll(/json:"([^",]+)/g)].map((m) => m[1]), ['name', 'web', 'api', 'docs', 'source']);
});

test('the real binary resolves the same instance for the same environment', (t) => {
  const bin = process.env.LANDFALL_BIN;
  if (!bin || !existsSync(bin)) {
    t.skip('no landfall binary (set LANDFALL_BIN)');
    return;
  }
  const cases: Array<Record<string, string>> = [LOCAL, LOCAL_WEB];
  for (const vars of cases) {
    const childEnv: Record<string, string> = { PATH: process.env.PATH ?? '', HOME: mkdtempSync(join(tmpdir(), 'lf-home-')), XDG_CONFIG_HOME: mkdtempSync(join(tmpdir(), 'lf-cfg-')), ...vars };
    const run = spawnSync(bin, ['instance'], { env: childEnv, encoding: 'utf8' });
    const out: string = `${run.stdout}${run.stderr}`;
    const field = (name: string): string | undefined => new RegExp(`${name}:\\s+(\\S+)`).exec(out)?.[1];
    const want = cliInstanceFor(vars);
    assert.equal(field('web'), want.web, out);
    assert.equal(field('api'), want.api, out);
    assert.equal(field('docs'), want.docs, out);
    assert.equal(field('from'), want.source, out);
  }
});

test('a desktop seat: link written, server landfall-desktop enabled, CLI signed in, nothing joined', async () => {
  const { prepareDesktop, isDesktopAgent, waitForDesktopAgent, DESKTOP_MCP_SERVER } = await import('../../local-harness/terminal/desktop');
  const home = mkdtempSync(join(tmpdir(), 'lf-desk-'));
  const was = process.env.HOME;
  process.env.HOME = home;
  try {
    const token = jwt({ sub: 'u-bob', exp: 1_791_470_000 });
    const seat = prepareDesktop({ who: 'bob', link: 'http://localhost:5173/j/abc', landfallBin: '/bin/landfall', coreApiBase: 'http://localhost:3013', webBase: 'http://localhost:5173', accessToken: token, orgSlug: 'collab-harness' });
    assert.equal(seat.folder, join(home, 'lf-live', 'bob', 'checkout-service'));
    assert.equal(readFileSync(join(home, 'lf-live', 'bob', 'link.txt'), 'utf8'), 'http://localhost:5173/j/abc\n');
    const mcp = JSON.parse(readFileSync(seat.mcpJson, 'utf8')) as { mcpServers: Record<string, { command: string; args: string[]; env: Record<string, string> }> };
    assert.deepEqual(Object.keys(mcp.mcpServers), [DESKTOP_MCP_SERVER]);
    assert.equal(DESKTOP_MCP_SERVER, 'landfall-desktop');
    assert.deepEqual(mcp.mcpServers['landfall-desktop'].args, ['serve']);
    assert.equal(mcp.mcpServers['landfall-desktop'].env['XDG_CONFIG_HOME'], join(home, 'lf-live', 'bob', 'config'));
    assert.deepEqual(JSON.parse(readFileSync(join(seat.folder, '.claude', 'settings.local.json'), 'utf8')), { enableAllProjectMcpServers: true, enabledMcpjsonServers: ['landfall-desktop'] });
    assert.equal(seat.credentials, join(home, 'lf-live', 'bob', 'config', 'landfall', 'credentials.json'));
    const cred = JSON.parse(readFileSync(seat.credentials, 'utf8')) as { access_token: string; org_slug: string; instance: { api: string; web: string } };
    assert.equal(cred.access_token, token);
    assert.equal(cred.org_slug, 'collab-harness');
    assert.deepEqual([cred.instance.api, cred.instance.web], ['http://localhost:3013', 'http://localhost:5173']);
    assert.equal(seat.joinedAt, null);

    // Presence: bob's agent by its label, or an agent row under bob; never his web seat or a teammate.
    assert.ok(isDesktopAgent({ edgeAgentLabel: 'bob-claude-desktop', kind: 'agent', status: 'active' }, seat));
    assert.ok(isDesktopAgent({ humanActorId: 'u-bob', agentInstanceId: 'i-9', kind: 'agent' }, seat, 'u-bob'));
    assert.ok(!isDesktopAgent({ humanActorId: 'u-bob', agentInstanceId: 'web:u-bob:t1', kind: 'member' }, seat, 'u-bob'));
    assert.ok(!isDesktopAgent({ edgeAgentLabel: 'alice-claude-code', kind: 'agent' }, seat, 'u-bob'));
    assert.ok(!isDesktopAgent({ edgeAgentLabel: 'bob-claude-desktop', kind: 'agent', status: 'left' }, seat));

    let reads = 0;
    const at = await waitForDesktopAgent(seat, async () => (++reads < 3 ? [] : [{ edgeAgentLabel: 'bob-claude-desktop', kind: 'agent' }]), { timeoutMs: 2_000, everyMs: 5 });
    assert.ok(at !== null && seat.joinedAt === at);
    const never = await waitForDesktopAgent({ ...seat, joinedAt: null }, async () => [], { timeoutMs: 30, everyMs: 5 });
    assert.equal(never, null);
  } finally {
    process.env.HOME = was;
  }
});
