// bootstrap.ts — preflight + one-time setup for the local investigation harness
// (feature 119, T009-T012). Reuses @landfall/simulation's existing
// TelemetrySimulator/HttpTriggerGateway/ScenarioRunner (the exact mechanism
// libs/simulation/src/cli.ts already drives — research.md R1/R2) rather than
// reimplementing trigger-firing; this file's own job is everything upstream of
// that: a throwaway org+session, the org's AWS-to-LocalStack connection, the
// ingest token, and the runtime-config preflight (research.md R9).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { acquireLock } from './lock';
import { resolveModelProviderName } from '@landfall/config';

// Note: libs/diagnosis-agent/package.json declares "type": "module" (its
// existing .mjs scripts), but this local-harness/ subtree carries its own
// package.json override (`{"type":"commonjs"}`) — Node resolves "type" from
// the nearest package.json up the tree, so plain CJS `require`/`__dirname`
// are available here without an ESM-specific shim.

const CORE_API_BASE_URL = process.env.CORE_API_BASE_URL ?? 'http://localhost:3001';
const HARNESS_EMAIL = 'local-harness@landfall.local';
const HARNESS_PASSWORD = 'local-harness-throwaway-password-2026';
const HARNESS_ORG_SLUG = 'local-investigation-harness';
const HARNESS_ORG_NAME = 'Local Investigation Harness';

const SESSION_PATH = join(__dirname, '.runs', 'session.json');

/** 20260906-204144-data-source-sdk (T070): what `--with-fake-source` turns on. */
export interface BootstrapOptions {
  /** Also configure the org's `fake` connection (requires core-api under LANDFALL_FAKE_SOURCE=1). */
  withFakeSource?: boolean;
}

export interface Session {
  accessToken: string;
  orgSlug: string;
  ingestToken: string;
}

interface CachedSession {
  accessToken: string;
  orgSlug: string;
  ingestToken: string;
}

async function api(
  path: string,
  init: { method?: string; body?: unknown; token?: string } = {},
): Promise<Response> {
  const res = await fetch(`${CORE_API_BASE_URL}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  return res;
}

function loadCachedSession(): CachedSession | null {
  if (!existsSync(SESSION_PATH)) return null;
  try {
    return JSON.parse(readFileSync(SESSION_PATH, 'utf8')) as CachedSession;
  } catch {
    return null;
  }
}

function saveCachedSession(session: CachedSession): void {
  mkdirSync(join(__dirname, '.runs'), { recursive: true });
  writeFileSync(SESSION_PATH, JSON.stringify(session, null, 2), 'utf8');
}

/** Fail-fast preflight check (FR-016): core-api is up. */
export async function checkCoreApiHealth(): Promise<void> {
  let res: Response;
  try {
    res = await api('/health/ready');
  } catch (err) {
    throw new Error(
      `core-api is not reachable at ${CORE_API_BASE_URL} — is \`pnpm nx serve core-api\` running? (${String(err)})`,
    );
  }
  if (!res.ok) {
    throw new Error(`core-api health check failed: ${res.status} ${await res.text()}`);
  }
}

/** Fail-fast preflight check (FR-016): local Ollama is reachable. */
export async function checkOllamaReachable(): Promise<void> {
  const baseUrl = process.env.OLLAMA_BASE_URL ?? 'http://localhost:11434/v1';
  const versionUrl = baseUrl.replace(/\/v1\/?$/, '/api/version');
  try {
    const res = await fetch(versionUrl);
    if (!res.ok) throw new Error(`unexpected status ${res.status}`);
  } catch (err) {
    throw new Error(`Ollama is not reachable at ${versionUrl} — is \`ollama serve\` running? (${String(err)})`);
  }
}

/**
 * Fail-fast preflight check (FR-016, FR-004, research.md R9(1)/(3), `/speckit-analyze`
 * finding U1): reads the repo-root `.env` — the same file core-api's own
 * `AppConfigService`/`config.schema.ts` reads via dotenv — and asserts the three
 * settings this harness depends on are actually correct there, not merely that
 * core-api is running. This is a best-effort, file-based check (the harness has no
 * live introspection endpoint into core-api's resolved config, and adding one is
 * out of scope — no new mechanism, research.md R1); a value overridden only in
 * core-api's actual process environment (not `.env`) would not be caught here.
 */
