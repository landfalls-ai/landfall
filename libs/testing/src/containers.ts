// @situ/testing — ephemeral infrastructure fixtures backed by Testcontainers.
//
// These helpers spin up throwaway Postgres / Redis / NATS containers for
// integration tests (see tasks T033 / T068 / etc.). They are not executed at
// build time — only typechecked — so the heavy work happens when a test calls
// `startPostgres()` and friends and awaits the returned handle.
//
// TODO: add `startKeycloak()` / `startOpenFGA()` fixtures once SSO / authz
// integration tests need them. Those images are heavy (JVM / auth server
// bootstrap) so they are intentionally left out of the default fixture set.

import { GenericContainer, StartedTestContainer, Wait } from 'testcontainers';

const POSTGRES_IMAGE = 'pgvector/pgvector:pg16';
const REDIS_IMAGE = 'valkey/valkey:8-alpine';
const NATS_IMAGE = 'nats:2.10-alpine';

const POSTGRES_PORT = 5432;
const REDIS_PORT = 6379;
const NATS_PORT = 4222;

const POSTGRES_USER = 'situ';
const POSTGRES_PASSWORD = 'situ';
const POSTGRES_DB = 'situ';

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

/**
 * Start an ephemeral `pgvector/pgvector:pg16` Postgres container.
 * Credentials and database are all `situ`. Waits until Postgres logs that it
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
