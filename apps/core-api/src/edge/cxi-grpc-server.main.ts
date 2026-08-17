// cxi-grpc-server.main.ts — the CXI-2 out-of-process gRPC context driver
// server's bootstrap entry point (feature 118). A separate process from
// core-api's own HTTP/WS server, started independently — see quickstart.md.
//
// Reads CXI_ENDPOINT/CONTEXT_DRIVER directly via @landfall/config's `validate`
// rather than through AppConfigService, because NestFactory.createMicroservice
// needs the transport's `url` option SYNCHRONOUSLY, before any DI resolution
// happens — there is no app instance yet to inject AppConfigService from.
import 'reflect-metadata';
import { existsSync, unlinkSync } from 'node:fs';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Transport, type MicroserviceOptions } from '@nestjs/microservices';
import { validate } from '@landfall/config';
import { resolveCxiProtoPath, CXI_PROTO_LOADER_OPTIONS } from '@landfall/cxi';
import { Redis } from 'ioredis';
import { Emitter } from '@socket.io/redis-emitter';
import type { Namespace } from 'socket.io';
import { RealtimePublisher } from '../realtime/realtime.publisher';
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

  const app = await NestFactory.createMicroservice<MicroserviceOptions>(CxiGrpcServerModule, {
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
  });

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

  // research.md R9 (the B1 fix, an Opus review finding): this process has no
  // Socket.IO server of its own, so RealtimePublisher.publishIncidentEvent's
  // existing `if (!this.server) return;` guard would otherwise silently
  // no-op on every write PostgresContextDriver.append() commits here. Bind
  // it to a @socket.io/redis-emitter Emitter instead — the exact companion
  // package to @socket.io/redis-adapter (already relied on by
  // RedisIoAdapter for cross-replica fan-out, confirmed to share the same
  // default Redis key convention by reading both source files) — so a
  // broadcast issued from THIS process reaches every real Socket.IO server
  // on every core-api replica, the same as if the write had happened
  // in-process there. Bound BEFORE app.listen() so no request can be served
  // before realtime fan-out actually works.
  //
  // Found and fixed by a REAL failing integration test, not by inspection:
  // `RealtimeGateway` (realtime.gateway.ts) binds a `/realtime` NAMESPACE
  // server, not the root — `@WebSocketGateway({namespace: '/realtime'})`.
  // `Emitter`'s default constructor targets the root namespace ('/'), so a
  // bare `new Emitter(redisClient)` broadcasts to a namespace nothing is
  // subscribed on; `.of('/realtime')` is required to reach the SAME
  // namespace every real client actually connects to.
  const redisClient = new Redis(config.REDIS_URL, { lazyConnect: true });
  await redisClient.connect();
  const emitter = new Emitter(redisClient).of('/realtime');
  app.get(RealtimePublisher).bind(emitter as unknown as Namespace);

  await app.listen();
  logger.log(`Listening on ${url}`);
}

bootstrap().catch((e) => {
  // eslint-disable-next-line no-console
  console.error('cxi-grpc-server failed to start:', e instanceof Error ? e.stack ?? e.message : String(e));
  process.exit(1);
});
