// @landfall/testing — ephemeral infrastructure fixtures backed by Testcontainers.
//
// These helpers spin up throwaway Postgres / Redis / NATS containers for
// integration tests (see tasks T033 / T068 / etc.). They are not executed at
// build time — only typechecked — so the heavy work happens when a test calls
// `startPostgres()` and friends and awaits the returned handle.
//
// A `startKeycloak()` fixture is still intentionally omitted (heavy JVM boot);
// enterprise-SSO integration tests broker Keycloak best-effort and do not need
// it. `startOpenFga()` and `startMailhog()` below back the US2/US3/US4
// core-api integration suites (T033 / T040 / T047).

// ── EXTERNAL-SERVICE MODE (CI) ───────────────────────────────────────────────
//
// Every fixture below has two modes:
//
//   * TESTCONTAINERS (default, and what local `pnpm nx run core-api:test:integration`
//     still does): start a throwaway container, return its mapped port.
//   * EXTERNAL: an instance is ALREADY running and its URL is in the environment.
//     Return a handle pointing at it whose `stop()` is a no-op.
//
// The second mode exists because the integration suite was booting all five
// containers ONCE PER SPEC FILE — 53 files × 5 containers, serially, because
// `startStack()` memoises nothing and Jest gives each file a fresh module
// registry. That was ~9 of the ~10 minutes the job billed, and essentially none
// of it was running assertions.
//
// In CI the runner now provides these as GitHub Actions service containers,
// which boot concurrently with checkout/install and are therefore free. Locally
// nothing changes: with no TEST_* variables set, every function below behaves
// exactly as it did before.
//
// The variables are deliberately named TEST_* rather than reusing DATABASE_URL /
// REDIS_URL / NATS_URL: `startStack()` OVERWRITES those to point the app at the
// fixtures, so reusing them would make "where the app connects" and "where the
// fixture lives" the same mutable slot, and a spec that pins one would silently
// move the other.

import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { GenericContainer, StartedTestContainer, Wait } from 'testcontainers';

/** Reads a non-empty external-service URL from the environment. */
function external(name: string): string | undefined {
  const value = (process.env[name] ?? '').trim();
  return value === '' ? undefined : value;
}

const POSTGRES_IMAGE = 'pgvector/pgvector:pg16';
const REDIS_IMAGE = 'valkey/valkey:8-alpine';
const NATS_IMAGE = 'nats:2.10-alpine';
const OPENFGA_IMAGE = 'openfga/openfga:latest';
const MAILHOG_IMAGE = 'mailhog/mailhog:latest';
const OPENBAO_IMAGE = 'openbao/openbao:latest';

const POSTGRES_PORT = 5432;
const REDIS_PORT = 6379;
const NATS_PORT = 4222;
const OPENFGA_HTTP_PORT = 8080;
const MAILHOG_SMTP_PORT = 1025;
const MAILHOG_HTTP_PORT = 8025;
const OPENBAO_PORT = 8200;
const OPENBAO_DEV_ROOT_TOKEN = 'root';

const POSTGRES_USER = 'landfall';
const POSTGRES_PASSWORD = 'landfall';
const POSTGRES_DB = 'landfall';

/**
 * A running Postgres fixture with a ready-to-use connection string.
 *
 * `container` is `undefined` in external-service mode — use {@link StartedPostgres.execSql}
 * rather than reaching for `container.exec([...psql...])`, which only works for
 * a container this process started.
 */
export interface StartedPostgres {
  readonly container?: StartedTestContainer;
  readonly databaseUrl: string;
  /** Run one or more SQL statements against this database. Mode-independent. */
  execSql(sql: string): Promise<void>;
  stop(): Promise<void>;
}

/** A running Redis/Valkey fixture. */
export interface StartedRedis {
  readonly container?: StartedTestContainer;
  readonly redisUrl: string;
  stop(): Promise<void>;
}

/** A running NATS (JetStream enabled) fixture. */
export interface StartedNats {
  readonly container?: StartedTestContainer;
  readonly natsUrl: string;
  stop(): Promise<void>;
}

/** A running OpenFGA (in-memory datastore) fixture. */
export interface StartedOpenFga {
  readonly container?: StartedTestContainer;
  /** Base HTTP API URL, e.g. `http://localhost:54xxx`. */
  readonly apiUrl: string;
  stop(): Promise<void>;
}

/** A running MailHog fixture (SMTP sink + query API). */
export interface StartedMailhog {
  readonly container?: StartedTestContainer;
  /** SMTP host the app should send through. */
  readonly smtpHost: string;
  /** Dynamically mapped SMTP port. */
  readonly smtpPort: number;
  /** Base HTTP API URL for reading captured messages, no trailing slash. */
  readonly apiUrl: string;
  stop(): Promise<void>;
}

/** A running OpenBao (Vault-compatible, KV v2 at `secret/`) dev-mode fixture. */
export interface StartedOpenBao {
  readonly container?: StartedTestContainer;
  /** Base address, e.g. `http://localhost:54xxx` — what `VAULT_ADDR` takes. */
  readonly addr: string;
  /** The dev-mode root token — what `VAULT_TOKEN` takes. */
  readonly token: string;
  stop(): Promise<void>;
}

