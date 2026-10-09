// cloudwatch-read-only.spec.ts — 20260825-architecture-auto-mapping (T023a).
//
// SC-007: "No mapping pass performs a write operation against any customer system — verified
// by audit of the operations the pass is capable of invoking, not only by observed behavior."
// A runtime/behavioral test alone (invoke it and see nothing changed) is not what SC-007 asks
// for — it asks for a structural audit of the operation SET itself. This enumerates every
// OperationDescriptor this plugin advertises (the four new architecture-mapping inventory
// operations plus every pre-existing one this feature's own inference services call) and
// asserts the underlying AWS SDK command each one constructs is a List*/Describe*/GetMetric*/
// FilterLogEvents/LookupEvents-shaped read command — never a mutating command class name
// (Create/Update/Delete/Put/Register/Deregister/...). Found during this implementer's own
// `/speckit.analyze` self-review.
import { CloudWatchPlugin } from './cloudwatch.plugin';

const CTX = { tenantId: 'read-only-audit', actorId: 'read-only-audit' };
const START = new Date('2026-01-01T00:00:00.000Z');
const END = new Date('2026-01-01T01:00:00.000Z');

/** A stub that answers every command with an empty-but-valid response, recording the
 * constructed command's class name for the structural assertion below. */
function auditingPlugin(sent: string[]): CloudWatchPlugin {
  const plugin = new CloudWatchPlugin({ region: 'us-east-1', accessKeyId: 'test', secretAccessKey: 'test' });
  const stub = {
    send: async (command: { constructor: { name: string } }) => {
      sent.push(command.constructor.name);
      return {};
    },
  };
  Object.assign(plugin, { cloudWatch: stub, logsClient: stub, cloudTrail: stub, elbv2: stub, ecs: stub });
  return plugin;
}

/** Every operation this plugin's `OperationDescriptor`s currently advertise, with enough
 * params to reach the SDK command construction (never a real network call — the stub above
 * intercepts before any request is sent). */
const PARAMS_BY_OPERATION: Record<string, Record<string, unknown>> = {
  getMetricStatistics: { Namespace: 'AWS/CloudFront', MetricName: '5xxErrorRate', StartTime: START, EndTime: END },
  getMetricData: { MetricDataQueries: [], StartTime: START, EndTime: END },
  filterLogEvents: { logGroupName: '/landfall/x', startTime: START.getTime(), endTime: END.getTime() },
  describeTargetHealth: { TargetGroupArn: 'arn:aws:elasticloadbalancing:tg' },
  describeServices: { services: ['web-edge'] },
  lookupEvents: { StartTime: START, EndTime: END },
  listMetrics: {},
  describeLogGroups: {},
  describeLogStreams: { logGroupName: '/landfall/x' },
  // The four operations this feature adds (contracts/aws-inventory-read-operations.md):
  listEcsClusters: {},
  listEcsServices: { cluster: 'prod' },
  listLoadBalancers: {},
  listTargetGroups: { loadBalancerArn: 'arn:aws:elasticloadbalancing:lb' },
};

/** A read command class name is List*, Describe*, Get*, Filter*, or Lookup* — never a
 * mutating verb (Create/Update/Delete/Put/Register/Deregister/Modify/Set/Tag/...). */
const READ_ONLY_COMMAND = /^(List|Describe|Get|Filter|Lookup)/;

describe('CloudWatchPlugin is structurally read-only (SC-007, T023a)', () => {
  it('every advertised OperationDescriptor has a fixture in this audit (the audit itself is not vacuous)', () => {
    const plugin = new CloudWatchPlugin({ region: 'us-east-1', accessKeyId: 'test', secretAccessKey: 'test' });
    const advertised = plugin.operations().map((d) => d.operation);
    for (const operation of advertised) {
      expect(PARAMS_BY_OPERATION).toHaveProperty(operation);
    }
  });

  it('every advertised operation constructs a read-only (List*/Describe*/Get*/Filter*/Lookup*) AWS SDK command, never a mutating one', async () => {
    const plugin = new CloudWatchPlugin({ region: 'us-east-1', accessKeyId: 'test', secretAccessKey: 'test' });
    for (const descriptor of plugin.operations()) {
      const sent: string[] = [];
      const audited = auditingPlugin(sent);
      const params = PARAMS_BY_OPERATION[descriptor.operation];
      await audited.invoke(descriptor.operation, params, CTX);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatch(READ_ONLY_COMMAND);
      expect(sent[0]).not.toMatch(/^(Create|Update|Delete|Put|Register|Deregister|Modify|Set|Tag|Untag|Run|Stop|Start|Terminate)/);
    }
  });

  it('the four new architecture-mapping operations specifically are List*/Describe* only (contracts/aws-inventory-read-operations.md)', async () => {
    const newOperations = ['listEcsClusters', 'listEcsServices', 'listLoadBalancers', 'listTargetGroups'];
    for (const operation of newOperations) {
      const sent: string[] = [];
      const audited = auditingPlugin(sent);
      await audited.invoke(operation, PARAMS_BY_OPERATION[operation], CTX);
      expect(sent[0]).toMatch(/^(List|Describe)Command?$|^(List|Describe)\w*Command$/);
    }
  });
});
