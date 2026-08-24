// worker-realtime.module.ts — 20260825-service-extraction-roadmap (design-
// review F5): the worker's realtime PUBLISHING half, without the gateway.
//
// The worker appends timeline events through IncidentsService, whose realtime
// broadcast goes through RealtimePublisher — a provider core-api gets from the
// @Global RealtimeModule. Importing RealtimeModule here would also mount
// RealtimeGateway (a Socket.IO server nothing connects to); this module
// provides ONLY the publisher, and worker.main.ts binds it to the Socket.IO
// Redis EMITTER at bootstrap (the proven cxi-grpc-server.main.ts precedent,
// including the `.of('/realtime')` namespace lesson), so worker-side appends
// reach every war room through the gateway processes that actually hold the
// connections. @Global for the same reason RealtimeModule itself is: the
// incidents service injects the publisher without a module import.
import { Global, Module } from '@nestjs/common';
import { RealtimePublisher } from '../realtime/realtime.publisher';

@Global()
@Module({
  providers: [RealtimePublisher],
  exports: [RealtimePublisher],
})
export class WorkerRealtimeModule {}
