// in-memory-executor.conformance.spec.ts — InMemoryWidgetExecutor through the
// executor-agnostic conformance suite (pluggable-core T061), plus the two
// properties the suite cannot know about: the production refusal and the fact
// that a manifest signed by ANOTHER key is adopted (re-signed) rather than
// refused, with provenance unchanged.
import {
  buildModule,
  EphemeralKeyProvider,
  FixtureDataProxy,
  InMemoryWidgetExecutor,
  ModuleRegistry,
  TemplateCodeGenerator,
  type CallerContext,
  type ModulePublication,
  type RenderRequest,
  type Scope,
} from '../src';
import { runWidgetExecutorConformance } from '../conformance/executor-conformance';

const TENANT = '11111111-1111-1111-1111-111111111111';
const SESSION: CallerContext = { tenantId: TENANT, actorId: 'diagnosis-agent' };
const CONFIG = { sourceId: 0, operationId: 0, resourceId: 0, tenantId: 0 };

function scope(): Scope {
  return { tenantId: TENANT, sources: ['cloudwatch'], operations: ['getMetricData'], resources: ['cloudfront/5xxErrorRate'] };
}

/** Build a real module the way core-api does (template codegen → buildModule) on a
 * scratch registry, and hand back manifest + artifact as a publication. */
async function samplePublication(): Promise<ModulePublication> {
  const keys = new EphemeralKeyProvider();
  const registry = new ModuleRegistry(keys);
  const name = `w-${Math.random().toString(16).slice(2, 10)}`;
  const code = await new TemplateCodeGenerator({ transform: 'passthrough' }).generate({ type: 'chart', title: name, name, question: '' });
  const manifest = await buildModule({ code, scope: scope() }, keys, registry);
  const artifact = registry.getArtifact(manifest.moduleId);
  if (!artifact) throw new Error('buildModule did not publish an artifact');
  return { manifest, artifact };
}

function sampleRequest(moduleId: string): RenderRequest {
  return { ctx: SESSION, moduleId, config: CONFIG, widgetType: 'chart' };
}

describe('InMemoryWidgetExecutor', () => {
  runWidgetExecutorConformance(() => ({
    executor: new InMemoryWidgetExecutor({ proxy: new FixtureDataProxy({ series: [1, 2, 3] }), nodeEnv: 'test' }),
    sampleManifest: samplePublication,
    sampleRequest,
  }));

  it('refuses to construct in production (plugin-contract §5)', () => {
    expect(() => new InMemoryWidgetExecutor({ nodeEnv: 'production' })).toThrow(/never be used in production/);
  });

  it('adopts a module signed by another key: same moduleId and hash, verifiable locally', async () => {
    const executor = new InMemoryWidgetExecutor({ proxy: new FixtureDataProxy({ series: [4, 5] }), nodeEnv: 'test' });
    const publication = await samplePublication();
    const { moduleId } = await executor.publish(publication);
    const adopted = executor.registry.getManifest(moduleId); // throws BadSignatureError if not re-signed
    expect(adopted?.hash).toBe(publication.manifest.hash);
    expect(adopted?.scope).toEqual(publication.manifest.scope);

    const result = await executor.render(sampleRequest(moduleId));
    expect(result.outcome).toBe('ok');
    expect(result.data?.series).toEqual([4, 5]); // passthrough transform over the fixture
    expect(result.provenance.hash).toBe(publication.manifest.hash);
  });

  it('reports in-process isolation and the engine default wall budget', () => {
    const executor = new InMemoryWidgetExecutor({ nodeEnv: 'test' });
    expect(executor.name).toBe('memory');
    expect(executor.capabilities()).toEqual({ isolation: 'in-process', wallMs: 2_000 });
  });
});
