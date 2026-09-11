// wafv2.conformance.spec.ts — 627-aws-security-signals (US3). The generic per-source suite,
// plus the WAFv2-specific behaviors a generic suite cannot exercise: scope-aware client
// selection (research.md R5), the TimeWindow nested-shape translation (research.md R6), and
// the 3-hour lookback clamp detection (research.md R12/M4).
import { WafV2Plugin } from './wafv2.plugin';
import { sourceConformance } from '../../testing/conformance';

const CTX = { tenantId: 'conformance', actorId: 'conformance' };
const START = new Date('2026-01-01T00:00:00.000Z');
const END = new Date('2026-01-01T00:30:00.000Z');

const RESPONSES: Record<string, unknown> = {
  ListWebACLsCommand: { WebACLs: [{ Name: 'prod-edge', Id: 'abc', ARN: 'arn:aws:wafv2:eu-west-1:111122223333:regional/webacl/prod-edge/abc' }] },
  GetSampledRequestsCommand: {
    SampledRequests: [{ Action: 'BLOCK', Timestamp: START, Weight: 1 }],
    PopulationSize: 1,
    TimeWindow: { StartTime: START, EndTime: END },
  },
};

interface SentCommand {
  client: 'regional' | 'cloudfront';
  name: string;
  input: Record<string, unknown>;
}

function stubbedPlugin(sent: SentCommand[] = [], region = 'eu-west-1'): WafV2Plugin {
  const plugin = new WafV2Plugin({ region, accessKeyId: 'test', secretAccessKey: 'test' });
  const makeStub = (client: 'regional' | 'cloudfront') => ({
    send: async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
      sent.push({ client, name: command.constructor.name, input: command.input });
      const response = RESPONSES[command.constructor.name];
      if (response === undefined) throw new Error(`no recorded response for ${command.constructor.name}`);
      return response;
    },
  });
  Object.assign(plugin, { regional: makeStub('regional'), cloudfront: makeStub('cloudfront') });
  return plugin;
}

sourceConformance('wafv2', () => stubbedPlugin(), {
  invoke: {
    listWebAcls: { params: { Scope: 'REGIONAL' }, raw: RESPONSES['ListWebACLsCommand'] },
    getSampledRequests: {
      params: {
        WebAclArn: 'arn:aws:wafv2:eu-west-1:111122223333:regional/webacl/prod-edge/abc',
        RuleMetricName: 'ALL',
        Scope: 'REGIONAL',
        StartTime: START,
        EndTime: END,
        MaxItems: 100,
      },
      raw: RESPONSES['GetSampledRequestsCommand'],
    },
  },
  ctx: CTX,
});

describe('WafV2Plugin scope-aware client selection (research.md R5)', () => {
  it('a CLOUDFRONT-scope call is routed to the us-east-1-pinned client, never the region-native one', async () => {
    const sent: SentCommand[] = [];
    const plugin = stubbedPlugin(sent, 'eu-west-1');
    await plugin.invoke('listWebAcls', { Scope: 'CLOUDFRONT' }, CTX);
    expect(sent).toEqual([{ client: 'cloudfront', name: 'ListWebACLsCommand', input: { Scope: 'CLOUDFRONT' } }]);
  });

  it('a REGIONAL-scope call is routed to the region-native client', async () => {
    const sent: SentCommand[] = [];
    const plugin = stubbedPlugin(sent, 'eu-west-1');
    await plugin.invoke('listWebAcls', { Scope: 'REGIONAL' }, CTX);
    expect(sent).toEqual([{ client: 'regional', name: 'ListWebACLsCommand', input: { Scope: 'REGIONAL' } }]);
  });
});

describe('WafV2Plugin GetSampledRequests TimeWindow translation (research.md R6)', () => {
  it('translates flat StartTime/EndTime into a nested TimeWindow, never flat top-level fields', async () => {
    const sent: SentCommand[] = [];
    const plugin = stubbedPlugin(sent);
    await plugin.invoke(
      'getSampledRequests',
      { WebAclArn: 'arn:x', RuleMetricName: 'ALL', Scope: 'REGIONAL', StartTime: START, EndTime: END, MaxItems: 50 },
      CTX,
    );
    expect(sent[0].input).toEqual({
      WebAclArn: 'arn:x',
      RuleMetricName: 'ALL',
      Scope: 'REGIONAL',
      MaxItems: 50,
      TimeWindow: { StartTime: START, EndTime: END },
    });
    expect(sent[0].input).not.toHaveProperty('StartTime');
    expect(sent[0].input).not.toHaveProperty('EndTime');
  });
});

describe('WafV2Plugin 3-hour lookback clamp detection (research.md R12/M4)', () => {
  it('a StartTime within the last 3 hours is served without any partial flag', async () => {
    const plugin = stubbedPlugin([]);
    const recentStart = new Date(Date.now() - 30 * 60 * 1000); // 30 min ago
    const result = await plugin.invoke(
      'getSampledRequests',
      { WebAclArn: 'arn:x', RuleMetricName: 'ALL', Scope: 'REGIONAL', StartTime: recentStart, EndTime: new Date(), MaxItems: 50 },
      CTX,
    );
    expect(result.partial).toBeFalsy();
    expect(result.raw).toEqual(RESPONSES['GetSampledRequestsCommand']);
  });

  it('a StartTime more than 3 hours old still sends the request unmodified, but comes back partial:true with an explanation', async () => {
    const sent: SentCommand[] = [];
    const plugin = stubbedPlugin(sent);
    const staleStart = new Date(Date.now() - 9 * 60 * 60 * 1000); // 9 hours ago
    const result = await plugin.invoke(
      'getSampledRequests',
      { WebAclArn: 'arn:x', RuleMetricName: 'ALL', Scope: 'REGIONAL', StartTime: staleStart, EndTime: new Date(), MaxItems: 50 },
      CTX,
    );
    // The request was still sent, unmodified — never refused.
    expect(sent).toHaveLength(1);
    expect((sent[0].input as { TimeWindow: { StartTime: Date } }).TimeWindow.StartTime).toEqual(staleStart);
    // But the caller is told the answer does not cover what was asked.
    expect(result.partial).toBe(true);
    expect(result.error).toMatch(/3 hours/);
    // The raw payload itself is untouched — never dropped or reshaped.
    expect(result.raw).toEqual(RESPONSES['GetSampledRequestsCommand']);
  });
});

describe('WafV2Plugin graceful degradation (spec FR-012)', () => {
  it('a stubbed AccessDeniedException degrades to a thrown Error the registry can catch into partial:true', async () => {
    const plugin = new WafV2Plugin({ region: 'eu-west-1', accessKeyId: 'test', secretAccessKey: 'test' });
    const stub = {
      send: async () => {
        const err = new Error('AccessDeniedException: not authorized to perform wafv2:ListWebACLs');
        err.name = 'AccessDeniedException';
        throw err;
      },
    };
    Object.assign(plugin, { regional: stub, cloudfront: stub });
    await expect(plugin.invoke('listWebAcls', { Scope: 'REGIONAL' }, CTX)).rejects.toThrow(/AccessDeniedException/);
  });
});
