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

import { GenericContainer, StartedTestContainer, Wait } from 'testcontainers';

const POSTGRES_IMAGE = 'pgvector/pgvector:pg16';
const REDIS_IMAGE = 'valkey/valkey:8-alpine';
const NATS_IMAGE = 'nats:2.10-alpine';
const OPENFGA_IMAGE = 'openfga/openfga:latest';
const MAILHOG_IMAGE = 'mailhog/mailhog:latest';

const POSTGRES_PORT = 5432;
const REDIS_PORT = 6379;
const NATS_PORT = 4222;
const OPENFGA_HTTP_PORT = 8080;
const MAILHOG_SMTP_PORT = 1025;
const MAILHOG_HTTP_PORT = 8025;

const POSTGRES_USER = 'landfall';
const POSTGRES_PASSWORD = 'landfall';
const POSTGRES_DB = 'landfall';

/** A running Postgres fixture with a ready-to-use connection string. */
export interface StartedPostgres {
  readonly container: StartedTestContainer;
  readonly databaseUrl: string;
  stop(): Promise<void>;
}

/** A running Redis/Valkey fixture. */
export interface StartedRedis {
  readonly container: StartedTestContainer;
  readonly redisUrl: string;
  stop(): Promise<void>;
}

/** A running NATS (JetStream enabled) fixture. */
export interface StartedNats {
  readonly container: StartedTestContainer;
  readonly natsUrl: string;
  stop(): Promise<void>;
}

/** A running OpenFGA (in-memory datastore) fixture. */
export interface StartedOpenFga {
  readonly container: StartedTestContainer;
  /** Base HTTP API URL, e.g. `http://localhost:54xxx`. */
  readonly apiUrl: string;
  stop(): Promise<void>;
}

/** A running MailHog fixture (SMTP sink + query API). */
export interface StartedMailhog {
  readonly container: StartedTestContainer;
  /** SMTP host the app should send through. */
  readonly smtpHost: string;
  /** Dynamically mapped SMTP port. */
  readonly smtpPort: number;
  /** Base HTTP API URL for reading captured messages, no trailing slash. */
  readonly apiUrl: string;
  stop(): Promise<void>;
}

/**
 * Start an ephemeral `pgvector/pgvector:pg16` Postgres container.
 * Credentials and database are all `landfall`. Waits until Postgres logs that it
 * is ready to accept connections, then builds a `postgresql://` URL from the
 * dynamically mapped host port.
 */
export async function startPostgres(): Promise<StartedPostgres> {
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
    stop: async () => {
      await container.stop();
    },
  };
}

/**
 * Start an ephemeral `valkey/valkey:8-alpine` (Redis-compatible) container on
 * 6379. Waits until the port is listening, then builds a `redis://` URL.
 */
export async function startRedis(): Promise<StartedRedis> {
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