export function checkLocalEnvConfig(): void {
  const envPath = join(__dirname, '..', '..', '..', '.env');
  if (!existsSync(envPath)) {
    throw new Error(`no .env found at ${envPath} — this harness reads the same file core-api's config does`);
  }
  const env = readFileSync(envPath, 'utf8');
  const get = (key: string): string | undefined => env.match(new RegExp(`^${key}=(.*)$`, 'm'))?.[1]?.trim();

  const dataSource = get('DIAGNOSIS_DATA_SOURCE');
  if (dataSource && dataSource !== 'live') {
    throw new Error(
      `DIAGNOSIS_DATA_SOURCE=${dataSource} in .env — must be "live" (or unset with core-api's own default overridden) or every scenario will silently answer from a canned fixture regardless of which one ran (research.md R9(1))`,
    );
  }
  if (!dataSource) {
    throw new Error(
      'DIAGNOSIS_DATA_SOURCE is not set in .env — it defaults to "scenario" (canned fixture data), not "live"; set DIAGNOSIS_DATA_SOURCE=live (research.md R9(1))',
    );
  }

  const timeoutMs = Number(get('DIAGNOSIS_RUN_TIMEOUT_MS') ?? '120000');
  if (timeoutMs < 600_000) {
    throw new Error(
      `DIAGNOSIS_RUN_TIMEOUT_MS=${timeoutMs} in .env — must be >=600000 (10 min) for a local model; the default (120000) is sized for Bedrock/Claude (research.md R9(3))`,
    );
  }

  // pluggable-core T010: the same MODEL_PROVIDER / LANDFALL_AGENT_PROVIDER alias
  // rule core-api applies, evaluated over the .env file's values (not this
  // process's env). The ollama-only rejection is deliberate and unchanged.
  const provider = resolveModelProviderName({
    MODEL_PROVIDER: get('MODEL_PROVIDER'),
    LANDFALL_AGENT_PROVIDER: get('LANDFALL_AGENT_PROVIDER'),
  });
  if (provider !== 'ollama') {
    throw new Error(
      `MODEL_PROVIDER=${provider} in .env — this harness requires the locally-hosted model, not a cloud provider (FR-004, \`/speckit-analyze\` finding U1)`,
    );
  }
}

/**
 * Fail-fast preflight check (FR-016, T004): the real `landfall` binary resolves.
 *
 * The Go CLI (`external/landfall-cli`, `brew install landfalls-ai/landfall/landfall`),
 * NOT an npm package: the `landfall-cli#v0.1.1` devDependency this used to
 * `require.resolve` was the pre-rewrite Node CLI, deleted upstream and removed
 * from `apps/core-api/package.json` on 2026-09-03. `LANDFALL_BIN` pins an
 * explicit binary (a locally built `external/landfall-cli/bin/landfall`, say);
 * otherwise the first `landfall` on `PATH` is used, which is what a developer who
 * ran the quickstart's `brew install` has.
 */
export function resolveLandfallCliBin(): string {
  const pinned = process.env.LANDFALL_BIN?.trim();
  if (pinned) {
    if (!existsSync(pinned)) throw new Error(`LANDFALL_BIN=${pinned} does not exist`);
    return pinned;
  }
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!dir) continue;
    const candidate = resolve(dir, 'landfall');
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(
    'the `landfall` binary did not resolve — install the Go CLI (`brew install landfalls-ai/landfall/landfall`, or build external/landfall-cli) so it is on PATH, or set LANDFALL_BIN to its path',
  );
}

async function registerOrLogin(): Promise<string> {
  const register = await api('/auth/register', {
    method: 'POST',
    body: { email: HARNESS_EMAIL, password: HARNESS_PASSWORD },
  });
  if (register.status === 409) {
    const login = await api('/auth/login', {
      method: 'POST',
      body: { email: HARNESS_EMAIL, password: HARNESS_PASSWORD },
    });
    if (!login.ok) throw new Error(`login failed for ${HARNESS_EMAIL}: ${login.status} ${await login.text()}`);
    const body = (await login.json()) as { accessToken?: string };
    if (!body.accessToken) throw new Error('login did not return an accessToken');
    return body.accessToken;
  }
  if (!register.ok) throw new Error(`register failed for ${HARNESS_EMAIL}: ${register.status} ${await register.text()}`);
  const body = (await register.json()) as { accessToken?: string };
  if (!body.accessToken) throw new Error('register did not return an accessToken');
  return body.accessToken;
}

async function createOrReuseOrg(accessToken: string): Promise<string> {
  const res = await api('/onboarding/organizations', {
    method: 'POST',
    token: accessToken,
    body: { name: HARNESS_ORG_NAME, slug: HARNESS_ORG_SLUG },
  });
  if (res.ok || res.status === 409) {
    // 409 = already exists from a prior harness run under the same account — reuse.
    return HARNESS_ORG_SLUG;
  }
  throw new Error(`organization creation failed: ${res.status} ${await res.text()}`);
}

