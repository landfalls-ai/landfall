// securityhub.conformance.spec.ts — 627-aws-security-signals (US2).
import { SecurityHubPlugin } from './securityhub.plugin';
import { sourceConformance } from '../../testing/conformance';

const CTX = { tenantId: 'conformance', actorId: 'conformance' };

const RESPONSES: Record<string, unknown> = {
  GetFindingsCommand: {
    Findings: [
      {
        Id: 'arn:aws:securityhub:us-east-1:111122223333:subscription/aws-foundational-security-best-practices/v/1.0.0/finding',
        ProductArn: 'arn:aws:securityhub:us-east-1::product/aws/securityhub',
        Severity: { Label: 'HIGH' },
        Title: 'S3 bucket policy allows public access',
      },
    ],
  },
};

interface SentCommand {
  name: string;
  input: Record<string, unknown>;
}

function stubbedPlugin(sent: SentCommand[] = []): SecurityHubPlugin {
  const plugin = new SecurityHubPlugin({ region: 'us-east-1', accessKeyId: 'test', secretAccessKey: 'test' });
  const stub = {
    send: async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
      sent.push({ name: command.constructor.name, input: command.input });
      const response = RESPONSES[command.constructor.name];
      if (response === undefined) throw new Error(`no recorded response for ${command.constructor.name}`);
      return response;
    },
  };
  Object.assign(plugin, { securityHub: stub });
  return plugin;
}

sourceConformance('securityhub', () => stubbedPlugin(), {
  invoke: {
    getFindings: {
      params: { Filters: { SeverityLabel: [{ Value: 'HIGH', Comparison: 'EQUALS' }] }, MaxResults: 25 },
      raw: RESPONSES['GetFindingsCommand'],
    },
  },
  ctx: CTX,
});

describe('SecurityHubPlugin behavior', () => {
  it('passes Filters/SortCriteria through to GetFindingsCommand unchanged', async () => {
    const sent: SentCommand[] = [];
    const plugin = stubbedPlugin(sent);
    const filters = { SeverityLabel: [{ Value: 'CRITICAL', Comparison: 'EQUALS' }] };
    const sortCriteria = [{ Field: 'SeverityLabel', SortOrder: 'desc' }];
    await plugin.invoke('getFindings', { Filters: filters, SortCriteria: sortCriteria }, CTX);
    expect(sent[0].input).toEqual({ Filters: filters, SortCriteria: sortCriteria });
  });

  it('a stubbed "not subscribed" error degrades to a thrown Error the registry can catch into partial:true', async () => {
    const plugin = new SecurityHubPlugin({ region: 'us-east-1', accessKeyId: 'test', secretAccessKey: 'test' });
    const stub = {
      send: async () => {
        const err = new Error('InvalidAccessException: Account is not subscribed to Security Hub');
        err.name = 'InvalidAccessException';
        throw err;
      },
    };
    Object.assign(plugin, { securityHub: stub });
    await expect(plugin.invoke('getFindings', {}, CTX)).rejects.toThrow(/not subscribed/);
  });
});
