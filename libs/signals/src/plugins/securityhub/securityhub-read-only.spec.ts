// securityhub-read-only.spec.ts — 627-aws-security-signals (US2), structural read-only audit.
import { SecurityHubPlugin } from './securityhub.plugin';

const CTX = { tenantId: 'read-only-audit', actorId: 'read-only-audit' };

function auditingPlugin(sent: string[]): SecurityHubPlugin {
  const plugin = new SecurityHubPlugin({ region: 'us-east-1', accessKeyId: 'test', secretAccessKey: 'test' });
  const stub = {
    send: async (command: { constructor: { name: string } }) => {
      sent.push(command.constructor.name);
      return {};
    },
  };
  Object.assign(plugin, { securityHub: stub });
  return plugin;
}

describe('SecurityHubPlugin is structurally read-only', () => {
  it('every advertised operation constructs a read-only (Get*) AWS SDK command, never a mutating one', async () => {
    const plugin = new SecurityHubPlugin({ region: 'us-east-1', accessKeyId: 'test', secretAccessKey: 'test' });
    for (const descriptor of plugin.operations()) {
      const sent: string[] = [];
      const audited = auditingPlugin(sent);
      await audited.invoke(descriptor.operation, {}, CTX);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatch(/^Get/);
      expect(sent[0]).not.toMatch(/^(Create|Update|Delete|Put|Batch(Update|Import)|Enable|Disable|Accept|Invite)/);
    }
  });

  it('rejects an unknown operation with an Error', async () => {
    const plugin = new SecurityHubPlugin({ region: 'us-east-1', accessKeyId: 'test', secretAccessKey: 'test' });
    await expect(plugin.invoke('batchUpdateFindings', {}, CTX)).rejects.toThrow(/Unknown securityhub operation/);
  });
});
