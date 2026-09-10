// guardduty-read-only.spec.ts — 627-aws-security-signals (US1), mirroring
// cloudwatch-read-only.spec.ts's structural audit pattern (SC-007-style): every advertised
// operation constructs a List*/Get*-shaped AWS SDK command, never a mutating one.
import { GuardDutyPlugin } from './guardduty.plugin';

const CTX = { tenantId: 'read-only-audit', actorId: 'read-only-audit' };

function auditingPlugin(sent: string[]): GuardDutyPlugin {
  const plugin = new GuardDutyPlugin({ region: 'us-east-1', accessKeyId: 'test', secretAccessKey: 'test' });
  const stub = {
    send: async (command: { constructor: { name: string } }) => {
      sent.push(command.constructor.name);
      return {};
    },
  };
  Object.assign(plugin, { guardDuty: stub });
  return plugin;
}

const PARAMS_BY_OPERATION: Record<string, Record<string, unknown>> = {
  listDetectors: {},
  listFindings: { DetectorId: 'd1' },
  getFindings: { DetectorId: 'd1', FindingIds: ['f1'] },
};

const READ_ONLY_COMMAND = /^(List|Get)/;

describe('GuardDutyPlugin is structurally read-only', () => {
  it('every advertised OperationDescriptor has a fixture in this audit', () => {
    const plugin = new GuardDutyPlugin({ region: 'us-east-1', accessKeyId: 'test', secretAccessKey: 'test' });
    for (const d of plugin.operations()) {
      expect(PARAMS_BY_OPERATION).toHaveProperty(d.operation);
    }
  });

  it('every advertised operation constructs a read-only (List*/Get*) AWS SDK command, never a mutating one', async () => {
    const plugin = new GuardDutyPlugin({ region: 'us-east-1', accessKeyId: 'test', secretAccessKey: 'test' });
    for (const descriptor of plugin.operations()) {
      const sent: string[] = [];
      const audited = auditingPlugin(sent);
      await audited.invoke(descriptor.operation, PARAMS_BY_OPERATION[descriptor.operation], CTX);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatch(READ_ONLY_COMMAND);
      expect(sent[0]).not.toMatch(/^(Create|Update|Delete|Put|Archive|Unarchive|Modify|Set|Tag|Untag)/);
    }
  });

  it('rejects an unknown operation with an Error', async () => {
    const plugin = new GuardDutyPlugin({ region: 'us-east-1', accessKeyId: 'test', secretAccessKey: 'test' });
    await expect(plugin.invoke('deleteDetector', {}, CTX)).rejects.toThrow(/Unknown guardduty operation/);
  });
});
