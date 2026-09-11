// wafv2-read-only.spec.ts — 627-aws-security-signals (US3), structural read-only audit.
import { WafV2Plugin } from './wafv2.plugin';

const CTX = { tenantId: 'read-only-audit', actorId: 'read-only-audit' };
const START = new Date('2026-01-01T00:00:00.000Z');
const END = new Date('2026-01-01T00:30:00.000Z');

function auditingPlugin(sent: string[]): WafV2Plugin {
  const plugin = new WafV2Plugin({ region: 'eu-west-1', accessKeyId: 'test', secretAccessKey: 'test' });
  const stub = {
    send: async (command: { constructor: { name: string } }) => {
      sent.push(command.constructor.name);
      return {};
    },
  };
  Object.assign(plugin, { regional: stub, cloudfront: stub });
  return plugin;
}

const PARAMS_BY_OPERATION: Record<string, Record<string, unknown>> = {
  listWebAcls: { Scope: 'REGIONAL' },
  getSampledRequests: {
    WebAclArn: 'arn:aws:wafv2:eu-west-1:111122223333:regional/webacl/x/id',
    RuleMetricName: 'ALL',
    Scope: 'REGIONAL',
    StartTime: START,
    EndTime: END,
    MaxItems: 100,
  },
};

describe('WafV2Plugin is structurally read-only', () => {
  it('every advertised OperationDescriptor has a fixture in this audit', () => {
    const plugin = new WafV2Plugin({ region: 'eu-west-1', accessKeyId: 'test', secretAccessKey: 'test' });
    for (const d of plugin.operations()) {
      expect(PARAMS_BY_OPERATION).toHaveProperty(d.operation);
    }
  });

  it('every advertised operation constructs a read-only (List*/Get*) AWS SDK command, never a mutating one', async () => {
    const plugin = new WafV2Plugin({ region: 'eu-west-1', accessKeyId: 'test', secretAccessKey: 'test' });
    for (const descriptor of plugin.operations()) {
      const sent: string[] = [];
      const audited = auditingPlugin(sent);
      await audited.invoke(descriptor.operation, PARAMS_BY_OPERATION[descriptor.operation], CTX);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatch(/^(List|Get)/);
      expect(sent[0]).not.toMatch(/^(Create|Update|Delete|Put|Associate|Disassociate|Modify|Tag|Untag|CheckCapacity)/);
    }
  });

  it('rejects an unrecognized Scope before touching either client', async () => {
    const plugin = new WafV2Plugin({ region: 'eu-west-1', accessKeyId: 'test', secretAccessKey: 'test' });
    await expect(plugin.invoke('listWebAcls', { Scope: 'GLOBAL' }, CTX)).rejects.toThrow(/Scope must be/);
  });

  it('rejects an unknown operation with an Error', async () => {
    const plugin = new WafV2Plugin({ region: 'eu-west-1', accessKeyId: 'test', secretAccessKey: 'test' });
    await expect(plugin.invoke('updateWebAcl', { Scope: 'REGIONAL' }, CTX)).rejects.toThrow(/Unknown wafv2 operation/);
  });
});