/**
 * Start an ephemeral `pgvector/pgvector:pg16` Postgres container.
 * Credentials and database are all `landfall`. Waits until Postgres logs that it
 * is ready to accept connections, then builds a `postgresql://` URL from the
 * dynamically mapped host port.
 */
export async function startPostgres(
  options: { dedicated?: boolean } = {},
): Promise<StartedPostgres> {
  // `dedicated` opts OUT of the shared external instance. Used by a spec that
  // owns the whole database — `identity-migration.integration-spec.ts` replays
  // migrations from an empty schema, so it cannot share a database that
  // globalSetup has already pushed the current schema into.
  const shared = options.dedicated ? undefined : external('TEST_POSTGRES_URL');
  if (shared) {
    return {
      databaseUrl: shared,
      execSql: (sql) => execSqlVia(shared, sql),
      stop: async () => {
        /* externally managed — the runner tears it down */
      },
    };
  }

  const container = await new GenericContainer(POSTGRES_IMAGE)
    .withExposedPorts(POSTGRES_PORT)
    .withEnvironment({
      POSTGRES_USER,
      POSTGRES_PASSWORD,
      POSTGRES_DB,
    })
    .withWaitStrategy(
      Wait.forLogMessage(/database system is ready to accept connections/, 2),
    )
    .start();

  const host = container.getHost();
  const port = container.getMappedPort(POSTGRES_PORT);
  const databaseUrl = `postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@${host}:${port}/${POSTGRES_DB}`;

  return {
    container,
    databaseUrl,
    // `psql` inside the container: no extra process spawn on the host, and no
    // dependency on psql being installed wherever the tests happen to run.
    execSql: async (sql) => {
      await container.exec(['psql', '-U', POSTGRES_USER, '-d', POSTGRES_DB, '-c', sql]);
    },
    stop: async () => {
      await container.stop();
    },
  };
}

/**
 * Run SQL against a database by URL, with no container and no `psql` on PATH.
 *
 * `prisma db execute` is already a dependency of this repo and takes a raw
 * `--url`, so it works identically against a Testcontainers instance, a GitHub
 * Actions service container, or a developer's local Postgres.
 */
function execSqlVia(databaseUrl: string, sql: string): Promise<void> {
  execFileSync(
    'pnpm',
    ['exec', 'prisma', 'db', 'execute', '--url', databaseUrl, '--stdin'],
    {
      // `prisma` is a dependency of libs/persistence ONLY, never of the
      // workspace root, so this must run from there or pnpm cannot find the
      // binary. Run #353 failed on exactly this.
      cwd: resolve(__dirname, '..', '..', 'persistence'),
      input: sql,
      stdio: ['pipe', 'inherit', 'inherit'],
    },
  );
  return Promise.resolve();
}

/**
 * Start an ephemeral `valkey/valkey:8-alpine` (Redis-compatible) container on
 * 6379. Waits until the port is listening, then builds a `redis://` URL.
 */
export async function startRedis(): Promise<StartedRedis> {
  const shared = external('TEST_REDIS_URL');
  if (shared) {
    return { redisUrl: shared, stop: async () => {} };
  }

  const container = await new GenericContainer(REDIS_IMAGE)
    .withExposedPorts(REDIS_PORT)
    .withWaitStrategy(Wait.forListeningPorts())
    .start();

  const host = container.getHost();
  const port = container.getMappedPort(REDIS_PORT);
  const redisUrl = `redis://${host}:${port}`;

  return {
    container,
    redisUrl,
    stop: async () => {
      await container.stop();
    },
  };
}

/**
 * Start an ephemeral `nats:2.10-alpine` container with JetStream (`-js`)
 * enabled. Waits for the server-ready log line, then builds a `nats://` URL.
 */
export async function startNats(): Promise<StartedNats> {
  const shared = external('TEST_NATS_URL');
  if (shared) {
    return { natsUrl: shared, stop: async () => {} };
  }

  const container = await new GenericContainer(NATS_IMAGE)
    .withExposedPorts(NATS_PORT)
    .withCommand(['-js'])
    .withWaitStrategy(Wait.forLogMessage(/Server is ready/))
    .start();

  const host = container.getHost();
  const port = container.getMappedPort(NATS_PORT);
  const natsUrl = `nats://${host}:${port}`;

  return {
    container,
    natsUrl,
    stop: async () => {
      await container.stop();
    },
  };
}

/**
 * Start an ephemeral `openfga/openfga:latest` server backed by the in-memory
 * datastore (`OPENFGA_DATASTORE_ENGINE=memory`, `run` subcommand). Waits until
 * the HTTP health endpoint reports serving, then builds the API base URL from
 * the dynamically mapped HTTP port. The Landfall app creates its own store +
 * authorization model against this endpoint on boot.
 */
