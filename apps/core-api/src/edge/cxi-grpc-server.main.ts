// cxi-grpc-server.main.ts — the CXI-2 out-of-process gRPC context driver
// server's bootstrap entry point (feature 118). A separate process from
// core-api's own HTTP/WS server, started independently — see quickstart.md.
//
// Reads CXI_ENDPOINT/CONTEXT_DRIVER directly via @landfall/config's `validate`
// rather than through AppConfigService, because NestFactory.createMicroservice
// needs the transport's `url` option SYNCHRONOUSLY, before any DI resolution
// happens — there is no app instance yet to inject AppConfigService from.
//
// The shared boot sequence (logger, NestFactory, the realtime EMITTER binding
// on the shared Redis client) lives in bootstrap/bootstrap-entrypoint.ts
// (pluggable-core T057). The emitter binding is research.md R9's B1 fix (an
// Opus review finding): this process has no Socket.IO server of its own, so
// RealtimePublisher.publishIncidentEvent's `if (!this.server) return;` guard
// would otherwise silently no-op on every write PostgresContextDriver.append()
// commits here. Found and fixed by a REAL failing integration test:
// `RealtimeGateway` binds the `/realtime` NAMESPACE, and a bare `new
// Emitter(client)` broadcasts to the root namespace nothing is subscribed on —
// the helper's `.of('/realtime')` is what reaches the same namespace every
// real client connects to. Bound BEFORE app.listen() so no request can be
// served before realtime fan-out actually works.
import 'reflect-metadata';
import { existsSync, unlinkSync } from 'node:fs';
import { Logger } from '@nestjs/common';
import { Transport, type MicroserviceOptions } from '@nestjs/microservices';
import { validate } from '@landfall/config';
import { resolveCxiProtoPath, CXI_PROTO_LOADER_OPTIONS } from '@landfall/cxi';
import { bootstrapEntrypoint } from '../bootstrap/bootstrap-entrypoint';
import { CxiGrpcServerModule } from './cxi-grpc-server.module';

const MAX_MESSAGE_BYTES = 16 * 1024 * 1024; // research.md R4 — spec.md's own large-read edge case

const UNIX_PREFIX = 'unix://';

async function bootstrap(): Promise<void> {
  const logger = new Logger('CxiGrpcServer');
  const config = validate(process.env);
  if (config.CONTEXT_DRIVER !== 'grpc') {
    // A human running this entry point directly with the default config is
    // almost certainly a mistake (they meant core-api's normal HTTP server) —
    // fail loudly rather than silently bind a socket nobody asked for.
    throw new Error(
      "cxi-grpc-server.main.ts requires CONTEXT_DRIVER=grpc (it IS the 'grpc' driver's server side — running it under any other value is not meaningful).",
    );
  }
  if (!config.CXI_ENDPOINT) {
    throw new Error('CXI_ENDPOINT is required to start the CXI-2 gRPC context driver server (e.g. unix:///tmp/cxi.sock).');
  }
  const url = config.CXI_ENDPOINT;

  // Stale-socket cleanup (research.md R7): bindAsync() does not unlink a
  // leftover socket file from a previous, uncleanly-terminated run — owned
  // here, at server startup, not by every caller.
  if (url.startsWith(UNIX_PREFIX)) {
    const socketPath = url.slice(UNIX_PREFIX.length);
    if (existsSync(socketPath)) {
      unlinkSync(socketPath);
      logger.warn(`Removed stale socket file at ${socketPath}`);
    }
  }

  const microservice: MicroserviceOptions = {
    transport: Transport.GRPC,
    options: {
      package: 'cxi.v1',
      protoPath: resolveCxiProtoPath(),
      url,
      loader: CXI_PROTO_LOADER_OPTIONS,
      channelOptions: {
        'grpc.max_send_message_length': MAX_MESSAGE_BYTES,
        'grpc.max_receive_message_length': MAX_MESSAGE_BYTES,
      },
    },
  };

  // No custom exception filter is registered here, deliberately: NestJS's
  // DEFAULT filter (BaseRpcExceptionFilter, verified by reading its source)
  // already forwards `RpcException.getError()` verbatim to the gRPC
  // transport whenever the thrown value IS an RpcException instance — which
  // cxi-grpc-server.controller.ts's throwMapped() always throws, never a
  // bare Error. `@nestjs/microservices`' own GrpcExceptionFilter class
  // exists in this version's source but is NOT part of its public export
  // surface (confirmed by reading exceptions/index.d.ts's barrel — it
  // re-exports base-rpc-exception-filter/kafka-retriable-exception/
  // rpc-exception only) — deep-importing an unexported internal file for a
  // guarantee the default filter already provides would be needless
  // coupling to that package's implementation details, not its contract.
  const { app } = await bootstrapEntrypoint({
    serviceName: 'cxi-grpc-server',
    module: CxiGrpcServerModule,
    // A gRPC microservice listens on `url`, not a TCP port; the value is
    // unused here and kept only because the helper's contract requires one.
    defaultPort: 0,
    realtime: 'publisher',
    microservice,
    // This process never initialised OpenTelemetry before the helper existed;
    // kept that way (a tracing rollout for it is its own decision).
    telemetry: false,
  });

  // Same shutdown discipline as the HTTP entrypoints (issue #160): without
  // this, PostgresContextDriver's and Prisma's OnModuleDestroy are dead code
  // on SIGTERM. A microservice listens on `url`, so `listen()` takes no port.
  app.enableShutdownHooks();

  await app.listen();
  logger.log(`Listening on ${url}`);
}

bootstrap().catch((e) => {
  // eslint-disable-next-line no-console
  console.error('cxi-grpc-server failed to start:', e instanceof Error ? e.stack ?? e.message : String(e));
  process.exit(1);
});