/** T010: configure the org's `aws` connection against LocalStack (research.md R9(2)). */
async function configureAwsConnection(accessToken: string, orgSlug: string): Promise<void> {
  const res = await api(`/o/${orgSlug}/integrations/aws/configure`, {
    method: 'POST',
    token: accessToken,
    body: {
      config: {
        region: process.env.AWS_REGION ?? 'us-east-1',
        endpoint: process.env.AWS_ENDPOINT_URL ?? 'http://localhost:4566',
        accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? 'test',
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? 'test',
        authMode: 'keys',
      },
      label: 'local-harness (LocalStack)',
    },
  });
  // 201 = configured; a 200/409-shaped "already configured, verified again" response
  // is also acceptable — only a hard failure (4xx/5xx with no successful verify) blocks.
  if (!res.ok) {
    throw new Error(
      `AWS-to-LocalStack connection failed to configure/verify: ${res.status} ${await res.text()} — is LocalStack up (\`pnpm dev:up\`)?`,
    );
  }
}

/**
 * 20260906-204144-data-source-sdk (US6, T070): configure the org's `fake` connection
 * through the same wizard route AWS uses, only under `--with-fake-source`. The adapter is
 * registered by core-api only when it was started with `LANDFALL_FAKE_SOURCE=1`, so the
 * provider listing is checked first and a missing card fails with the switch named,
 * rather than as an opaque 400 from `configure`.
 */
async function configureFakeConnection(accessToken: string, orgSlug: string): Promise<void> {
  const providers = await api(`/o/${orgSlug}/integrations`, { token: accessToken });
  if (!providers.ok) {
    throw new Error(`provider listing failed while looking for the fake source: ${providers.status} ${await providers.text()}`);
  }
  const listed = ((await providers.json()) as { providers?: Array<{ id: string }> }).providers ?? [];
  if (!listed.some((p) => p.id === 'fake')) {
    throw new Error(
      '--with-fake-source: core-api lists no `fake` provider. Start it with LANDFALL_FAKE_SOURCE=1 (the adapter is registered only under that flag), ' +
        'or check that the fake source is still installed in the marketplace for this organization.',
    );
  }
  const res = await api(`/o/${orgSlug}/integrations/fake/configure`, {
    method: 'POST',
    token: accessToken,
    body: { config: { seed: 'local-harness' }, label: 'local-harness (fake source)' },
  });
  if (!res.ok) {
    throw new Error(`fake source connection failed to configure: ${res.status} ${await res.text()}`);
  }
}

/** T012: mint (or reuse) the org's trigger ingest token. */
async function mintIngestToken(accessToken: string, orgSlug: string): Promise<string> {
  const res = await api(`/o/${orgSlug}/triggers/ingest-token`, { method: 'POST', token: accessToken });
  if (!res.ok) throw new Error(`ingest-token mint failed: ${res.status} ${await res.text()}`);
  const body = (await res.json()) as { token: string };
  return body.token;
}

/**
 * Full preflight + bootstrap sequence (T009-T014's entry point). Idempotent: a
 * cached session is reused if present, so repeated harness invocations in one
 * session don't re-register/re-configure every time.
 */
export async function bootstrap(options: BootstrapOptions = {}): Promise<Session> {
  // Feature 120, FR-001: refuse immediately if another invocation is already running,
  // before touching anything else — the earliest possible point to fail loudly.
  acquireLock();
  checkLocalEnvConfig();
  await checkCoreApiHealth();
  await checkOllamaReachable();
  resolveLandfallCliBin();

  const cached = loadCachedSession();
  if (cached) {
    // Lightweight liveness check on the cached token before trusting it.
    const probe = await api(`/o/${cached.orgSlug}/incidents`, { token: cached.accessToken });
    if (probe.ok) {
      // The fake connection is not part of the cached session: it is configured (an
      // idempotent verify-and-save on the `default` connection) whenever the flag asks.
      if (options.withFakeSource) await configureFakeConnection(cached.accessToken, cached.orgSlug);
      return cached;
    }
  }

  const accessToken = await registerOrLogin();
  const orgSlug = await createOrReuseOrg(accessToken);
  await configureAwsConnection(accessToken, orgSlug);
  if (options.withFakeSource) await configureFakeConnection(accessToken, orgSlug);
  const ingestToken = await mintIngestToken(accessToken, orgSlug);

  const session: Session = { accessToken, orgSlug, ingestToken };
  saveCachedSession(session);
  return session;
}

export { CORE_API_BASE_URL, api, configureAwsConnection, mintIngestToken };
