# Contract: Phase 1 ports

## KeyValueStore, DistributedLock, PubSub (`libs/kv`, Symbol tokens)

```ts
interface KeyValueStore {
  readonly name: string;
  capabilities(): { ttl: boolean; atomicIncr: boolean };
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlMs?: number): Promise<void>;
  del(key: string): Promise<void>;
  incr(key: string, ttlMs?: number): Promise<number>;
  expire(key: string, ttlMs: number): Promise<void>;
}
interface DistributedLock {
  readonly name: string;
  tryAcquire(key: string, ttlMs: number): Promise<LockHandle | null>;
  release(handle: LockHandle): Promise<void>;
}
interface PubSub {
  readonly name: string;
  publish(channel: string, message: string): Promise<void>;
  subscribe(channel: string, handler: (message: string) => void): Promise<() => Promise<void>>;
}
```
Fail-open: on backend error `get` resolves `null`, writes resolve, `tryAcquire` resolves `null`,
and the implementation logs once per outage. Conformance: TTL expiry, incr atomicity under
concurrent calls, lock mutual exclusion across two instances sharing a backend, release with a
stale token is a no-op, pub/sub delivers to every subscriber.

## EventBus (`libs/events`, token `EVENT_BUS`)

Methods and envelope unchanged from `NatsEventBus`. Conformance: publish/subscribe delivery,
durable subscription resumes from last ack after re-subscribe with the same durable name,
`assertReachable` rejects when the backend is down.

## ScheduledJob registry (`libs/observability/src/schedule`)

```ts
interface ScheduledJob { readonly name: string; readonly cron: string; readonly ownedBy: BackgroundRole; run(): Promise<void>; }
```
Jobs are providers decorated `@ScheduledJobProvider()` and discovered with `DiscoveryService`.
`ScheduledJobsModule` (imports `ScheduleModule.forRoot()` once) is mounted in `AppModule` and
`WorkerAppModule` only. Registry: registers with `SchedulerRegistry` only when `runsBackgroundRole(ownedBy)`; wraps
`run` in `DistributedLock.tryAcquire('job:' + name, ttl)`; exposes `GET /health/jobs`
`[{ name, cron, ownedBy, ownedHere, lastRunAt, lastResult }]`. Test: two registries sharing one
lock, both owning the role, fire the same job once.

## Entrypoint bootstrap

`bootstrapEntrypoint({ serviceName, module, defaultPort, realtime: 'gateway' | 'publisher' | 'none' })` returns the
app; each `main.ts` keeps its own `app.enableShutdownHooks()` then `listen()` (structural spec).

## WidgetExecutor (`libs/dashboard-engine`, token `WIDGET_EXECUTOR`)

```ts
interface WidgetExecutor {
  readonly name: 'inprocess' | 'sandbox-worker' | 'memory';
  capabilities(): { isolation: 'in-process' | 'worker'; wallMs: number };
  publish(manifest: ModuleManifest): Promise<{ moduleId: string }>;
  render(request: RenderRequest): Promise<ExecutionResult>;
  health(): Promise<{ ok: boolean }>;
}
```
Sandbox worker routes added: `POST /sandbox/publish`, `POST /sandbox/render`, guarded by a
bearer `SANDBOX_WORKER_TOKEN`; `GET /sandbox/info` unchanged.

Parity test: the same manifest and request render an identical `ExecutionResult` on `inprocess`
and `sandbox-worker`.

## AgentPorts (`libs/diagnosis-agent/src/ports.d.mts`)

The typed capability wall; `DiagnosisEngine` (`buildModel`, `runInvestigation`,
`answerDirectedMessage`) and every constructor of the ports object compile against it;
`tsconfig.lib.json` gains `allowJs`/`checkJs` over `src/**/*.mjs`. No runtime change.
