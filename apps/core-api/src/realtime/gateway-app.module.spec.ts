// gateway-app.module.spec.ts — the guard for a defect class that is INVISIBLE
// to lint, typecheck and every other unit spec (Landfall Edge, final verify).
//
// `RealtimeGateway` has THREE consumers, not two: `RealtimeModule.register()`'s
// local branch, and — declaring it directly, importing no RealtimeModule —
// `GatewayAppModule`, the root module of the standalone realtime-gateway
// entrypoint (`realtime-gateway.main.ts`). T033 added a 5th constructor
// argument (`RealtimeVettingFilter`) and provided it in the first two, leaving
// the third unable to resolve it. Nothing failed at build time: a missing
// provider is a RUNTIME DI error, so the standalone process simply did not
// boot, and only the Testcontainers suite (workflow_dispatch-only, not the PR
// gate) said so.
//
// This asserts the invariant that failed rather than the one line that fixed
// it: every one of the gateway's constructor dependencies must be resolvable in
// GatewayAppModule — declared in its own `providers`, or supplied by one of the
// modules it imports. A 6th argument added later fails here until it is put in
// one place or the other DELIBERATELY, which is exactly the decision T033 never
// got to make.
import 'reflect-metadata';
import { AppConfigService } from '@landfall/config';
import { PrismaService } from '@landfall/persistence';
import { RealtimeGateway } from './realtime.gateway';
import { RealtimePublisher } from './realtime.publisher';
import { IncidentsService } from '../incidents/incidents.service';

/**
 * Dependencies GatewayAppModule resolves through an IMPORT rather than its own
 * providers — each named with the module that supplies it, so an entry here is
 * a claim a reader can check:
 *
 *   AppConfigService  ← AppConfigModule.forRoot()  (@Global)
 *   PrismaService     ← PersistenceModule          (@Global)
 *   IncidentsService  ← IncidentsModule            (exported)
 *   RealtimePublisher ← WorkerRealtimeModule       (@Global, exported)
 *
 * Deliberately a LIST, not "assume anything missing comes from an import":
 * that assumption is what the original defect looked like from the inside.
 */
const SUPPLIED_BY_IMPORTS: readonly unknown[] = [
  AppConfigService,
  PrismaService,
  IncidentsService,
  RealtimePublisher,
];

describe('GatewayAppModule (standalone realtime-gateway entrypoint)', () => {
  // Required BEFORE the module is imported: `AppConfigModule.forRoot()` runs
  // during this file's own import, inside the @Module decorator's `imports`
  // array, and @nestjs/config validates eagerly there. Importing at the top of
  // the file would make this spec depend on the ambient environment — the
  // import-time hazard the integration suites document and lazily require
  // around.
  let providers: unknown[];

  beforeAll(() => {
    process.env.DATABASE_URL ??= 'postgresql://localhost:5432/landfall';
    process.env.REDIS_URL ??= 'redis://localhost:6379';
    process.env.JWT_SECRET ??= 'x'.repeat(32);
    const { GatewayAppModule } =
      require('./gateway-app.module') as typeof import('./gateway-app.module');
    providers = (Reflect.getMetadata('providers', GatewayAppModule) as unknown[]) ?? [];
  });

  it('can resolve every one of RealtimeGateway constructor dependencies', () => {
    const params = (Reflect.getMetadata('design:paramtypes', RealtimeGateway) ??
      []) as unknown[];
    expect(params.length).toBeGreaterThan(0);

    const unresolvable = params.filter(
      (dep) => !providers.includes(dep) && !SUPPLIED_BY_IMPORTS.includes(dep),
    );
    expect(
      unresolvable.map((dep) => (dep as { name?: string })?.name ?? String(dep)),
    ).toEqual([]);
  });

  it('declares RealtimeGateway itself', () => {
    expect(providers).toContain(RealtimeGateway);
  });
});
