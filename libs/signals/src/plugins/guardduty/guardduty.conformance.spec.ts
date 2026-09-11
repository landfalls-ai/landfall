// guardduty.conformance.spec.ts — 627-aws-security-signals (US1). The one test suite every
// source runs (`sourceConformance`), plus a degrade-gracefully assertion (spec FR-012).
import { GuardDutyPlugin } from './guardduty.plugin';
import { sourceConformance } from '../../testing/conformance';

const CTX = { tenantId: 'conformance', actorId: 'conformance' };

const RESPONSES: Record<string, unknown> = {
  ListDetectorsCommand: { DetectorIds: ['d1'] },
  ListFindingsCommand: { FindingIds: ['f1', 'f2'] },
  GetFindingsCommand: {
    Findings: [
      { Id: 'f1', Type: 'Recon:EC2/PortProbeUnprotectedPort', Severity: 5, AccountId: '111122223333', Region: 'us-east-1' },
    ],
  },
};

interface SentCommand {
  name: string;
  input: Record<string, unknown>;
}

function stubbedPlugin(sent: SentCommand[] = []): GuardDutyPlugin {
  const plugin = new GuardDutyPlugin({ region: 'us-east-1', accessKeyId: 'test', secretAccessKey: 'test' });
  const stub = {
    send: async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
      sent.push({ name: command.constructor.name, input: command.input });
      const response = RESPONSES[command.constructor.name];
      if (response === undefined) throw new Error(`no recorded response for ${command.constructor.name}`);
      return response;
    },
  };
  Object.assign(plugin, { guardDuty: stub });
  return plugin;
}

sourceConformance('guardduty', () => stubbedPlugin(), {
  invoke: {
    listDetectors: { params: {}, raw: RESPONSES['ListDetectorsCommand'] },
    listFindings: { params: { DetectorId: 'd1' }, raw: RESPONSES['ListFindingsCommand'] },
    getFindings: { params: { DetectorId: 'd1', FindingIds: ['f1', 'f2'] }, raw: RESPONSES['GetFindingsCommand'] },
  },
  ctx: CTX,
});

describe('GuardDutyPlugin graceful degradation (spec FR-012)', () => {
  it('a stubbed AccessDeniedException degrades to a thrown Error the registry can catch into partial:true', async () => {
    const plugin = new GuardDutyPlugin({ region: 'us-east-1', accessKeyId: 'test', secretAccessKey: 'test' });
    const stub = {
      send: async () => {
        const err = new Error('AccessDeniedException: not authorized to perform guardduty:ListDetectors');
        err.name = 'AccessDeniedException';
        throw err;
      },
    };
    Object.assign(plugin, { guardDuty: stub });
    await expect(plugin.invoke('listDetectors', {}, CTX)).rejects.toThrow(/AccessDeniedException/);
  });
});