export async function startOpenFga(): Promise<StartedOpenFga> {
  const shared = external('TEST_OPENFGA_URL');
  if (shared) {
    return { apiUrl: shared, stop: async () => {} };
  }

  const container = await new GenericContainer(OPENFGA_IMAGE)
    .withCommand(['run'])
    .withEnvironment({ OPENFGA_DATASTORE_ENGINE: 'memory' })
    .withExposedPorts(OPENFGA_HTTP_PORT)
    .withWaitStrategy(
      Wait.forHttp('/healthz', OPENFGA_HTTP_PORT).forStatusCode(200),
    )
    .start();

  const host = container.getHost();
  const port = container.getMappedPort(OPENFGA_HTTP_PORT);
  const apiUrl = `http://${host}:${port}`;

  return {
    container,
    apiUrl,
    stop: async () => {
      await container.stop();
    },
  };
}

/**
 * Start an ephemeral `mailhog/mailhog:latest` container exposing the SMTP sink
 * (1025) and the HTTP query API (8025). Tests send mail through `smtpHost:
 * smtpPort` and read captured messages from `${apiUrl}/api/v2/messages`. Waits
 * until both ports are listening.
 */
export async function startMailhog(): Promise<StartedMailhog> {
  const sharedApi = external('TEST_MAILHOG_API_URL');
  if (sharedApi) {
    // This instance is shared across every spec file in the run (CI only —
    // see the EXTERNAL-SERVICE MODE note above), so mail left over from the
    // previous spec is still sitting in the inbox when this one starts.
    // `resetSchema()` gives Postgres the same "start every spec from empty"
    // guarantee via TRUNCATE; MailHog has no such reset built in, so specs
    // that assert an exact captured-message count (e.g. "exactly one email
    // was sent") were silently counting other specs' mail too. Clear it here,
    // once per spec, mirroring resetSchema's cadence. Best-effort: a spec
    // that doesn't care about mail count must not fail to boot because a
    // DELETE to the mail sink hiccuped.
    await fetch(`${sharedApi}/api/v1/messages`, { method: 'DELETE' }).catch(() => undefined);
    return {
      smtpHost: external('TEST_MAILHOG_SMTP_HOST') ?? '127.0.0.1',
      smtpPort: Number(external('TEST_MAILHOG_SMTP_PORT') ?? MAILHOG_SMTP_PORT),
      apiUrl: sharedApi,
      stop: async () => {},
    };
  }

  const container = await new GenericContainer(MAILHOG_IMAGE)
    .withExposedPorts(MAILHOG_SMTP_PORT, MAILHOG_HTTP_PORT)
    .withWaitStrategy(Wait.forListeningPorts())
    .start();

  const host = container.getHost();
  const smtpPort = container.getMappedPort(MAILHOG_SMTP_PORT);
  const httpPort = container.getMappedPort(MAILHOG_HTTP_PORT);

  return {
    container,
    smtpHost: host,
    smtpPort,
    apiUrl: `http://${host}:${httpPort}`,
    stop: async () => {
      await container.stop();
    },
  };
}

/**
 * Start an ephemeral `openbao/openbao` server in dev mode (pluggable-core
 * T031): in-memory storage, auto-unsealed, a KV v2 engine mounted at `secret/`,
 * root token `root`. Waits until `/v1/sys/health` answers 200 (initialised,
 * unsealed, active), then returns the mapped address + token — exactly what
 * `INTEGRATION_SECRETS_BACKEND=vault` takes as `VAULT_ADDR` / `VAULT_TOKEN`.
 * OpenBao's HTTP API is HashiCorp Vault's, so one fixture proves both.
 *
 * External mode: `TEST_OPENBAO_URL` (+ optional `TEST_OPENBAO_TOKEN`, default
 * `root`) points at an already-running instance.
 */
export async function startOpenBao(): Promise<StartedOpenBao> {
  const shared = external('TEST_OPENBAO_URL');
  if (shared) {
    return {
      addr: shared.replace(/\/+$/, ''),
      token: external('TEST_OPENBAO_TOKEN') ?? OPENBAO_DEV_ROOT_TOKEN,
      stop: async () => {},
    };
  }

  const container = await new GenericContainer(OPENBAO_IMAGE)
    .withCommand([
      'server',
      '-dev',
      `-dev-root-token-id=${OPENBAO_DEV_ROOT_TOKEN}`,
      `-dev-listen-address=0.0.0.0:${OPENBAO_PORT}`,
    ])
    // Dev mode has no persistent storage; the entrypoint's mlock/IPC_LOCK
    // requirements are what this flag switches off for an unprivileged run.
    .withEnvironment({ SKIP_SETCAP: 'true', BAO_DEV_ROOT_TOKEN_ID: OPENBAO_DEV_ROOT_TOKEN })
    .withExposedPorts(OPENBAO_PORT)
    .withWaitStrategy(Wait.forHttp('/v1/sys/health', OPENBAO_PORT).forStatusCode(200))
    .start();

  const host = container.getHost();
  const port = container.getMappedPort(OPENBAO_PORT);

  return {
    container,
    addr: `http://${host}:${port}`,
    token: OPENBAO_DEV_ROOT_TOKEN,
    stop: async () => {
      await container.stop();
    },
  };
}
